// The five P0 findings of the real run of 2026-12-10, one invariant each.
//
// A finding is a promise a user can watch break. Every test below names the report's
// sentence it comes from and the modules that have to hold together for it, and every
// one drives the real public path of those modules: the channel endpoint, the host
// runtime, the real client component. Nothing reaches into a private field to make a
// result appear, and nothing here asserts today's behaviour when it is the bug.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO = dirname(PLUGIN)

// The DSH interface primitives are not in the test harness; the views that draw with
// them are tested against a stub that paints nothing.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
      return { url: pathToFileURL(join(PLUGIN, 'test', 'stub-client-ui-primitives.mjs')).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { fakeContext } = await import('./fake-ctx.js')
const { removeHome } = await import('./tmp-home.mjs')
const { createRuntime } = await import('../index.js')
const { ROUTE } = await import('../src/host/constants.js')
const { createWorktreeHold } = await import('../src/features/checkpoints/host/worktree-hold.js')
const { install: installWorkOrders } = await import('../src/host/work-orders.js')
const { ACCOUNT_PROVIDER, install: installAccount } = await import('../src/features/account/host/account.js')
const { install: installModels } = await import('../src/features/models/host/models.js')
const { install: installProviders } = await import('../src/features/models/host/providers.js')
const { appLifecycleActions } = await import('../src/client/app-lifecycle.js')

// The client views this file drives, loaded before any test is declared: a test file may
// not await at the top level once its first test is there (test/test-files-layout.test.js).
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = () => 0
globalThis.cancelAnimationFrame = () => {}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { DetailsDrawer } = await import('../src/features/details/client/details-drawer.js')
const { MattersView } = await import('../src/features/matters/client/matters.js')

// The About page draws with React's own elements; the test drives them through a
// stand-in React, so the tree can be read without a renderer.
const reactStub = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useMemo: make => make(),
  useCallback: fn => fn,
  useId: () => 'dv-id',
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
  Fragment: 'fragment',
  useState: initial => [initial, () => {}],
  useEffect: () => {},
  useRef: current => ({ current }),
  useLayoutEffect: () => {},
}
const loadBundle = bundle => {
  const module = { exports: {} }
  runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, URL, URLSearchParams, setTimeout, clearTimeout, Promise,
    require: name => (name === 'react' ? reactStub : {}),
  })
  return module.exports
}
const { AboutPage } = loadBundle(await build({
  entryPoints: [fileURLToPath(new URL('../src/features/updates/client/about.js', import.meta.url))],
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
}))

// ---------------------------------------------------------------------------------------
// P0-1: models x growth
// ---------------------------------------------------------------------------------------

const DAY_MS = 86_600_000
const MODEL = 'deepseek/chat'
const OTHER_MODEL = 'deepseek/two'

const TEAM = {
  version: 1,
  mainBotIds: ['anbot'],
  bots: { anbot: { id: 'anbot', name: 'Anbot', role: 'Main', sessionId: 'sa', createdAt: 1, model: MODEL } },
  rooms: {},
}

// One unit of work the Bot finished, as the host writes it into the day's ledger file.
const evidenceRow = (id, botId, at, model) => ({
  id,
  botId,
  at: new Date(at).toISOString(),
  source: 'goal',
  ref: { type: 'goal', id: `goal-${id}` },
  outcome: 'done',
  completion: true,
  fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: true },
  fitItems: [{ key: 'firstPass', ok: true }],
  blind: false,
  difficulty: 1,
  model,
})

const writeEvidence = (home, rows) => {
  const dir = join(home, 'ledger')
  mkdirSync(dir, { recursive: true })
  const byDay = new Map()
  for (const row of rows) {
    const day = row.at.slice(0, 10)
    byDay.set(day, [...(byDay.get(day) ?? []), JSON.stringify(row)])
  }
  for (const [day, lines] of byDay) writeFileSync(join(dir, `evidence-${day}.jsonl`), `${lines.join('\n')}\n`)
}

// A host with a team, a ledger and the two model routes the team may pick.
async function hostWithTeam(t, team, rows) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-p0-dex-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  writeEvidence(home, rows)
  const ctx = fakeContext({ services: {} })
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} },
    sessionController: { create: async () => ({ sessionId: 's1' }), resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: () => {} } }), selectModel: async () => {} },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => {
    if (options.path === ROUTE) route = options
    return register(options)
  }
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  return { home, ctx, rt, call }
}

// P0-1. Modules: the models host (src/features/models/host/models.js) and the growth
// read model (src/features/growth/host/growth-dex.js), through the roster's own model
// change (src/features/team/host/roster.js).
// From the report: 「换模型会把 Bot 品级清零，换回同一个模型也回不去。」
// ("Switching the model clears the Bot's grade, and switching back to the same model
// does not bring it back.")
test('P0-1: switching a Bot to another model and back leaves its grade and counted evidence what they were', async (t) => {
  const now = Date.now()
  const rows = [1, 2, 3, 4, 5, 6].map(index => evidenceRow(`goal:${index}`, 'anbot', now - index * DAY_MS, MODEL))
  const { ctx, rt, call } = await hostWithTeam(t, TEAM, rows)
  // The two routes the team may pick, as DSH's model service lists them.
  ctx.llm.listProviders = () => [{ id: 'deepseek', name: 'DeepSeek' }]
  ctx.llm.listModels = async () => [{ id: 'chat' }, { id: 'two' }]

  const grade = () => rt.growthDex.detail('anbot').grade.letter
  const counted = () => rt.growthDex.detail('anbot').dims.map(dim => dim.samples)

  // What the Bot earned on the model it runs on now.
  assert.equal(grade(), 'E')
  assert.deepEqual(counted(), [6, 6])
  assert.equal(rt.growthDex.gradesFor()['anbot'], 'E')

  // Away: the model it never ran on has no evidence of its own, so it is judged there.
  const away = await call('update-bot', { id: 'anbot', model: OTHER_MODEL })
  assert.equal(away.ok, true, away.error?.message)
  // The model switch went through the models host, not through the roster's bookkeeping.
  assert.equal(rt.state.bots.anbot.model, OTHER_MODEL)
  assert.equal(rt.state.bots.anbot.appliedModel, OTHER_MODEL)
  assert.equal(grade(), 'F')
  assert.deepEqual(counted(), [0, 0])

  // Back: the model the Bot ran on before keeps what it earned there.
  const back = await call('update-bot', { id: 'anbot', model: MODEL })
  assert.equal(back.ok, true, back.error?.message)
  assert.equal(rt.state.bots.anbot.model, MODEL)
  assert.equal(rt.state.bots.anbot.appliedModel, MODEL)
  assert.equal(grade(), 'E')
  assert.deepEqual(counted(), [6, 6])
  assert.equal(rt.growthDex.gradesFor()['anbot'], 'E')
  // The ledger kept every unit; the grade counts the ones of this model again.
  const detail = rt.growthDex.detail('anbot')
  assert.equal(detail.evidence, 6)
  assert.deepEqual(detail.dims.map(dim => [dim.samples, dim.passed]), [[6, 6], [6, 6]])
})

// ---------------------------------------------------------------------------------------
// P0-2: checkpoints x dispatch
// ---------------------------------------------------------------------------------------

// P0-2. Modules: the workspace hold (src/features/checkpoints/host/worktree-hold.js) and
// the dispatch inbox it reads (the Session inbox the host delivers into).
// From the report: 「可以接管 worktree，却永远交不回去。」
// ("The worktree can be taken over, but never handed back.")
test('P0-2: a held worktree comes back when only silent Bot notes wait, and a message that starts a turn names the blockers', async (t) => {
  // The ownership check compares the Session folder with the worktree root by real path.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'anbot-p0-hold-')))
  t.after(() => removeHome(root))
  const folder = join(root, 'checkout')
  const worker = join(root, 'worker')
  mkdirSync(folder)
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '--quiet')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base')
  git('worktree', 'add', '--quiet', '--detach', worker)

  const bot = { id: 'b1', sessionId: 's1' }
  const agent = {
    status: 'idle',
    session: { id: 's1' },
    inbox: {
      nextStep: [],
      nextTurn: [],
      remove(id) {
        const before = agent.inbox.nextTurn.length + agent.inbox.nextStep.length
        agent.inbox.nextTurn = agent.inbox.nextTurn.filter(message => message.id !== id)
        agent.inbox.nextStep = agent.inbox.nextStep.filter(message => message.id !== id)
        return agent.inbox.nextTurn.length + agent.inbox.nextStep.length < before
      },
    },
    whenIdle: async () => {},
  }
  const registry = { get: () => agent, list: () => [agent] }
  const rt = {
    ctx: { get: () => registry }, state: { bots: { b1: bot } },
    botOf: id => (id === 'b1' ? bot : undefined), selfOf: () => 'b1', chatOf: () => 's1',
    sessionFolder: () => worker, real: async path => realpathSync.native(path), hasSubagents: () => false,
    botWorkflowView: () => ({}), engineOfBot: () => 'local-opencode',
    isLocalAgentRoute: route => route === 'local-opencode', localAgentCanConfirmStop: () => true,
    stopLocalAgentForTakeover: () => Promise.resolve(true), localAgentProcessId: () => process.pid,
    localAgentHasUnsettledPrompt: () => false, save: async () => {},
  }
  // A note a Bot left for the next turn: it starts no turn of its own.
  const quietNote = (id, role) => ({ id, source: { kind: 'bot', role, silent: true } })
  const hold = createWorktreeHold(rt)

  // The takeover holds the worktree and drops the quiet notes that would wait for a turn.
  agent.inbox.nextTurn = [quietNote('quiet-1', 'update')]
  const held = await hold.change('b1', true)
  assert.equal(held.status, 'held')
  assert.deepEqual(agent.inbox.nextTurn, [])

  // A quiet note that arrives while the worktree is held does not keep it hostage.
  agent.inbox.nextTurn = [quietNote('quiet-2', 'update')]
  assert.equal(await hold.change('b1', false), null)
  assert.deepEqual(agent.inbox.nextTurn, [])
  assert.equal(bot.worktreeHold, undefined, 'the worktree is the Bot\'s again')
  assert.doesNotThrow(() => hold.assertUnheld('s1'))

  // A message that would start a turn keeps the worktree held, and the refusal names it.
  assert.equal((await hold.change('b1', true)).status, 'held')
  agent.inbox.nextTurn = [{ id: 'm1', source: { kind: 'bot', role: 'request', senderName: 'Chief' } }]
  const refusal = await hold.change('b1', false).then(() => undefined, error => error)
  assert.equal(refusal?.code, 'bot/refused')
  assert.match(refusal.message, /交回失败：还有 1 条消息在等这个 Bot 处理（来自 Chief）/)
  assert.deepEqual(refusal.details.blockers, [{ id: 'm1', from: 'Chief', role: 'request' }])
  assert.equal(bot.worktreeHold.status, 'held', 'the worktree stays held while a turn waits')
})

// ---------------------------------------------------------------------------------------
// P0-3: account x providers
// ---------------------------------------------------------------------------------------

// A DSH with the settings namespace the pi-ai adapter keeps its routes in, a
// credentials store, and the model service that lists them.
function makeDsh() {
  const store = new Map()
  let revision = 0
  let user = { providers: {} }
  const base = { providers: {} }
  const piValue = () => ({ providers: { ...base.providers, ...user.providers } })
  const routeIds = () => Object.keys(piValue().providers)
  const services = {
    settings: {
      describe: () => [
        { ns: 'llm-deepseek', revision: 0, value: {}, user: {}, base: {} },
        { ns: 'llm-pi-ai', revision, value: piValue(), user: structuredClone(user), base: structuredClone(base) },
      ],
      mutate: async (ns, ops, expected) => {
        if (expected !== revision) throw new Error(`settings namespace "${ns}" changed since it was read`)
        const next = structuredClone(user)
        for (const op of ops) {
          const parent = op.path.slice(0, -1).reduce((value, key) => (value[key] ??= {}), next)
          if (op.op === 'set') parent[op.path.at(-1)] = op.value
          else delete parent[op.path.at(-1)]
        }
        user = next
        revision += 1
      },
    },
    credentials: {
      describe: async ref => ({ configured: store.has(ref), writable: true }),
      resolve: async ref => (store.has(ref) ? { value: store.get(ref), source: 'file' } : undefined),
      set: async (ref, value) => { store.set(ref, value) },
      unset: async ref => { store.delete(ref) },
    },
    llm: {
      listProviders: () => [{ id: 'deepseek-official', name: 'DeepSeek' }, ...routeIds().map(id => ({ id, name: piValue().providers[id].displayName ?? id }))],
      listModels: async id => (id === 'deepseek-official' ? [{ id: 'deepseek-flash' }] : (piValue().providers[id]?.models ?? [])),
      listConfigurableProviders: () => [
        { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
        ...routeIds().map(id => ({ provider: id, displayName: piValue().providers[id].displayName ?? id, settingsNs: 'llm-pi-ai', settingsPath: ['providers', id], declared: true })),
      ],
      discoverModels: async () => [],
    },
  }
  return {
    services,
    store,
    // The route an older install already had: the address, the protocol and the models,
    // but no bound on a silent stream.
    seedRoute: (id, profile) => { user = { ...user, providers: { ...user.providers, [id]: profile } } },
    route: id => piValue().providers[id],
  }
}

// P0-3. Modules: the account host (src/features/account/host/account.js) and the provider
// host it writes through (src/features/models/host/providers.js).
// From the report: 「模型流空闲 300 秒超时，期间界面只显示「琢磨一下」。」
// ("The model stream times out after 300 idle seconds, and the window only shows
// 'thinking' meanwhile.")
test('P0-3: the account route always carries the stream idle bound, on a fresh install and on an older one', async (t) => {
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  // The bound Anbot writes with its own route, in place of DSH's five-minute default.
  const BOUND = 120_000
  const start = dsh => {
    const ctx = { on: () => () => {}, get: name => dsh.services[name], llm: dsh.services.llm }
    const rt = {
      ctx,
      state: structuredClone(TEAM),
      warned: [],
      warn: (...args) => rt.warned.push(args),
      save: async () => {},
      botOf: id => rt.state.bots[id],
      updateBot: async (id, patch) => {
        if (patch.model !== undefined) rt.state.bots[id].model = patch.model
        return rt.state.bots[id]
      },
    }
    installModels(rt)
    installProviders(rt)
    // What the account module asks the provider host to do.
    const calls = { added: [], patched: [] }
    const addProvider = rt.addProvider
    rt.addProvider = body => { calls.added.push(body); return addProvider(body) }
    const patchRoute = rt.patchRoute
    rt.patchRoute = (provider, fields) => { calls.patched.push([provider, fields]); return patchRoute(provider, fields) }
    return { rt, calls }
  }

  // A fresh install: the route the account brings carries the bound from the start.
  const fresh = makeDsh()
  process.env.ANBOT_ACCOUNT = JSON.stringify({
    name: 'Test account',
    baseUrl: 'https://account.example',
    defaultModel: 'account-model-1',
    models: ['account-model-1'],
  })
  const freshHost = start(fresh)
  installAccount(freshHost.rt)
  await freshHost.rt.ensureBuiltinRoute()
  assert.equal(freshHost.calls.added.length, 1)
  assert.equal(freshHost.calls.added[0].provider, ACCOUNT_PROVIDER)
  assert.equal(freshHost.calls.added[0].streamIdleTimeoutMs, BOUND)
  assert.equal(fresh.route(ACCOUNT_PROVIDER).streamIdleTimeoutMs, BOUND)

  // An older install: the route is already there, without the bound. It keeps its
  // address, its models and its key, and the bound is written into it in place.
  const older = makeDsh()
  older.seedRoute(ACCOUNT_PROVIDER, {
    api: 'openai-completions',
    baseURL: 'https://account.example/v1',
    models: [{ id: 'account-model-1' }],
    apiKeyEnv: 'ANBOT_ACCOUNT_API_KEY',
  })
  older.store.set('ANBOT_ACCOUNT_API_KEY', 'sk-old-route')
  assert.equal(older.route(ACCOUNT_PROVIDER).streamIdleTimeoutMs, undefined)
  const olderHost = start(older)
  installAccount(olderHost.rt)
  await olderHost.rt.ensureBuiltinRoute()
  assert.equal(olderHost.calls.added.length, 0, 'the route the install already had is not made again')
  assert.deepEqual(olderHost.calls.patched, [[ACCOUNT_PROVIDER, { streamIdleTimeoutMs: BOUND }]])
  const repaired = older.route(ACCOUNT_PROVIDER)
  assert.equal(repaired.streamIdleTimeoutMs, BOUND)
  assert.equal(repaired.baseURL, 'https://account.example/v1')
  assert.deepEqual(repaired.models, [{ id: 'account-model-1' }])
  assert.equal(repaired.apiKeyEnv, 'ANBOT_ACCOUNT_API_KEY')
})

// ---------------------------------------------------------------------------------------
// P0-4: matters x details x tasks
// ---------------------------------------------------------------------------------------

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const view = {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    flush: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  view.waitFor = async predicate => {
    for (let pass = 0; pass < 40; pass += 1) {
      if (predicate()) return true
      await view.flush()
    }
    return predicate()
  }
  await view.flush()
  return view
}

const textOf = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()

// The finished work orders of one Bot, as the host reads them off the team file.
function workOrderHost() {
  const bots = {
    chief: { id: 'chief', name: 'Chief', sessionId: 'chief' },
    writer: {
      id: 'writer', name: 'Writer', sessionId: 'writer', role: 'Write',
      tasks: [{ id: 'task-1', title: 'Draft the note', workId: 'w1', sessionId: 's1' }],
    },
  }
  const rt = {
    state: {
      closedWorks: {
        w1: { id: 'w1', ref: 'W1', from: 'chief', to: 'writer', status: 'closed', at: Date.now() - 3_600_000, intent: { object: 'Draft the release note' } },
      },
    },
    botOf: id => bots[id],
    exchangeOf: id => (id === 'w1' ? { text: 'Draft the release note for 0.2.0.' } : undefined),
    deliveredReplyOf: (to, from, id) => (id === 'w1' ? { text: 'The note is written and checked.' } : undefined),
    exchangeText: async record => ({ text: record?.text ?? '', whole: true }),
    workReportOf: id => (id === 'w1' ? { state: 'ready', at: Date.now() - 3_600_000, verified: true } : undefined),
  }
  installWorkOrders(rt)
  return rt
}

// P0-4. Modules: the work orders the host reads (src/host/work-orders.js) and the Bot's
// details drawer with its Tasks tab (src/features/details/client/details-drawer.js,
// src/client/work-orders.js).
// From the report: 「已结束工单没有任何详情入口。」
// ("A finished work order has no detail entry at all.")
test('P0-4: a finished work order opens in detail from the drawer\'s Tasks tab', async (t) => {
  const rt = workOrderHost()
  const opened = []
  const actions = {
    workOrders: botId => rt.workOrdersOf(botId),
    workOrder: (botId, id) => rt.workOrderOf(botId, id),
    openTask: (...args) => { opened.push(args) },
    closeOverlay: () => {},
    updateBot: async () => true,
    runStats: async () => null,
  }
  const roster = {
    mainBotId: 'chief',
    mainBotIds: ['chief'],
    byId: { chief: { id: 'chief', name: 'Chief' }, writer: { id: 'writer', name: 'Writer', sessionId: 'writer', instructions: '', createdAt: 2 } },
    roomsById: {},
    exchangeTurns: {},
    readOnly: false,
    permissions: { options: [], defaultPreset: 'workspace-write' },
    memory: false,
    models: [],
    prefs: {},
  }
  const hooks = {
    useSessions: selector => selector([]),
    useSessionStatus: selector => selector(new Map()),
    useActivity: selector => selector({}),
    useWork: () => undefined,
    useBrowserTabs: selector => selector({}),
    useBrowserPages: selector => selector({}),
    useComputer: () => undefined,
  }
  const view = await mount(h(DetailsDrawer, { sessionId: 'writer', startRenaming: false, startTab: undefined, hasStrip: false, roster, actions, ...hooks }))
  t.after(() => view.unmount())

  // The Tasks tab is there, because the Bot has a finished work order.
  await view.waitFor(() => view.$$('.bt-tab').some(tab => textOf(tab) === 'Tasks'))
  const tasksTab = view.$$('.bt-tab').find(tab => textOf(tab) === 'Tasks')
  await view.click(tasksTab)
  await view.waitFor(() => view.$('.bt-tlist-row') !== null)
  assert.equal(view.$$('.bt-tlist-row').length, 1)
  assert.match(textOf(view.$('.bt-tlist-title')), /Draft the release note/)
  assert.match(textOf(view.$('.bt-tlist-sub')), /Chief/)

  // Opening the row loads the detail the host holds for that work order.
  await view.click(view.$('.bt-tlist-row'))
  await view.waitFor(() => view.$('.bt-worder') !== null)
  const texts = view.$$('.bt-worder-text').map(textOf)
  assert.ok(texts.some(line => line.includes('Draft the release note for 0.2.0.')), 'the request is shown')
  assert.ok(texts.some(line => line.includes('The note is written and checked.')), 'the result is shown')
  assert.equal(view.$$('.bt-worder-cut').length, 0, 'a text the host kept whole carries no note about being cut')

  // The steps of the work order are in the background task it ran in.
  const taskButton = view.$$('button').find(button => textOf(button) === 'Open the task log')
  assert.ok(taskButton !== undefined)
  await view.click(taskButton)
  assert.deepEqual(opened, [['writer', 'writer', 'task-1']])
})

// P0-4, the other half. Modules: the matters view (src/features/matters/client/matters.js)
// and the work order detail it opens (src/client/work-orders.js).
// From the report: 「我的事项」里已结束的卡片点了没反应。
test('P0-4: an ended matter in 「我的事项」 opens the work order the host kept for it', async (t) => {
  const asked = []
  const opened = []
  const at = Date.now() - 3_600_000
  const card = {
    id: 'w7', title: 'Draft the release note', sentence: '已完成', at, ended: true, project: 'Anbot 项目',
    to: 'Writer', from: 'Chief', toId: 'writer', fromId: 'chief', running: 0,
    sessions: [{ id: 'w7', botId: 'writer', botName: 'Writer', name: 'Draft the release note', state: '已完成', open: false, at }],
  }
  const actions = {
    matters: async () => ({ cards: [card], files: [], problems: [] }),
    workOrder: (botId, id) => {
      asked.push([botId, id])
      return Promise.resolve({
        id, ref: 'W7', role: 'given', from: { id: 'chief', name: 'Chief' }, to: { id: 'writer', name: 'Writer' },
        status: 'closed', at, report: { state: 'ready' }, title: 'Draft the release note', taskId: 'task-1', sessionId: 's1',
        ask: 'Draft the release note for 0.2.0.', askWhole: true, result: 'The note is written and checked.', resultWhole: true,
      })
    },
    openTask: (...args) => { opened.push(args) },
  }
  const roster = {
    mainBotId: 'chief', mainBotIds: ['chief'], roomsById: {}, exchangeTurns: {},
    byId: { chief: { id: 'chief', name: 'Chief', sessionId: 'chief-chat' }, writer: { id: 'writer', name: 'Writer', sessionId: 'writer-chat' } },
  }
  const view = await mount(h(MattersView, { roster, actions, ownerId: 'chief' }))
  t.after(() => view.unmount())

  // The ended card is folded away; unfolding it shows the card, and the card opens.
  await view.waitFor(() => view.$('.bt-my-fold') !== null)
  await view.click(view.$('.bt-my-fold'))
  const ended = view.$('.bt-my-card[data-done]')
  assert.ok(ended !== null, 'the ended matter is listed')
  assert.equal(ended.getAttribute('role'), 'button')
  await view.click(ended)
  await view.waitFor(() => view.$('.bt-worder') !== null)
  assert.deepEqual(asked, [['chief', 'w7']], 'the host is asked for that matter\'s work order, of the Bot that gave it')
  assert.equal(view.$('.bt-my-lists').hidden, true, 'the lists give way to the detail')
  const texts = view.$$('.bt-worder-text').map(textOf)
  assert.ok(texts.some(line => line.includes('Draft the release note for 0.2.0.')), 'the request is shown')
  assert.ok(texts.some(line => line.includes('The note is written and checked.')), 'the result is shown')

  // The steps of the work order are in the background task it ran in.
  const taskButton = view.$$('button').find(button => textOf(button) === 'Open the task log')
  assert.ok(taskButton !== undefined)
  await view.click(taskButton)
  assert.deepEqual(opened, [['chief-chat', 'writer', 'task-1']])

  // Back returns to the list, still unfolded.
  await view.click(view.$('.bt-worder-back'))
  await view.waitFor(() => view.$('.bt-worder') === null && view.$('.bt-my-card[data-done]') !== null)
  assert.equal(view.$('.bt-my-lists').hidden, false)
})

// The host keeps a work order only for a hand-off between two Bots. An ended matter with
// none behind it still opens, with what the card itself knows.
test('P0-4: an ended matter with no work order behind it opens with what the card knows', async (t) => {
  const card = {
    id: 'w8', title: 'Check the release note', sentence: '已完成', at: Date.now() - 7_200_000, ended: true, project: 'Anbot 项目',
    to: 'Writer', from: 'Chief', toId: 'writer', fromId: 'chief', running: 0, sessions: [],
  }
  const actions = {
    matters: async () => ({ cards: [card], files: [], problems: [] }),
    workOrder: () => Promise.reject(new Error('No such work order')),
  }
  const roster = {
    mainBotId: 'chief', mainBotIds: ['chief'], roomsById: {}, exchangeTurns: {},
    byId: { chief: { id: 'chief', name: 'Chief', sessionId: 'chief-chat' } },
  }
  const view = await mount(h(MattersView, { roster, actions, ownerId: 'chief' }))
  t.after(() => view.unmount())

  await view.waitFor(() => view.$('.bt-my-fold') !== null)
  await view.click(view.$('.bt-my-fold'))
  await view.click(view.$('.bt-my-card[data-done]'))
  await view.waitFor(() => view.$('.bt-worder') !== null)
  assert.ok(textOf(view.$('.bt-worder-title')).includes('Check the release note'), 'the title the card knows is shown')
  const texts = view.$$('.bt-worder-text').map(textOf)
  assert.ok(texts.some(line => line.includes('The request was not kept.')), 'it says the request was not kept')
  assert.ok(texts.some(line => line.includes('No result was kept for this work order.')), 'it says no result was kept')
})

// ---------------------------------------------------------------------------------------
// P0-5: app shell x renderer
// ---------------------------------------------------------------------------------------

// The desktop app's own bridge, read out of the app's preload: the page gets
// `anbotApp`, and its quit and restart are the window's way out.
function loadAppBridge(ipcCalls) {
  const source = readFileSync(join(REPO, 'app', 'src', 'preload.cjs'), 'utf8')
  const exposed = {}
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api } },
    ipcRenderer: {
      invoke: (channel, ...args) => { ipcCalls.push([channel, ...args]); return Promise.resolve(true) },
      send: () => {},
      on: () => {},
      removeAllListeners: () => {},
    },
  }
  const module_ = { exports: {} }
  const context = {
    require: name => (name === 'electron' ? electron : {}),
    module: module_,
    exports: module_.exports,
    process: { argv: ['node', 'preload.cjs', '--anbot-origin=http://localhost'], platform: process.platform },
    // The document is still loading, so the preload's own start-up work waits for it.
    document: { readyState: 'loading' },
    window: { addEventListener: () => {} },
    location: { origin: 'http://localhost', href: 'http://localhost/' },
    console, setTimeout, clearTimeout, URL, URLSearchParams,
  }
  runInNewContext(`(function (exports, require, module, process, document, window, location) {\n${source}\n})`, context)(
    module_.exports, context.require, module_, context.process, context.document, context.window, context.location,
  )
  return exposed.anbotApp
}

// P0-5. Modules: the desktop app's bridge (app/src/preload.cjs), the client's own way
// out (src/client/app-lifecycle.js) and the window that draws it
// (src/features/updates/client/about.js).
// From the report: 「应用没有窗口内退出 / 重启入口。」
// ("The app has no in-window quit or restart entry.")
test('P0-5: the window offers Quit and Restart, and each calls the bridge', () => {
  const ipcCalls = []
  const bridge = loadAppBridge(ipcCalls)
  assert.ok(bridge, 'the app bridge is exposed to the page')
  assert.equal(typeof bridge.quit, 'function')
  assert.equal(typeof bridge.restart, 'function')

  const actions = { repoStars: async () => null, ...appLifecycleActions(bridge) }
  assert.equal(typeof actions.quitApp, 'function')
  assert.equal(typeof actions.restartApp, 'function')

  const tree = AboutPage({ useUpdate: select => select({}), actions, run: promise => promise, Section: 'section', Row: 'row', Switch: 'switch' })
  const find = (node, pick) => (Array.isArray(node) ? node.flatMap(one => find(one, pick))
    : node && typeof node === 'object' ? [...pick(node), ...find(node.children, pick)] : [])
  const row = label => find(tree, node => (node.props?.label === label ? [node] : []))[0]
  const buttons = label => find(row(label)?.children ?? [], node => (node.type === 'button' ? [node] : []))

  // The window offers both ways out.
  assert.ok(row('Quit Anbot'), 'the window offers a way to quit')
  assert.ok(row('Restart Anbot'), 'the window offers a way to restart')
  assert.equal(buttons('Quit Anbot').length, 1)
  assert.equal(buttons('Restart Anbot').length, 1)

  // Each of them calls the bridge.
  buttons('Quit Anbot')[0].props.onClick()
  assert.deepEqual(ipcCalls, [['anbot:app-quit']])
  buttons('Restart Anbot')[0].props.onClick()
  assert.deepEqual(ipcCalls, [['anbot:app-quit'], ['anbot:app-restart']])
})
