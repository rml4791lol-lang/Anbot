// What the left column's rows open: the lead's row opens the lead's conversation,
// a professional Bot's row opens its conversation, and that conversation is read,
// not written to (no message input).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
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
const { CONVERSATION_CSS } = await import('../src/client/styles.js')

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
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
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
})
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

// Anbot, one lead, a professional Bot under the lead and one Anbot-direct.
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
    agentOf: {},
    exchangeTurns: {},
    questions: {},
    views: {},
    learning: {},
    prefs: { layout: 'bubble' },
    ready: true,
    revision: 1,
  }
}

const ACTION_NAMES = ['openSession', 'openAgent', 'openAgentSession', 'newAgentSession', 'openMenu', 'clearUnread', 'toggleSidebar', 'setLeftDrawer', 'setPanelYield', 'reportError', 'seatAccount', 'landOn', 'openPalette', 'openBot', 'openLead', 'openSettings', 'openPlugins', 'selectPanel', 'toggleLeftHidden', 'openTeamActivity', 'setSurface', 'signInEntry', 'installUpdate', 'installDshUpdate']

// The sessions of the main view: the one with the main view is the conversation on screen.
const sessionsOf = id => ({ ids: [], byId: id === undefined ? {} : { [id]: { id, retainedBy: { mainView: 1 } } } })

function props(storage, roster = team(), sessions = sessionsOf()) {
  const calls = []
  const actions = Object.fromEntries(ACTION_NAMES.map(name => [name, (...args) => { calls.push([name, ...args]) }]))
  return {
    storage,
    actions,
    calls,
    useSidebarPref: pick => pick('open'),
    usePanelInfo: pick => pick(null),
    useRoster: pick => pick(roster),
    useUi: pick => pick({ unread: {}, leftDrawer: false, details: null, view: 'details', panelYield: false, bootFailed: false }),
    useRegistry: pick => pick({}),
    useSessions: pick => pick(sessions),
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
    render: async next => { await act(async () => { root.render(h(TeamSidebar, next)) }) },
    unmount: async () => {
      await act(async () => { root.unmount() })
      container.remove()
    },
  }
}

const rowOf = id => document.querySelector('.bt-list [data-bot-id="' + id + '"]')
const tileOf = id => document.querySelector('.bt-tile[data-bot-id="' + id + '"]')
const click = async node => { await act(async () => { node.click() }) }
const opened = (calls, name) => calls.filter(call => call[0] === name).map(call => call[1])

test("the lead's row opens the lead's conversation, not the lead's page", async () => {
  const given = props(memoryStorage())
  const view = await mount(given)
  await click(rowOf('chef'))
  assert.deepEqual(opened(given.calls, 'openSession'), ['chef'])
  assert.deepEqual(opened(given.calls, 'openLead'), [], 'the page is reached from the row\'s menu, not by the pick')
  await view.unmount()
})

test("a professional Bot's row opens its conversation, not its card", async () => {
  const given = props(memoryStorage())
  const view = await mount(given)
  await click(rowOf('painter'))
  assert.deepEqual(opened(given.calls, 'openSession'), ['painter'])
  assert.deepEqual(opened(given.calls, 'openBot'), [], 'the card is not opened by the pick')
  await view.unmount()
})

test("the Anbot-direct professional Bot's row opens its conversation too", async () => {
  const given = props(memoryStorage())
  const view = await mount(given)
  await click(rowOf('writer'))
  assert.deepEqual(opened(given.calls, 'openSession'), ['writer'])
  assert.deepEqual(opened(given.calls, 'openBot'), [])
  await view.unmount()
})

test("the top Anbot card opens Anbot's conversation", async () => {
  const given = props(memoryStorage())
  const view = await mount(given)
  await click(tileOf('anbot'))
  assert.deepEqual(opened(given.calls, 'openSession'), ['anbot'])
  await view.unmount()
})

test("a professional Bot's conversation is read, not written to", async () => {
  const given = props(memoryStorage(), team(), sessionsOf('painter'))
  const view = await mount(given)
  assert.equal(document.documentElement.dataset.btNoComposer, '1', 'the message input is not drawn there')
  await view.unmount()
})

test("the lead's conversation keeps its message input", async () => {
  const given = props(memoryStorage(), team(), sessionsOf('chef'))
  const view = await mount(given)
  assert.equal(document.documentElement.dataset.btNoComposer, undefined)
  await view.unmount()
})

test("a group chat and a DSH Agent's conversation keep their message input", async () => {
  const room = props(memoryStorage(), team(), sessionsOf('room-1'))
  const roomView = await mount(room)
  assert.equal(document.documentElement.dataset.btNoComposer, undefined, 'a group chat is not a professional Bot\'s')
  await roomView.unmount()
  const agent = props(memoryStorage(), team(), sessionsOf('dsh-agent-session'))
  const agentView = await mount(agent)
  assert.equal(document.documentElement.dataset.btNoComposer, undefined, 'a DSH Agent\'s is not a professional Bot\'s')
  await agentView.unmount()
})

test('the message input follows the conversation that is open', async () => {
  const roster = team()
  const storage = memoryStorage()
  const view = await mount(props(storage, roster, sessionsOf('painter')))
  assert.equal(document.documentElement.dataset.btNoComposer, '1')

  await view.render(props(storage, roster, sessionsOf('chef')))
  assert.equal(document.documentElement.dataset.btNoComposer, undefined, 'the lead\'s conversation has its input back')

  await view.render(props(storage, roster, sessionsOf('painter')))
  assert.equal(document.documentElement.dataset.btNoComposer, '1', 'the professional Bot\'s conversation takes it away again')

  await view.unmount()
  assert.equal(document.documentElement.dataset.btNoComposer, undefined, 'the mark goes with the column')
})

test('a Bot in mainBotIds is never read-only, and a professional Bot is', async () => {
  const roster = team()
  const storage = memoryStorage()
  for (const [id, readOnly] of [['anbot', false], ['chef', false], ['painter', true], ['writer', true]]) {
    const view = await mount(props(storage, roster, sessionsOf(id)))
    assert.equal(document.documentElement.dataset.btNoComposer === '1', readOnly, `${id} read-only: ${readOnly}`)
    await view.unmount()
  }
})

// The input card goes, and only the input card: the docks above it (a question, a
// secret request, the queue) are the way a professional Bot still reaches the user.
test('the message input goes, the docks stay', () => {
  const style = document.createElement('style')
  style.textContent = CONVERSATION_CSS
  document.head.append(style)
  const conversation = document.createElement('div')
  conversation.setAttribute('data-slot', 'main.conversation')
  conversation.innerHTML = [
    '<div data-composer-seat>',
    '<div data-slot="conversation.input.dock"><div data-queue-dock>queue</div></div>',
    '<div data-composer-overlay><div class="bt-question">a question</div></div>',
    '<div data-composer-card>Message</div>',
    '</div>',
  ].join('')
  document.body.append(conversation)
  document.documentElement.dataset.btNoComposer = '1'
  const shown = selector => dom.window.getComputedStyle(document.querySelector(selector)).display !== 'none'
  assert.equal(shown('[data-composer-card]'), false, 'the message input is not drawn')
  assert.equal(shown('[data-composer-seat]'), true, 'the seat stays')
  assert.equal(shown('[data-queue-dock]'), true, 'the queue dock stays')
  assert.equal(shown('[data-composer-overlay]'), true, 'a question card stays')
  conversation.remove()
  style.remove()
  delete document.documentElement.dataset.btNoComposer
})
