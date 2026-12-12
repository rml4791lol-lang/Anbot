// #009: a silent marker ("[PASS]", "（静默。）") is plumbing, not a reply. It never
// reaches the chat as a bubble, and the host never hands it on as an answer.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { removeHome } from './tmp-home.mjs'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { isSilentTurnText } from '../src/shared/silent-text.js'

// ---------------------------------------------------------------------------
// The client: a step whose whole text is a silent marker draws no bubble.

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/client/cells.js', import.meta.url))],
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
function MarkdownText() { return null }
const module = { exports: {} }
runInNewContext(bundle.outputFiles[0].text, {
  module, exports: module.exports, AbortController, fetch,
  require: (name) => {
    const platform = {
      react: {
        createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
        useContext: ctx => ctx.value, useCallback: fn => fn, useId: () => 'id', useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
        createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
        useState: initial => [initial, () => {}], useEffect: () => {}, useRef: current => ({ current }),
        useLayoutEffect: () => {}, useMemo: make => make(), Fragment: 'fragment',
      },
      'react-dom': { createPortal: node => node },
      '@deepseek-ai/dsh-client-ui-primitives': { MarkdownText },
    }
    if (!(name in platform)) throw new Error(`no platform module ${name}`)
    return platform[name]
  },
})
const { AssistantCell, CellEmpty } = module.exports

const expand = (node, names) => {
  if (Array.isArray(node)) return node.flatMap(child => expand(child, names))
  if (node === null || typeof node !== 'object') return node
  if (names.includes(node.type?.name)) return expand(node.type({ ...node.props, children: node.children }), names)
  return { ...node, children: node.children.map(child => expand(child, names)) }
}
const find = (node, match) => {
  if (Array.isArray(node)) return node.flatMap(child => find(child, match))
  if (node === null || typeof node !== 'object') return []
  return [...(match(node) ? [node] : []), ...find(node.children, match)]
}

const roster = { bots: [], byId: { b: { id: 'b', name: 'Writer' } }, roomsById: {}, exchangeTurns: {} }
const cellOf = (blocks, { prefs = {}, steps = [], step = 1 } = {}) => {
  const props = {
    node: {
      key: 'n10',
      location: { kind: 'step', turn: { turn: 3, status: 'closed' } },
      data: { turn: 3, step, seq: 10, status: 'settled', finalNode: { seq: 10, messageId: 'm10' }, blocks },
    },
    sessionId: 'b',
    useRoster: select => select({ ...roster, prefs }),
    useUi: () => null,
    useTurnSteps: () => steps,
    useTurnContext: () => [],
    useTurnClock: select => select({}),
    actions: { noteLive() {} },
  }
  return AssistantCell(props)
}
const bubblesOf = blocks => find(expand(cellOf(blocks), ['Bubbles', 'Bubble']), node => node.type === MarkdownText)

test('a step whose whole text is a silent marker draws no bubble', () => {
  assert.deepEqual(bubblesOf([{ kind: 'text', text: '[PASS]' }]), [])
  assert.deepEqual(bubblesOf([{ kind: 'text', text: '（静默。）' }]), [])
  assert.equal(cellOf([{ kind: 'text', text: '[PASS]' }]).type, CellEmpty)
})

test('the rest of the turn still reaches the chat', () => {
  const bubbles = bubblesOf([{ kind: 'text', text: '[PASS]' }, { kind: 'text', text: 'Done.' }])
  assert.deepEqual(bubbles.map(node => node.props.text), ['Done.'])
  // A word beside the marker is a reply of its own.
  assert.deepEqual(bubblesOf([{ kind: 'text', text: '[PASS] and one more thing' }]).map(node => node.props.text), ['[PASS] and one more thing'])
})

test('the flat layout still heads the reply with the speaker, and a silent marker does not take the head', () => {
  const steps = [
    { turn: 3, step: 1, status: 'settled', blocks: [{ kind: 'text', text: '[PASS]' }] },
    { turn: 3, step: 2, status: 'settled', blocks: [{ kind: 'text', text: 'The draft is ready.' }] },
  ]
  const heads = (step, blocks) => find(
    expand(cellOf(blocks, { prefs: { layout: 'flat' }, steps, step }), ['Bubbles', 'Bubble']),
    node => node.type?.name === 'SpeakerHead',
  ).length
  // The step that only says the marker does not open the reply, so the head stays
  // on the step that answers.
  assert.equal(heads(1, [{ kind: 'text', text: '[PASS]' }]), 0)
  assert.equal(heads(2, [{ kind: 'text', text: 'The draft is ready.' }]), 1)
})

// ---------------------------------------------------------------------------
// The host: the reply a turn hands on carries no silent marker.

const TEAM = {
  version: 1,
  mainBotIds: ['a'],
  bots: {
    a: { id: 'a', name: 'Chief', role: 'Boss', sessionId: 'a', createdAt: 1 },
    b: { id: 'b', name: 'Writer', role: 'Writer', sessionId: 'b', createdAt: 2 },
  },
  rooms: {},
  agents: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  views: {},
  prefs: {},
  revision: 0,
}

async function start(t) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-silent-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  const ctx = fakeContext()
  const agents = new Map()
  const agentOf = (sessionId) => {
    if (!agents.has(sessionId)) {
      const calls = []
      const messages = []
      agents.set(sessionId, {
        session: { id: sessionId, requestHeader: () => undefined, deriveMessages: () => messages },
        id: sessionId,
        calls,
        status: 'idle',
        followup(message) { calls.push(['followup', message]) },
        steer(message) { calls.push(['steer', message]) },
        inject(message) { calls.push(['inject', message]) },
        cancel() {},
        async whenIdle() {},
        async runMaintenance(fn) { return fn(AbortSignal.timeout(60_000)) },
        inbox: { nextStep: [], nextTurn: [], remove() { return false } },
      })
    }
    return agents.get(sessionId)
  }
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: () => undefined, resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }), archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: 's1' }),
      resolveAgent: async sessionId => ({ agent: agentOf(sessionId) }),
      selectModel: async () => {},
      page: async () => ({ records: [], hasMore: false }),
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {}, messageProjections: [], get: id => agentOf(id).session },
  })
  ctx.get = key => (key === 'agents' ? agents : undefined)
  const rt = createRuntime(ctx, { home })
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  let seq = 0
  const emit = (id, type, data) => {
    for (const listener of ctx.listeners.get('session/event') ?? []) {
      if (listener.length >= 2) listener({ id }, { type, seq: ++seq, data })
    }
  }
  return { rt, agentOf, emit }
}

const settled = async (check, timeoutMs = 4000, label = 'condition did not settle') => {
  const deadline = Date.now() + timeoutMs
  while (!check() && Date.now() < deadline) await delay(10)
  assert.ok(check(), label)
}
const said = message => {
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(block => block?.text ?? '').join('\n')
  return String(message?.text ?? '')
}

test('a Bot that answers with only a silent marker hands nothing on and keeps the turn hidden', async (t) => {
  const { rt, agentOf, emit } = await start(t)
  emit('b', 'turn/start', { turn: 1 })
  emit('b', 'user/message', {
    content: [{ type: 'text', text: 'any news?' }],
    source: { kind: 'bot', role: 'reply', senderSessionId: 'a', exchangeId: 'ex-1' },
  })
  emit('b', 'assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text: '[PASS]' }] } })
  emit('b', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  // The whole turn is silent, so it stays hidden in the user's chat.
  await settled(() => (rt.state.exchangeTurns['b'] ?? []).includes(1), 4000, 'the silent turn must stay hidden')
  // And the marker never reaches the Bot that asked.
  const heard = agentOf('a').calls.map(([, message]) => said(message))
  assert.equal(heard.some(text => text.includes('[PASS]')), false)
})

test('a turn that says more than the marker still answers', async (t) => {
  const { agentOf, emit } = await start(t)
  emit('b', 'turn/start', { turn: 1 })
  emit('b', 'user/message', {
    content: [{ type: 'text', text: 'any news?' }],
    source: { kind: 'bot', role: 'reply', senderSessionId: 'a', exchangeId: 'ex-2' },
  })
  emit('b', 'assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text: '[PASS]' }] } })
  emit('b', 'assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text: 'The draft is ready.' }] } })
  emit('b', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  await settled(() => agentOf('a').calls.length > 0, 4000, 'the reply must reach the sender')
  const heard = agentOf('a').calls.map(([, message]) => said(message))
  assert.equal(heard.some(text => text.includes('The draft is ready.')), true)
  assert.equal(heard.some(text => text.includes('[PASS]')), false)
})

test('a whole turn of silent text still reads as a silent turn', () => {
  assert.equal(isSilentTurnText(''), true)
  assert.equal(isSilentTurnText('[PASS]'), true)
  assert.equal(isSilentTurnText('（静默。）'), true)
  assert.equal(isSilentTurnText('我已经改完边栏代码了。'), false)
  assert.equal(isSilentTurnText('收工前请确认这个文件。'), false)
})
