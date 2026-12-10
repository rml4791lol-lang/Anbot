// The finished work orders in a Bot's details drawer: the Tasks tab lists them,
// and a row opens the detail with the ask and the result.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
// The DSH interface primitives are not in the test harness; the views that draw
// with them are tested against a stub that paints nothing.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
      return { url: pathToFileURL(join(PLUGIN, 'test', 'stub-client-ui-primitives.mjs')).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})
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

const writer = { id: 'b', name: 'Writer', role: 'Write', sessionId: 'b', instructions: '', createdAt: 2 }
const roster = {
  mainBotId: 'a',
  mainBotIds: ['a'],
  byId: { b: writer },
  roomsById: {},
  exchangeTurns: {},
  readOnly: false,
  permissions: { options: [], defaultPreset: 'workspace-write' },
  memory: false,
  models: [],
  prefs: {},
}

const order = {
  id: 'w1',
  ref: 'W1',
  role: 'received',
  from: { id: 'a', name: 'Chief' },
  to: { id: 'b', name: 'Writer' },
  status: 'closed',
  at: Date.now() - 3_600_000,
  report: { state: 'ready', at: Date.now() - 3_600_000, verified: true },
  title: 'Draft the release note',
  taskId: 'k1',
  taskTitle: 'Draft the note',
  sessionId: 's1',
}

const detail = {
  ...order,
  ask: 'Draft the release note for 0.2.0.',
  askWhole: true,
  result: 'The note is written and checked.',
  resultWhole: true,
}

function drawerFor(orders, details = {}, opened = []) {
  const actions = {
    workOrders: async () => orders,
    workOrder: async (botId, id) => details[id],
    openTask: (...args) => { opened.push(args) },
    closeOverlay: () => {},
    updateBot: async () => true,
    runStats: async () => null,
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
  return { props: { sessionId: 'b', startRenaming: false, startTab: undefined, hasStrip: false, roster, actions, ...hooks }, opened }
}

test('a finished work order is listed in the drawer and opens its detail', async t => {
  const { props, opened } = drawerFor([order], { w1: detail })
  const view = await mount(h(DetailsDrawer, props))
  t.after(() => view.unmount())
  // The Tasks tab is there for the work orders alone.
  await view.waitFor(() => view.$$('.bt-tab').some(tab => textOf(tab) === 'Tasks'))
  const tasksTab = view.$$('.bt-tab').find(tab => textOf(tab) === 'Tasks')
  await view.click(tasksTab)
  await view.waitFor(() => view.$('.bt-tlist-row') !== null)
  const rows = view.$$('.bt-tlist-row')
  assert.equal(rows.length, 1)
  assert.match(textOf(view.$('.bt-tlist-title')), /Draft the release note/)
  assert.match(textOf(view.$('.bt-tlist-sub')), /Chief/)

  await view.click(rows[0])
  await view.waitFor(() => view.$('.bt-worder') !== null)
  const texts = view.$$('.bt-worder-text').map(textOf)
  assert.ok(texts.some(line => line.includes('Draft the release note for 0.2.0.')), 'the request is shown')
  assert.ok(texts.some(line => line.includes('The note is written and checked.')), 'the result is shown')
  // A text the host kept whole carries no note about being cut.
  assert.equal(view.$$('.bt-worder-cut').length, 0)

  // The steps of a work order that ran in a background task are in that task's reader.
  const taskButton = view.$$('button').find(button => textOf(button) === 'Open the task log')
  assert.ok(taskButton !== undefined)
  await view.click(taskButton)
  assert.deepEqual(opened, [['b', 'b', 'k1']])
})

test('a work order whose text the host could not read back whole says so', async t => {
  const cut = { ...detail, askWhole: false, resultWhole: false }
  const { props } = drawerFor([order], { w1: cut })
  const view = await mount(h(DetailsDrawer, props))
  t.after(() => view.unmount())
  await view.waitFor(() => view.$$('.bt-tab').some(tab => textOf(tab) === 'Tasks'))
  await view.click(view.$$('.bt-tab').find(tab => textOf(tab) === 'Tasks'))
  await view.waitFor(() => view.$('.bt-tlist-row') !== null)
  await view.click(view.$('.bt-tlist-row'))
  await view.waitFor(() => view.$('.bt-worder') !== null)
  const cuts = view.$$('.bt-worder-cut').map(textOf)
  assert.equal(cuts.length, 2)
  assert.ok(cuts.some(line => line.includes('request')), 'the request says it is cut')
  assert.ok(cuts.some(line => line.includes('result')), 'the result says it is cut')
})

test('a Bot with no background task and no finished work order shows no Tasks tab', async t => {
  const { props } = drawerFor([])
  const view = await mount(h(DetailsDrawer, props))
  t.after(() => view.unmount())
  await view.waitFor(() => true)
  await view.flush()
  assert.equal(view.$$('.bt-tlist-row').length, 0)
  assert.equal(view.$('.bt-tlist-group'), null)
  assert.equal(view.$$('.bt-tab').some(tab => textOf(tab) === 'Tasks'), false)
})
