import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLCanvasElement = dom.window.HTMLCanvasElement
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const frames = []
let cancels = 0
globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length }
globalThis.cancelAnimationFrame = () => { cancels += 1 }
const observers = []
globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; this.disconnects = 0; observers.push(this) } observe() {} unobserve() {} disconnect() { this.disconnects += 1 } }
const fakeContext = {
  globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', font: '', textAlign: '',
  setTransform() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, bezierCurveTo() {}, closePath() {},
  fillText() {}, strokeText() {}, save() {}, restore() {}, clip() {}, drawImage() {},
  createRadialGradient() { return { addColorStop() {} } },
}
dom.window.HTMLCanvasElement.prototype.getContext = function getContext() {
  return this.className === 'bt-depth-canvas' ? fakeContext : null
}
dom.window.HTMLCanvasElement.prototype.getBoundingClientRect = function rect() {
  const width = this.className === 'bt-depth-canvas' ? 600 : 0
  return { left: 0, top: 0, width, height: width ? 400 : 0, right: width, bottom: width ? 400 : 0 }
}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { LeadPage, LEAD_CSS } = await import('../src/features/lead/client/lead-page.js')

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
    pointer: node => act(async () => { node.dispatchEvent(new window.Event('pointerdown', { bubbles: true })) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  view.render = next => act(async () => { root.render(next) })
  view.flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) })
  view.waitFor = async predicate => {
    for (let pass = 0; pass < 40; pass += 1) {
      if (predicate()) return true
      await view.flush()
    }
    return predicate()
  }
  return view
}
const textOf = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()

const chef = { id: 'chef', name: 'Chef', sessionId: 'chef-session', instructions: '', createdAt: 1 }
const painter = { id: 'painter', name: 'Painter', sessionId: 'painter-session', instructions: '', createdAt: 2 }
const roster = {
  mainBotId: 'chef', mainBotIds: ['anbot', 'chef'], bots: [chef, painter],
  byId: { chef, painter }, prefs: {}, ready: true,
}
const hooks = {
  useRoster: selector => selector(roster),
  useRegistry: selector => selector(0),
  useSidebarPref: selector => selector('open'),
  useFrame: selector => selector({ viewport: 1280, sidebarWidth: 280 }),
  useUi: selector => selector({ leftDrawer: false }),
}
const ROUTE = {
  id: 'goal-1', title: 'Book video', status: 'active', createdAt: 1,
  nodes: [
    { id: 's1', label: 'Choose', state: 'done', how: 'Pick three books.', by: ['painter'], reworks: 2, passed: 'Three chosen.', evidence: [
      { id: 'e2', at: 2, state: 'executed', role: 'passed', summary: 'second record' },
      { id: 'e1', at: 1, state: 'reported', role: 'said', summary: 'first record' },
    ] },
    { id: 's2', label: 'Script', state: 'working', how: 'Write the scripts.', by: ['chef'], reworks: 0, passed: '', evidence: [] },
  ],
}
const ANSWER = { routes: [ROUTE], summary: { routes: 1, working: 1, blocked: 0 } }

test('the lead page draws the header counts, the flat map and the table from the host answer', async () => {
  const calls = []
  const actions = { botRoutes: async () => ANSWER, openSession: id => calls.push(id) }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  const count = result => result.reduce((sum, item) => sum + item.nodes.length, 0)
  assert.ok(await view.waitFor(() => textOf(view.$('.bt-lead-sum')) === '1 path · 2 steps · 1 step done'))
  assert.equal(textOf(view.$('.bt-lead-sum')), '1 path · 2 steps · 1 step done')
  assert.equal(count(ANSWER.routes), 2)
  assert.equal(view.$('.bt-lead-legend').children.length, 5)
  assert.equal(view.$$('.bt-lead-seg button').length, 3)
  assert.equal(textOf(view.$('.bt-lead-seg button[data-form="flat"]')), 'Flat')
  assert.equal(view.$('.bt-starmap').getAttribute('aria-label'), 'The star map of Chef')
  assert.equal(view.$$('.bt-node').length, 2)
  assert.ok(view.$('.bt-node.done'))
  assert.ok(view.$('.bt-node.working'))
  assert.equal(view.$$('.bt-steps tbody tr').length, 2)
  assert.equal(textOf(view.$('.bt-steps tbody tr:first-child th[scope="rowgroup"]')), 'Book video')
  assert.equal(textOf(view.$('.bt-steps tbody tr:first-child td.num')), '1')
  assert.equal(textOf(view.$('.bt-steps tbody tr:nth-child(2) td.num')), '—')
  await view.unmount()
})

test('a stage bound to a ticket shows its six-state word and counts its evidence', async () => {
  const ticketRoute = {
    id: 'goal-2', title: 'Release', status: 'active', createdAt: 2,
    nodes: [
      { id: 's1', label: 'Draft', state: 'working', how: 'Draft the note.', by: ['painter'], reworks: 0, passed: '', evidence: [
        { id: 'e-stage', at: 2, state: 'executed', role: 'passed', summary: 'stage record' },
      ] },
    ],
    stages: [
      { id: 's1', title: 'Draft', acceptance: 'Draft the note.', status: 'active', tasks: [
        { id: 't1', botId: 'painter', task: 'Draft it', status: 'working', evidence: [], report: { state: 'ready', at: 5, summary: 'The note is drafted.', evidenceIds: ['e-work'], verified: true } },
      ] },
    ],
  }
  const actions = { botRoutes: async () => ({ routes: [ticketRoute] }), openSession: () => {} }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-starmap') !== null))
  const cells = view.$$('.bt-steps tbody td')
  // Who, status, evidence count: a stage record plus the ticket's own.
  assert.equal(textOf(cells[1]), 'Ready')
  assert.equal(cells[1].querySelector('.bt-dot').className.split(' ').at(-1), 'done')
  assert.equal(textOf(cells[2]), '2')
  await view.click(view.$('.bt-node.working'))
  assert.ok(view.$('.bt-step-side'))
  assert.match(textOf(view.$('.bt-step-side')), /Ready/)
  assert.match(textOf(view.$('.bt-step-side')), /The note is drafted\./)
  await view.unmount()
})

test('a star opens the step card; a click elsewhere closes it; the card lists the evidence newest first', async () => {
  const actions = { botRoutes: async () => ANSWER, openSession: () => {} }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-starmap') !== null))
  await view.click(view.$('.bt-node.done'))
  assert.ok(view.$('.bt-step-side'))
  assert.match(textOf(view.$('.bt-step-side')), /Choose/)
  assert.match(textOf(view.$('.bt-step-side')), /Pick three books\./)
  assert.match(textOf(view.$('.bt-step-side')), /Reworks: 2/)
  assert.match(textOf(view.$('.bt-step-side')), /Passed: Three chosen\./)
  assert.equal(view.$$('.bt-step-side ol li time').length, 2)
  assert.equal(view.$$('.bt-step-side ol li').length, 2)
  assert.equal(textOf(view.$('.bt-step-side ol li:first-child span')), 'second record')
  assert.equal(view.$$('.bt-step-side ol li').map(li => li.dataset.role).join(','), 'passed,said')
  assert.equal(view.$$('.bt-step-side ol li:first-child svg').length, 1)
  assert.equal(textOf(view.$('.bt-step-side ol li:last-child .bt-step-said')), 'Said')
  assert.equal(textOf(view.$('.bt-step-side h4 span')), '1')
  // Clicking the page outside the card closes it.
  await view.pointer(view.$('.bt-lead-head'))
  assert.ok(view.$('.bt-step-side') === null)
  // A table row opens the same card, and the same row again closes it.
  await view.click(view.$('.bt-steps tbody tr:first-child button'))
  assert.ok(view.$('.bt-step-side'))
  await view.click(view.$('.bt-steps tbody tr:first-child button'))
  assert.ok(view.$('.bt-step-side') === null)
  await view.unmount()
})

test('the same routes switch between flat, 3D and the lead’s own session', async () => {
  let offs = 0
  const source = {
    getSnapshot: () => ({ entries: [] }),
    subscribe: () => { let live = true; return () => { if (live) { live = false; offs += 1 } } },
  }
  const actions = {
    botRoutes: async () => ANSWER, openSession: () => {},
    starSessionSource: () => source,
    starSessionEvents: async () => ({ events: [], hasMore: false, cursor: null }),
  }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-starmap') !== null))
  await view.click(view.$('.bt-lead-seg button[data-form="3d"]'))
  await view.click(view.$('.bt-lead-seg button[data-form="session"]'))
  assert.ok(view.$('.bt-sm'))
  assert.equal(textOf(view.$('.bt-sm-title')), 'What it did')
  assert.ok(view.$('.bt-depth-canvas') === null)
  await view.unmount()
  assert.ok(offs >= 1)
})

test('a failed route read shows its own message and a retry, not the loading state', async () => {
  let fail = true
  const actions = { botRoutes: async () => { if (fail) throw new Error('read failed'); return ANSWER }, openSession: () => {} }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-lead-error') !== null))
  assert.match(textOf(view.$('.bt-lead-error')), /Could not read these routes\. Try again\./)
  assert.ok(view.$('.bt-starmap') === null)
  // It is a read that failed, not a lead without routes.
  assert.ok(view.$('.bt-lead-empty') === null)
  fail = false
  await view.click(view.$('.bt-lead-error .bt-soft'))
  assert.ok(await view.waitFor(() => view.$('.bt-lead-error') === null && view.$('.bt-starmap') !== null))
  await view.unmount()
})

test('a roster revision reads the routes again and a vanished step closes its card', async () => {
  const calls = []
  const actions = { botRoutes: async () => { calls.push('read'); return calls.length > 1 ? { routes: [ROUTE], summary: ANSWER.summary } : ANSWER }, openSession: () => {} }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-starmap') !== null))
  await view.click(view.$$('.bt-node')[1])
  assert.ok(view.$('.bt-step-side'))
  const roster2 = { ...roster, revision: 1 }
  actions.botRoutes = async () => { calls.push('read'); return { routes: [{ ...ROUTE, nodes: [ROUTE.nodes[0]] }] } }
  await view.render(h(LeadPage, { leadId: 'chef', actions, ...hooks, useRoster: selector => selector(roster2) }))
  await view.flush()
  assert.equal(calls.length, 2)
  assert.ok(view.$('.bt-step-side') === null)
  // A third revision brings the second step back at the same place: the card stays closed,
  // because the step it was opened for went away.
  actions.botRoutes = async () => { calls.push('read'); return { routes: [JSON.parse(JSON.stringify(ROUTE))] } }
  await view.render(h(LeadPage, { leadId: 'chef', actions, ...hooks, useRoster: selector => selector({ ...roster, revision: 2 }) }))
  await view.flush()
  assert.equal(calls.length, 3)
  assert.equal(view.$$('.bt-node').length, 2)
  assert.ok(view.$('.bt-step-side') === null)
  await view.unmount()
})

test('a lead without routes shows one sentence and the way back to its conversation', async () => {
  const calls = []
  const actions = { botRoutes: async () => ({ routes: [], summary: { routes: 0, working: 0, blocked: 0 } }), openSession: id => calls.push(id) }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-lead-empty') !== null))
  assert.equal(textOf(view.$('.bt-lead-empty p')), 'No routes yet.')
  assert.ok(view.$('.bt-starmap') === null)
  await view.click(view.$('.bt-lead-empty .bt-soft'))
  assert.deepEqual(calls, ['chef'])
  await view.unmount()
})

test('the talk button leaves the page for the lead conversation', async () => {
  const calls = []
  const actions = { botRoutes: async () => ANSWER, openSession: id => calls.push(id) }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-lead-talk') !== null))
  await view.click(view.$('.bt-lead-talk'))
  assert.deepEqual(calls, ['chef'])
  await view.unmount()
})

test('leaving the 3D form stops its animation frame and its observer', async () => {
  const actions = { botRoutes: async () => ANSWER, openSession: () => {} }
  const view = await mount(h(LeadPage, { leadId: 'chef', actions, ...hooks }))
  assert.ok(await view.waitFor(() => view.$('.bt-starmap') !== null))
  await view.click(view.$('.bt-lead-seg button[data-form="3d"]'))
  await view.flush()
  assert.ok(observers.length > 0)
  const before = cancels
  await view.unmount()
  assert.ok(cancels > before)
  assert.ok(observers.some(observer => observer.disconnects > 0))
})

test('the lead page carries no hover or selection ring rule', () => {
  assert.equal(/\.bt-node\.on[ ]*\{/.test(LEAD_CSS), false)
  assert.equal(/\.bt-step-side[ ]*\{[^}]*outline/.test(LEAD_CSS), false)
})
