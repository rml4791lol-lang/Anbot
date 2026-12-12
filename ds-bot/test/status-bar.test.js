import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { installLocale } from '../src/client/i18n.js'
import { SAY } from '../src/features/reply-view/client/status-model.js'
import { checks } from '../scripts/style-debt.mjs'
import { clientPath } from './source-path.mjs'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLCanvasElement = dom.window.HTMLCanvasElement
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.MutationObserver = dom.window.MutationObserver
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
dom.window.HTMLCanvasElement.prototype.getContext = () => null
const sense = { reduce: false }
dom.window.matchMedia = query => ({ matches: /reduced-motion/.test(query) ? sense.reduce : false, media: query, addEventListener() {}, removeEventListener() {} })
const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { STATUS_BAR_CSS, StatusBar, StatusLine, anchorOf, placeSeat, turnEventsOf } = await import('../src/features/reply-view/client/status-bar.js')

// ----------
// The session's events, in the shapes a real DSH Session writes (as read off the test bench).
// The turn: a read, a test run that fails, an edit, a test run that passes, the reply.
const T = 1796569077000
let seq = 0
const ev = (type, data, after = 0) => ({ type, seq: (seq += 1), time: T + after, data })
const started = (turn = 9) => { seq = 0; return [ev('turn/start', { turn }), ev('step/start', { turn, step: 1 }, 10)] }
const call = (id, name, input, after, turn = 9, step = 1, said = []) => [
  ev('assistant/message', { turn, step, message: { role: 'assistant', content: [...said, { type: 'tool-call', id, name, arguments: JSON.stringify(input) }] } }, after - 1),
  ev('tool/call', { turn, step, callId: id, name, arguments: JSON.stringify(input) }, after),
]
const result = (id, text, after, turn = 9, step = 1, { isError = false, meta } = {}) => [
  ev('tool/result', { turn, step, message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text }], isError }, ...(meta === undefined ? {} : { meta }) }, after),
]
const readNotes = after => [
  ...call('c1', 'read', { file_path: 'notes.md' }, after, 9, 1, [{ type: 'reasoning', text: '先看一眼说明' }]),
  ...result('c1', '<path>/w/notes.md</path>\n<type>file</type>\n<content>\n1: # Notes\n2: \n3: The greeting should name the person.\n4: Keep it to one line.\n\n(End of file - total 4 lines)\n</content>', after + 20, 9, 1, { meta: { path: '/w/notes.md', totalLines: 4 } }),
  ev('step/end', { turn: 9, step: 1 }, after + 25),
]
const TEST = 'node --test greet.test.mjs'
const FAIL_OUT = '✖ greet names the person (0.6ms)\nℹ tests 1\nℹ pass 0\nℹ fail 1\n\n[exit code: 1]'
const PASS_OUT = '✔ greet names the person (0.29ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n'
const runCalled = (id, after, step) => [ev('step/start', { turn: 9, step }, after), ...call(id, 'bash', { command: TEST, description: 'Run the greeting tests' }, after + 300, 9, step)]
const runDone = (id, after, step, pass) => [...result(id, pass ? PASS_OUT : FAIL_OUT, after, 9, step), ev('step/end', { turn: 9, step }, after + 5)]
const fix = (after, step) => [
  ev('step/start', { turn: 9, step }, after),
  ...call('c4', 'edit', { file_path: 'greet.mjs', old_string: 'Hello, !', new_string: 'Hello, ${name}!' }, after + 100, 9, step),
  ...result('c4', 'The file /w/greet.mjs has been updated successfully.', after + 200, 9, step, { meta: { path: '/w/greet.mjs', diffs: [{ path: '/w/greet.mjs', oldText: 'export function greet(name) {\n  return `Hello, !`\n}', newText: 'export function greet(name) {\n  return `Hello, ${name}!`\n}' }] } }),
  ev('step/end', { turn: 9, step }, after + 205),
]
const reply = (after, step, text = '做完了，一共 3 步。') => [
  ev('step/start', { turn: 9, step }, after),
  ev('assistant/message', { turn: 9, step, message: { role: 'assistant', content: [{ type: 'text', text }] } }, after + 350),
  ev('step/end', { turn: 9, step }, after + 360),
]
// The turn two steps in: the read is over, the first test run is going.
const underway = () => [...started(), ...readNotes(1000), ...runCalled('c3', 1100, 2)]
// The rest of it, from the first run's result to the turn's end.
const rest = (reason = { kind: 'completed' }, endAfter = 3500) => [...runDone('c3', 2300, 2, false), ...fix(2400, 3), ...runCalled('c5', 2500, 4), ...runDone('c5', 3000, 4, true), ...reply(3100, 5), ev('turn/end', { turn: 9, reason }, endAfter)]
const whole = () => [...underway(), ...rest()]

// ----------
// The transcript column as the shell draws it: rows inside the slot, the running status at the end.
function transcript() {
  document.body.innerHTML = [
    '<div data-conversation-scroll><div data-chat-flow>',
    '<div data-slot="conversation.chat.flow">',
    '<div id="user" data-chat-flow-kind="user" data-chat-turn="9">hi</div>',
    '<div id="process" data-chat-flow-kind="turn-process" data-chat-turn="9"></div>',
    '<div id="seats" data-step-process></div>',
    '<div id="reply" data-chat-flow-kind="assistant-step" data-chat-turn="9"></div>',
    '</div>',
    '<div id="running" data-chat-running></div>',
    '</div></div>',
  ].join('')
}

// A session's event source that a test feeds by hand.
function fakeSource() {
  let snapshot = { entries: [], hasMore: false, change: undefined }
  const listeners = new Set()
  const push = entries => {
    snapshot = { ...snapshot, entries: [...snapshot.entries, ...entries], change: { kind: 'append', entries } }
    for (const listener of listeners) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    emit: events => push(events.map(event => ({ type: 'event', event }))),
    chunk: type => push([{ type: 'transient', event: { type: 'assistant/live-chunk', seq: (seq += 1), time: T + 3050, data: { turn: 9, step: 4, chunk: { type } } } }]),
  }
}

const bot = { id: 'b1', name: 'Kai', color: 'gray' }
const room = { id: 'r1', name: 'Crew', color: 'gray', members: [] }
function world({ roster } = {}) {
  // A Bot's own chat is keyed by its Session id, as the roster is on the bench.
  const state = { running: true, live: {}, work: { bots: {}, turns: {}, canBackground: {}, steered: {}, rooms: {} }, roster: roster ?? { byId: { s1: bot }, roomsById: {}, exchangeTurns: {}, prefs: {} } }
  const source = fakeSource()
  const cleared = []
  const moved = []
  const hooks = {
    sessionId: 's1',
    useRoster: select => select(state.roster),
    useSessionStatus: select => select(new Map([['s1', { running: state.running }]])),
    useLive: select => select(state.live),
    useSession: select => select(undefined),
    useWork: select => select(state.work),
    actions: {
      clearLive: id => cleared.push(id),
      starSessionSource: () => source,
      moveToBackground: (botId, sessionId, turn) => moved.push({ botId, sessionId, turn }),
      reportError() {},
    },
  }
  return { state, source, hooks, cleared, moved }
}

const textOf = node => (node === null ? null : node.textContent.replace(/\s+/g, ' ').trim())
const bar = () => document.querySelector('.bt-status')
const rows = () => [...document.querySelectorAll('.bt-status-row')]
const fold = () => bar()?.dataset.fold
const nowText = () => bar()?.querySelector('.bt-status-now')?.dataset.text
const seat = () => document.querySelector('.bt-status-seat')

// A locale service on one language, enough for `installLocale`: it registers Anbot's
// dictionaries and hands `t()` the active one.
function localeOf(active) {
  const dicts = new Map()
  return {
    register(ns, lang, dict) {
      if (!dicts.has(ns)) dicts.set(ns, new Map())
      dicts.get(ns).set(lang.toLowerCase(), dict)
      return () => {}
    },
    bind: ns => (key, params) => {
      const text = dicts.get(ns)?.get(active)?.[key] ?? key
      return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text
    },
    getLocale: () => ({ active, locales: [] }),
  }
}
const inSeat = () => document.getElementById('process')?.nextElementSibling?.className === 'bt-status-seat'

// A failed assertion can leave a mounted bar behind; its clock and observers would keep
// the test process open, so every test unmounts what it mounted.
const opened = new Set()
afterEach(async () => {
  for (const view of opened) await view.unmount()
  opened.clear()
})

async function mount(world) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const draw = () => act(async () => { root.render(h(StatusBar, world.hooks)) })
  await draw()
  const view = {
    draw,
    async set(patch) { Object.assign(world.state, patch); await draw() },
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    flush: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) }),
    wait: ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) }),
    async unmount() {
      if (!opened.delete(view)) return
      await act(async () => { root.unmount(); container.remove() })
    },
  }
  opened.add(view)
  view.waitFor = async (predicate, passes = 60) => {
    for (let pass = 0; pass < passes; pass += 1) {
      if (predicate()) return true
      await view.flush()
    }
    return predicate()
  }
  return view
}

async function openBar(events, roster) {
  transcript()
  const it = world(roster === undefined ? undefined : { roster })
  it.source.emit(events)
  const view = await mount(it)
  // The bar is drawn before the first event is read, so wait for the turn itself.
  assert.ok(await view.waitFor(() => bar()?.dataset.turn === '9'), 'the bar opens on the turn')
  assert.equal(bar().dataset.state, 'running')
  return { ...it, view }
}

// The bar is one line until the person opens it: a click on the line opens the card of steps.
async function openCard(view) {
  await view.click(bar().querySelector('.bt-status-bar'))
  assert.ok(await view.waitFor(() => fold() === '0'), 'the card opens')
}

// ----------
// The seat: the shell draws a turn as [message][process row][step rows][reply], and the bar
// belongs right after the process row, so it reads above the reply.
test('the seat goes right after the running turn’s process row, and before the reply', () => {
  transcript()
  const seat = document.createElement('div')
  seat.className = 'bt-status-seat'
  assert.equal(placeSeat(seat, document.querySelector('[data-chat-flow]'), 9), true)
  assert.ok(inSeat())
  assert.equal(document.getElementById('seats').previousElementSibling, seat)
  // Placing it again moves nothing.
  assert.equal(placeSeat(seat, document.querySelector('[data-chat-flow]'), 9), true)
  assert.ok(inSeat())
  assert.equal(document.querySelectorAll('.bt-status-seat').length, 1)
})

test('the seat finds its turn among earlier turns and follows the row when the transcript redraws', () => {
  transcript()
  document.querySelector('[data-slot]').insertAdjacentHTML('afterbegin', '<div data-chat-flow-kind="turn-process" data-chat-turn="8" id="old"></div>')
  const seat = document.createElement('div')
  seat.className = 'bt-status-seat'
  placeSeat(seat, document.querySelector('[data-chat-flow]'), 9)
  assert.ok(inSeat(), 'turn 9, not the last row that happens to be there')
  // The shell replaces its rows: the anchor is a new node with the same turn, and a
  // later redraw puts another row between it and the seat.
  const fresh = document.createElement('div')
  fresh.id = 'process'
  fresh.dataset.chatFlowKind = 'turn-process'
  fresh.dataset.chatTurn = '9'
  document.getElementById('process').replaceWith(fresh)
  const stepRow = document.createElement('div')
  fresh.after(stepRow)
  assert.ok(!inSeat(), 'another row moved in after the process row')
  placeSeat(seat, document.querySelector('[data-chat-flow]'), 9)
  assert.ok(inSeat())
  assert.equal(anchorOf(document.querySelector('[data-chat-flow]'), 9), fresh)
})

test('a turn without a process row puts the seat before the running status; a line of no turn goes to the end', () => {
  document.body.innerHTML = '<div data-chat-flow><div data-slot="conversation.chat.flow"><div id="user" data-chat-flow-kind="user"></div></div><div id="running" data-chat-running></div></div>'
  const flow = document.querySelector('[data-chat-flow]')
  const seat = document.createElement('div')
  seat.className = 'bt-status-seat'
  assert.equal(anchorOf(flow, 9), document.querySelector('[data-slot]'))
  assert.equal(placeSeat(seat, flow, 9), true)
  assert.equal(document.getElementById('running').previousElementSibling, seat)
  seat.remove()
  assert.equal(anchorOf(flow), flow.lastElementChild)
  assert.equal(placeSeat(seat, flow), true)
  assert.equal(flow.lastElementChild, seat)
  document.getElementById('running').remove()
  assert.equal(anchorOf(flow, 9), flow.lastElementChild)
  assert.equal(anchorOf(null, 9), null)
  assert.equal(placeSeat(seat, null, 9), false)
})

// ----------
test('while a turn runs the bar is one line above the reply, and its card has one row a step, each saying its real action', async () => {
  const { view } = await openBar(underway())
  const root = bar()
  assert.deepEqual([root.dataset.state, root.dataset.fold, root.dataset.turn, root.dataset.partial], ['running', '1', '9', '0'])
  assert.ok(inSeat(), 'the bar sits between the process row and the step rows')
  // One line by default: the step it is on, in its own words, and none of the steps.
  assert.ok(SAY.run.some(key => key.replace('{target}', TEST) === nowText()), nowText())
  assert.equal(root.querySelector('.bt-status-bar').getAttribute('role'), 'button')
  assert.equal(root.querySelector('.bt-status-body').hasAttribute('inert'), true)
  await openCard(view)
  assert.equal(textOf(root.querySelector('.bt-status-title')), 'Kai is working')
  assert.equal(textOf(root.querySelector('.bt-status-count')), '2 steps')

  // D-133: model thoughts stay internal — the open list only shows real work.
  assert.equal(rows().length, 2, 'thought rows are not listed')
  assert.ok(rows().every(row => row.dataset.kind !== 'think'), 'no think row in the open list')
  const [read, run] = rows()
  // read notes.md, and "Read 4 lines" from the result's own "(End of file - total 4 lines)".
  assert.deepEqual([read.dataset.kind, read.dataset.state, read.dataset.step], ['look', 'done', '1'])
  assert.deepEqual([read.dataset.action, read.querySelector('.bt-status-detail').dataset.detail, read.querySelector('.bt-status-cat').textContent], ['read', 'notes.md', 'Reading'])
  assert.deepEqual([textOf(read.querySelector('.bt-status-res')), read.querySelector('.bt-status-res').dataset.no], ['Read 4 lines', undefined])
  assert.equal(read.dataset.say, 'Reading · notes.md · Read 4 lines')
  // node --test greet.test.mjs is still going: its row says what the model said it was for, and no result.
  assert.deepEqual([run.dataset.kind, run.dataset.state, run.dataset.step], ['check', 'run', '2'])
  assert.deepEqual([run.dataset.action, run.querySelector('.bt-status-detail').dataset.detail], ['run', 'Run the greeting tests'])
  assert.equal(textOf(run.querySelector('.bt-status-cat')), 'Running a command')
  assert.equal(run.querySelector('.bt-status-res'), null)
  assert.ok(run.querySelector('.bt-status-icon svg'), 'a kind icon leads the row')
  assert.equal(root.querySelectorAll('.bt-star').length, 2)
  await view.unmount()
  assert.equal(seat(), null, 'the seat leaves with the bar')
})

test('the open list names each kind of step in the interface language', async () => {
  const off = installLocale(localeOf('zh'))
  try {
    const { view } = await openBar([...underway(), ev('step/start', { turn: 9, step: 3 }, 1500), ...call('c9', 'delegate_work', { to: 'b2' }, 1510, 9, 3)])
    await openCard(view)
    // D-133: no 思考 row; real work only.
    // t200: a delegation row in the opened list is one plain Chinese sentence.
    assert.deepEqual(rows().map(row => textOf(row.querySelector('.bt-status-cat'))), ['读取', '运行命令', '正在派一单给b2'])
    assert.match(rows()[0].dataset.say, /^读取 · notes\.md/)
    await view.unmount()
  } finally {
    off()
  }
})

test('a turn that ends on a question says it waits for the person, in the interface language, without the tool’s own words', async () => {
  const off = installLocale(localeOf('zh'))
  try {
    const asked = () => [
      ...call('c9', 'ask_user', { question: '下一步怎么走？', options: [{ label: '现在告诉我目标' }, { label: '先搁着' }] }, 1100),
      ...result('c9', 'The card is on screen; the user\'s answer arrives as their next message.', 1120),
      ev('step/end', { turn: 9, step: 1 }, 1125),
    ]
    const { view, source, state } = await openBar([...started(), ...asked().slice(0, 2)])
    // While the card call is on its way the line already says what it waits for, and the row
    // behind it says what was asked, in full.
    assert.ok(await view.waitFor(() => rows().some(row => row.dataset.action === 'ask')), 'the question has its own row')
    assert.equal(nowText(), '等你回答')
    const going = rows().at(-1)
    assert.deepEqual([going.dataset.action, textOf(going.querySelector('.bt-status-cat')), going.querySelector('.bt-status-detail').dataset.detail, textOf(going.querySelector('.bt-status-res'))], ['ask', '提问', '下一步怎么走？', '等你回答'])

    source.emit([...asked().slice(2), ev('turn/end', { turn: 9, reason: { kind: 'completed' } }, 1200)])
    state.running = false
    await view.draw()
    assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done' && fold() === '1'), 'it is one line')
    assert.equal(textOf(bar().querySelector('.bt-status-title')), '这一轮停下来等你决定。')
    assert.equal(nowText(), '等你回答')
    // The person opens it to read the question.
    await openCard(view)
    const row = rows().at(-1)
    assert.equal(row.dataset.say, '提问 · 下一步怎么走？ · 等你回答')
    assert.equal(row.querySelector('.bt-status-res').dataset.warn, 'true')
    assert.equal(bar().dataset.ask, '')
    assert.doesNotMatch(bar().textContent, /The card is on screen|Output:/, 'the tool’s own words stay out of the bar')
    await view.unmount()
  } finally {
    off()
  }
})

// The turn the owner saw: a question card, a bookkeeping call, and a step that only spoke.
function askedTurn() {
  return [
    ...started(),
    ...call('c9', 'ask_user', { question: '三份坏日志要现在修吗？原件已备份' }, 1000),
    ...result('c9', 'The card is on screen; the user\'s answer arrives as their next message.', 1020),
    ev('step/end', { turn: 9, step: 1 }, 1025),
    ev('step/start', { turn: 9, step: 2 }, 1090),
    ...call('c2', 'advisor_adopt', { items: [0, 1, 2, 3, 4] }, 1100, 9, 2),
    ...result('c2', 'Recorded: item 0, 1, 2, 3, 4 of adv:1 adopted.', 1120, 9, 2),
    ev('step/end', { turn: 9, step: 2 }, 1125),
    ...reply(1200, 3, '[PASS]'),
    ev('turn/end', { turn: 9, reason: { kind: 'completed' } }, 1400),
  ]
}

// The header's number is the number of rows under it: a step that only spoke leaves no row,
// so it is not counted (the owner saw "3 steps" over two rows).
test('the header counts the rows the card lists, and a step that only spoke leaves no row', async () => {
  const events = askedTurn()
  const { view, source, state } = await openBar(events.slice(0, -1))
  source.emit(events.slice(-1))
  state.running = false
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done'), 'the turn is over')
  await openCard(view)
  // Three steps, two of them leave a row, and the header says two.
  assert.equal(rows().length, 2)
  assert.equal(textOf(bar().querySelector('.bt-status-count')).split(' · ')[0], '2 steps')
  await view.unmount()
})

test('a finished bookkeeping call does not read as working and does not name the tool', async () => {
  const off = installLocale(localeOf('zh'))
  try {
    const events = askedTurn()
    const { view, source, state } = await openBar(events.slice(0, -1))
    source.emit(events.slice(-1))
    state.running = false
    await view.draw()
    assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done'), 'the turn is over')
    await openCard(view)
    const row = rows().at(-1)
    assert.equal(row.dataset.action, 'team')
    assert.doesNotMatch(textOf(row), /进行中|Working/, 'a step that is over is not working')
    assert.doesNotMatch(textOf(row), /advisor_adopt/, 'the tool\'s own name stays inside')
    assert.match(textOf(row), /顾问/, textOf(row))
    await view.unmount()
  } finally {
    off()
  }
})

test('a question card that is closed stops the bar from waiting, and is not repeated', async () => {
  const off = installLocale(localeOf('zh'))
  try {
    const events = askedTurn()
    const roster = { byId: { s1: bot }, roomsById: {}, exchangeTurns: {}, prefs: {}, closedCards: { s1: { c9: 'dismissed' } } }
    const { view, source, state } = await openBar(events.slice(0, -1), roster)
    source.emit(events.slice(-1))
    state.running = false
    await view.draw()
    assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done'), 'the turn is over')
    // The title does not say the turn waits for a decision, and the line does not wait.
    assert.equal(textOf(bar().querySelector('.bt-status-title')), '这一轮')
    assert.notEqual(nowText(), '等你回答')
    await openCard(view)
    const row = rows().find(row => row.dataset.action === 'ask')
    assert.equal(row.dataset.say, '提问 · 已关闭')
    assert.doesNotMatch(row.dataset.say, /三份坏日志/, 'the question is not repeated')
    assert.doesNotMatch(bar().textContent, /等你回答|停下来等你决定/)
    await view.unmount()
  } finally {
    off()
  }
})

test('a closed card does not leave the folded line waiting while the turn still runs', async () => {
  const off = installLocale(localeOf('zh'))
  try {
    // The card is closed and the turn is still going: the folded line is the one the owner
    // reads without opening anything, so it must not say the answer is still awaited.
    // The question is the last row the turn left: the owner's case, where the card closed
    // and the turn goes on.
    const events = [
      ...started(),
      ...call('c9', 'ask_user', { question: '三份坏日志要现在修吗？原件已备份' }, 1000),
      ...result('c9', 'The card is on screen; the user\'s answer arrives as their next message.', 1020),
      ev('step/end', { turn: 9, step: 1 }, 1025),
    ]
    const roster = { byId: { s1: bot }, roomsById: {}, exchangeTurns: {}, prefs: {}, closedCards: { s1: { c9: 'answered' } } }
    const { view, source } = await openBar(events.slice(0, -1), roster)
    source.emit(events.slice(-1))
    await view.draw()
    assert.ok(await view.waitFor(() => fold() === '1'), 'the card starts folded')
    assert.notEqual(nowText(), '等你回答')
    assert.match(nowText(), /已回答|已关闭/, nowText())
    await view.unmount()
  } finally {
    off()
  }
})

test('the turn\'s own numbers read on a line of their own', async () => {
  const off = installLocale(localeOf('zh'))
  try {
    const { view, source, state } = await openBar(underway())
    source.emit(rest())
    state.running = false
    await view.draw()
    assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done'), 'the turn is over')
    await openCard(view)
    // Four calls, one step that thought, two calls that touched a file.
    assert.equal(textOf(bar().querySelector('.bt-status-activity')), '4 次操作 · 1 次思考 · 2 个文件')
    await view.unmount()
  } finally {
    off()
  }
})

test('a member line says what it is doing when a teammate delegates before saying anything', async () => {
  transcript()
  const crew = [
    { id: 'b1', name: 'Kai', color: 'gray' },
    { id: 'b2', name: 'Nia', color: 'blue' },
  ]
  const it = world({ roster: { byId: { b1: crew[0], b2: crew[1] }, roomsById: { s1: room }, exchangeTurns: {}, prefs: {} } })
  it.state.work.rooms = { r1: [{ botId: 'b2', since: Date.now() - 3000, tool: 'delegate_work' }] }
  const view = await mount(it)
  assert.ok(await view.waitFor(() => document.querySelectorAll('.bt-members .bt-status').length === 1), 'one line for the member')
  assert.equal(document.querySelector('.bt-members .bt-status-now').dataset.text, 'Delegating to another Bot')
  await view.unmount()
})

test('streamed chunks leave the turn’s event list as it was, so the turn is not read again for each chunk', () => {
  const entries = underway().map(event => ({ type: 'event', event }))
  const first = turnEventsOf(entries)
  assert.equal(first.events.length, entries.length)
  for (let i = 0; i < 60; i += 1) {
    entries.push({ type: 'transient', event: { type: 'assistant/live-chunk', seq: 1000 + i, data: { chunk: { type: 'text-delta' } } } })
    assert.equal(turnEventsOf(entries, first), first, `chunk ${i} rebuilds nothing`)
  }
  entries.push({ type: 'event', event: ev('step/end', { turn: 9, step: 2 }, 4000) })
  const next = turnEventsOf(entries, first)
  assert.notEqual(next, first, 'a durable event is read')
  assert.equal(next.events.at(-1).type, 'step/end')
})

test('Collapse folds the card into one line that says what is going on now; the line unfolds on click', async () => {
  const { view, source } = await openBar(underway())
  await openCard(view)
  await view.click(bar().querySelector('.bt-status-fold'))
  assert.ok(await view.waitFor(() => fold() === '1'), 'it folds')
  assert.ok(SAY.run.some(key => key.replace('{target}', TEST) === nowText()), nowText())
  assert.equal(bar().querySelector('.bt-status-bar').getAttribute('role'), 'button')
  assert.equal(bar().querySelector('.bt-status-bar').getAttribute('aria-label'), 'Expand the steps of this turn')
  assert.ok(bar().querySelector('.bt-status-body').hasAttribute('inert'), 'the folded steps are not reached by keyboard or reader')
  assert.ok(inSeat(), 'folding does not move it')

  // Folded, the line keeps up: the run fails and the edit starts.
  source.emit([...runDone('c3', 2300, 2, false), ...fix(2400, 3).slice(0, 3)])
  assert.ok(await view.waitFor(() => bar().querySelectorAll('.bt-star').length === 3))
  assert.equal(fold(), '1')
  assert.ok(SAY.edit.some(key => key.replace('{target}', 'greet.mjs') === nowText()), nowText())
  assert.deepEqual([...bar().querySelectorAll('.bt-star')].map(dot => dot.dataset.state), ['done', 'fail', 'run'])

  await view.click(bar().querySelector('.bt-status-bar'))
  assert.ok(await view.waitFor(() => fold() === '0'), 'it unfolds again')
  assert.equal(rows().length, 3, 'the read, the failed run and the edit — no thought row')
  assert.equal(bar().querySelector('.bt-status-body').hasAttribute('inert'), false)
  await view.unmount()
})

test('when the turn ends the bar is one line with a summary, and stays above the reply', async () => {
  const { view, source, state, cleared } = await openBar(underway())
  source.emit(rest())
  state.running = false
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done' && fold() === '1'), 'it is one line')
  assert.equal(textOf(bar().querySelector('.bt-status-title')), 'This turn')
  assert.equal(nowText(), 'Looked at 1 place, Changed 1 place, Checks pass now')
  assert.equal(textOf(bar().querySelector('.bt-status-now')), 'Looked at 1 place, Changed 1 place, Checks pass now')
  assert.equal(textOf(bar().querySelector('.bt-status-clock')), '0:03')
  assert.equal(bar().querySelector('.bt-status-bg'), null, 'nothing to move to the background once the turn is over')
  assert.ok(inSeat(), 'the summary line reads above the reply')
  assert.equal(rows().length, 4, 'the real steps are under the fold; thoughts stay internal')
  assert.ok(rows().every(row => row.dataset.kind !== 'think'))
  assert.deepEqual([textOf(rows()[1].querySelector('.bt-status-res')), rows()[1].querySelector('.bt-status-res').dataset.no], ['Exit code 1', ''])
  assert.deepEqual([...bar().querySelectorAll('.bt-star')].map(dot => dot.dataset.state), ['done', 'fail', 'done', 'done', 'done'])
  assert.deepEqual(cleared, ['s1'], "the host's live notes end with the run, as before")
  // Opened again, the finished turn says how long it took.
  await view.click(bar().querySelector('.bt-status-bar'))
  assert.ok(await view.waitFor(() => fold() === '0'))
  assert.equal(textOf(bar().querySelector('.bt-status-count')), '4 steps · 0:03')
  await view.unmount()
})

test('a failed turn says at which step it failed', async () => {
  const { view, source, state } = await openBar(underway())
  source.emit([ev('turn/end', { turn: 9, reason: { kind: 'error' } }, 1500)])
  state.running = false
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'failed' && fold() === '1'))
  assert.equal(textOf(bar().querySelector('.bt-status-title')), 'Failed')
  assert.equal(nowText(), 'Failed at step 2 · 0:01')
  const failed = rows()[1]
  assert.equal(failed.dataset.state, 'fail')
  assert.deepEqual([textOf(failed.querySelector('.bt-status-res')), failed.querySelector('.bt-status-res').dataset.no], ['Failed', ''])
  await view.unmount()
})

test('a stopped turn says at which step it stopped, and that step says so', async () => {
  const { view, source, state } = await openBar(underway())
  source.emit([ev('turn/end', { turn: 9, reason: { kind: 'aborted' } }, 1500)])
  state.running = false
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'stopped' && fold() === '1'))
  assert.equal(nowText(), 'Stopped at step 2 · 0:01')
  // The person unfolds to see where it stopped.
  await view.click(bar().querySelector('.bt-status-bar'))
  assert.ok(await view.waitFor(() => fold() === '0'))
  const stopped = rows()[1]
  assert.equal(stopped.dataset.state, 'stop')
  assert.match(stopped.dataset.say, /^Stopped here · /)
  assert.equal(textOf(stopped.querySelector('.bt-status-res')), 'Finished steps are kept')
  await view.unmount()
})

test('a turn that only talks steps aside for its reply and leaves no line', async () => {
  const { view, source, state } = await openBar(started())
  assert.equal(textOf(bar().querySelector('.bt-status-title')), 'Kai is working')
  // A turn with no row of its own says no count: there is nothing under the number.
  assert.equal(bar().querySelector('.bt-status-count'), null)
  // The first words of the reply are on their way: the card steps aside, as the row did.
  source.chunk('text-delta')
  assert.ok(await view.waitFor(() => bar() === null), 'the card leaves while the reply streams')
  source.emit([...reply(600, 1, '今天是 12 月 5 日，周六。'), ev('turn/end', { turn: 9, reason: { kind: 'completed' } }, 1000)])
  state.running = false
  await view.draw()
  await view.flush()
  assert.equal(bar(), null, 'and comes back as no line')
  assert.equal(seat(), null)
  await view.unmount()
})

test('a turn that ended before the bar was open draws nothing', async () => {
  transcript()
  const old = world()
  old.source.emit(whole())
  old.state.running = false
  const late = await mount(old)
  await late.flush()
  assert.equal(bar(), null)
  await late.unmount()
})

test('a new turn starts as one line again, whatever the person did with the last one', async () => {
  const { view, source, state } = await openBar(whole().slice(0, -1))
  source.emit([whole().at(-1)])
  state.running = false
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done' && fold() === '1'), 'the first turn ends')
  assert.equal(nowText(), 'Looked at 1 place, Changed 1 place, Checks pass now')
  // The person opens the finished turn's card, and leaves it open.
  await openCard(view)

  source.emit([ev('turn/start', { turn: 10 }), ev('step/start', { turn: 10, step: 1 }, 10)])
  state.running = true
  await view.draw()
  // D-133: a new turn starts folded too.
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'running' && fold() === '1'))
  assert.equal(bar().dataset.turn, '10')
  assert.ok(SAY.think.includes(nowText()), nowText())
  assert.equal(bar().querySelectorAll('.bt-star').length, 1, "last turn's stars are gone")
  // D-133: nothing real has started in the new turn, so there is no card to open yet: the
  // bar is the one-line form, and thoughts never reach the list.
  assert.equal(bar().getAttribute('data-line'), '')
  assert.equal(bar().querySelector('.bt-status-body'), null)
  assert.equal(rows().length, 0, 'think rows are not listed')
  assert.ok(SAY.think.includes(nowText()), nowText())
  assert.equal(bar().querySelectorAll('.bt-star').length, 1, "last turn's stars are gone")

  await view.unmount()
})

test('a card the person opened stays open when the turn ends, until they close it', async () => {
  const { view, source, state } = await openBar(underway())
  await openCard(view)
  source.emit(rest())
  state.running = false
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.dataset.state === 'done'))
  // Longer than the old hold: nothing closes it by itself.
  await view.wait(900)
  assert.equal(fold(), '0')
  await view.click(bar().querySelector('.bt-status-fold'))
  assert.ok(await view.waitFor(() => fold() === '1'))
  await view.unmount()
})

test('model thoughts stay internal: the open list never shows the reasoning text', async () => {
  transcript()
  const it = world()
  it.source.emit([
    ev('turn/start', { turn: 9 }), ev('step/start', { turn: 9, step: 1 }),
    ev('assistant/message', { turn: 9, step: 1, message: { role: 'assistant', content: [{ type: 'reasoning', text: 'First I need the layout.\nThen the wording.' }] } }),
  ])
  const view = await mount(it)
  assert.ok(await view.waitFor(() => bar()?.dataset.fold === '1'))
  // Think-only: one-line form, nothing to expand into, and never the English reasoning text.
  assert.equal(bar().getAttribute('data-line'), '', 'think-only stays the one-line form')
  assert.ok(!nowText().includes('First I need the layout'), nowText())
  assert.ok(!bar().textContent.includes('First I need the layout'), 'English reasoning is not on the card')
  assert.equal(rows().length, 0, 'no think row listed')
  // After a real step starts, the card can open — still without the thought text.
  it.source.emit([
    ...call('c1', 'read', { file_path: 'notes.md' }, 500, 9, 1),
    ...result('c1', 'ok', 520, 9, 1, { meta: { path: '/w/notes.md', totalLines: 1 } }),
  ])
  await view.draw()
  assert.ok(await view.waitFor(() => bar()?.getAttribute('data-line') === null || !bar()?.hasAttribute('data-line')))
  await view.click(bar().querySelector('.bt-status-bar'))
  assert.ok(await view.waitFor(() => fold() === '0'), 'opened after real work')
  assert.ok(rows().every(row => row.dataset.kind !== 'think'))
  assert.ok(!bar().textContent.includes('First I need the layout'), 'English reasoning stays hidden when opened')
  await view.unmount()
})
test('the open list keeps to the latest six steps and counts the rest above', async () => {
  transcript()
  const it = world()
  const many = (n) => {
    const events = [ev('turn/start', { turn: 9 })]
    for (let i = 1; i <= n; i += 1) {
      events.push(ev('step/start', { turn: 9, step: i }, i * 100))
      events.push(...call(`m${i}`, 'bash', { command: `echo ${i}`, description: `Step ${i}` }, i * 100 + 10, 9, i))
      if (i < n) events.push(...result(`m${i}`, 'ok', i * 100 + 20, 9, i), ev('step/end', { turn: 9, step: i }, i * 100 + 30))
    }
    return events
  }
  it.source.emit(many(8))
  const view = await mount(it)
  assert.ok(await view.waitFor(() => rows().length === 6), 'six rows are drawn')
  await openCard(view)
  assert.deepEqual([rows()[0].dataset.step, rows().at(-1).dataset.step], ['3', '8'])
  assert.equal(textOf(bar().querySelector('.bt-status-more')), '2 more above')
  assert.equal(textOf(bar().querySelector('.bt-status-count')), '8 steps')
  await view.unmount()
})

test('before the first step is known the bar is one line that says it is working', async () => {
  const { view } = await openBar([ev('turn/start', { turn: 9 })])
  assert.equal(rows().length, 0, 'there is no step to list yet')
  assert.equal(fold(), '1')
  assert.equal(bar().getAttribute('data-line'), '')
  assert.equal(nowText(), 'Kai is working')
  assert.equal(bar().querySelector('.bt-status-body'), null)
  assert.equal(bar().querySelector('.bt-status-count'), null)
  await view.unmount()
})

test('a window that starts inside the turn claims no count', async () => {
  transcript()
  const it = world()
  const events = [...underway(), ...runDone('c3', 2300, 2, false), ...fix(2400, 3)].filter(event => event.type !== 'turn/start')
  it.source.emit(events)
  const view = await mount(it)
  assert.ok(await view.waitFor(() => bar()?.dataset.turn === '9'))
  assert.equal(bar().dataset.state, 'running')
  assert.equal(bar().dataset.partial, '1')
  assert.equal(bar().querySelector('.bt-status-count'), null)
  assert.equal(rows().length, 3, 'real work only; thoughts stay internal')
  await view.unmount()
})

test('nothing new for two minutes is said on the step that is running', async () => {
  const { view } = await openBar(underway())
  await view.set({ work: { bots: { b1: { possiblyStalled: true } }, turns: {}, canBackground: {}, steered: {}, rooms: {} } })
  const note = bar().querySelector('.bt-status-row[data-state="run"] .bt-status-res')
  assert.equal(textOf(note), 'Nothing new for 2 minutes')
  assert.equal(note.dataset.warn, 'true')
  await view.unmount()
})

test('Move to background is offered in the open card once a turn has run for nine seconds', async () => {
  const { view, moved } = await openBar([...started(), ...readNotes(9500)])
  // The events are nine seconds old by their own clock; the host says when the turn began.
  // The one line offers nothing: the action is in the card, as on the prototype.
  await view.set({ work: { bots: {}, turns: { s1: Date.now() - 10000 }, canBackground: { s1: { botId: 'b1', turn: 9 } }, steered: {}, rooms: {} } })
  assert.equal(bar().querySelector('.bt-status-bg'), null)
  await openCard(view)
  await view.set({ work: { bots: {}, turns: { s1: Date.now() - 4000 }, canBackground: { s1: { botId: 'b1', turn: 9 } }, steered: {}, rooms: {} } })
  assert.equal(bar().querySelector('.bt-status-bg'), null)
  await view.set({ work: { bots: {}, turns: { s1: Date.now() - 10000 }, canBackground: { s1: { botId: 'b1', turn: 9 } }, steered: {}, rooms: {} } })
  assert.equal(textOf(bar().querySelector('.bt-status-bg')), 'Move to background')
  await view.click(bar().querySelector('.bt-status-bg'))
  assert.deepEqual(moved, [{ botId: 'b1', sessionId: 's1', turn: 9 }])
  // The host cannot move it: nothing is offered.
  await view.set({ work: { bots: {}, turns: { s1: Date.now() - 10000 }, canBackground: {}, steered: {}, rooms: {} } })
  assert.equal(bar().querySelector('.bt-status-bg'), null)
  await view.unmount()
})

test('a turn moved to the background keeps one folded line until the next turn', async () => {
  const { view, moved } = await openBar([...started(), ...readNotes(9500)])
  await view.set({ work: { bots: {}, turns: { s1: Date.now() - 10000 }, canBackground: { s1: { botId: 'b1', turn: 9 } }, steered: {}, rooms: {} } })
  await openCard(view)
  const before = nowText()
  await view.click(bar().querySelector('.bt-status-bar'))
  assert.ok(await view.waitFor(() => fold() === '0'), 'opened')
  await view.click(bar().querySelector('.bt-status-bg'))
  // The host hands the turn to a background task: this chat is no longer running it.
  await view.set({ running: false, work: { bots: {}, turns: {}, canBackground: {}, steered: {}, rooms: {} } })
  assert.ok(await view.waitFor(() => fold() === '1'), 'it folds into one line')
  assert.ok(bar() !== null, 'and the line stays')
  assert.equal(nowText(), before, 'it keeps the words it had when it moved')
  assert.equal(bar().querySelector('.bt-status-bg'), null)
  assert.equal(document.querySelector('.bt-typing'), null, 'no old typing row takes its place')
  assert.deepEqual(moved, [{ botId: 'b1', sessionId: 's1', turn: 9 }])
  await view.unmount()
})

test('reduced motion folds at once, without gathering the rows', async () => {
  sense.reduce = true
  let view
  try {
    view = (await openBar(underway())).view
    await openCard(view)
    assert.equal(bar().hasAttribute('data-gather'), false)
    await view.click(bar().querySelector('.bt-status-bar'))
    assert.ok(await view.waitFor(() => fold() === '0'), 'opened')
    await view.click(bar().querySelector('.bt-status-fold'))
    assert.ok(await view.waitFor(() => fold() === '1'))
    assert.equal(bar().hasAttribute('data-gather'), false, 'no gather phase')
  } finally {
    sense.reduce = false
    await view?.unmount()
  }
})

test('a narrow column drops the background action, then the count, then the clocks', () => {
  assert.match(STATUS_BAR_CSS, /\.bt-status-seat\{[^}]*container:bt-status\/inline-size/)
  assert.match(STATUS_BAR_CSS, /@container bt-status \(max-width:380px\)\{\.bt-status-bg\{display:none\}\}/)
  assert.match(STATUS_BAR_CSS, /@container bt-status \(max-width:320px\)\{\.bt-status-count\{display:none\}\}/)
  assert.match(STATUS_BAR_CSS, /@container bt-status \(max-width:280px\)\{\.bt-status-cat,\.bt-status-sep\{display:none\}\}/)
  assert.match(STATUS_BAR_CSS, /@container bt-status \(max-width:240px\)\{\.bt-status-act\{display:none\}\.bt-status-clock\{display:none\}\}/)
})

test('the sheet uses only the theme’s colors, the radius tiers and the shared springs', () => {
  // The gate reads the source, as it reads every client sheet: the built text holds the
  // springs motion.js expands to, which the gate counts as its own.
  const source = readFileSync(clientPath('status-bar.js'), 'utf8')
  assert.deepEqual(checks.colors('status-bar.js', source), [])
  assert.deepEqual(checks.radii('status-bar.js', source), [])
  assert.deepEqual(checks.springs('status-bar.js', source), [])
  // The open list keeps to the latest few steps, as the owner's running-turn list does.
  assert.match(STATUS_BAR_CSS, /\.bt-status-list\{[^}]*max-height:192px/)
})

test('under reduced motion the bar only fades', () => {
  const block = STATUS_BAR_CSS.slice(STATUS_BAR_CSS.indexOf('@media (prefers-reduced-motion:reduce){'))
  assert.match(block, /\.bt-status\{animation-name:bt-veil-in;/, 'the card fades in, it does not rise')
  assert.match(block, /\.bt-status-row,\.bt-status-res\{animation-name:bt-veil-in;transition:opacity \.16s ease\}/, 'rows fade; nothing of them travels')
  assert.doesNotMatch(block, /bt-status-ignite|bt-status-twinkle/, 'nothing ignites or twinkles')
  assert.match(block, /\.bt-status-head\{transition:none\}/, 'the head does not slide between the card and the line')
  assert.match(block, /\.bt-status-body\{transition:opacity \.16s ease\}/)
  assert.doesNotMatch(block, /grid-template-rows[^}]*transition|transition:[^;]*grid/, 'the fold does not slide shut')
  assert.match(STATUS_BAR_CSS, /body\[data-bt-effects=off\] :is\(\.bt-status,\.bt-status \*\)\{animation:none!important;transition:none!important\}/)
})

test('a room shows one line per member at work, each saying its own real call', async () => {
  transcript()
  const crew = [
    { id: 'b1', name: 'Kai', color: 'gray' },
    { id: 'b2', name: 'Nia', color: 'blue' },
  ]
  const it = world({ roster: { byId: { b1: crew[0], b2: crew[1] }, roomsById: { s1: room }, exchangeTurns: {}, prefs: {} } })
  it.state.work.rooms = { r1: [
    { botId: 'b1', since: Date.now() - 41000, tool: 'bash', target: 'npm test' },
    { botId: 'b2', since: Date.now() - 12000, tool: 'read', target: 'notes.md' },
  ] }
  const view = await mount(it)
  assert.ok(await view.waitFor(() => document.querySelectorAll('.bt-members .bt-status').length === 2), 'one line per member')
  const lines = [...document.querySelectorAll('.bt-members .bt-status')]
  assert.equal(lines[0].querySelector('.bt-status-now').dataset.text, 'Letting npm test run')
  assert.equal(lines[0].querySelector('.bt-status-clock').textContent, '0:41')
  assert.equal(lines[1].querySelector('.bt-status-now').dataset.text, 'Taking a look at notes.md')
  assert.equal(lines[1].querySelector('.bt-status-clock').textContent, '0:12')
  assert.equal(lines[0].querySelectorAll('.bt-star').length, 1, 'each line shows the star of the call it is on')
  assert.equal(lines[1].querySelector('.bt-star').dataset.kind, 'look')
  assert.equal(document.querySelector('[data-chat-flow]').lastElementChild, seat(), 'the lines sit at the end of the column')
  // When the members stop, the block fades and leaves.
  it.state.work.rooms = {}
  await view.draw()
  assert.ok(await view.waitFor(() => document.querySelector('.bt-members') === null), 'the lines leave')
  await view.unmount()
})

test('a room keeps one line at the end of its column, saying what its own turn is doing', async () => {
  transcript()
  const it = world({ roster: { byId: {}, roomsById: { s1: room }, exchangeTurns: {}, prefs: {} } })
  it.state.live = { s1: { t1: { label: 'Calling in Kai', state: 'orbit', at: 5 } } }
  const view = await mount(it)
  assert.ok(await view.waitFor(() => bar()?.dataset.fold === '1'))
  assert.equal(bar().querySelector('.bt-status-body'), null, 'a room shows no trail')
  assert.equal(nowText(), 'Calling in Kai')
  assert.equal(document.querySelector('[data-chat-flow]').lastElementChild, seat(), 'the line sits at the end of the column')
  assert.equal(bar().querySelectorAll('.bt-star').length, 1)
  // A room's own turn that relays says nothing here: the members' lines speak.
  it.state.live = { s1: { t1: { relay: true, state: 'orbit', at: 5 } } }
  await view.draw()
  assert.ok(await view.waitFor(() => bar() === null))
  await view.unmount()
})

test('a hidden turn takes the one line, with a thought', async () => {
  transcript()
  const it = world()
  it.state.roster.exchangeTurns = { s1: [9] }
  it.source.emit(underway())
  const view = await mount(it)
  assert.ok(await view.waitFor(() => bar()?.dataset.turn === '9' && bar().dataset.fold === '1'))
  assert.equal(bar().querySelector('.bt-status-body'), null)
  assert.ok(SAY.think.includes(nowText()), nowText())
  await view.unmount()
})

test('the one-line form on its own takes a mark, a text, a time and stars', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(h(StatusLine, { mark: h('i', { className: 'bt-mark' }), text: 'Reading notes.md', at: Date.now() - 65000, stars: [{ id: 'a', kind: 'look', state: 'run' }] })) })
  const line = container.querySelector('.bt-status')
  assert.equal(line.dataset.fold, '1')
  assert.equal(textOf(line.querySelector('.bt-status-now')), 'Reading notes.md')
  assert.equal(line.querySelector('.bt-status-clock').textContent, '1:05')
  assert.equal(line.querySelector('.bt-stars').getAttribute('aria-hidden'), 'true')
  assert.equal(line.querySelector('.bt-status-bar').getAttribute('role'), null, 'a line that opens into nothing is no button')
  await act(async () => { root.unmount(); container.remove() })
})

test('the bar is as wide as its words, nothing in it is cut off, and a question’s list grows to fit', () => {
  // As wide as its words, never the whole column; the open card is a fixed, narrow width.
  assert.match(STATUS_BAR_CSS, /\.bt-status\{[^}]*width:fit-content;max-width:min\(100%,480px\)/)
  assert.match(STATUS_BAR_CSS, /\.bt-status\[data-fold="0"\]\{width:min\(100%,480px\)\}/)
  // No text is cut into a half sentence: nothing in the bar uses text-overflow.
  assert.doesNotMatch(STATUS_BAR_CSS, /text-overflow/)
  // What the model wrote wraps instead: the words of a step, the title of the card, the line.
  assert.match(STATUS_BAR_CSS, /\.bt-status-detail\{[^}]*overflow-wrap:anywhere/)
  assert.match(STATUS_BAR_CSS, /\.bt-status-title\{[^}]*overflow-wrap:anywhere/)
  assert.match(STATUS_BAR_CSS, /\.bt-status-now\{[^}]*overflow-wrap:anywhere/)
  // A question waits on the person: its list has no height limit.
  assert.match(STATUS_BAR_CSS, /\.bt-status\[data-ask\] \.bt-status-list\{max-height:none\}/)
  // The turn's own numbers wrap inside the card; they are never cut and never widen it.
  assert.match(STATUS_BAR_CSS, /\.bt-status-activity\{[^}]*overflow-wrap:break-word/)
  assert.doesNotMatch(STATUS_BAR_CSS, /text-overflow/)
})

test('a line that cannot say a long target in one line names the kind of step; the card says it in full', async () => {
  const command = 'node --test --test-timeout=120000 test/status-bar.test.js test/status-model.test.js'
  const path = 'ds-bot/src/client/panels/and/a/few/more/folders/status-bar-with-a-long-name-for-the-test.js'
  const { view, source } = await openBar([
    ...started(),
    ...call('c1', 'bash', { command, description: 'Run the status bar tests' }, 100, 9, 1),
    ...result('c1', 'ok', 120, 9, 1), ev('step/end', { turn: 9, step: 1 }, 125),
  ])
  // The command is too long for one line: the line says the kind, never half a command.
  assert.equal(nowText(), 'Running a command')
  assert.doesNotMatch(nowText(), /…/)
  source.emit([
    ev('step/start', { turn: 9, step: 2 }, 200),
    ...call('c2', 'read', { file_path: path }, 210, 9, 2),
    ...result('c2', '<content>\n1: x\n\n(End of file - total 1 lines)\n</content>', 220, 9, 2), ev('step/end', { turn: 9, step: 2 }, 225),
  ])
  assert.ok(await view.waitFor(() => rows().length === 2))
  // So is the path.
  assert.equal(nowText(), 'Reading')
  await openCard(view)
  const [run, read] = rows()
  assert.deepEqual([run.dataset.action, run.querySelector('.bt-status-detail').dataset.detail, run.querySelector('.bt-status-res')], ['run', 'Run the status bar tests', null])
  // The path is whole, however deep it sits.
  assert.equal(read.querySelector('.bt-status-detail').dataset.detail, path)
  await view.unmount()
})
test('a turn the window does not draw still reaches the bar', async () => {
  const { view, source } = await openBar(started())
  const frame = globalThis.requestAnimationFrame
  const cancel = globalThis.cancelAnimationFrame
  // A covered or minimised window draws no frame, so a frame callback never comes.
  globalThis.requestAnimationFrame = () => 0
  globalThis.cancelAnimationFrame = () => {}
  try {
    source.emit(readNotes(1000))
    await view.wait(300)
    // The turn reaches the bar with no frame drawn. Thoughts stay out of the list (D-133).
    assert.deepEqual(rows().map(row => row.dataset.say), ['Reading · notes.md · Read 4 lines'])
  } finally {
    globalThis.requestAnimationFrame = frame
    globalThis.cancelAnimationFrame = cancel
  }
  await view.unmount()
})
