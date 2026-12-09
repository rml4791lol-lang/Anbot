import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The run card is drawn with the real React and a real DOM, so the clicks it answers are
// the ones the user makes. jsdom comes from the harness that test/harness-resolve.mjs found.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { RunCard, WorkflowAskCard, WorkflowReviewCell, RUN_CSS, budgetOf, cardWidth, fromNode, fmtCount, memberLook, memberNote, readBudget, reasonLabel, resumeNote, runLabel, runNote, runTone, phaseLabel, waitNote } = await import('../src/features/workflow/client/workflow-run.js')

// Mounts one element; `click` is a user's click on a node found inside it, `type` what
// the user leaves in a field.
async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const setValue = (node, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(node, value)
    node.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  return {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    type: (node, value) => act(async () => { setValue(node, value) }),
    render: next => act(async () => { root.render(next) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const texts = (view, selector) => view.$$(selector).map(textOf)

// A run as the host describes it: three declared phases, the first done, the second
// going with six subagents, the third not reached.
const member = (seq, state, phase) => ({ seq, label: `${phase}-${seq}`, childId: `c${seq}`, phase, state, at: 1000 + seq, ...(state === 'completed' ? { endedAt: 1500 + seq, ms: 500 } : {}) })
const running = () => ({
  id: 'r1', botId: 'a', sessionId: 's1', name: 'Competitor issues', status: 'running', description: 'Read 22 repositories',
  phase: { index: 1, total: 3 },
  phases: [
    { title: 'Pick', state: 'done', started: 1, settled: 1, failed: 0, members: [member(1, 'completed', 'Pick')] },
    { title: 'Read', state: 'active', started: 6, settled: 2, failed: 0, members: [member(2, 'completed', 'Read'), member(3, 'running', 'Read'), member(4, 'completed', 'Read'), member(5, 'running', 'Read'), member(6, 'running', 'Read'), member(7, 'running', 'Read')] },
    { title: 'Write', state: 'pending', started: 0, settled: 0, failed: 0, members: [] },
  ],
  agents: { started: 7, settled: 3, failed: 0 }, ms: 12_000, tokens: 9_400_000, log: [], artifacts: [],
})
const bot = { id: 'a', name: 'Chief', sessionId: 's1', avatar: { shape: 'anbot' } }

test('counts, states and reasons are worded from what is known', () => {
  assert.deepEqual([1200, 44_900_000, 1_200_000_000, 51, 100_000].map(fmtCount), ['1.2k', '44.9M', '1.2B', '51', '100k'])
  assert.equal(runLabel({ status: 'running', phase: { index: 2, total: 3 } }), 'Workflow running 3/3')
  assert.equal(runLabel({ status: 'running', phase: null }), 'Workflow running')
  assert.equal(runLabel({ status: 'completed' }), 'Workflow completed')
  assert.equal(runLabel({ status: 'failed' }), 'Workflow needs a look')
  assert.equal(runLabel({ status: 'interrupted' }), 'Workflow interrupted')
  assert.equal(runLabel({ status: 'cancelled' }), 'Workflow stopped')
  assert.deepEqual(['running', 'completed', 'failed', 'interrupted'].map(status => runTone({ status })), ['green', 'green', 'red', ''])
  // A run held at its budget is waiting for the user, and its dot wears the one color that says so.
  assert.equal(runTone({ status: 'running', asking: { used: 50_200, limit: 50_000 } }), 'star')
  assert.equal(runLabel({ status: 'running', phase: { index: 1, total: 3 }, asking: { used: 50_200, limit: 50_000 } }), 'Workflow waiting for you')
  assert.deepEqual(['pending', 'active', 'done', 'failed', 'interrupted'].map(phaseLabel), ['Not started', 'In progress', 'Done', 'Failed', 'Interrupted'])
  assert.equal(reasonLabel({ status: 'interrupted', reason: 'restarted' }), 'Anbot restarted while it ran')
  assert.equal(reasonLabel({ status: 'interrupted', reason: 'part-moved' }), 'The conversation moved on to a new part while it ran')
  assert.equal(reasonLabel({ status: 'cancelled' }), 'Stopped by the user')
  assert.equal(reasonLabel({ status: 'cancelled', reason: 'budget' }), 'Stopped at the budget')
  assert.equal(reasonLabel({ status: 'failed' }), '')
  assert.deepEqual([{ state: 'completed', ms: 65_000 }, { state: 'running' }, { state: 'failed' }, { state: 'interrupted' }].map(memberNote), ['1m 5s', 'Now', 'Failed', 'Interrupted'])
})

test("a subagent's mark comes from its label and is never the Bot's own character", () => {
  const alone = memberLook('Read-3')
  assert.deepEqual(memberLook('Read-3', bot), alone)
  assert.notEqual(alone.shape, 'anbot')
  // Whatever character the Bot wears, a subagent that would have worn it gets the next one.
  const parent = { avatar: { shape: alone.shape } }
  const beside = memberLook('Read-3', parent)
  assert.notEqual(beside.shape, alone.shape)
  assert.equal(beside.color, alone.color)
  assert.deepEqual(memberLook('', undefined), memberLook('subagent', undefined))
})

test("DSH's own fold of a run reads as the same shape the host gives", () => {
  const node = { name: 'Survey', status: 'running', phases: [
    { key: 'a', phase: 'Pick', members: [{ seq: 1, label: 'picker', childId: 'c1', status: 'completed' }] },
    { key: 'b', phase: 'Read', members: [{ seq: 2, label: 'reader', childId: 'c2', status: 'running' }] },
  ] }
  const run = fromNode(node)
  assert.deepEqual(run.phases.map(phase => [phase.title, phase.state]), [['Pick', 'done'], ['Read', 'active']])
  assert.deepEqual(run.phase, { index: 1, total: 2 })
  assert.equal(run.agents.started, 2)
  // Interrupted: the phase it was in is the one that broke off, and none is current.
  const broke = fromNode({ ...node, status: 'interrupted' })
  assert.deepEqual(broke.phases.map(phase => phase.state), ['done', 'interrupted'])
  assert.equal(broke.phase, null)
  // Members that name no phase sit in one column under the run's own name.
  const bare = fromNode({ name: 'Bare', status: 'completed', phases: [{ key: 'missing', phase: null, members: [{ seq: 1, label: 'solo', childId: 'c1', status: 'completed' }] }] })
  assert.deepEqual(bare.phases.map(phase => [phase.title, phase.state]), [['Bare', 'done']])
})

test('an open running card is a lane per phase with two subagents and a door for the rest', async (t) => {
  const opened = []
  const view = await mount(h(RunCard, { run: running(), bot, actions: { openRun: (...args) => opened.push(args) } }))
  t.after(view.unmount)
  const card = view.$('.bt-run')
  assert.equal(card.dataset.open, 'true')
  // 118px a lane and 28px of padding, never under 264 or over 800: a one-phase run is a
  // card, and past the lanes the card slides sideways instead of growing.
  assert.deepEqual([0, 1, 3, 7, 16, 17].map(count => cardWidth(count)), ['min(264px, 100%)',
    'min(max(264px, calc(1 * 118px + 28px)), min(800px, 100%))', 'min(max(264px, calc(3 * 118px + 28px)), min(800px, 100%))',
    'min(max(264px, calc(7 * 118px + 28px)), min(800px, 100%))', 'min(max(264px, calc(16 * 118px + 28px)), min(800px, 100%))', 'min(max(264px, calc(16 * 118px + 28px)), min(800px, 100%))'])
  assert.deepEqual(view.$$('.bt-sw-col').map(col => [col.dataset.s, textOf(col.querySelector('.bt-sw-pn')), textOf(col.querySelector('.bt-sw-pc'))]),
    [['done', 'Pick', '1/1'], ['active', 'Read', '2/6'], ['pending', 'Write', '']])
  // What needs the eye comes first in a lane: of the six subagents in the going phase,
  // the two still going are the two on show, and four sit behind its door. A step that
  // took under a second says so instead of "0s".
  assert.deepEqual(view.$$('.bt-sw-row').map(row => [row.dataset.s, textOf(row.querySelector('.bt-sw-rn')), row.title]),
    [['done', 'Pick-1', 'Pick-1 · <1s'], ['live', 'Read-3', 'Read-3 · Now'], ['live', 'Read-5', 'Read-5 · Now']])
  assert.equal(textOf(view.$('.bt-sw-more')), '4 more')
  // A phase nothing reached says so instead of drawing an empty column.
  assert.equal(textOf(view.$('.bt-sw-inline')), 'No subagent yet')
  assert.equal(textOf(view.$('.bt-swim-meta')), '3 phases · 7 subagents · 9.4M tokens')
  assert.equal(textOf(view.$('.bt-swim-state')), 'Workflow running 2/3')
  assert.deepEqual([...view.$('.bt-swim-arts').children].map(textOf), ['Files show once the run ends', '4 in progress'])
  // The door and the expand button lead to the run's own surface.
  await view.click(view.$('.bt-sw-more'))
  await view.click(view.$('.bt-swim-acts button'))
  assert.deepEqual(opened, [['r1', 's1'], ['r1', 's1']])
})

test('stopping asks first; the run is stopped once the user confirms', async (t) => {
  const stopped = []
  const actions = { stopWorkflow: id => stopped.push(id) }
  const open = await mount(h(RunCard, { run: running(), bot, actions }))
  t.after(open.unmount)
  await open.click(open.$('.bt-run-danger'))
  assert.deepEqual(stopped, [])
  assert.equal(textOf(open.$('.bt-run-danger')), 'Confirm stop')
  await open.click(open.$('.bt-run-danger'))
  assert.deepEqual(stopped, ['r1'])
  assert.equal(textOf(open.$('.bt-run-danger')), 'Stop')

  // The closed card says the run goes on in the background, and asks there too.
  const closed = await mount(h(RunCard, { run: running(), bot, actions, open: false }))
  t.after(closed.unmount)
  assert.equal(closed.$('.bt-run').dataset.open, 'false')
  assert.equal(textOf(closed.$('.bt-run-empty')), 'Workflow running in the background')
  assert.equal(textOf(closed.$('.bt-run-now')), 'Read · Phase 2 of 3')
  assert.equal(textOf(closed.$('.bt-run-count')), '12s')
  assert.equal(closed.$$('.bt-run-segs i').map(seg => seg.dataset.s).join(','), 'done,active,pending')
  await closed.click(closed.$('.bt-run-danger'))
  assert.deepEqual(stopped, ['r1'])
})

test('a closed card opens from its toggle and closes again', async (t) => {
  const toggled = []
  const view = await mount(h(RunCard, { run: running(), bot, actions: {}, open: false, onToggle: () => toggled.push(1) }))
  t.after(view.unmount)
  assert.equal(view.$('.bt-run-toggle').tagName, 'BUTTON')
  assert.equal(view.$('.bt-run-toggle').getAttribute('aria-expanded'), 'false')
  await view.click(view.$('.bt-run-toggle'))
  assert.deepEqual(toggled, [1])
  await view.render(h(RunCard, { run: running(), bot, actions: {}, open: true, onToggle: () => toggled.push(2) }))
  assert.equal(textOf(view.$('.bt-swim-state')), 'Workflow running 2/3')
  await view.click(view.$$('.bt-swim-acts button')[0])
  assert.deepEqual(toggled, [1, 2])
})

test('a finished card names its files and offers what the surfaces allow', async (t) => {
  const base = running()
  const done = { ...base, status: 'completed', phase: null, ms: 1_440_000, tokens: 44_926_669, artifacts: ['notes/report.md', 'notes/cover.csv'], phases: [base.phases[0], { ...base.phases[2], state: 'done' }] }
  const again = []
  const view = await mount(h(RunCard, { run: done, bot, actions: { workflowAgain: id => again.push(id), workflowSave: () => {} } }))
  t.after(view.unmount)
  assert.deepEqual(view.$$('.bt-run-art').map(textOf), ['report.md', 'cover.csv'])
  assert.equal(view.$('.bt-run-art').title, 'notes/report.md')
  assert.equal(textOf(view.$('.bt-swim-state')), 'Workflow completed')
  assert.deepEqual(view.$$('.bt-swim-foot button').map(textOf), ['Save as workflow', 'Run again'])
  await view.click(view.$$('.bt-swim-foot button')[1])
  assert.deepEqual(again, ['r1'])
  assert.equal(runNote(done), '2/2 phases · 7 subagents · 44.9M tokens')
  // Without those surfaces the card only reports.
  const plain = await mount(h(RunCard, { run: done, bot, actions: {} }))
  t.after(plain.unmount)
  assert.equal(plain.$('.bt-swim-foot').childElementCount, 0)
  // Nothing was written: the card says that, and leaves no empty chips.
  const empty = await mount(h(RunCard, { run: { ...done, artifacts: [], tokens: undefined, agents: { started: 2 } }, bot, actions: {} }))
  t.after(empty.unmount)
  assert.equal(textOf(empty.$('.bt-swim-arts')), 'No files were produced')
  assert.equal(textOf(empty.$('.bt-swim-meta')), '2 phases · 2 subagents')
})

test('an interrupted run keeps where it broke off and why, and can be put aside', async (t) => {
  const base = running()
  const run = { ...base, status: 'interrupted', reason: 'restarted', phase: null, ms: 300_000, phases: [base.phases[0], { ...base.phases[1], state: 'interrupted', members: base.phases[1].members.map(member => (member.state === 'running' ? { ...member, state: 'interrupted' } : member)) }, base.phases[2]] }
  const dismissed = []
  const view = await mount(h(RunCard, { run, bot, actions: { dismissWorkflow: id => dismissed.push(id), workflowAgain: () => {} } }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-swim-state')), 'Workflow interrupted')
  assert.equal(runNote(run), 'Interrupted in “Read” · Anbot restarted while it ran')
  assert.deepEqual([...view.$('.bt-swim-arts').children].map(textOf), ['No files were produced', 'Anbot restarted while it ran'])
  // The phase that broke off says so, and so does each subagent that was going in it.
  const lane = view.$$('.bt-sw-col')[1]
  assert.equal(lane.dataset.s, 'interrupted')
  assert.equal(textOf(lane.querySelector('.bt-sw-rn')), 'Read-3')
  assert.equal(lane.querySelector('.bt-sw-row').title, 'Read-3 · Interrupted')
  assert.equal(lane.querySelector('.bt-sw-badge'), null)
  assert.deepEqual(view.$$('.bt-swim-foot button').map(textOf), ['Run again', 'Dismiss run'])
  await view.click(view.$$('.bt-swim-foot button')[1])
  assert.deepEqual(dismissed, ['r1'])
  // A failed subagent is the first on its lane, whatever number it was started under.
  const failed = { ...base, status: 'failed', phase: null, phases: [base.phases[0], { ...base.phases[1], state: 'failed', failed: 1, members: base.phases[1].members.map(member => (member.seq === 6 ? { ...member, state: 'failed' } : { ...member, state: 'completed' })) }] }
  const broke = await mount(h(RunCard, { run: failed, bot, actions: {} }))
  t.after(broke.unmount)
  assert.equal(textOf(broke.$$('.bt-sw-col')[1].querySelector('.bt-sw-rn')), 'Read-6')
  assert.equal(broke.$$('.bt-sw-col')[1].querySelector('.bt-sw-row').dataset.s, 'failed')
  assert.equal(runNote(failed), 'Failed in “Read”')
})

test('a narrow card is a step flow, and a run of many phases stays a summary', async (t) => {
  const run = running()
  const flow = await mount(h(RunCard, { run, bot, actions: {}, narrow: true }))
  t.after(flow.unmount)
  assert.equal(flow.$('.bt-run').dataset.narrow, 'true')
  // The step flow is the form: no lane grid, and no inline width that the chat could scroll.
  assert.equal(flow.$$('.bt-sw-col').length, 0)
  assert.equal(flow.$('.bt-swim-grid'), null)
  assert.equal(flow.$('.bt-run').style.width, '')
  // Of seven steps the window keeps the six around the one that is going, and the heading
  // of the phase the window opened in. A phase nothing reached says it is waiting.
  assert.deepEqual(flow.$$('.bt-stp-g').map(textOf), ['Read · 6 steps', 'Write'])
  assert.deepEqual(flow.$$('.bt-stp-row').map(row => [row.dataset.s, textOf(row.querySelector('.bt-stp-name')), row.querySelector('.bt-stp-meta') === null ? '' : textOf(row.querySelector('.bt-stp-meta'))]),
    [['done', 'Read-2', '<1s'], ['run', 'Read-3', 'Now'], ['done', 'Read-4', '<1s'], ['run', 'Read-5', 'Now'], ['run', 'Read-6', 'Now'], ['run', 'Read-7', 'Now'], ['todo', 'No subagent yet', '']])
  // A waiting row has no duration, so the review state cannot show one either.
  assert.equal(flow.$$('.bt-stp-row[data-wait=true]').length, 1)
  assert.equal(flow.$('.bt-stp-row[data-wait=true] .bt-stp-meta'), null)
  // The line between steps starts after a phase's heading and never before the first step.
  assert.deepEqual(flow.$$('.bt-stp-row').map(row => row.dataset.first), ['true', undefined, undefined, undefined, undefined, undefined, 'true'])
  // The footer says what the window leaves out and opens the rest; a second click folds it.
  assert.equal(textOf(flow.$('.bt-stp-more')), '1 more step · Show all steps')
  await flow.click(flow.$('.bt-stp-more'))
  assert.equal(flow.$$('.bt-stp-row').length, 8)
  assert.deepEqual(flow.$$('.bt-stp-g').map(textOf), ['Pick · 1 step', 'Read · 6 steps', 'Write'])
  assert.equal(textOf(flow.$('.bt-stp-more')), 'Show fewer steps')
  await flow.click(flow.$('.bt-stp-more'))
  assert.equal(flow.$$('.bt-stp-row').length, 7)
  const many = { ...run, phase: null, phases: Array.from({ length: 17 }, (_, index) => ({ ...run.phases[2], title: `Phase ${index + 1}` })) }
  const summary = await mount(h(RunCard, { run: many, bot, actions: {} }))
  t.after(summary.unmount)
  assert.equal(summary.$('.bt-run').dataset.open, 'false')
  // Forced open, every lane is still there, inside the widest readable card.
  await summary.render(h(RunCard, { run: many, bot, actions: {}, open: true }))
  assert.equal(summary.$$('.bt-sw-col').length, 17)
})

test('a narrow card switches form once and keeps the flow where the reader left it', async (t) => {
  const run = running()
  const view = await mount(h(RunCard, { run, bot, actions: {}, narrow: false }))
  t.after(view.unmount)
  assert.equal(view.$$('.bt-sw-col').length, 3)
  assert.equal(view.$('.bt-stp'), null)
  await view.render(h(RunCard, { run, bot, actions: {}, narrow: true }))
  assert.equal(view.$$('.bt-sw-col').length, 0)
  assert.equal(view.$('.bt-stp') !== null, true)
  // Another render at the same width changes nothing: one form, not a flicker between two.
  await view.render(h(RunCard, { run, bot, actions: {}, narrow: true }))
  assert.equal(view.$('.bt-stp') !== null, true)
  // The opened flow stays open when the card is measured again at the same width.
  await view.click(view.$('.bt-stp-more'))
  assert.equal(view.$$('.bt-stp-row').length, 8)
  await view.render(h(RunCard, { run, bot, actions: {}, narrow: true }))
  assert.equal(view.$$('.bt-stp-row').length, 8)
})

test('a long step flow keeps to the step that is going and counts the rest', async (t) => {
  const base = running()
  const phases = [
    { ...base.phases[0], members: Array.from({ length: 12 }, (_, index) => member(index + 1, 'completed', 'Pick')) },
    { ...base.phases[1], members: [member(20, 'completed', 'Read'), member(21, 'running', 'Read'), ...Array.from({ length: 8 }, (_, index) => member(30 + index, 'completed', 'Read'))] },
  ]
  const flow = await mount(h(RunCard, { run: { ...base, phases }, bot, actions: {}, narrow: true }))
  t.after(flow.unmount)
  const rows = flow.$$('.bt-stp-row')
  // The window holds six steps: two before the one that is going and it; of 22 steps,
  // sixteen wait behind the footer and both phase headings stay with their rows.
  assert.equal(rows.length, 6)
  assert.deepEqual(rows.slice(0, 3).map(row => row.dataset.s), ['done', 'done', 'run'])
  assert.deepEqual(flow.$$('.bt-stp-g').map(textOf), ['Pick · 12 steps', 'Read · 10 steps'])
  assert.equal(textOf(flow.$('.bt-stp-more')), '16 more steps · Show all steps')
})

test('a step row keeps the label the shell gives, and a failed step is a red point', async (t) => {
  const base = running()
  const failed = { ...base, status: 'failed', phase: null, phases: [{ ...base.phases[0], members: [{ ...member(1, 'failed', 'Pick'), label: '调研员·openhands' }] }] }
  const flow = await mount(h(RunCard, { run: failed, bot, actions: {}, narrow: true }))
  t.after(flow.unmount)
  const row = flow.$('.bt-stp-row[data-s=bad]')
  // The same order as the wide card: the role, then the agent.
  assert.equal(textOf(row.querySelector('.bt-stp-name')), '调研员·openhands')
  assert.equal(textOf(row.querySelector('.bt-stp-meta')), 'Failed')
  // The three point styles and the floating line are named in the sheet the chat loads.
  assert.match(RUN_CSS, /\.bt-stp-row\[data-s=done\] \.bt-stp-node{background:var\(--bt-green\);border-color:var\(--bt-green\)}/)
  assert.match(RUN_CSS, /\.bt-stp-row\[data-s=run\] \.bt-stp-node{border-color:var\(--bt-accent\)}/)
  assert.match(RUN_CSS, /\.bt-stp-row\[data-s=bad\] \.bt-stp-node{border-color:var\(--bt-danger\)}/)
  assert.match(RUN_CSS, /\.bt-stp-row::before{content:"";position:absolute;left:5px;top:0;bottom:0;width:1px;background:linear-gradient\(180deg,transparent 0,var\(--bt-line-2\) 7px,var\(--bt-line-2\) calc\(100% - 7px\),transparent 100%\)/)
  // The narrow form scrolls neither sideways nor inside the card.
  assert.doesNotMatch(RUN_CSS, /\.bt-stp[^}]*overflow-x/)
})

test('a narrow start keeps its plan as waiting rows, without durations', async (t) => {
  const view = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork(approving), actions: {}, narrow: true }))
  t.after(view.unmount)
  assert.equal(view.$('.bt-run').dataset.narrow, 'true')
  assert.equal(view.$('.bt-run').style.width, '')
  assert.equal(view.$('.bt-run-plan'), null)
  assert.deepEqual(view.$$('.bt-stp-row').map(row => [row.dataset.s, textOf(row.querySelector('.bt-stp-name'))]), [['todo', 'Pick'], ['todo', 'Read']])
  assert.equal(view.$('.bt-stp-row .bt-stp-meta'), null)
  assert.match(textOf(view.$('.bt-run-foot')), /2 waiting/)
})

test('a start card measures the slot it only gets once its approval arrives', async (t) => {
  // The card renders nothing until the approval exists; the width observer must start then,
  // not on the first render that had no slot. jsdom has neither a layout nor a ResizeObserver.
  const proto = dom.window.Element.prototype
  const width = Object.getOwnPropertyDescriptor(proto, 'clientWidth')
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get() { return 375 } })
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  t.after(() => {
    delete globalThis.ResizeObserver
    if (width === undefined) delete proto.clientWidth
    else Object.defineProperty(proto, 'clientWidth', width)
  })
  const view = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork({ approvals: [] }), actions: {} }))
  t.after(view.unmount)
  assert.equal(view.container.childElementCount, 0)
  await view.render(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork(approving), actions: {} }))
  assert.equal(view.$('.bt-run').dataset.narrow, 'true')
  assert.deepEqual(view.$$('.bt-stp-row').map(row => textOf(row.querySelector('.bt-stp-name'))), ['Pick', 'Read'])
})
test('a long phase name wraps in the heading instead of being cut', async (t) => {
  const base = running()
  const title = 'Survey every competitor issue and group the same themes together'
  const flow = await mount(h(RunCard, { run: { ...base, phases: [{ ...base.phases[0], title }] }, bot, actions: {}, narrow: true }))
  t.after(flow.unmount)
  assert.equal(textOf(flow.$('.bt-stp-gt')), `${title} · 1 step`)
  // The heading keeps its own line and wraps; only member names take the ellipsis.
  assert.match(RUN_CSS, /\.bt-stp-gt{min-width:0;overflow-wrap:anywhere}/)
  assert.doesNotMatch(RUN_CSS, /\.bt-stp-gt[^}]*text-overflow/)
})

const startArgs = { script: "phase('Read')\nreturn 1", meta: { name: 'Survey', description: 'Read the issues of 22 repositories', phases: [{ title: 'Pick' }, { title: 'Read' }] }, args: { n: 22 }, run_in_background: true }
// The shell hands a call's arguments as DSH's PartialArguments: `value` serves an object and
// never a string, a string is read with `text`.
const liveArgs = object => ({ text: key => (typeof object[key] === 'string' ? object[key] : undefined), value: key => (typeof object[key] === 'string' ? undefined : object[key]) })
const start = { kind: 'tool-call', callId: 'c9', name: 'workflow', argsRaw: JSON.stringify(startArgs), args: liveArgs(startArgs) }
const approving = { approvals: [{ id: 'ap1', tool: 'workflow', callId: 'c9', sessionId: 's1', answerable: true }] }
const useWork = work => select => select(work)

test('a start waits for the user: the card names the workflow, shows its script on request, and starts it', async (t) => {
  const answered = []
  const actions = { answerApproval: (...args) => answered.push(args) }
  const view = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork(approving), actions }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-run-title')), 'Survey')
  assert.equal(textOf(view.$('.bt-run-desc')), 'Read the issues of 22 repositories')
  assert.equal(textOf(view.$('.bt-run-state')), 'Workflow waiting for you')
  assert.deepEqual(view.$$('.bt-run-step').map(textOf), ['1Pick', '2Read'])
  assert.equal(view.$('.bt-run-script'), null)
  assert.deepEqual(view.$$('.bt-run-foot-acts button').map(textOf), ['Cancel', 'Start the workflow'])
  await view.click(view.$$('.bt-run-foot-acts button')[1])
  assert.deepEqual(answered, [['ap1', 'allow']])
  // The script is the thing the user is approving, so it is one click away.
  await view.click(view.$('.bt-run-foot > button'))
  assert.equal(view.$('.bt-run-script').textContent, startArgs.script)
  await view.click(view.$('.bt-run-foot > button'))
  assert.equal(view.$('.bt-run-script'), null)
  await view.click(view.$$('.bt-run-foot-acts button')[0])
  assert.deepEqual(answered, [['ap1', 'allow'], ['ap1', 'reject']])
})

test("while Anbot reviews the start itself, the user's buttons wait", async (t) => {
  const view = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork({ approvals: [{ ...approving.approvals[0], review: { status: 'reviewing' } }] }), actions: {} }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-run-empty')), 'Anbot is reviewing this start')
  assert.deepEqual(view.$$('.bt-run-foot-acts button').map(button => button.disabled), [true, true])
})

test("another Session's approval is not this call's; neither is a call nothing holds yet", async (t) => {
  const elsewhere = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's2', useWork: useWork(approving), actions: {} }))
  t.after(elsewhere.unmount)
  assert.equal(elsewhere.container.childElementCount, 0)
  await elsewhere.render(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork({ approvals: [] }), actions: {} }))
  assert.equal(elsewhere.container.childElementCount, 0)
})

test('a start that was refused leaves one line; one that went ahead leaves the run card to speak', async (t) => {
  const result = (callId, isError, message) => ({ ...start, kind: 'tool-result', callId, isError, content: message === undefined ? [] : [{ type: 'text', text: message }] })
  const view = await mount(h(WorkflowReviewCell, { call: { ...start, callId: 'c8' }, sessionId: 's1', useWork: useWork({ approvals: [{ ...approving.approvals[0], callId: 'c8' }] }), actions: { answerApproval() {} } }))
  t.after(view.unmount)
  // The user drops this one.
  await view.click(view.$$('.bt-run-foot-acts button')[0])
  await view.render(h(WorkflowReviewCell, { call: result('c8', true, 'The user rejected this tool call'), sessionId: 's1', useWork: useWork({ approvals: [] }), actions: {} }))
  assert.equal(textOf(view.$('.bt-event')), 'Workflow not started: Survey')
  // A start that failed for a reason the Bot can act on keeps the first line of that reason.
  await view.render(h(WorkflowReviewCell, { call: result('c7', true, 'invalid meta: meta.name must be a non-empty string\nsecond line'), sessionId: 's1', useWork: useWork({ approvals: [] }), actions: {} }))
  assert.equal(textOf(view.$('.bt-event')), 'Could not start the workflow: invalid meta: meta.name must be a non-empty string')
  // The Bot only has to call again in the background; that is not news, and a start that
  // went ahead is the run's own card.
  await view.render(h(WorkflowReviewCell, { call: result('c6', true, 'In Anbot a workflow runs in the background so the chat stays free.'), sessionId: 's1', useWork: useWork({ approvals: [] }), actions: {} }))
  assert.equal(view.container.childElementCount, 0)
  await view.render(h(WorkflowReviewCell, { call: result('c5', false), sessionId: 's1', useWork: useWork({ approvals: [] }), actions: {} }))
  assert.equal(view.container.childElementCount, 0)
})

// A budget is one bar and two numbers. What a field makes of a typed count: nothing, a
// whole number above zero, or a refusal.
const budgeted = extra => ({ ...running(), budget: 50_000, limit: 50_000, used: 34_300, ...extra })
const atBudget = extra => budgeted({ used: 50_200, asking: { used: 50_200, limit: 50_000 }, ...extra })
const line = (view, scope) => texts(view, `${scope} .bt-run-budget-line span`)

test('a budget is used against the ceiling in force, colored from 80% and never past its end', () => {
  assert.equal(budgetOf({}), null)
  // Nothing measured is nothing shown: no number is estimated.
  assert.equal(budgetOf({ budget: 50_000 }), null)
  assert.equal(budgetOf({ budget: 50_000, used: 0 }).pct, 0)
  assert.deepEqual([budgeted(), budgeted({ used: 40_000 }), budgeted({ used: 45_000 }), budgeted({ used: 99_999 })].map(budget => budgetOf(budget).tone), [undefined, 'warn', 'over', 'over'])
  assert.equal(budgetOf(budgeted({ used: 99_999 })).pct, 100)
  // A Continue raises the ceiling; the bar and its second number follow it.
  assert.deepEqual(budgetOf(budgeted({ limit: 100_000, used: 58_400 })), { limit: 100_000, used: 58_400, pct: 58, tone: undefined })
  assert.deepEqual(budgetOf(budgeted()).limit, 50_000)
  assert.deepEqual(['', '  50000 ', '0', '-5', '1.5', '50k', '9007199254740992'].map(readBudget), [undefined, 50_000, null, null, null, null, null])
})

test('a card with a budget shows one bar; a card without one shows no bar and no number', async (t) => {
  const open = await mount(h(RunCard, { run: budgeted(), bot, actions: {} }))
  t.after(open.unmount)
  assert.deepEqual(line(open, '.bt-swim-budget'), ['Used 34.3k', 'Budget 50k'])
  assert.equal(open.$('.bt-run-budget-bar i').style.width, '69%')
  assert.equal(open.$('.bt-run-budget').dataset.tone, undefined)
  assert.equal(open.$('.bt-run').dataset.asking, undefined)
  // The closed card carries the same bar under its one line.
  const closed = await mount(h(RunCard, { run: budgeted({ used: 45_100 }), bot, actions: {}, open: false }))
  t.after(closed.unmount)
  assert.deepEqual(line(closed, '.bt-run-over'), ['Used 45.1k', 'Budget 50k'])
  assert.equal(closed.$('.bt-run-over .bt-run-budget').dataset.tone, 'over')
  assert.equal(textOf(closed.$('.bt-run-now')), 'Read · Phase 2 of 3')
  const plain = await mount(h(RunCard, { run: running(), bot, actions: {} }))
  t.after(plain.unmount)
  assert.equal(plain.$('.bt-run-budget'), null)
  assert.equal(plain.$('.bt-run-ask'), null)
  const plainClosed = await mount(h(RunCard, { run: running(), bot, actions: {}, open: false }))
  t.after(plainClosed.unmount)
  assert.equal(plainClosed.$('.bt-run-budget'), null)
})

test('a run held at its budget waits for the user: Continue raises the ceiling, Stop ends it there', async (t) => {
  const acts = []
  const actions = { stopWorkflow: id => acts.push(['stop', id]), continueWorkflow: (id, release) => acts.push(['continue', id, release]) }
  const open = await mount(h(RunCard, { run: atBudget(), bot, actions }))
  t.after(open.unmount)
  assert.equal(open.$('.bt-run').dataset.asking, 'true')
  assert.equal(open.$('.bt-run-ask').inert, false)
  assert.equal(textOf(open.$('.bt-swim-state')), 'Workflow waiting for you')
  assert.equal(open.$('.bt-swim-state .bt-run-dot').dataset.tone, 'star')
  assert.deepEqual(texts(open, '.bt-run-ask-q, .bt-run-ask-f'), ['The budget is used up. Continue?', 'No new subagent starts until you decide.'])
  assert.deepEqual(line(open, '.bt-swim-budget'), ['Used 50.2k', 'Budget 50k'])
  // The field says what Continue adds: one more budget unless the user leaves another count.
  assert.equal(textOf(open.$('.bt-run-add')), '50000Token')
  // While the question is open the footer's own Stop steps aside: one Stop on the card, and
  // it asks first, as every Stop does.
  assert.equal(open.$$('.bt-run-danger').length, 1)
  assert.equal(open.$('.bt-swim-foot').childElementCount, 0)
  await open.click(open.$('.bt-run-ask-go .bt-run-danger'))
  assert.deepEqual(acts, [])
  assert.equal(textOf(open.$('.bt-run-ask-go .bt-run-danger')), 'Confirm stop')
  // A count that is not a whole number above zero is refused in place; nothing is sent.
  await open.type(open.$('.bt-run-add input'), '1.5')
  await open.click(open.$('.bt-run-ask-go .bt-send'))
  assert.deepEqual(acts, [])
  assert.equal(open.$('.bt-run-add').dataset.bad, 'true')
  assert.equal(open.$('.bt-run-add input').getAttribute('aria-invalid'), 'true')
  await open.type(open.$('.bt-run-add input'), '120000')
  assert.equal(open.$('.bt-run-add').dataset.bad, undefined)
  await open.click(open.$('.bt-run-ask-go .bt-send'))
  assert.deepEqual(acts, [['continue', 'r1', 120_000]])
  // Enter in the field continues as well; an empty field is one more budget.
  await open.type(open.$('.bt-run-add input'), '')
  await act(async () => { open.$('.bt-run-add input').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  assert.deepEqual(acts.at(-1), ['continue', 'r1', undefined])
  // Stop, confirmed, ends the run where it stands.
  await open.click(open.$('.bt-run-ask-go .bt-run-danger'))
  assert.deepEqual(acts.at(-1), ['stop', 'r1'])
  // Answered: the question folds away out of the keyboard's reach, the bar reads against
  // the raised ceiling, and the footer has its Stop back.
  await open.render(h(RunCard, { run: budgeted({ limit: 170_000, used: 58_400, reached: 1 }), bot, actions }))
  assert.equal(open.$('.bt-run').dataset.asking, 'false')
  assert.equal(open.$('.bt-run-ask').inert, true)
  assert.deepEqual(line(open, '.bt-swim-budget'), ['Used 58.4k', 'Budget 170k'])
  assert.equal(open.$('.bt-swim-foot .bt-run-danger') !== null, true)
  // A narrow card asks the same way above its steps.
  const narrow = await mount(h(RunCard, { run: atBudget(), bot, actions, narrow: true }))
  t.after(narrow.unmount)
  assert.equal(narrow.$('.bt-run').dataset.asking, 'true')
  assert.equal(narrow.$('.bt-run-add input').value, '50000')
  assert.equal(narrow.$$('.bt-stp-row').length, 7)
})

test('a closed card held at its budget says why it waits, and offers the two answers', async (t) => {
  const acts = []
  const actions = { stopWorkflow: id => acts.push(['stop', id]), continueWorkflow: (id, release) => acts.push(['continue', id, release]) }
  const view = await mount(h(RunCard, { run: atBudget(), bot, actions, open: false }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-run-state')), 'Workflow waiting for you')
  assert.equal(view.$('.bt-run-state .bt-run-dot').dataset.tone, 'star')
  assert.equal(textOf(view.$('.bt-run-now')), 'The budget is used up. Waiting for you')
  assert.deepEqual(line(view, '.bt-run-over'), ['Used 50.2k', 'Budget 50k'])
  assert.deepEqual(texts(view, '.bt-run-foot-acts button'), ['Stop', 'Continue'])
  assert.equal(texts(view, '.bt-run-empty').includes('Workflow running in the background'), false)
  // With no field to fill, Continue lets the engine start again under one more budget.
  await view.click(view.$('.bt-run-foot-acts .bt-send'))
  assert.deepEqual(acts, [['continue', 'r1', undefined]])
  await view.click(view.$('.bt-run-foot-acts .bt-run-danger'))
  await view.click(view.$('.bt-run-foot-acts .bt-run-danger'))
  assert.deepEqual(acts.at(-1), ['stop', 'r1'])
  // Each answer is offered only where its surface allows it.
  const none = await mount(h(RunCard, { run: atBudget(), bot, actions: {}, open: false }))
  t.after(none.unmount)
  assert.equal(none.$('.bt-run-foot'), null)
  const only = await mount(h(RunCard, { run: atBudget(), bot, actions: { continueWorkflow: () => {} }, open: false }))
  t.after(only.unmount)
  assert.deepEqual(texts(only, '.bt-run-foot-acts button'), ['Continue'])
})

test('a run stopped at its budget says the budget is why, and keeps its bar', async (t) => {
  const base = running()
  const stopped = { ...base, status: 'cancelled', reason: 'budget', phase: null, budget: 50_000, limit: 50_000, used: 50_200,
    phases: [base.phases[0], { ...base.phases[1], state: 'interrupted', members: base.phases[1].members.map(one => (one.state === 'running' ? { ...one, state: 'completed' } : one)) }] }
  const view = await mount(h(RunCard, { run: stopped, bot, actions: { workflowAgain: () => {}, dismissWorkflow: () => {} } }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-swim-state')), 'Workflow stopped')
  assert.deepEqual([...view.$('.bt-swim-arts').children].map(textOf), ['No files were produced', 'Stopped at the budget'])
  assert.deepEqual(line(view, '.bt-swim-budget'), ['Used 50.2k', 'Budget 50k'])
  assert.deepEqual(texts(view, '.bt-swim-foot button'), ['Run again', 'Dismiss run'])
  // Nothing is asked of a run that ended.
  assert.equal(view.$('.bt-run-ask'), null)
  assert.equal(view.$('.bt-run').dataset.asking, undefined)
  const closed = await mount(h(RunCard, { run: stopped, bot, actions: {}, open: false }))
  t.after(closed.unmount)
  assert.equal(textOf(closed.$('.bt-run-now')), 'Interrupted in “Read” · Stopped at the budget')
  assert.deepEqual(line(closed, '.bt-run-over'), ['Used 50.2k', 'Budget 50k'])
})

test('a waiting card shows the budget the run will start under, from nothing used', async (t) => {
  const approval = { ...approving.approvals[0], detail: { workflow: { budget: 50_000 } } }
  const view = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork({ approvals: [approval] }), actions: {} }))
  t.after(view.unmount)
  assert.deepEqual(line(view, '.bt-run-review'), ['Used 0', 'Budget 50k'])
  assert.equal(view.$('.bt-run-budget-bar i').style.width, '0%')
  // The bar sits under the plan and above what the card offers.
  assert.deepEqual([...view.$('.bt-run').children].map(node => node.className), ['bt-run-head', 'bt-run-desc', 'bt-run-plan', 'bt-run-budget', 'bt-run-foot'])
  const plain = await mount(h(WorkflowReviewCell, { call: start, sessionId: 's1', useWork: useWork(approving), actions: {} }))
  t.after(plain.unmount)
  assert.equal(plain.$('.bt-run-budget'), null)
})

test('the chat draws a workflow start through the review card and names the work while it starts', () => {
  const cells = readFileSync(new URL('../src/client/cells.js', import.meta.url), 'utf8')
  assert.match(cells, /import \{ WorkflowAskCard, WorkflowReviewCell, WorkflowRunReviewCell \} from '\.\.\/features\/workflow\/client\.workflow-run\.js'/)
  // The words a start names itself with live in tool-activity.js, so the status bar and
  // the old row agree; cells.js only routes the call to its card.
  const tool = readFileSync(new URL('../src/features/reply-view/client/tool-activity.js', import.meta.url), 'utf8')
  assert.match(tool, /case 'workflow':\s+case 'workflow_run': return \{ key: 'Running a workflow', params: \{\}, state: 'working' \}/)
  assert.match(cells, /'read_group_chat', 'bot_remember', 'bot_forget', 'remember', 'forget', 'workflow', 'workflow_run'\]\)/)
  assert.match(cells, /case 'workflow':\s+return h\(WorkflowReviewCell, \{ call, sessionId, useWork, actions \}\)\s+case 'workflow_run':\s+return h\(WorkflowRunReviewCell, \{ call, sessionId, useWork, actions \}\)/)
  const index = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  assert.match(index, /shadow\('conversation\.chat\.node', \{ key: 'workflow-run', priority: BOT_PRIORITY, locale: 'chat', inject: face \}, WorkflowRunCell\)/)
  assert.match(index, /stopWorkflow: runId => call\('workflow-run-cancel', \{ runId \}\)/)
  // Continue is wired in the app itself, not only in the card's tests: the card hides its
  // Continue when it is given no action, so a missing wire removes the answer from the screen.
  assert.match(index, /continueWorkflow: \(runId, release\) => call\('workflow-run-continue', \{ runId, \.\.\.\(release === undefined \? \{\} : \{ release \}\) \}\)/)
})

test('a resumed run says from which step it went on, and a member taken from the journal says Reused', async (t) => {
  const resumed = { ...running(), id: 'r2', resumedFrom: 'r1', resumedStep: 2 }
  resumed.phases[0].members[0] = { ...resumed.phases[0].members[0], reused: true }
  assert.equal(resumeNote(resumed), 'Resumed from step 2')
  assert.equal(resumeNote({ resumedFrom: 'r1' }), 'Resumed from an earlier run')
  assert.equal(resumeNote({ resumedTo: 'r2' }), 'Continued as a new run')
  assert.equal(resumeNote({}), '')
  assert.equal(memberNote(resumed.phases[0].members[0]), 'Reused')
  // A reused member keeps its completion state; only its note changes.
  assert.equal(resumed.phases[0].members[0].state, 'completed')
  const view = await mount(h(RunCard, { run: resumed, bot }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-run-tag')), 'Resumed from step 2')
  assert.equal(textOf(view.$$('.bt-sw-row')[0].querySelector('.bt-sw-rn')), 'Pick-1')
  assert.match(view.$$('.bt-sw-row')[0].title, /Reused/)
})

test('a running card says what it waits on: a hole in the script or a question for its Bot', async (t) => {
  const holey = { ...running(), holes: [{ name: 'plan', prompt: 'Write the plan', state: 'waiting' }] }
  assert.equal(runNote(holey), 'Waiting at hole “plan”')
  const asking = { ...running(), questions: [{ questionId: 'q1', label: 'b', question: 'Which file?', evidence: 'Two match.', state: 'waiting' }] }
  assert.equal(runNote(asking), 'Waiting for the Bot: question from b')
  assert.equal(runNote({ ...running(), questions: [{ questionId: 'q1', question: 'q', evidence: 'e', state: 'waiting' }] }), 'Waiting for the Bot: a question')
  // A question or hole that ended does not hold the line while the run goes on.
  assert.equal(waitNote({ ...running(), holes: [{ name: 'plan', prompt: 'p', state: 'filled' }] }), '')
  const view = await mount(h(RunCard, { run: holey, bot, open: false }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-run-now')), 'Waiting at hole “plan”')
})

test('a question or a hole of a run is a card in the chat of the Bot that answers it', async (t) => {
  const opened = []
  const ask = { kind: 'question', runId: 'r1', runName: 'two', questionId: 'q1', label: 'b', question: 'Which file is the source?', evidence: 'Two files match the name.', state: 'waiting' }
  const view = await mount(h(WorkflowAskCard, { ask, sessionId: 's1', actions: { openRun: (...args) => opened.push(args) } }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-wask-title')), 'b asks in two')
  assert.equal(textOf(view.$('.bt-wask-q')), 'Which file is the source?')
  assert.equal(textOf(view.$('.bt-wask-e')), 'Two files match the name.')
  assert.equal(textOf(view.$('.bt-wask-s')), 'Waiting for the Bot')
  await view.click(view.$('.bt-soft'))
  assert.deepEqual(opened, [['r1', 's1']])
  // A hole names the step that waits, and shows the prompt instead of evidence.
  await view.render(h(WorkflowAskCard, { ask: { kind: 'hole', runId: 'r1', runName: 'two', name: 'plan', prompt: 'Write the plan from the notes', state: 'waiting' }, sessionId: 's1', actions: {} }))
  assert.equal(textOf(view.$('.bt-wask-title')), 'Hole “plan” in two')
  assert.equal(textOf(view.$('.bt-wask-q')), 'Write the plan from the notes')
  assert.equal(view.$('.bt-wask-e'), null)
  // A card for a message that carried no ask still says what it is.
  await view.render(h(WorkflowAskCard, { sessionId: 's1', actions: {} }))
  assert.equal(textOf(view.$('.bt-event')), 'A workflow needs its Bot')
})
