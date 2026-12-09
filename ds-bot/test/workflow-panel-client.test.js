import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientPath } from './source-path.mjs'

// The run's larger surfaces are drawn with the real React and a real DOM, and read the
// run through the host route, which stands in for the host here. jsdom comes from the
// harness that test/harness-resolve.mjs found.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// What the host answers by endpoint; each request is recorded.
const answers = new Map()
const routes = new Map()
const asked = []
globalThis.fetch = async (route, init) => {
  const { endpoint, payload } = JSON.parse(init.body)
  asked.push({ endpoint, payload })
  if (routes.has(endpoint)) {
    const out = await routes.get(endpoint)(payload)
    return { ok: true, json: async () => out }
  }
  return { ok: true, json: async () => ({ ok: true, value: answers.get(payload?.runId) ?? null }) }
}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useRun } = await import('../src/features/workflow/client/workflow-run.js')
const { RunPanelView, RunSaveDialog, RunSurface } = await import('../src/features/workflow/client/workflow-panel.js')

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
    blur: node => act(async () => { node.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })) }),
    key: key => act(async () => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })) }),
    render: next => act(async () => { root.render(next) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const texts = (view, selector) => view.$$(selector).map(textOf)

// A run as the host describes it: the first phase done, the second going with a
// subagent that failed and one cut off, the third not reached.
const member = (seq, state, ms = 500) => ({ seq, label: `subagent-${seq}`, childId: `c${seq}`, phase: 'Read', state, at: 1000 + seq, ...(state === 'completed' ? { endedAt: 1500 + seq, ms } : {}) })
const RUN = {
  id: 'run-panel', botId: 'a', sessionId: 's1', name: 'Competitor issue survey', status: 'running', description: 'Read the issues of 22 repositories.',
  phase: { index: 1, total: 3 }, ms: 754_000, tokens: 9_400_000, artifacts: ['notes/report.md'], log: [{ at: 1, text: 'Reading cline' }, { at: 2, text: 'Reading aider' }],
  agents: { started: 4, settled: 2, failed: 1 },
  phases: [
    { title: 'Pick', state: 'done', detail: 'the sample', started: 1, settled: 1, failed: 0, members: [{ ...member(1, 'completed'), phase: 'Pick' }] },
    { title: 'Read', state: 'active', started: 3, settled: 2, failed: 1, members: [member(2, 'completed', 65_000), member(3, 'failed'), member(4, 'running')] },
    { title: 'Write', state: 'pending', started: 0, settled: 0, failed: 0, members: [] },
  ],
}
const bot = { id: 'a', name: 'Chief', sessionId: 's1', avatar: { shape: 'anbot' } }
const roster = { byId: { a: bot } }

test('the panel shows the run, opens the phases that need the eye, and keeps the rest closed', async (t) => {
  answers.set('run-panel', RUN)
  const opened = []
  const view = await mount(h(RunPanelView, { runId: 'run-panel', sessionId: 's1', bot, actions: { stopWorkflow: () => {}, openRunMonitor: (...args) => opened.push(args) } }))
  t.after(view.unmount)
  assert.deepEqual(asked.at(-1), { endpoint: 'workflow-run', payload: { runId: 'run-panel', sessionId: 's1' } })
  assert.equal(texts(view, '.bt-rp-tab').map(text => text.replace(/\d+$/, '').trim()).join(','), 'Run,Artifacts,Definition')
  assert.equal(textOf(view.$('.bt-rp-tab-n')), '1')
  assert.equal(textOf(view.$('.bt-rp-status')), 'Workflow running 2/3')
  assert.equal(textOf(view.$('.bt-rp-time')), '12m 34s')
  assert.equal(textOf(view.$('.bt-rp-title')), 'Competitor issue survey')
  assert.equal(textOf(view.$('.bt-rp-desc')), 'Read the issues of 22 repositories.')
  assert.equal(textOf(view.$('.bt-rp-meta')), '1/3 phases · 4 subagents · 9.4M tokens · 1 files')
  // A done phase and one nothing reached start closed; the one going starts open.
  assert.deepEqual(view.$$('.bt-rp-phase').map(phase => [phase.dataset.s, phase.dataset.open]), [['done', 'false'], ['active', 'true'], ['pending', 'false']])
  const lane = view.$$('.bt-rp-phase')[1]
  assert.deepEqual([...lane.querySelectorAll('.bt-rp-member')].map(row => [row.dataset.s, row.querySelector('.bt-rp-member-name').textContent, row.querySelector('.bt-rp-member-role').textContent, row.querySelector('.bt-rp-member-state').textContent]),
    [['failed', 'subagent-3', 'Read', 'Failed'], ['live', 'subagent-4', 'Read', 'Now'], ['done', 'subagent-2', 'Read', '1m 5s']])
  // The last of what the run said about itself.
  assert.deepEqual(texts(view, '.bt-rp-sect .bt-rp-text'), ['Reading cline', 'Reading aider'])
  assert.ok(view.$('.bt-run-danger'))
  // A closed phase opens from its row, and shows its phase's detail beside each subagent.
  const first = view.$('.bt-rp-phase')
  await view.click(first.querySelector('.bt-rp-phase-row'))
  assert.equal(first.dataset.open, 'true')
  assert.equal(first.querySelector('.bt-rp-member-role').textContent, 'the sample')
  await view.click(view.$('.bt-rp-phase-row'))
  assert.equal(first.dataset.open, 'false')
  // The monitor opens for this very run.
  await view.click(view.$('.bt-rp-tabs .bt-icon-btn'))
  assert.deepEqual(opened, [['run-panel', 's1']])
})

test('the panel lists the files and shows the definition read-only', async (t) => {
  answers.set('run-files', { ...RUN, id: 'run-files', script: "phase('Read')\nreturn 1" })
  const copied = []
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText: async text => { copied.push(text) } }, configurable: true })
  const saved = []
  const view = await mount(h(RunPanelView, { runId: 'run-files', sessionId: 's1', bot, actions: { workflowSave: id => saved.push(id) } }))
  t.after(view.unmount)
  await view.click(view.$$('.bt-rp-tab')[1])
  assert.deepEqual(texts(view, '.bt-rp-file-name'), ['report.md'])
  assert.equal(view.$('.bt-rp-file').title, 'notes/report.md')
  await view.click(view.$$('.bt-rp-tab')[2])
  assert.deepEqual(view.$$('.bt-rp-kv').map(textOf), ['NameCompetitor issue survey', 'PhasesPick → Read → Write', 'SourceThis run'])
  assert.equal(view.$('.bt-rp-code').textContent, "phase('Read')\nreturn 1")
  const buttons = view.$$('.bt-rp-def-foot button')
  assert.deepEqual(buttons.map(textOf), ['Copy script', 'Save as workflow'])
  await view.click(buttons[0])
  assert.deepEqual(copied, ["phase('Read')\nreturn 1"])
  assert.equal(textOf(view.$('.bt-rp-def-foot button')), 'Copied')
  await view.click(view.$$('.bt-rp-def-foot button')[1])
  assert.deepEqual(saved, ['run-files'])
  // A run without files says so rather than showing an empty tab.
  answers.set('run-bare', { ...RUN, id: 'run-bare', artifacts: [], script: undefined })
  const bare = await mount(h(RunPanelView, { runId: 'run-bare', sessionId: 's1', bot, actions: {} }))
  t.after(bare.unmount)
  await bare.click(bare.$$('.bt-rp-tab')[1])
  assert.equal(textOf(bare.$('.bt-rp-text')), 'Files show once the run ends')
  await bare.click(bare.$$('.bt-rp-tab')[2])
  assert.equal(textOf(bare.$('.bt-rp-sect .bt-rp-text')), 'The script is no longer available')
})

test('the panel says how a run ended, and reads it again after the user stops it', async (t) => {
  const stopped = []
  let askedBefore = asked.length
  answers.set('run-stop', { ...RUN, id: 'run-stop' })
  const view = await mount(h(RunPanelView, { runId: 'run-stop', sessionId: 's1', bot, actions: { stopWorkflow: id => stopped.push(id) } }))
  t.after(view.unmount)
  askedBefore = asked.length
  await view.click(view.$('.bt-run-danger'))
  assert.deepEqual(stopped, [])
  await view.click(view.$('.bt-run-danger'))
  assert.deepEqual(stopped, ['run-stop'])
  assert.equal(asked.length, askedBefore + 1)
  answers.set('run-done', { ...RUN, id: 'run-done', status: 'completed', phase: null, log: [], phases: RUN.phases.map(phase => ({ ...phase, state: 'done' })) })
  const done = await mount(h(RunPanelView, { runId: 'run-done', sessionId: 's1', bot, actions: { workflowAgain: () => {}, workflowSave: () => {} } }))
  t.after(done.unmount)
  assert.equal(textOf(done.$('.bt-rp-status')), 'Workflow completed')
  assert.deepEqual(texts(done, '.bt-rp-sect .bt-rp-text'), ['The run finished. Its result went back to the conversation.'])
  assert.equal(done.$('.bt-run-danger'), null)
  assert.deepEqual(texts(done, '.bt-rp-actions button'), ['Save as workflow', 'Run again'])
  answers.set('run-failed', { ...RUN, id: 'run-failed', status: 'failed', phase: null, log: [], phases: [RUN.phases[0], { ...RUN.phases[1], state: 'failed' }, RUN.phases[2]] })
  const failed = await mount(h(RunPanelView, { runId: 'run-failed', sessionId: 's1', bot, actions: {} }))
  t.after(failed.unmount)
  assert.equal(textOf(failed.$('.bt-rp-text.bt-rp-bad')), '1 subagents failed: subagent-3')
  answers.set('run-lost', { ...RUN, id: 'run-lost', status: 'interrupted', reason: 'restarted', phase: null, log: [], phases: [RUN.phases[0], { ...RUN.phases[1], state: 'interrupted' }, RUN.phases[2]] })
  const lost = await mount(h(RunPanelView, { runId: 'run-lost', sessionId: 's1', bot, actions: {} }))
  t.after(lost.unmount)
  assert.equal(textOf(lost.$('.bt-rp-sect .bt-rp-text')), 'Interrupted in “Read” · Anbot restarted while it ran')
  // Until the host answers, the panel only says it is reading.
  const waiting = await mount(h(RunPanelView, { runId: 'run-nowhere', sessionId: 's1', bot, actions: {} }))
  t.after(waiting.unmount)
  assert.equal(textOf(waiting.$('.bt-rp-empty')), 'Loading')
})

test('the monitor view lines the phases up with every subagent, and moves between runs', async (t) => {
  answers.set('run-monitor', { ...RUN, id: 'run-monitor' })
  const acted = []
  const runs = [{ id: 'run-monitor', botId: 'a', sessionId: 's1', name: RUN.name, status: 'running', number: 2, count: 3 }, { id: 'run-other', botId: 'a', sessionId: 's1', name: 'Release notes', status: 'running', number: 1, count: 2 }]
  const actions = { stopWorkflow: () => {}, openRunDetail: (...args) => acted.push(['detail', ...args]), openRunMonitor: (...args) => acted.push(['monitor', ...args]), closeRunSurface: () => acted.push(['close']) }
  const view = await mount(h(RunSurface, { surface: { surface: 'monitor', runId: 'run-monitor', sessionId: 's1', botId: 'a' }, runs, roster, actions }))
  t.after(view.unmount)
  const layer = view.$('.bt-run-layer')
  assert.ok(layer)
  assert.equal(layer.firstElementChild.className, 'bt-scrim')
  assert.equal(view.$('.bt-run-dialog').getAttribute('aria-modal'), 'true')
  assert.equal(textOf(view.$('.bt-run-dialog .bt-rp-status')), 'Workflow running 2/3')
  assert.equal(textOf(view.$('.bt-rm-title .bt-rp-meta')), '1/3 phases · 4 subagents · 9.4M tokens · 1 files')
  // Every subagent of a phase is in its column, not two of them.
  const columns = view.$$('.bt-rm-col')
  assert.deepEqual(columns.map(col => [col.dataset.s, textOf(col.querySelector('.bt-rm-count')), textOf(col.querySelector('.bt-rm-col-t'))]), [['done', '1/1', 'Pick'], ['active', '2/3', 'Read'], ['pending', 'Not started', 'Write']])
  assert.deepEqual([...columns[1].querySelectorAll('.bt-rm-agent')].map(row => [row.dataset.s, row.querySelector('.bt-rm-name').textContent, row.title]),
    [['done', 'subagent-2', 'subagent-2 · 1m 5s'], ['failed', 'subagent-3', 'subagent-3 · Failed'], ['live', 'subagent-4', 'subagent-4 · Now']])
  assert.equal(textOf(columns[2].querySelector('.bt-rm-wait')), 'No subagent yet')
  assert.equal(view.$$('.bt-swim-arts .bt-run-art').length, 1)
  // Other runs that are going sit beside the title; one of them opens in its place.
  assert.deepEqual(view.$$('.bt-rm-run').map(chip => [textOf(chip), chip.getAttribute('aria-pressed')]), [['Competitor issue survey2/3', 'true'], ['Release notes1/2', 'false']])
  await view.click(view.$$('.bt-rm-run')[1])
  assert.deepEqual(acted, [['monitor', 'run-other', 's1']])
  // Stopping asks first here as well; the detail opens for this very run.
  await view.click(view.$('.bt-rm-acts .bt-run-danger'))
  assert.equal(acted.length, 1)
  await view.click(view.$$('.bt-rm-acts button').find(button => textOf(button) === 'Run detail'))
  await view.click(view.$('.bt-rm-acts .bt-icon-btn'))
  assert.deepEqual(acted.slice(1), [['detail', 'run-monitor', 's1'], ['close']])
  // Escape and the scrim close it too.
  await view.key('Escape')
  await act(async () => { view.$('.bt-scrim').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })) })
  assert.deepEqual(acted.slice(3), [['close'], ['close']])
})

test('the run detail indexes the phases and opens each card on demand', async (t) => {
  answers.set('run-detail', { ...RUN, id: 'run-detail' })
  const acted = []
  const view = await mount(h(RunSurface, { surface: { surface: 'detail', runId: 'run-detail', sessionId: 's1', botId: 'a' }, runs: [], roster, actions: { stopWorkflow: () => {}, closeRunSurface: () => acted.push('close') } }))
  t.after(view.unmount)
  assert.equal(view.$('.bt-run-dialog').getAttribute('aria-label'), 'Run detail')
  assert.equal(textOf(view.$('.bt-rd-title')), 'Competitor issue survey')
  assert.deepEqual(texts(view, '.bt-rd-item').map((text, index) => `${index + 1}:${text}`), ['1:01Pick1/1', '2:02Read2/3', '3:03WriteNot started'])
  assert.deepEqual(texts(view, '.bt-rd-stat'), ['4Subagents', '1Phases', '9.4MTokens', '1Artifacts'])
  assert.deepEqual(view.$$('.bt-rd-hist i').map(bar => bar.dataset.s), ['done', 'active', 'pending'])
  // Cards that need the eye start open; done and unreached ones start closed.
  assert.deepEqual(view.$$('.bt-rd-card').map(card => [card.dataset.s, card.dataset.open]), [['done', 'false'], ['active', 'true'], ['pending', 'false']])
  assert.equal(view.$$('.bt-rd-card')[2].querySelector('.bt-rd-card-m'), null)
  const ticks = view.$$('.bt-rd-card')[1].querySelectorAll('.bt-rd-tick')
  assert.deepEqual([...ticks].map(tick => tick.dataset.s), ['done', 'bad', 'live'])
  assert.deepEqual([...view.$$('.bt-rd-card')[1].querySelectorAll('.bt-rd-cell')].map(cell => [cell.dataset.s, cell.querySelector('.bt-rd-cell-name').textContent, cell.querySelector('.bt-rd-cell-state').textContent]),
    [['done', 'subagent-2', '1m 5s'], ['failed', 'subagent-3', 'Failed'], ['live', 'subagent-4', 'Now']])
  // The index opens a phase's card; the bar opens or closes them all.
  await view.click(view.$$('.bt-rd-item')[0])
  assert.equal(view.$$('.bt-rd-card')[0].dataset.open, 'true')
  assert.equal(textOf(view.$('.bt-rd-bar-acts .bt-soft')), 'Expand all')
  await view.click(view.$('.bt-rd-bar-acts .bt-soft'))
  assert.deepEqual(view.$$('.bt-rd-card').map(card => card.dataset.open), ['true', 'true', 'true'])
  assert.equal(textOf(view.$('.bt-rd-bar-acts .bt-soft')), 'Collapse all')
  await view.click(view.$('.bt-rd-bar-acts .bt-soft'))
  assert.deepEqual(view.$$('.bt-rd-card').map(card => card.dataset.open), ['false', 'false', 'false'])
  assert.deepEqual(texts(view, '.bt-rd-outcome .bt-rp-text'), ['Reading cline', 'Reading aider'])
  await view.click(view.$('.bt-rd-bar-acts .bt-icon-btn'))
  assert.deepEqual(acted, ['close'])
})

test('a workflow saved from the dialog shows in the Definition tab that is already open', async (t) => {
  let defs = []
  routes.set('workflow-definitions', () => ({ ok: true, value: defs }))
  routes.set('workflow-run-save', (payload) => {
    defs = [{ id: 'notes-survey', name: payload.name, description: '', phases: [] }]
    return { ok: true, value: { saved: true, definition: defs[0] } }
  })
  t.after(() => { routes.delete('workflow-definitions'); routes.delete('workflow-run-save') })
  answers.set('run-live', { ...RUN, id: 'run-live', status: 'completed', phase: null, script: 'return 1' })
  const panel = await mount(h(RunPanelView, { runId: 'run-live', sessionId: 's1', bot, actions: {} }))
  t.after(panel.unmount)
  await panel.click(panel.$$('.bt-rp-tab')[2])
  assert.equal(panel.$('.bt-rp-saved'), null)
  const dialog = await mount(h(RunSaveDialog, { target: { runId: 'run-live', sessionId: 's1' }, actions: {} }))
  t.after(dialog.unmount)
  const name = dialog.$('input.bt-rs-input')
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(name, 'Notes survey')
    name.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await act(async () => { dialog.$('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  // The list reads again without the tab being reopened.
  assert.equal(textOf(panel.$('.bt-rp-saved-name')), 'Notes survey')
})

const wait = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
// The smallest surface: what `useRun` gives for one run.
function Probe({ runId }) {
  const run = useRun(runId, 's1')
  return h('span', null, run === null ? 'none' : `${run.id}:${run.status}`)
}
const readsOf = runId => asked.filter(entry => entry.endpoint === 'workflow-run' && entry.payload.runId === runId).length

test('a surface that moves to another run reads that run again while it goes', async (t) => {
  answers.set('probe-a', { ...RUN, id: 'probe-a', status: 'completed', phase: null })
  answers.set('probe-b', { ...RUN, id: 'probe-b' })
  // The new run takes a moment to arrive, as it does over a real connection.
  routes.set('workflow-run', payload => (payload.runId === 'probe-b'
    ? new Promise(resolve => setTimeout(() => resolve({ ok: true, value: answers.get('probe-b') }), 30))
    : { ok: true, value: answers.get(payload.runId) ?? null }))
  t.after(() => routes.delete('workflow-run'))
  const view = await mount(h(Probe, { runId: 'probe-a' }))
  t.after(view.unmount)
  assert.equal(textOf(view.container.firstChild), 'probe-a:completed')
  await view.render(h(Probe, { runId: 'probe-b' }))
  // The run shown before is not passed off as the new one while it is being read.
  assert.equal(textOf(view.container.firstChild), 'none')
  await wait(60)
  assert.equal(textOf(view.container.firstChild), 'probe-b:running')
  const first = readsOf('probe-b')
  await wait(1500)
  assert.ok(readsOf('probe-b') > first, `read ${readsOf('probe-b')} times after the switch, was ${first}`)
})

test('a hidden window stops asking, and asks again once it is shown', async (t) => {
  answers.set('probe-c', { ...RUN, id: 'probe-c' })
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  const view = await mount(h(Probe, { runId: 'probe-c' }))
  t.after(() => { delete document.hidden; return view.unmount() })
  await wait(50)
  assert.equal(readsOf('probe-c'), 0)
  Object.defineProperty(document, 'hidden', { value: false, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  await wait(50)
  assert.equal(textOf(view.container.firstChild), 'probe-c:running')
})

test('a window that goes hidden while it is reading stops until it is shown again', async (t) => {
  answers.set('probe-d', { ...RUN, id: 'probe-d' })
  const view = await mount(h(Probe, { runId: 'probe-d' }))
  t.after(() => { delete document.hidden; return view.unmount() })
  await wait(50)
  const visible = readsOf('probe-d')
  assert.ok(visible >= 1)
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  // Longer than one polling interval: nothing may be asked while the window is hidden.
  await wait(1500)
  assert.equal(readsOf('probe-d'), visible)
  Object.defineProperty(document, 'hidden', { value: false, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  await wait(50)
  assert.equal(readsOf('probe-d'), visible + 1)
  // Two wakes in a row while a read is still on its way start no second chain: after a
  // full interval there is one more read, not two.
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  Object.defineProperty(document, 'hidden', { value: false, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  await wait(20)
  const woken = readsOf('probe-d')
  await wait(1350)
  assert.ok(readsOf('probe-d') <= woken + 1, `${readsOf('probe-d') - woken} reads after a wake, at most one expected`)
})

test('a run the host keeps not answering for is given up on after a few tries', async (t) => {
  const view = await mount(h(Probe, { runId: 'probe-nowhere' }))
  t.after(view.unmount)
  // Three more tries, one every RETRY_MS, and then no more.
  await wait(8300)
  const gaveUp = readsOf('probe-nowhere')
  await wait(2700)
  assert.ok(gaveUp > 0 && readsOf('probe-nowhere') === gaveUp, `read ${readsOf('probe-nowhere')} times, ${gaveUp} before waiting on`)
})

test('the panel reads the run again once an action has done its work, not while it is on its way', async (t) => {
  let release
  answers.set('run-slow', { ...RUN, id: 'run-slow' })
  const view = await mount(h(RunPanelView, { runId: 'run-slow', sessionId: 's1', bot, actions: { stopWorkflow: () => new Promise(resolve => { release = resolve }) } }))
  t.after(view.unmount)
  await view.click(view.$('.bt-run-danger'))
  await view.click(view.$('.bt-run-danger'))
  const before = readsOf('run-slow')
  await wait(60)
  assert.equal(readsOf('run-slow'), before)
  await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 30)) })
  assert.equal(readsOf('run-slow'), before + 1)
})

test('the surfaces are wired into the panel, the overlays and the header', () => {
  const read = name => readFileSync(clientPath(name), 'utf8')
  assert.match(read('index.js'), /\[RUN_PANEL_CSS, 'workflow-panel'\]/)
  assert.match(read('index.js'), /workflowAgain: async \(runId, sessionId\)/)
  assert.match(read('index.js'), /workflowSave: \(runId, sessionId\)/)
  assert.match(read('overlays.js'), /h\(RunSurface, \{ surface: runSurface, runs, roster, leaving: runSurfaceLeaving, actions \}\)/)
  assert.match(read('overlays.js'), /h\(RunSaveDialog, \{ target: workflowSave, leaving: workflowSaveLeaving, actions \}\)/)
  assert.match(read('overlays.js'), /task: ui\.task, run: ui\.run \} : null/)
  assert.match(read('browser-pane.js'), /view === 'run' && runShown\s+\? h\('div', \{ key: `run:\$\{runShown\.runId\}`/)
  assert.match(read('browser-pane.js'), /'aria-selected': view === 'run', className: 'bt-ptab bt-ptab-btn'/)
  assert.match(read('header.js'), /className: 'bt-island-chip bt-run-chip'/)
  assert.match(read('team-actions.js'), /view: 'run', run: \{ runId, botId: bot\?\.id, sessionId \}/)
})

test('the save dialog handles name collisions and saved workflows can be run or deleted', async (t) => {
  answers.set('run-save', { ...RUN, id: 'run-save', definitionId: 'repo-survey', script: "phase('Pick')\nreturn 1" })
  const saveCalls = []
  routes.set('workflow-run-save', (payload) => {
    saveCalls.push(payload)
    if (payload.overwrite !== true) return { ok: true, value: { saved: false, exists: true, id: 'competitor-issue-survey' } }
    return { ok: true, value: { saved: true, definition: { id: 'competitor-issue-survey', name: payload.name } } }
  })
  const savedEvents = []
  const dialog = await mount(h(RunSaveDialog, {
    target: { runId: 'run-save', sessionId: 's1' },
    actions: { closeWorkflowSave: () => {}, onWorkflowSaved: (...args) => savedEvents.push(args) },
  }))
  t.after(async () => { routes.delete('workflow-run-save'); await dialog.unmount() })
  assert.equal(dialog.$('input.bt-rs-input').value, 'Competitor issue survey')
  assert.equal(textOf(dialog.$('.bt-rs-hint')), 'workflows/competitor-issue-survey.wf.js')
  assert.equal(textOf(dialog.$('.bt-rs-primary')), 'Save')
  // First submit hits a name collision and flips the button to Overwrite.
  await act(async () => { dialog.$('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(saveCalls[0].overwrite, false)
  assert.equal(textOf(dialog.$('.bt-rs-err')), 'A workflow with this name already exists.')
  assert.equal(textOf(dialog.$('.bt-rs-primary')), 'Overwrite')
  // Second submit sends overwrite: true and fires onWorkflowSaved.
  await act(async () => { dialog.$('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(saveCalls[1].overwrite, true)
  assert.deepEqual(savedEvents, [['run-save', { id: 'competitor-issue-survey', name: 'Competitor issue survey' }]])
  // Definition tab lists saved workflows, runs one, and asks before deleting.
  let defs = [{ id: 'repo-survey', name: 'Repo survey', description: 'Check repos', phases: [{ title: 'Pick' }], source: 'project', hash: 'abcdef0123456789' }]
  const removed = []
  const ran = []
  routes.set('workflow-definitions', () => ({ ok: true, value: defs }))
  routes.set('workflow-definition-remove', ({ id }) => { removed.push(id); defs = defs.filter(d => d.id !== id); return { ok: true, value: { removed: true, id } } })
  t.after(() => { routes.delete('workflow-definitions'); routes.delete('workflow-definition-remove') })
  const panel = await mount(h(RunPanelView, { runId: 'run-save', sessionId: 's1', bot, actions: { workflowRunDefinition: (...args) => ran.push(args) } }))
  t.after(panel.unmount)
  await panel.click(panel.$$('.bt-rp-tab')[2])
  assert.match(panel.$$('.bt-rp-kv').map(textOf).join('|'), /Saved workflow \(repo-survey\.wf\.js\)/)
  assert.deepEqual(texts(panel, '.bt-rp-saved-name'), ['Repo survey'])
  await panel.click(panel.$('.bt-rp-saved-acts button'))
  assert.deepEqual(ran, [['repo-survey', 'a', 'project', undefined]])
  const delBtn = panel.$$('.bt-rp-saved-acts button')[1]
  await panel.click(delBtn)
  assert.equal(textOf(delBtn), 'Confirm delete')
  assert.deepEqual(removed, [])
  await panel.click(delBtn)
  assert.deepEqual(removed, ['repo-survey'])
  assert.equal(panel.$('.bt-rp-saved'), null)
})

test('the run detail says from which step it resumed, what it asked and filled, and offers the resume', async (t) => {
  const stopped = {
    ...RUN, id: 'run-resume-detail', status: 'interrupted', resumedFrom: 'run-before', resumedStep: 2,
    resumable: { ok: true, step: 2, reused: 1 },
    holes: [{ name: 'plan', prompt: 'Write the plan from the notes', state: 'filled' }],
    questions: [
      { questionId: 'q1', seq: 2, label: 'b', question: 'Which file is the source?', evidence: 'Two files match the name.', state: 'answered', answer: 'Use notes/a.md.' },
      { questionId: 'q2', seq: 3, label: 'c', question: 'Anything else?', evidence: 'none', state: 'timeout' },
    ],
  }
  answers.set('run-resume-detail', stopped)
  const resumed = []
  const view = await mount(h(RunSurface, {
    surface: { surface: 'detail', runId: 'run-resume-detail', sessionId: 's1' }, runs: [], roster,
    actions: { closeRunSurface() {}, workflowResume: (...args) => resumed.push(args), workflowAgain() {} },
  }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-rp-resume')), 'Resumed from step 2')
  assert.deepEqual(texts(view, '.bt-rp-ask-k'), ['Hole “plan”', 'b', 'c'])
  assert.deepEqual(texts(view, '.bt-rp-ask-s'), ['Filled', 'Answered', 'No answer'])
  const asks = texts(view, '.bt-rp-ask').join('|')
  assert.match(asks, /Write the plan from the notes/)
  assert.match(asks, /Use notes\/a\.md\./)
  const resume = view.$$('.bt-rd-foot button').find(button => textOf(button) === 'Resume')
  assert.ok(resume, 'the detail does not offer the resume')
  await view.click(resume)
  assert.deepEqual(resumed, [['run-resume-detail', 's1']])
})

test('the save dialog starts from the run budget, saves an edited one, and clears it when left empty', async (t) => {
  answers.set('run-budget', { ...RUN, id: 'run-budget', budget: 50_000, used: 34_300, script: 'return 1' })
  const saveCalls = []
  routes.set('workflow-run-save', (payload) => {
    saveCalls.push(payload)
    return { ok: true, value: { saved: true, definition: { id: 'budget-saved', name: payload.name } } }
  })
  t.after(() => { routes.delete('workflow-run-save'); answers.delete('run-budget') })
  const dialog = await mount(h(RunSaveDialog, { target: { runId: 'run-budget', sessionId: 's1' }, actions: {} }))
  t.after(dialog.unmount)
  assert.equal(dialog.$('.bt-wf-budget input').value, '50000')
  // A value that is not a whole count is refused here; nothing reaches the host.
  await dialog.type(dialog.$('.bt-wf-budget input'), '1.5')
  await act(async () => { dialog.$('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(saveCalls.length, 0)
  assert.match(textOf(dialog.$('.bt-rs-err')), /whole number of tokens above zero/)
  await dialog.type(dialog.$('.bt-wf-budget input'), '120000')
  await act(async () => { dialog.$('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(saveCalls[0].budget, 120_000)
  // An empty field saves no ceiling at all.
  await dialog.type(dialog.$('.bt-wf-budget input'), '')
  await act(async () => { dialog.$('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(saveCalls[1].budget, null)
})
