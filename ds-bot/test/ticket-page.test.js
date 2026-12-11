// The block the task page draws for a ticket: its six-state report and the evidence
// rows its attempt left (ADR-018). The host's `taskPage` carries both; a task with no
// ticket draws nothing.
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
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { TicketReport } = await import('../src/features/tasks/client/ticket-report.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const view = {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  return view
}
const textOf = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()

test('the task page block shows the ticket’s six state, its text and its evidence rows', async () => {
  const now = Date.now()
  const report = { state: 'ready', at: now - 60_000, summary: 'The note is drafted.', evidenceIds: ['e1', 'e2'], verified: true }
  const evidence = [
    { id: 'e2', at: now - 2 * 3_600_000, summary: 'green', source: 'tool-result' },
    { id: 'e1', at: now - 3 * 3_600_000, summary: 'diff saved', source: 'tool-result' },
  ]
  const view = await mount(h(TicketReport, { report, evidence }))
  assert.equal(textOf(view.$('.bt-btask-status')), 'Ready')
  assert.equal(view.$('.bt-btask-status').getAttribute('data-status'), 'ready')
  assert.equal(view.$('.bt-task-dot').getAttribute('data-status'), 'ready')
  assert.equal(textOf(view.$('.bt-tread-ticket-text')), 'The note is drafted.')
  assert.equal(view.$('.bt-tread-ticket-head svg') !== null, true, 'a verified ticket carries its check')
  assert.equal(textOf(view.$('.bt-tread-evidence-head')), 'Evidence log2')
  const rows = view.$$('.bt-tread-evidence li')
  assert.equal(rows.length, 2)
  assert.match(textOf(rows[0]), /green/)
  assert.match(textOf(rows[1]), /diff saved/)
  assert.match(textOf(rows[0]), /2 h/)
  await view.unmount()
})

test('a task with no ticket draws no block', async () => {
  const view = await mount(h(TicketReport, {}))
  assert.equal(view.container.innerHTML, '')
  await view.unmount()
})

test('a blocked ticket says why, and a dropped one names its state', async () => {
  const now = Date.now()
  const blocked = await mount(h(TicketReport, { report: { state: 'blocked', at: now, reason: 'Acceptance was not met after 2 reworks.' }, evidence: [] }))
  assert.equal(textOf(blocked.$('.bt-btask-status')), 'Blocked')
  assert.equal(textOf(blocked.$('.bt-tread-ticket-text')), 'Acceptance was not met after 2 reworks.')
  assert.equal(blocked.$('.bt-tread-evidence'), null)
  await blocked.unmount()
  const dropped = await mount(h(TicketReport, { report: { state: 'dropped', at: now, reason: 'The user gave up waiting for this work.', by: 'user' }, evidence: [] }))
  assert.equal(textOf(dropped.$('.bt-btask-status')), 'Dropped')
  await dropped.unmount()
})
