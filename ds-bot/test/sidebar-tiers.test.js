import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { build } from 'esbuild'

// jsdom comes from the harness that test/harness-resolve.mjs found, like the dsh packages.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const require_ = createRequire(import.meta.url)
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
const { STORAGE } = await import('../src/client/storage.js')

// The column's own bundle, as the other sidebar tests build it: React and the DSH
// interface primitives stay outside, and the primitives are drawn as nothing here.
const { outputFiles } = await build({
  stdin: {
    contents: "export { TeamSidebar } from './src/features/sidebar/client/sidebar.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const nothing = name => () => h('span', { 'data-primitive': name })
const primitives = {
  FishLogo: nothing('FishLogo'), MarkdownText: nothing('MarkdownText'), writeClipboard: () => {},
  IconAgentPresetOutlineMedium: nothing('IconAgentPresetOutlineMedium'), IconArchiveOutlineMedium: nothing('IconArchiveOutlineMedium'),
  IconPersonalizationOutlineMedium: nothing('IconPersonalizationOutlineMedium'), IconSettingsOutlineMedium: nothing('IconSettingsOutlineMedium'),
  IconUserOutlineMedium: nothing('IconUserOutlineMedium'), IconDownloadOutlineRegular: nothing('IconDownloadOutlineRegular'),
  IconLoadingOutlineRegular: nothing('IconLoadingOutlineRegular'), RiskConfirmation: nothing('RiskConfirmation'),
  Button: nothing('Button'), ConnectionIndicator: nothing('ConnectionIndicator'), Modal: nothing('Modal'), Tooltip: nothing('Tooltip'),
  FileTypeIcon: nothing('FileTypeIcon'), JsonBlock: nothing('JsonBlock'), fileExtension: () => '', fileSizeText: () => '', projectUserText: () => '',
}
// The window the column runs in. Its own storage is `localStorage`, which the column
// reads as `globalThis.localStorage`, because the shell passes no `storage` prop. The
// window starts without a storage, so a test that injects one cannot reach the window's
// by accident; the product-path test below gives it one for the length of that test.
const module = { exports: {} }
const browser = {
  module,
  exports: module.exports,
  require: name => {
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    return require_(name)
  },
  window: dom.window,
  document: dom.window.document,
  addEventListener: dom.window.addEventListener.bind(dom.window),
  removeEventListener: dom.window.removeEventListener.bind(dom.window),
  navigator: dom.window.navigator,
  Element: dom.window.Element,
  Node: dom.window.Node,
  MutationObserver: dom.window.MutationObserver,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  performance,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  CSS: { escape: value => value },
  localStorage: undefined,
}
runInContext(outputFiles[0].text, createContext(browser))
const { TeamSidebar } = module.exports

// A storage that keeps what it is given, like the browser's.
function memoryStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    clear: () => map.clear(),
  }
}

// A storage that cannot be read or written, as in a private window.
const brokenStorage = {
  getItem() { throw new Error('storage is off') },
  setItem() { throw new Error('storage is off') },
  removeItem() { throw new Error('storage is off') },
}

function team() {
  const anbot = { id: 'anbot', name: 'Anbot', sessionId: 'anbot', createdAt: 1 }
  const chef = { id: 'chef', name: 'Chef', sessionId: 'chef', createdAt: 2, grade: 'A' }
  const painter = { id: 'painter', name: 'Painter', sessionId: 'painter', createdAt: 3, managers: ['chef'], grade: 'B' }
  const writer = { id: 'writer', name: 'Writer', sessionId: 'writer', createdAt: 4 }
  const bots = [anbot, chef, painter, writer]
  return {
    mainBotId: 'anbot',
    mainBotIds: ['anbot', 'chef'],
    bots,
    byId: Object.fromEntries(bots.map(bot => [bot.id, bot])),
    rooms: [],
    agents: [],
    roomsById: {},
    agentsById: {},
    exchangeTurns: {},
    questions: {},
    views: {},
    learning: {},
    prefs: { layout: 'bubble' },
    ready: true,
    revision: 1,
  }
}

function props(storage, roster = team()) {
  const noop = () => {}
  return {
    storage,
    actions: Object.fromEntries(['openSession', 'openAgent', 'openAgentSession', 'newAgentSession', 'openMenu', 'clearUnread', 'toggleSidebar', 'setLeftDrawer', 'setPanelYield', 'reportError', 'seatAccount', 'landOn', 'openPalette', 'openBot', 'openLead', 'openSettings', 'openPlugins', 'selectPanel', 'toggleLeftHidden', 'openTeamActivity', 'setSurface', 'signInEntry', 'installUpdate', 'installDshUpdate'].map(name => [name, noop])),
    useSidebarPref: pick => pick('open'),
    usePanelInfo: pick => pick(null),
    useRoster: pick => pick(roster),
    useUi: pick => pick({ unread: {}, leftDrawer: false, details: null, view: 'details', panelYield: false, bootFailed: false }),
    useRegistry: pick => pick({}),
    useSessions: pick => pick({ ids: [], byId: {} }),
    useSessionStatus: pick => pick(new Map()),
    useSessionRetainInfo: () => null,
    useActivity: pick => pick({}),
    useWork: pick => pick({ waiting: {}, rooms: {}, approvals: [] }),
    useComputer: pick => pick({ asks: {} }),
    useUpdate: pick => pick({}),
  }
}

async function mount(given) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(h(TeamSidebar, given)) })
  return {
    container,
    unmount: async () => {
      await act(async () => { root.unmount() })
      container.remove()
    },
  }
}

// The title rows of the wide column, in the order they are drawn.
const titles = () => [...document.querySelectorAll('.bt-tier-label')]
const titleOf = name => titles().find(button => button.textContent.includes(name))
const rowsOf = () => [...document.querySelectorAll('.bt-list [data-bot-id]')].map(row => row.dataset.botId)
const click = async node => { await act(async () => { node.click() }) }

test('a group title row folds its group and opens it again', async () => {
  const view = await mount(props(memoryStorage()))
  const title = titleOf('Pro Bot')
  assert.ok(title, 'the professional group has a title row')
  assert.equal(title.tagName, 'BUTTON')
  assert.equal(title.getAttribute('aria-expanded'), 'true')
  assert.ok(rowsOf().includes('writer'), 'the professional Bot is drawn')

  await click(title)
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false')
  assert.equal(rowsOf().includes('writer'), false, 'the closed group draws no rows')
  // The title row and its count stay.
  assert.ok(titleOf('Pro Bot'))
  assert.ok(titleOf('Pro Bot').textContent.includes('1'))

  await click(titleOf('Pro Bot'))
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'true')
  assert.ok(rowsOf().includes('writer'), 'the group comes back')
  await view.unmount()
})

test('the lead group folds with the professional Bots under it', async () => {
  const view = await mount(props(memoryStorage()))
  assert.ok(rowsOf().includes('chef') && rowsOf().includes('painter'))
  await click(titleOf('Leads'))
  assert.equal(titleOf('Leads').getAttribute('aria-expanded'), 'false')
  assert.deepEqual(rowsOf().filter(id => id === 'chef' || id === 'painter'), [])
  assert.ok(rowsOf().includes('writer'), 'the other groups stay')
  await view.unmount()
})

test('the fold is kept in browser storage and read back after a reload', async () => {
  const storage = memoryStorage()
  const view = await mount(props(storage))
  await click(titleOf('Pro Bot'))
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE.sidebarTiers)), { pro: true })
  await view.unmount()

  // The same storage, a fresh column: the group is still closed.
  const again = await mount(props(storage))
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false')
  assert.equal(rowsOf().includes('writer'), false)
  await again.unmount()
})

test('a group the user never folded stays open', async () => {
  const storage = memoryStorage()
  const view = await mount(props(storage))
  for (const title of titles()) assert.equal(title.getAttribute('aria-expanded'), 'true')
  assert.equal(storage.getItem(STORAGE.sidebarTiers), null, 'nothing is written before a fold')
  await view.unmount()
})

test('storage that cannot be read or written leaves the fold to this window', async () => {
  const view = await mount(props(brokenStorage))
  const title = titleOf('Pro Bot')
  await click(title)
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false')
  assert.equal(rowsOf().includes('writer'), false)
  await click(titleOf('Pro Bot'))
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'true')
  await view.unmount()
})

test('the product passes no storage: the fold goes to the window\'s own storage', async () => {
  // The shell's sidebar slot passes no `storage` prop, so the column takes its default,
  // `globalThis.localStorage`. Every user runs that path, so it is pinned here.
  const store = memoryStorage()
  browser.localStorage = store
  const given = props(undefined)
  delete given.storage
  try {
    const view = await mount(given)
    assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'true')
    await click(titleOf('Pro Bot'))
    assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false')
    assert.deepEqual(JSON.parse(store.getItem(STORAGE.sidebarTiers)), { pro: true }, 'the fold is in the window\'s storage')
    await view.unmount()

    const again = await mount(given)
    assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false', 'a fresh column reads the fold back')
    assert.equal(rowsOf().includes('writer'), false)
    await again.unmount()
  } finally {
    browser.localStorage = undefined
  }
})

test('another window\'s fold reaches this one', async () => {
  const storage = memoryStorage()
  const view = await mount(props(storage))
  await click(titleOf('Pro Bot'))
  await view.unmount()
  const other = await mount(props(storage))
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false')
  // The other window closes a group: this one reads it from the storage event.
  storage.setItem(STORAGE.sidebarTiers, JSON.stringify({ pro: true, leads: true }))
  await act(async () => {
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: STORAGE.sidebarTiers }))
  })
  assert.equal(titleOf('Leads').getAttribute('aria-expanded'), 'false')
  assert.equal(titleOf('Pro Bot').getAttribute('aria-expanded'), 'false')
  await other.unmount()
})
