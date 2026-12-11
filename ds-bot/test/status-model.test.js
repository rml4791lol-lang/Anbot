import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DICTIONARY } from '../src/client/i18n.js'
import { ACTIVITY, SAY, STATUS_TEXT, SUMMARY, activityLine, cardStateOf, doingPhraseOf, durationOf, listedRows, mmss, pick, summaryOf, turnStatusOf } from '../src/features/reply-view/client/status-model.js'

// The status bar reads the session events the star map reads (star-trace.js), so the
// fixtures have the shapes a real DSH Session writes, as read off the test bench.
const T = 1796569077000
let seq = 0
const ev = (type, data, after = 0, extra = {}) => ({ type, seq: (seq += 1), time: T + after, data, ...extra })
const started = (turn = 9) => [ev('turn/start', { turn }), ev('step/start', { turn, step: 1 }, 10)]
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
const testsFail = (after, step = 2) => [
  ev('step/start', { turn: 9, step }, after),
  ...call('c3', 'bash', { command: TEST, description: 'Run the greeting tests' }, after + 300, 9, step),
  ev('job/registered', { jobId: 'bash-a1', kind: 'bash', label: TEST, toolCall: { callId: 'c3', rootCallId: 'c3' } }, after + 310),
  ev('job/settled', { jobId: 'bash-a1', kind: 'bash', status: 'completed', detail: 'exit code: 1', toolCall: { callId: 'c3', rootCallId: 'c3' } }, after + 500),
  ...result('c3', '✖ greet names the person (0.6ms)\nℹ tests 1\nℹ pass 0\nℹ fail 1\n\n[exit code: 1]', after + 505, 9, step, { meta: { cwd: '/w' } }),
  ev('step/end', { turn: 9, step }, after + 510),
]
const fix = (after, step) => [
  ev('step/start', { turn: 9, step }, after),
  ...call('c4', 'edit', { file_path: 'greet.mjs', old_string: 'Hello, !', new_string: 'Hello, ${name}!' }, after + 300, 9, step),
  ...result('c4', 'The file /w/greet.mjs has been updated successfully.', after + 20, 9, step, { meta: { path: '/w/greet.mjs', diffs: [{ path: '/w/greet.mjs', oldText: 'export function greet(name) {\n  return `Hello, !`\n}', newText: 'export function greet(name) {\n  return `Hello, ${name}!`\n}' }] } }),
  ev('step/end', { turn: 9, step }, after + 25),
]
const testsPass = (after, step) => [
  ev('step/start', { turn: 9, step }, after),
  ...call('c5', 'bash', { command: TEST, description: 'Run the greeting tests again' }, after + 300, 9, step),
  ...result('c5', '✔ greet names the person (0.29ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n', after + 200, 9, step),
  ev('step/end', { turn: 9, step }, after + 205),
]
const reply = (after, step, text = '依次做完了，一共 3 步。') => [
  ev('step/start', { turn: 9, step }, after),
  ev('assistant/message', { turn: 9, step, message: { role: 'assistant', content: [{ type: 'text', text }] } }, after + 350),
  ev('step/end', { turn: 9, step }, after + 360),
]
const ended = (reason, after = 2600) => ev('turn/end', { turn: 9, reason }, after)
const whole = () => [...started(), ...readNotes(1000), ...testsFail(1100, 2), ...fix(1700, 3), ...testsPass(1900, 4), ...reply(2200, 5), ended({ kind: 'completed' })]
const fresh = () => { seq = 0 }

const text = (part, dictionary) => {
  if (!part) return ''
  const value = dictionary?.[part.key] ?? part.key
  return value.replace(/\{(\w+)\}/g, (match, name) => (name in (part.params ?? {}) ? String(part.params[name]) : match))
}
const zh = DICTIONARY.zh
const rowsOf = (events, options) => turnStatusOf(events, options).rows

// What a row says comes from the call itself: the tool's name and what it was pointed at.
test('each row says what the call really is, read from the tool name and its arguments', () => {
  fresh()
  const status = turnStatusOf(whole())
  assert.deepEqual([status.state, status.turn, status.partial, status.count, status.worked], ['done', 9, false, 4, true])
  const rows = status.rows
  assert.deepEqual(rows.map(row => [row.kind, row.state]), [['think', 'done'], ['look', 'done'], ['check', 'fail'], ['change', 'done'], ['check', 'done'], ['think', 'done']])
  // The thought that led to the read is its own row, then the read itself.
  assert.ok(SAY.think.includes(rows[0].say.key))
  assert.equal(rows[0].thought, '先看一眼说明')

  // read notes.md, and "Read 4 lines" from the result's own "(End of file - total 4 lines)".
  assert.equal(rows[1].say.params.target, 'notes.md')
  assert.ok(SAY.read.includes(rows[1].say.key), rows[1].say.key)
  assert.match(text(rows[1].say, zh), /notes\.md/)
  assert.deepEqual([rows[1].outcome.key, rows[1].outcome.params], ['Read {count} lines', { count: '4' }])

  // node --test greet.test.mjs: the command is the fact, the model's description rides along.
  assert.equal(rows[2].say.params.target, TEST)
  assert.ok(SAY.run.includes(rows[2].say.key))
  assert.equal(rows[2].note, 'Run the greeting tests')
  // The tool's own words are not quoted: the row keeps the exit code instead.
  assert.deepEqual([rows[2].outcome, rows[2].exit], [null, 1])

  // edit greet.mjs: +1 −1, counted from the result's own diffs.
  assert.equal(rows[3].say.params.target, 'greet.mjs')
  assert.ok(SAY.edit.includes(rows[3].say.key))
  assert.deepEqual([rows[3].outcome.key, rows[3].outcome.params], ['+{added} −{removed}', { added: 1, removed: 1 }])

  // The second run passed; its result says "1 passed".
  assert.equal(rows[4].outcome.key, '{passed} passed')
  // The reply is the turn's last row: a thought, not an action.
  assert.ok(SAY.reply.includes(rows[5].say.key))
})

test('while a call runs its row is running, with the clock from the call and no result yet', () => {
  fresh()
  const rows = rowsOf([...started(), ...readNotes(1000), ev('step/start', { turn: 9, step: 2 }, 1100), ...call('c3', 'bash', { command: TEST, description: 'Run the greeting tests' }, 1400, 9, 2)])
  assert.equal(rows.length, 3)
  assert.deepEqual([rows[2].kind, rows[2].state, rows[2].outcome, rows[2].at, rows[2].end], ['check', 'run', null, T + 1400, null])
  assert.equal(rows[1].end, T + 1020)
  // Every row has an id of its own, so the list can keep each one's place.
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
})

test('waiting for the model is one running thought; text streaming is the reply being written', () => {
  fresh()
  const waiting = rowsOf(started())[0]
  assert.deepEqual([waiting.kind, waiting.state], ['think', 'run'])
  assert.ok(SAY.think.includes(waiting.say.key), waiting.say.key)
  for (const streaming of ['thinking', 'call']) {
    fresh()
    const row = rowsOf(started(), { streaming })[0]
    assert.ok(SAY.think.includes(row.say.key), `${streaming}: ${row.say.key}`)
  }
  fresh()
  const writing = rowsOf(started(), { streaming: 'text' })[0]
  assert.ok(SAY.reply.includes(writing.say.key), writing.say.key)
})

test('a step that only speaks is one thought: the reply counts as a step, as on the star map', () => {
  fresh()
  const events = [...started(), ...readNotes(1000), ...reply(1100, 2, '好了。'), ...reply(1300, 3, '收到：background job bash-1 finished'), ended({ kind: 'completed' }, 1700)]
  const status = turnStatusOf(events)
  assert.deepEqual(status.rows.map(row => [row.kind, row.state, row.at, row.end]), [
    ['think', 'done', T + 10, T + 1020],
    ['look', 'done', T + 1000, T + 1020],
    ['think', 'done', T + 1100, T + 1460],
    ['think', 'done', T + 1300, T + 1660],
  ])
  // One action row a step, and the header counts the rows the card lists: a step that only
  // spoke leaves no row, so it is not counted.
  assert.deepEqual([status.rows.length, status.count, status.worked], [4, 1, true])
})

// The header's number is the number of rows under it. A step that only spoke leaves no row
// in the card, so it must not be counted (the owner saw "3 steps" over two rows).
test('the header counts the rows the card lists, and a step that only spoke leaves no row', () => {
  fresh()
  const events = [
    ...started(),
    ...call('c1', 'read', { file_path: 'notes.md' }, 1000),
    ...result('c1', '<content>\n1: # Notes\n\n(End of file - total 4 lines)\n</content>', 1020),
    ev('step/end', { turn: 9, step: 1 }, 1025),
    ev('step/start', { turn: 9, step: 2 }, 1090),
    ...call('c2', 'advisor_adopt', { items: [0, 1] }, 1100, 9, 2),
    ...result('c2', 'Recorded: item 0, 1 of adv:1 adopted.', 1120, 9, 2),
    ev('step/end', { turn: 9, step: 2 }, 1125),
    ...reply(1200, 3, '[PASS]'),
    ended({ kind: 'completed' }, 1400),
  ]
  const status = turnStatusOf(events)
  // Three steps, two of them leave a row, and the header says two.
  assert.deepEqual([status.rows.length, listedRows(status.rows).length, status.count], [3, 2, 2])
  assert.equal(status.rows.filter(row => row.kind === 'think').length, 1, 'the thoughts stay inside')
  assert.deepEqual(listedRows(status.rows).map(row => row.action), ['read', 'team'])
})

// A bookkeeping call says what it is and never shows the tool's own name.
test('a finished bookkeeping call says what it did, and never names the tool', () => {
  fresh()
  const events = [
    ...started(),
    ...call('c1', 'advisor_adopt', { items: [0, 1, 2, 3, 4] }, 1000),
    ...result('c1', 'Recorded: item 0, 1, 2, 3, 4 of adv:1 adopted.', 1020),
    ev('step/end', { turn: 9, step: 1 }, 1025),
    ended({ kind: 'completed' }, 1200),
  ]
  const [row] = turnStatusOf(events).rows
  assert.deepEqual([row.action, row.state, row.title, row.tool], ['team', 'done', null, 'advisor_adopt'])
  assert.equal(row.say.key, 'Following the advisor notes and recording which were adopted')
  assert.match(text(row.say, zh), /顾问/, text(row.say, zh))
  // The tool's own name is nowhere in the row.
  assert.doesNotMatch(text(row.say, zh), /advisor_adopt/)
  // A call with nothing to name says what kind of step it is, and nothing more.
  fresh()
  const nameless = turnStatusOf([
    ...started(),
    ...call('c2', 'read_document', { name: 'notes' }, 1000),
    ...result('c2', 'ok', 1020),
    ev('step/end', { turn: 9, step: 1 }, 1025),
    ended({ kind: 'completed' }, 1200),
  ]).rows
  assert.deepEqual([nameless[0].action, nameless[0].blank, nameless[0].title, nameless[0].say.key], ['use', true, null, STATUS_TEXT.tool])
})

// The turn's own numbers, the way the shell counts a turn's work.
test('the turn counts its calls, its thoughts and its files', () => {
  fresh()
  const events = [
    ...started(),
    ...readNotes(1000),
    ...call('c3', 'read', { file_path: 'docs/plan.md' }, 1100, 9, 2),
    ...result('c3', 'x', 1120, 9, 2),
    ...call('c4', 'read', { file_path: 'notes.md' }, 1130, 9, 2),
    ...result('c4', 'x', 1140, 9, 2),
    ev('step/end', { turn: 9, step: 2 }, 1145),
    ...reply(1200, 3, '好了。'),
    ended({ kind: 'completed' }, 1400),
  ]
  const status = turnStatusOf(events)
  // Three calls, one step that thought, and two files: the second read of notes.md is the
  // same file again, and one file is not two.
  assert.deepEqual(status.activity, { operations: 3, thoughts: 1, files: 2 })
  const line = activityLine(status.activity).map(part => text(part, zh))
  assert.deepEqual(line, ['3 次操作', '1 次思考', '2 个文件'])
  assert.equal(activityLine({ operations: 0, thoughts: 0, files: 0 }), null)
})

test('a turn that only talks did no work, so it leaves no line behind', () => {
  fresh()
  const status = turnStatusOf([ev('turn/start', { turn: 9 }), ...reply(800, 1, '今天是 12 月 5 日，周六。'), ended({ kind: 'completed' }, 1200)])
  assert.deepEqual([status.worked, status.rows.length, status.state], [false, 1, 'done'])
})

test('a step with several calls is one row that names them, as one star on the star map', () => {
  fresh()
  const both = (turn = 9, step = 1) => [
    ev('assistant/message', { turn, step, message: { role: 'assistant', content: [
      { type: 'tool-call', id: 'a', name: 'read', arguments: JSON.stringify({ file_path: 'a.md' }) },
      { type: 'tool-call', id: 'b', name: 'read', arguments: JSON.stringify({ file_path: 'b.md' }) },
    ] } }, 899),
    ev('tool/call', { turn, step, callId: 'a', name: 'read', arguments: JSON.stringify({ file_path: 'a.md' }) }, 900),
    ev('tool/call', { turn, step, callId: 'b', name: 'read', arguments: JSON.stringify({ file_path: 'b.md' }) }, 901),
    ...result('a', '<content>\n1: a\n\n(End of file - total 1 lines)\n</content>', 920, turn, step),
  ]
  let [row] = rowsOf([...started(), ...both()])
  assert.deepEqual([row.kind, row.state, row.say.key, row.outcome], ['look', 'run', '{first}, {second}', null])
  assert.deepEqual([row.say.params.first.params.target, row.say.params.second.params.target], ['a.md', 'b.md'])
  assert.ok(SAY.read.includes(row.say.params.first.key) && SAY.read.includes(row.say.params.second.key))
  ;[row] = rowsOf([...started(), ...both(), ...result('b', '<content>\n1: b\n\n(End of file - total 1 lines)\n</content>', 930, 9, 1), ev('step/end', { turn: 9, step: 1 }, 935)])
  assert.deepEqual([row.state, row.outcome.key, row.outcome.params], ['done', '{count} things all done', { count: 2 }])
  assert.equal(row.end, T + 930)
})

test('a command moved to a background job says so, and settles when the job does', () => {
  const job = { jobId: 'bash-6b5d', kind: 'bash', toolCall: { callId: 'c1', rootCallId: 'c1' } }
  const running = () => {
    fresh()
    return [...started(), ...call('c1', 'bash', { command: 'sleep 7 && echo done', description: 'Wait seven seconds' }, 1000),
      ...result('c1', '[still running after 5000ms; moved to background job bash-6b5d]', 6000), ev('step/end', { turn: 9, step: 1 }, 6005)]
  }
  let [row] = rowsOf(running())
  assert.deepEqual([row.state, row.outcome], ['run', { key: 'Still running in the background', params: {} }])
  ;[row] = rowsOf([...running(), ev('job/settled', { ...job, status: 'completed', detail: 'exit code: 0' }, 7000)])
  assert.deepEqual([row.state, row.outcome], ['done', { key: 'Finished (exit code {code})', params: { code: 0 } }])
  ;[row] = rowsOf([...running(), ev('job/settled', { ...job, status: 'completed', detail: 'exit code: 3' }, 7000)])
  assert.deepEqual([row.state, row.outcome.params.code], ['fail', 3])
})

test('a team tool keeps the words the chat already uses for it', () => {
  fresh()
  const [row] = rowsOf([...started(), ...call('c1', 'delegate_work', { to: 'Coder', goal: '修一下限流' }, 900), ...result('c1', 'Work #W1 is open.', 1000)], { findBot: id => (id === 'Coder' ? { id: 'coder', name: 'Coder' } : undefined) })
  assert.deepEqual([row.say, row.kind], [{ key: 'Delegating to {name}', params: { name: 'Coder' } }, 'check'])
  assert.equal(text(row.say, zh), '正在派活给 Coder')
})

// A row keeps one wording, so its text never flickers; the other wordings are the same
// fact, with the same parts filled in.
test('a row keeps one wording, and every wording of a verb carries the same fact', () => {
  fresh()
  const said = rowsOf(whole()).map(row => row.say)
  for (let round = 0; round < 5; round += 1) {
    fresh()
    assert.deepEqual(rowsOf(whole()).map(row => row.say), said)
  }
  for (const [verb, keys] of Object.entries(SAY)) {
    const named = keys.filter(key => key.includes('{target}')).length
    assert.ok(named === 0 || named === keys.length, `${verb}: every wording names the target, or none does`)
    for (const key of keys) {
      for (const match of key.matchAll(/\{(\w+)\}/g)) assert.ok(['target', 'name'].includes(match[1]), `${key}: only the fact's own parts are filled in`)
    }
  }
})

test('a finished turn folds into a summary counted from its rows', () => {
  fresh()
  const status = turnStatusOf(whole())
  assert.equal(status.state, 'done')
  assert.deepEqual(summaryOf(status), { key: 'summary', parts: [
    { key: 'Looked at 1 place', params: {} },
    { key: 'Changed 1 place', params: {} },
    { key: 'Checks pass now', params: {} },
  ] })
  assert.equal(text({ key: 'Looked at 1 place' }, zh), '看了 1 处')
})

test('a summary counts the places it looked at and changed, once each, and checks that never passed', () => {
  fresh()
  const events = [
    ...started(), ...readNotes(1000), ev('step/start', { turn: 9, step: 2 }, 1090),
    ...call('c2', 'grep', { pattern: 'rate limit' }, 1100, 9, 2), ...result('c2', 'Found 2 matches\nsrc/a.js:1\nsrc/b.js:4', 1150, 9, 2), ev('step/end', { turn: 9, step: 2 }, 1160),
    ...call('c6', 'read', { file_path: 'notes.md' }, 1170, 9, 2), ...result('c6', '<content>\n1: # Notes\n\n(End of file - total 4 lines)\n</content>', 1180, 9, 2), ev('step/end', { turn: 9, step: 2 }, 1185),
    ...fix(1200, 3), ...testsFail(1300, 4), ended({ kind: 'completed' }, 1900),
  ]
  const summary = summaryOf(turnStatusOf(events))
  assert.equal(summary.key, 'summary')
  assert.deepEqual(summary.parts.map(part => text(part, zh)), ['看了 2 处', '改了 1 处', '1 个检查没过'])
})

test('a turn stopped by the user marks the row where it stopped', () => {
  fresh()
  const events = [...started(), ...readNotes(1000), ...testsFail(1100, 2), ev('step/start', { turn: 9, step: 3 }, 1700), ...call('c4', 'edit', { file_path: 'greet.mjs', old_string: 'a', new_string: 'b' }, 2000, 9, 3), ended({ kind: 'aborted', reason: { kind: 'user' } })]
  const status = turnStatusOf(events)
  assert.equal(status.state, 'stopped')
  const last = status.rows.at(-1)
  assert.deepEqual([last.state, last.outcome], ['stop', { key: 'Stopped here', params: {} }])
  assert.deepEqual(summaryOf(status), { key: 'Stopped at step {n} · {time}', params: { n: 3, time: '0:02' } })
  // The rows before it keep what they really came to.
  assert.deepEqual(status.rows.map(row => row.state), ['done', 'done', 'fail', 'stop'])
})

test('a turn that fails says where it failed, without inventing a result', () => {
  fresh()
  const status = turnStatusOf([...started(), ...readNotes(1000), ev('step/start', { turn: 9, step: 2 }, 1100), ended({ kind: 'error', error: { code: 'AUTH' } }, 2600)])
  assert.equal(status.state, 'failed')
  assert.deepEqual([status.rows.length, status.rows.at(-1).state, status.rows.at(-1).outcome], [3, 'fail', null])
  assert.deepEqual(summaryOf(status), { key: 'Failed at step {n} · {time}', params: { n: 2, time: '0:02' } })
})

test('a window that starts inside the turn is partial, so its count is not claimed', () => {
  fresh()
  const status = turnStatusOf(whole().slice(4))
  assert.deepEqual([status.partial, status.turn, status.state], [true, 9, 'done'])
  assert.ok(status.rows.length >= 4)
  fresh()
  assert.deepEqual([turnStatusOf([]).state, turnStatusOf(undefined).state], ['empty', 'empty'])
})

test('every wording and every line of the status bar has all seven locales', () => {
  const keys = new Set([...Object.values(SAY).flat(), ...Object.values(STATUS_TEXT)])
  for (const value of Object.values(SUMMARY.counts)) for (const key of value) keys.add(key)
  for (const value of Object.values(ACTIVITY)) for (const key of value) keys.add(key)
  for (const [name, key] of Object.entries(SUMMARY)) if (name !== 'counts') keys.add(key)
  ;['Read {count} lines', 'Failed · {line}', '{passed} passed', '{count} actions', '1 action', 'Delegating to {name}', 'Waiting for your answer', 'Status bar',
    'Deleting a Bot', 'Making a Bot the Main Bot', 'Checking which models a Bot can use', 'Checking which professional Bots exist',
    'Posting in the group chat', 'Passing the message along', 'Checking the background tasks', 'Reading a background task report',
    'Checking which capabilities exist', 'Checking which connectors exist', 'Reading the knowledge base',
    'Following the advisor notes and recording which were adopted', 'Closed', 'Answered', '1 file', '{count} files',
  ].forEach(key => keys.add(key))
  const missing = []
  for (const key of keys) {
    for (const locale of ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']) {
      const value = DICTIONARY[locale]?.[key]
      if (typeof value !== 'string' || value === '') missing.push(`${locale}:${key}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('a member line for a team call without the model’s own words still says what it is doing', () => {
  const fallback = {
    delegate_work: 'Delegating to another Bot',
    message_bot: 'Delegating to another Bot',
    update_bot: 'Updating a Bot',
    note_bot: 'Leaving a note',
    stop_bot: 'Stopping another Bot',
    cancel_work: 'Cancelling delegated work',
  }
  for (const [tool, key] of Object.entries(fallback)) {
    assert.deepEqual(doingPhraseOf({ tool }), { key, params: {} }, `${tool} falls back to a neutral line`)
  }
})

test('a turn of three hundred steps reads in one pass quickly', () => {
  const events = [ev('turn/start', { turn: 9 })]
  for (let step = 1; step <= 300; step += 1) {
    events.push(ev('step/start', { turn: 9, step }, step * 100))
    events.push(...call(`c${step}`, 'read', { file_path: `notes-${step}.md` }, step * 100 + 10, 9, step))
    events.push(...result(`c${step}`, 'file\n(End of file - total 4 lines)', step * 100 + 20, 9, step))
    events.push(ev('step/end', { turn: 9, step }, step * 100 + 25))
  }
  const began = performance.now()
  const status = turnStatusOf(events)
  const ms = performance.now() - began
  assert.equal(status.rows.length, 300)
  assert.ok(ms < 250, `300 steps took ${ms.toFixed(1)}ms`)
})

test('a context injection is a row of its own, where it arrived among the steps', () => {
  fresh()
  const events = [
    ev('turn/start', { turn: 9 }),
    ev('step/start', { turn: 9, step: 1 }, 10),
    ...call('c1', 'read', { file_path: 'notes.md' }, 30),
    ...result('c1', 'file\n(End of file - total 4 lines)', 40),
    ev('step/end', { turn: 9, step: 1 }, 50),
    ev('user/message', { source: { kind: 'tool-jobs', form: 'snapshot' }, content: [{ type: 'text', text: 'jobs' }] }, 60),
    ev('step/start', { turn: 9, step: 2 }, 70),
    ...call('c2', 'bash', { command: 'ls', description: 'List the folder' }, 80, 9, 2),
    ...result('c2', 'a\nb', 85, 9, 2),
    ev('step/end', { turn: 9, step: 2 }, 90),
    ended({ kind: 'completed' }, 100),
  ]
  const rows = rowsOf(events)
  assert.deepEqual(rows.map(row => [row.kind, row.context ?? null, row.step]), [
    ['look', null, 1], ['context', 'tool-jobs', 0], ['check', null, 2],
  ])
  const context = rows[1]
  assert.deepEqual([context.action, context.state, context.say.key, context.order], ['context', 'done', STATUS_TEXT.context, 7])
})

test('a thought row keeps the model’s own words, so the row can say them', () => {
  fresh()
  const events = [
    ev('turn/start', { turn: 9 }),
    ev('step/start', { turn: 9, step: 1 }),
    ev('assistant/message', { turn: 9, step: 1, message: { role: 'assistant', content: [{ type: 'reasoning', text: 'First I need the layout.\nThen the wording.' }] } }),
    ended({ kind: 'completed' }, 100),
  ]
  const [row] = rowsOf(events)
  assert.equal(row.kind, 'think')
  assert.equal(row.thought, 'First I need the layout.\nThen the wording.')
})

test('a command that failed keeps its exit code for the row', () => {
  fresh()
  const rows = rowsOf([ev('turn/start', { turn: 9 }), ...testsFail(100, 1), ended({ kind: 'completed' }, 800)])
  assert.equal(rows[0].state, 'fail')
  assert.equal(rows[0].exit, 1)
  assert.equal(rows[0].note, 'Run the greeting tests')
})

test('clocks read m:ss, and a settled row reads seconds', () => {
  assert.deepEqual([mmss(0), mmss(17_400), mmss(65_000)], ['0:00', '0:17', '1:05'])
  assert.deepEqual([durationOf(1500), durationOf(59_600), durationOf(61_000), durationOf(null)], [
    { key: '{seconds}s', params: { seconds: '1.5' } },
    { key: '{seconds}s', params: { seconds: '59.6' } },
    { key: '{clock}', params: { clock: '1:01' } },
    null,
  ])
})

test('the wording of a row is drawn from its own list, the same one each time', () => {
  assert.equal(pick(['a', 'b', 'c'], 'x'), pick(['a', 'b', 'c'], 'x'))
  assert.notEqual(pick(['a', 'b', 'c'], 'x'), pick(['a', 'b', 'c'], 'y'))
  assert.equal(pick(['only'], 'anything'), 'only')
  assert.equal(pick([], 'anything'), undefined)
})

// A question to the person is its own kind of row: the whole question, and a turn that waits.
test('a question card is a row of its own that keeps the whole question, and the turn it ends waits for the answer', () => {
  fresh()
  const asked = (after, question) => [
    ...call('c9', 'ask_user', { question, options: [{ label: '现在告诉我目标' }, { label: '先搁着' }] }, after),
    ...result('c9', 'The card is on screen; the user\'s answer arrives as their next message.', after + 20),
    ev('step/end', { turn: 9, step: 1 }, after + 25),
  ]
  const status = turnStatusOf([...started(), ...asked(1000, '下一步怎么走？'), ended({ kind: 'completed' }, 1200)])
  const [row] = status.rows
  assert.deepEqual([row.kind, row.action, row.state, row.note, row.title], ['check', 'ask', 'done', null, '下一步怎么走？'])
  assert.deepEqual([row.say, row.outcome], [{ key: 'Waiting for your answer', params: {} }, { key: 'Waiting for your answer', params: {} }])
  assert.deepEqual([status.state, status.waiting], ['done', true])
  // The question is never cut: the star map clips its own label at 26 characters, the row keeps all of it.
  const long = '这个改动会碰到桌面端的自动更新，' + '而且要等安装包重新签名，'.repeat(4) + '你要现在发版还是等下周？'
  assert.ok(long.length > 26)
  fresh()
  assert.equal(turnStatusOf([...started(), ...asked(1000, long), ended({ kind: 'completed' }, 1200)]).rows[0].title, long)
  // A turn without a question waits for nothing.
  fresh()
  assert.equal(turnStatusOf(whole()).waiting, false)
})

// The bar reads the roster for the card: once the card is closed, it waits for nothing.
test('a question card the roster says is closed is over, and the bar stops waiting for it', () => {
  fresh()
  const events = [
    ...started(),
    ...call('c9', 'ask_user', { question: '三份坏日志要现在修吗？原件已备份' }, 1000),
    ...result('c9', 'The card is on screen; the user\'s answer arrives as their next message.', 1020),
    ev('step/end', { turn: 9, step: 1 }, 1025),
    ended({ kind: 'completed' }, 1200),
  ]
  const status = turnStatusOf(events)
  assert.deepEqual([status.waiting, status.asks], [true, [{ callId: 'c9', question: '三份坏日志要现在修吗？原件已备份' }]])
  // While the card is on screen the bar waits for the answer.
  assert.equal(cardStateOf(status, { questions: { s1: { callId: 'c9' } } }, 's1').waiting, true)
  // Once the roster records it closed, the bar waits for nothing.
  const closed = cardStateOf(status, { questions: {}, closedCards: { s1: { c9: 'dismissed' } } }, 's1')
  assert.deepEqual([closed.waiting, closed.closed], [false, { c9: 'dismissed' }])
  // A card that was never asked for leaves nothing to wait for.
  assert.deepEqual(cardStateOf(turnStatusOf(whole()), { closedCards: { s1: { c9: 'dismissed' } } }, 's1').waiting, false)
})

test('a refused question card waits for nothing, and a blocking question waits in its call', () => {
  fresh()
  const refused = turnStatusOf([
    ...started(),
    ...call('c9', 'ask_user', { question: '要建一个吗？' }, 1000),
    ...result('c9', 'Give at least one option.', 1100),
    ev('step/end', { turn: 9, step: 1 }, 1110),
    ended({ kind: 'completed' }, 1200),
  ])
  assert.deepEqual([refused.rows[0].action, refused.rows[0].state, refused.rows[0].outcome, refused.waiting], ['ask', 'done', null, false])
  // The blocking tool holds its call until the person answers: the row waits while it runs and is over when it returns.
  const blocking = { questions: [{ id: 'start', question: '先从哪块开始？', options: [{ label: '先定目标' }] }] }
  fresh()
  const pending = turnStatusOf([...started(), ...call('c9', 'ask_user_question', blocking, 1000)])
  assert.deepEqual([pending.state, pending.waiting, pending.rows[0].action, pending.rows[0].state, pending.rows[0].title, pending.rows[0].outcome],
    ['running', false, 'ask', 'run', '先从哪块开始？', { key: 'Waiting for your answer', params: {} }])
  fresh()
  const answered = turnStatusOf([...started(), ...call('c9', 'ask_user_question', blocking, 1000), ...result('c9', '{"answers":[{"selected":["先定目标"]}]}', 1100), ev('step/end', { turn: 9, step: 1 }, 1110), ended({ kind: 'completed' }, 1200)])
  assert.deepEqual([answered.rows[0].action, answered.rows[0].state, answered.rows[0].outcome, answered.waiting], ['ask', 'done', null, false])
})

// The bar never quotes a tool's own words, and keeps what the model wrote whole.
test('the bar never quotes a tool’s own words, and keeps what the model wrote whole', () => {
  fresh()
  const command = 'node --test --test-timeout=120000 test/status-bar.test.js test/status-model.test.js'
  const said = 'Run every status bar test and wait for each one to finish'
  const path = 'ds-bot/src/client/panels/and/a/few/more/folders/status-bar-with-a-long-name-for-the-test.js'
  const name = path.split('/').at(-1)
  const events = [
    ...started(),
    ...call('c1', 'bash', { command, description: said }, 100, 9, 1), ...result('c1', 'ok', 120, 9, 1), ev('step/end', { turn: 9, step: 1 }, 125),
    ev('step/start', { turn: 9, step: 2 }, 200),
    ...call('c2', 'read', { file_path: path }, 210, 9, 2), ...result('c2', '<content>\n1: x\n\n(End of file - total 1 lines)\n</content>', 220, 9, 2), ev('step/end', { turn: 9, step: 2 }, 225),
    ev('step/start', { turn: 9, step: 3 }, 300),
    ...call('c3', 'write', { file_path: path, content: 'x' }, 310, 9, 3), ...result('c3', 'Created file', 320, 9, 3), ev('step/end', { turn: 9, step: 3 }, 325),
    ended({ kind: 'completed' }, 400),
  ]
  const rows = rowsOf(events)
  assert.equal(rows.length, 3)
  // A one-line output is the tool's own text: the row leaves it out rather than quote it.
  assert.deepEqual([rows[0].title, rows[0].note, rows[0].outcome], [command, said, null])
  assert.equal(rows[0].say.params.target, command)
  // A file is named in full, however deep it sits; the star map clips its own labels at 24 and 90 characters.
  assert.ok(path.length > 90 && name.length > 24 && said.length > 48)
  assert.deepEqual([rows[1].title, rows[1].say.params.target], [path, name])
  assert.deepEqual(rows[2].outcome, { key: 'Created {file}', params: { file: name } })
})
