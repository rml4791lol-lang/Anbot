import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

// The section Anbot adds under its own bundle page on DSH's Plugins page (#303, #319): every
// module grouped by what it does, with the plugin system's switch where the module can be
// turned off and a built-in mark where it cannot, then the ways into the team and the
// workflows. The host list is the source of the modules, so the test feeds a list shaped
// like `plugins-list` and checks what the section draws.

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

async function loadBundle(contents) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: join(repoRoot, 'ds-bot') },
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    write: false,
    logLevel: 'silent',
    external: ['react', '@deepseek-ai/dsh-client-ui-primitives'],
  })
  return outputFiles[0].text
}

const bundleCode = await loadBundle("export { registerAnbotFeatures } from './src/features/plugins-page/client/anbot-features.js'")

// A renderer small enough to run without a browser: function components are called with
// their props, and the hooks keep one slot per position like the real thing.
function mountReact() {
  const states = new Map()
  const effects = new Map()
  let path = ''
  let idx = 0
  const slot = () => `${path}#${idx++}`
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(init) {
      const k = slot()
      if (!states.has(k)) states.set(k, typeof init === 'function' ? init() : init)
      return [states.get(k), next => states.set(k, typeof next === 'function' ? next(states.get(k)) : next)]
    },
    useEffect(fn, deps) {
      const k = slot()
      const prev = effects.get(k)
      if (!prev || !same(prev.deps, deps)) {
        prev?.cleanup?.()
        const cleanup = fn()
        effects.set(k, { deps, cleanup: typeof cleanup === 'function' ? cleanup : null })
      }
    },
    useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot() },
  }
  const render = (node, prefix = 'r') => {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((child, i) => render(child, `${prefix}.${i}`))
    if (typeof node.type === 'function') {
      const [prevPath, prevIdx] = [path, idx]
      path = prefix
      idx = 0
      const out = node.type({ ...node.props, children: node.children })
      ;[path, idx] = [prevPath, prevIdx]
      return render(out, `${prefix}>`)
    }
    return { ...node, children: (node.children ?? []).map((child, i) => render(child, `${prefix}.${child?.props?.key ?? i}`)).filter(child => child !== null) }
  }
  return { React, render }
}

const defaultView = {
  modules: [
    { id: 'account', folder: 'account', name: 'Account', zh: '账户', description: 'Sign in to the Anbot account.', zhDescription: '登录 Anbot 账户。', category: 'control', core: true, switchable: false, switch: null, extraSwitches: [] },
    { id: 'memory', folder: 'memory', name: 'Memory', zh: '记忆', description: 'Bots remember and forget.', zhDescription: 'Bot 记住和忘掉。', category: 'memory', core: false, switchable: true, switch: 'anbot:memory', extraSwitches: ['anbot:memory-auto'] },
    { id: 'skills', folder: 'skills', name: 'Skills', zh: '技能', description: 'The skills Bots can use.', zhDescription: 'Bot 能用的技能。', category: 'skills', core: false, switchable: true, switch: 'anbot:skills', extraSwitches: [] },
    { id: 'details', folder: 'details', name: 'Details', zh: '详情', description: 'Bot details panel', zhDescription: 'Bot 详情面板', category: 'ui', core: false, switchable: true, switch: 'anbot:details', extraSwitches: [] },
  ],
  plugins: [
    { id: 'anbot:details', kind: 'provider', name: 'Details', description: 'Bot details panel', enabled: true },
    { id: 'anbot:skills', kind: 'provider', name: 'Skills', description: 'The skills Bots can use', enabled: false },
    { id: 'anbot:memory', kind: 'provider', name: 'Memory', description: 'Bots remember and forget.', enabled: true },
    { id: 'anbot:memory-auto', kind: 'provider', name: 'Session memory', description: 'What a Bot learns in one folder.', enabled: false },
    // A bundle is a DSH plugin that Anbot ships, not one of Anbot's own features.
    { id: 'anbot:workbench-bundle', kind: 'bundle', name: 'Workbench bundle', description: 'x' },
    { id: 'dsh:agent-loop', kind: 'provider', name: 'Agent loop', description: 'x' },
  ],
}

function loadSection(view = defaultView) {
  const registrations = []
  const calls = []
  const actions = {
    pluginsList: () => Promise.resolve(view),
    pluginsToggle: (id, enabled) => { calls.push(['toggle', id, enabled]); return Promise.resolve({}) },
    openBot: id => { calls.push(['bot', id]) },
    openLead: id => { calls.push(['lead', id]) },
    selectPanel: id => { calls.push(['panel', id]) },
    openAutomation: () => { calls.push(['automation']) },
  }
  const ctx = {
    slots: {
      register: (options, component) => { registrations.push({ ...options, component }); return () => {} },
      inject: (name, fn) => fn(),
    },
  }
  const { React, render } = mountReact()
  const primitives = new Proxy({ writeClipboard: async () => true }, { get: (target, key) => (key in target ? target[key] : () => null) })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', bundleCode)(mod, mod.exports,
    id => (id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : React))
  const stop = mod.exports.registerAnbotFeatures(ctx, { face: () => ({ hooks: {} }), actions })
  return { registrations, calls, actions, render, React, stop }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

function find(node, pred) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const child of node) { const hit = find(child, pred); if (hit) return hit } return null }
  if (pred(node)) return node
  for (const child of node.children ?? []) { const hit = find(child, pred); if (hit) return hit }
  return null
}

function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, pred, out); return out }
  if (pred(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, pred, out)
  return out
}

const bundleSubject = { kind: 'bundle', pkg: { name: 'ds-bot', version: '0.0.12', installed: true, enabled: true, rows: [] } }

test('the section registers once on the detail slot', () => {
  const { registrations, stop } = loadSection()
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].name, 'plugins.detail.section')
  assert.equal(registrations[0].id, 'anbot-features')
  assert.equal(registrations[0].label(), 'Features')
  stop()
})

test('the section stays quiet on every plugin page but the Anbot bundle', () => {
  const { registrations, render, React } = loadSection()
  const Entry = registrations[0].component
  const subjects = [
    undefined,
    { kind: 'item', id: 'agent-loop' },
    { kind: 'bundle', pkg: { name: '@changfenhuang/dsh-genui', installed: true, enabled: true, rows: [] } },
    { kind: 'row', pkg: { name: 'ds-bot' }, row: { rowId: 'bot', moduleName: 'ds-bot', enabled: true } },
  ]
  for (const subject of subjects) assert.equal(render(React.createElement(Entry, { subject })), null)
})

test('the Anbot page lists every module grouped with its switch or its built-in mark', async () => {
  const { registrations, calls, actions, render, React } = loadSection()
  const Entry = registrations[0].component
  const renderPage = () => render(React.createElement(Entry, {
    subject: bundleSubject, actions, useRoster: selector => selector({ bots: [], mainBotIds: [] }),
  }))
  renderPage()
  await flush()
  const page = renderPage()
  const text = textOf(page)
  assert.match(text, /Features/)
  for (const group of ['Control', 'Memory', 'Skills', 'Interface']) assert.match(text, new RegExp(group))
  for (const name of ['Account', 'Memory', 'Session memory', 'Skills', 'Details']) assert.match(text, new RegExp(name))
  assert.match(text, /Built in/)
  // The built-in module is a mark, not an invisible switch.
  const switches = findAll(page, node => node.type === 'button' && node.props.role === 'switch')
  const labels = switches.map(node => node.props['aria-label'])
  assert.deepEqual(labels, ['Memory', 'Session memory', 'Skills', 'Details'])
  assert.equal(labels.includes('Account'), false)
  assert.equal(switches[0].props['aria-checked'], true)
  assert.equal(switches[1].props['aria-checked'], false)
  assert.equal(switches[2].props['aria-checked'], false)
  assert.equal(switches[3].props['aria-checked'], true)
  // The details module toggles by the feature id its manifest declared.
  switches[3].props.onClick()
  await flush()
  assert.deepEqual(calls, [['toggle', 'anbot:details', false]])
})

test('a module the section did not know about still appears', async () => {
  const { registrations, actions, render, React } = loadSection({
    modules: [{
      id: 'brand-new', folder: 'brand-new', name: 'Brand new', zh: '全新',
      description: 'A module added without touching the section.', zhDescription: '没有改动这一节就加进来的模块。',
      category: 'ui', core: false, switchable: false, switch: null, extraSwitches: [],
    }],
    plugins: [],
  })
  const Entry = registrations[0].component
  const renderPage = () => render(React.createElement(Entry, {
    subject: bundleSubject, actions, useRoster: selector => selector({ bots: [], mainBotIds: [] }),
  }))
  renderPage()
  await flush()
  const text = textOf(renderPage())
  assert.match(text, /Brand new/)
  assert.match(text, /A module added without touching the section/)
})

test('with a host that sends no module list, the section falls back to the switch rows', async () => {
  // The two halves ship together, but a page opened across an update can meet the older host.
  const { registrations, calls, actions, render, React } = loadSection({ plugins: defaultView.plugins })
  const Entry = registrations[0].component
  const renderPage = () => render(React.createElement(Entry, {
    subject: bundleSubject, actions, useRoster: selector => selector({ bots: [], mainBotIds: [] }),
  }))
  renderPage()
  await flush()
  const page = renderPage()
  assert.doesNotMatch(textOf(page), /No features yet/)
  const switches = findAll(page, node => node.type === 'button' && node.props.role === 'switch')
  assert.deepEqual(switches.map(node => node.props['aria-label']), ['Details', 'Skills', 'Memory', 'Session memory'])
  switches[0].props.onClick()
  await flush()
  assert.deepEqual(calls, [['toggle', 'anbot:details', false]])
})

test('a module marked built in shows the mark and no switch, even when it declares one', async () => {
  const { registrations, calls, actions, render, React } = loadSection({
    modules: [{
      id: 'lead', folder: 'lead', name: 'Main Bot works directly', zh: '主 Bot 直接动手',
      description: 'Optional, and off by default.', zhDescription: '可选，默认关。',
      category: 'orchestration', core: true, switchable: true, switch: 'anbot:lead-executes', extraSwitches: [],
    }],
    plugins: [{ id: 'anbot:lead-executes', kind: 'provider', name: 'Main Bot works directly', description: 'Optional.', enabled: false }],
  })
  const Entry = registrations[0].component
  const renderPage = () => render(React.createElement(Entry, {
    subject: bundleSubject, actions, useRoster: selector => selector({ bots: [], mainBotIds: [] }),
  }))
  renderPage()
  await flush()
  const page = renderPage()
  assert.match(textOf(page), /Main Bot works directly/)
  assert.match(textOf(page), /Built in/)
  assert.deepEqual(findAll(page, node => node.type === 'button' && node.props.role === 'switch'), [])
  assert.deepEqual(calls, [])
})

test('the Anbot page keeps the Bot team and the ways into its pages', async () => {
  const { registrations, calls, actions, render, React } = loadSection()
  const Entry = registrations[0].component
  const roster = { bots: [{ id: 'chief', name: 'Chief' }, { id: 'writer', name: 'Writer', role: 'Writer' }], mainBotIds: ['chief'] }
  const page = render(React.createElement(Entry, {
    subject: bundleSubject, actions, useRoster: selector => selector(roster),
  }))
  const text = textOf(page)
  assert.match(text, /Bot team/)
  assert.match(text, /Chief/)
  assert.match(text, /Writer/)
  assert.match(text, /Main Bot/)
  assert.match(text, /Workflows/)
  assert.match(text, /Scheduled tasks/)
  const row = find(page, node => node.type === 'button' && /Writer/.test(textOf(node)))
  assert.ok(row)
  row.props.onClick()
  const workbench = find(page, node => node.type === 'button' && /Workflows/.test(textOf(node)))
  workbench.props.onClick()
  const automation = find(page, node => node.type === 'button' && /Scheduled tasks/.test(textOf(node)))
  automation.props.onClick()
  assert.deepEqual(calls, [['bot', 'writer'], ['panel', 'workbench'], ['automation']])
})
