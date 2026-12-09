// The memory library page (#158): the whole team's memory in one place, the check #42
// asks for, and the three actions that already exist on the memory panel.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

const { outputFiles } = await build({
  stdin: {
    contents: [
      "export { MemoryLibraryView, MemoryLibraryPanel, MEMORY_LIBRARY_CSS } from './src/features/memory/client/memory-library.js'",
      "export { WorkbenchView } from './src/features/workbench/client/workbench.js'",
    ].join('\n'),
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {}, useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] }, useMemo: make => make(), useRef: value => ({ current: value }),
}
const fakeWindow = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} }
const fakeDocument = { body: {}, documentElement: { hasAttribute: () => false }, addEventListener() {}, removeEventListener() {}, querySelector: () => null }
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window: fakeWindow, document: fakeDocument,
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { MemoryLibraryView, MEMORY_LIBRARY_CSS, WorkbenchView } = module.exports

const walk = (node, match, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => walk(child, match, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  walk(node.props?.children, match, out)
  return out
}
const classes = node => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}
const nodeText = node => textOf(node).replace(/\s+/g, ' ').trim()

const entry = (scope, topic, id, text, extra = {}) => ({
  scope, topic, id, text, added: '2026-12-01', by: 'Chief', pinned: false, until: null, expired: false, ...extra,
})
const now = Date.now()
const library = {
  limits: { bot: 8000, group: 12000, team: 4000, topic: 16000, topics: 40 },
  autoRecall: true,
  total: 5,
  team: {
    via: 'm1',
    entries: [entry('team', 'shared', 't1', 'Weekly report on Friday', { by: 'user' }), entry('team', null, 't2', 'Answer with the conclusion first', { pinned: true })],
    size: 34, limit: 4000,
  },
  owners: [
    {
      kind: 'bot', id: 'm1', name: 'Chief', main: true, private: false, cap: 1984,
      entries: [
        entry('own', null, 'a1', 'Prefers short answers'),
        entry('own', null, 'a2', 'A trip to Tokyo'),
        entry('own', 'deploy', 'a3', 'Deploys go through the Release pipeline'),
      ],
      size: 40, limit: 8000,
      frozen: {
        at: now - 60 * 60_000, sessions: 1,
        layers: { own: { shown: ['a1'], left: 1, tokens: 30 }, team: { shown: ['t1'], left: 0, tokens: 10 } },
      },
      recall: { at: now - 5 * 60_000, hits: [{ id: 'a1', text: 'Prefers short answers', scope: 'own', topic: null }] },
    },
    {
      kind: 'bot', id: 'b2', name: 'Writer', main: false, private: false, cap: null,
      entries: [], size: 0, limit: 8000, frozen: null, recall: null,
    },
    {
      kind: 'room', id: 'r1', name: 'Launch', members: ['m1', 'b2'], admin: 'm1',
      entries: [entry('group', 'launch', 'g1', 'Keep launch updates to one page')],
      size: 0, limit: 12000,
      frozen: { at: now - 20 * 60_000, sessions: 1, layers: { group: { shown: ['g1'], left: 0, tokens: 8 } } },
      recall: null,
    },
  ],
}
const roster = {
  ready: true,
  byId: {
    m1: { id: 'm1', name: 'Chief', role: 'Chief of Staff', color: 'deepseek' },
    b2: { id: 'b2', name: 'Writer', role: 'Writer', color: 'tangerine' },
  },
  roomsById: { r1: { id: 'r1', name: 'Launch', members: ['m1', 'b2'] } },
}
const calls = []
const view = (overrides = {}) => MemoryLibraryView({
  library, roster, selected: 'm1', changes: [], query: '', folded: false, open: [], all: false,
  confirm: new Set(), busy: new Set(),
  onBack: () => calls.push(['back']),
  onSelect: id => calls.push(['select', id]),
  onSearch: text => calls.push(['search', text]),
  onFold: () => calls.push(['fold']),
  onToggleTopic: id => calls.push(['topic', id]),
  onAllChanges: () => calls.push(['all']),
  onPin: entry => calls.push(['pin', entry.id]),
  onForget: entry => calls.push(['forget', entry.id]),
  onUndo: row => calls.push(['undo', row.id]),
  onClearSearch: () => calls.push(['clear']),
  ...overrides,
})

test('the page shows every Bot and group chat with what froze, what was recalled and what it takes', () => {
  calls.length = 0
  const tree = view()
  const header = nodeText(walk(tree, node => classes(node).includes('bt-ml-head'))[0])
  assert.match(header, /Memory library/)
  assert.match(header, /5 entries · 2 Bots · 1 group chat/)
  const rows = walk(tree, node => classes(node).includes('bt-ml-row')).map(nodeText)
  assert.equal(rows.length, 3)
  // A Bot: own and team shown of the prompt's own entries, one left out by the cap.
  assert.match(rows[0], /Chief/)
  assert.match(rows[0], /own 1\/2 · team 1\/1/)
  assert.match(rows[0], /1 left out by the window cap/)
  assert.match(rows[0], /1 recalled/)
  assert.match(rows[0], /40 of 8,000 characters/)
  // A Bot that has not spoken yet: neither frozen nor recalled.
  assert.match(rows[1], /Not in a conversation yet/)
  assert.match(rows[1], /Nothing recalled yet/)
  // A group chat: the group layer and how many members froze it.
  assert.match(rows[2], /group 1\/1/)
  assert.match(rows[2], /1 of 2 members froze it/)
  // The table names its three columns once.
  const table = nodeText(walk(tree, node => classes(node).includes('bt-ml-th'))[0])
  assert.match(table, /Frozen in the prompt/)
  assert.match(table, /Last recall/)
  assert.match(table, /Space/)
})

test('the detail shows the layers, the prompt flags and how much a layer takes of its cap', () => {
  const tree = view()
  const detail = nodeText(walk(tree, node => classes(node).includes('bt-ml-detail'))[0])
  assert.match(detail, /Chief's memory/)
  assert.match(detail, /1 of 2 are in the prompt/)
  assert.match(detail, /1 left out by the window cap/)
  assert.match(detail, /About 30 of 1,984 tokens, the 2% of the window a layer may take/)
  assert.match(detail, /Team memory/)
  // The topic is folded until the person opens it.
  const topic = walk(tree, node => classes(node).includes('bt-ml-topic-head'))[0]
  assert.equal(topic.props['aria-expanded'], 'false')
  assert.doesNotMatch(detail, /Deploys go through the Release pipeline/)
  topic.props.onClick()
  assert.deepEqual(calls.at(-1), ['topic', 'own:deploy'])
  const opened = nodeText(walk(view({ open: ['own:deploy'] }), node => classes(node).includes('bt-ml-detail'))[0])
  assert.match(opened, /Deploys go through the Release pipeline/)
})

test('a team entry says in how many prompts it is, and an entry saved after the freeze says so', () => {
  const past = {
    ...library,
    team: { ...library.team, entries: [entry('team', null, 't9', 'Team rule every Bot reads')] },
    owners: [{ ...library.owners[0], frozen: { ...library.owners[0].frozen, layers: { own: { shown: ['a1', 'a2', 'a3'], left: 0, tokens: 40 }, team: { shown: [], left: 0, tokens: 0 } } } }],
  }
  const teamTree = view({ library: past, selected: 'team' })
  const teamDetail = nodeText(walk(teamTree, node => classes(node).includes('bt-ml-detail'))[0])
  assert.match(teamDetail, /Team memory/)
  assert.match(teamDetail, /In no prompt yet/)
  const ownerTree = view({ library: past })
  const ownDetail = nodeText(walk(ownerTree, node => classes(node).includes('bt-ml-detail'))[0])
  assert.match(ownDetail, /All 3 are in the prompt/)
  const flags = walk(ownerTree, node => classes(node).includes('bt-ml-flag')).map(nodeText)
  assert.deepEqual(flags, ['Saved after the freeze'])
})

test('the empty team says there is no memory yet', () => {
  const empty = { limits: library.limits, autoRecall: true, total: 0, team: null, owners: [] }
  const tree = view({ library: empty, selected: null })
  const text = nodeText(walk(tree, node => classes(node).includes('bt-ml-center'))[0])
  assert.match(text, /No memory yet/)
  assert.match(text, /Bots save lasting preferences/)
})

test('a search filters the detail, steps the check back, and offers to clear it', () => {
  calls.length = 0
  const tree = view({ query: 'deploy' })
  const check = walk(tree, node => classes(node).includes('bt-ml-sec'))[0]
  assert.equal(check.props['data-away'], '')
  assert.equal(check.props['data-folded'], '')
  const detail = nodeText(walk(tree, node => classes(node).includes('bt-ml-detail'))[0])
  assert.match(detail, /Deploys go through the Release pipeline/)
  assert.doesNotMatch(detail, /Prefers short answers/)
  // A Bot with no match is dimmed in the rail.
  const rail = walk(tree, node => node.props?.['data-owner'] === 'b2' && classes(node).includes('bt-ml-owner'))[0]
  assert.equal(rail.props['data-dim'], '')
  const input = walk(tree, node => node.type === 'input')[0]
  input.props.onChange({ target: { value: 'launch' } })
  assert.deepEqual(calls.at(-1), ['search', 'launch'])
})

test('searching with nothing in the selected owner shows no matching entries and clears', () => {
  calls.length = 0
  const tree = view({ selected: 'b2', query: 'nothing-like-this' })
  const text = nodeText(walk(tree, node => classes(node).includes('bt-ml-detail'))[0])
  assert.match(text, /No matching entries/)
  const clear = walk(tree, node => node.type === 'button' && nodeText(node) === 'Clear search')[0]
  clear.props.onClick()
  assert.deepEqual(calls.at(-1), ['clear'])
})

test('a row selects its owner: a check row scrolls, a rail owner does too', () => {
  calls.length = 0
  const tree = view({ selected: 'r1' })
  const row = walk(tree, node => classes(node).includes('bt-ml-row') && node.props['data-owner'] === 'm1')[0]
  row.props.onClick()
  assert.deepEqual(calls.at(-1), ['select', 'm1'])
  const rail = walk(tree, node => classes(node).includes('bt-ml-owner') && node.props['data-owner'] === 'b2')[0]
  rail.props.onClick()
  assert.deepEqual(calls.at(-1), ['select', 'b2'])
})

test('the three actions go out from the page, with a second press to confirm forget and undo', () => {
  calls.length = 0
  const tree = view({ changes: [] })
  const pin = walk(tree, node => classes(node).includes('bt-mem-pin') && node.props['data-key'] === 'own::a1')[0]
  pin.props.onClick()
  assert.deepEqual(calls.at(-1), ['pin', 'a1'])
  const remove = walk(tree, node => classes(node).includes('bt-mem-remove') && node.props['data-key'] === 'own::a1' && node.props['aria-label'] === 'Remove from memory')[0]
  remove.props.onClick()
  assert.deepEqual(calls.at(-1), ['forget', 'a1'])
  const confirming = view({ confirm: new Set(['own::a1']) })
  const again = walk(confirming, node => classes(node).includes('bt-mem-remove') && node.props['data-key'] === 'own::a1' && node.props['data-confirm'] === '')[0]
  assert.equal(nodeText(again), 'Remove')
  again.props.onClick()
  assert.deepEqual(calls.at(-1), ['forget', 'a1'])
})

test('recent changes list newest first, show five, offer the rest, and undo one', () => {
  calls.length = 0
  const rows = [0, 1, 2, 3, 4, 5].map(index => ({
    id: `h${index}`, time: new Date(now - index * 60_000).toISOString(), op: index === 0 ? 'remove' : 'add',
    scope: 'own', text: `Change ${index}`, by: 'user', restored: false,
  }))
  const tree = view({ changes: rows })
  const changes = walk(tree, node => classes(node).includes('bt-ml-sep'))
    .map(nodeText)
    .find(text => text.includes('Recent changes'))
  assert.ok(changes, 'the recent changes section is on the page')
  assert.match(changes, /Recent changes/)
  assert.match(changes, /Removed: Change 0/)
  assert.match(changes, /Show all 6 changes/)
  const more = walk(tree, node => classes(node).includes('bt-ml-more'))[0]
  more.props.onClick()
  assert.deepEqual(calls.at(-1), ['all'])
  const undo = walk(tree, node => classes(node).includes('bt-mem-remove') && node.props['aria-label'] === 'Undo this change')[0]
  undo.props.onClick()
  assert.deepEqual(calls.at(-1), ['undo', 'h0'])
  const restored = view({ changes: [{ ...rows[1], restored: true }] })
  assert.match(nodeText(walk(restored, node => classes(node).includes('bt-mem-undone'))[0]), /Undone/)
})

test('recall off says turned off instead of showing an empty list', () => {
  const off = view({ library: { ...library, autoRecall: false } })
  const rows = walk(off, node => classes(node).includes('bt-ml-row')).map(nodeText)
  assert.match(rows[0], /Turned off/)
  assert.match(rows[1], /Turned off/)
})

test('the workbench card has the memory library mini, its count, and opens the page', () => {
  calls.length = 0
  const modules = [{ id: 'memory', plugin: 'builtin:memory', on: true, bots: [], line: { kind: 'memory', entries: 5 } }]
  const wall = WorkbenchView({ modules, onOpen: module => calls.push(['open', module.id]), onToggle() {} })
  const card = walk(wall, node => node.type?.name === 'ModuleCard').map(node => node.type(node.props))[0]
  assert.match(nodeText(card), /Memory library/)
  assert.match(nodeText(card), /What the team remembers/)
  assert.match(nodeText(card), /5 entries/)
  assert.match(nodeText(card), /All Bots and group chats/)
  const opener = walk(card, node => classes(node).includes('bt-wb-open'))[0]
  assert.equal(opener.type, 'button')
  opener.props.onClick()
  assert.deepEqual(calls.at(-1), ['open', 'memory'])
})

test('the loading state carries its own label for assistive readers', () => {
  const tree = view({ library: null })
  const skeleton = walk(tree, node => classes(node).includes('bt-mem-skel'))[0]
  assert.equal(skeleton.props['aria-label'], 'Loading…')
  assert.equal(skeleton.props['aria-busy'], 'true')
  // The page reads its own container, not the window: the check stacks where it is narrow.
  assert.match(MEMORY_LIBRARY_CSS, /@container bt-ml \(max-width:860px\)/)
})

test('the panel loads the library, acts through the memory endpoints, and recovers from a failed read', async () => {
  const React = createRequire(import.meta.url)('react')
  const ReactDOM = createRequire(import.meta.url)('react-dom')
  const { createRoot } = createRequire(import.meta.url)('react-dom/client')
  const { JSDOM } = createRequire(join(PLUGIN, 'dev/harness/package.json'))('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>')
  const globals = {
    window: dom.window, document: dom.window.document,
    Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: id => clearTimeout(id),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout, clearTimeout,
  }
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]))
  Object.assign(globalThis, globals)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const panelModule = { exports: {} }
  try {
    runInNewContext(outputFiles[0].text, {
      module: panelModule, exports: panelModule.exports, ...globals,
      require: name => (name === 'react' ? React : name === 'react-dom/client' ? { createRoot } : ReactDOM),
    })
    const { MemoryLibraryPanel: Panel } = panelModule.exports
    const roster = { ready: true }
    const useRoster = pick => pick(roster)
    const rows = [{
      id: 'h1', time: new Date(now - 60_000).toISOString(), op: 'remove', scope: 'own',
      text: 'A trip to Tokyo', by: 'user', restored: false,
    }]
    const acts = []
    let failFirst = true
    const actions = {
      memoryLibrary: async () => {
        if (failFirst) { failFirst = false; throw new Error('no memory') }
        return library
      },
      memoryHistory: async () => ({ rows, more: null }),
      memoryPin: async (id, entry, pin) => { acts.push(['pin', id, entry.id, pin]) },
      memoryForget: async (id, entry) => { acts.push(['forget', id, entry.id]) },
      memoryRestore: async (id, rowId) => { acts.push(['restore', id, rowId]) },
      selectPanel: id => acts.push(['panel', id]),
      reportError: error => acts.push(['error', error.message]),
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.append(container)
    const root = createRoot(container)
    await React.act(async () => {
      root.render(React.createElement(Panel, { useRoster, actions }))
      await Promise.resolve()
    })
    // The first read failed: the page says so and offers a retry.
    assert.ok(container.querySelector('.bt-ml-failed'))
    const retry = container.querySelector('.bt-ml-failed button')
    assert.equal(retry.textContent, 'Try again')
    await React.act(async () => { retry.click(); await Promise.resolve(); await Promise.resolve() })
    assert.ok(container.querySelector('.bt-ml'))
    assert.ok(container.querySelectorAll('.bt-ml-row').length > 0)

    // Pin one entry; the endpoint hears the owner and the next state.
    await React.act(async () => { container.querySelector('.bt-mem-pin[data-key="own::a1"]').click(); await Promise.resolve() })
    assert.deepEqual(acts.filter(act => act[0] === 'pin'), [['pin', 'm1', 'a1', true]])

    // Forget is two presses: the first arms the button, the second removes.
    await React.act(async () => { container.querySelector('.bt-mem-remove[data-key="own::a1"][aria-label="Remove from memory"]').click() })
    assert.ok(container.querySelector('.bt-mem-remove[data-key="own::a1"][data-confirm]'))
    await React.act(async () => { container.querySelector('.bt-mem-remove[data-key="own::a1"][data-confirm]').click(); await Promise.resolve() })
    assert.deepEqual(acts.filter(act => act[0] === 'forget'), [['forget', 'm1', 'a1']])

    // The recent change is undone with a second press too.
    const undo = () => container.querySelector('.bt-mem-remove[aria-label="Undo this change"]')
    await React.act(async () => { undo().click() })
    const confirm = container.querySelector('.bt-mem-remove[aria-label="Click again to undo"]')
    assert.ok(confirm)
    await React.act(async () => { confirm.click(); await Promise.resolve() })
    assert.deepEqual(acts.filter(act => act[0] === 'restore'), [['restore', 'm1', 'h1']])

    await React.act(async () => root.unmount())
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    assert.equal(container.children.length, 0)
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})

