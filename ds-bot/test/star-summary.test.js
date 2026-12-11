import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ADVISOR_SOURCE_KIND } from '../src/shared/advisor-records.js'
import { DIGEST_ZH, digestOf } from '../src/shared/star-model.js'
import { STAR_BRIEF_LIMIT, STAR_SUMMARY_VERSION, starBriefOf, starSummaryOf } from '../src/shared/star-summary.js'
import { traceOf } from '../src/shared/star-trace.js'

// One real DSH v4 session: four turns, 62 steps, 59 tool calls (see star-model.test.js).
const events = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
const trace = traceOf(events)

test('the summary is a fixed shape an agent can rely on', () => {
  const summary = starSummaryOf(trace)
  assert.deepEqual(Object.keys(summary), ['version', 'session', 'stats', 'read', 'places', 'turns'])
  assert.equal(summary.version, STAR_SUMMARY_VERSION)
  assert.deepEqual(Object.keys(summary.read), ['complete', 'events'])
  assert.deepEqual(Object.keys(summary.session), ['id', 'title', 'model', 'createdAt', 'open'])
  assert.deepEqual(Object.keys(summary.stats), ['turns', 'steps', 'places', 'majors', 'filesWritten', 'failed', 'calls'])
  assert.deepEqual(Object.keys(summary.places[0]), ['id', 'name', 'kind', 'key', 'title', 'changed', 'state', 'visits', 'ok', 'failed', 'pending', 'firstStep', 'lastStep'])
  assert.deepEqual(Object.keys(summary.turns[0]), ['n', 'start', 'end', 'state', 'request', 'report', 'steps'])
  assert.deepEqual(Object.keys(summary.turns[0].steps[0]), ['n', 'step', 'why', 'what', 'outcome', 'tone', 'places'])
})

test('the summary says what happened in the session, without the log', () => {
  const summary = starSummaryOf(trace)
  assert.equal(summary.session.title, '修复文本工具测试并补文档')
  assert.equal(summary.stats.turns, 4)
  assert.equal(summary.stats.steps, 62)
  assert.equal(summary.stats.failed, 4)
  // Each turn keeps the request as it was asked, and the agent's own closing words.
  assert.deepEqual(summary.turns.map(turn => turn.request), [
    '跑一下测试，把挂的那个修好',
    '把 README 的用法补上',
    '再看看还有没有类似的毛病',
    '查一下官方文档，把出处写进 README',
  ])
  assert.equal(summary.turns[0].steps.length, 18)
  assert.match(summary.turns[0].report, /slugify|README|测试/)
  // A failure is marked on the step that failed and on the place it failed at.
  const failed = summary.turns[0].steps.find(step => step.tone === 'bad')
  assert.ok(failed, 'the failing step is marked')
  assert.match(failed.outcome, /slugify lowercases and joins words/)
  assert.ok(summary.places.some(place => place.state === 'failed'))
  // Every place is named in words, and knows where it sits in the session.
  for (const place of summary.places) {
    assert.ok(place.name.trim() !== '', 'place ' + place.id + ' has a name')
    assert.ok(Number.isInteger(place.firstStep) && place.firstStep >= 0)
    assert.ok(place.firstStep <= place.lastStep)
  }
  assert.ok(summary.places.some(place => place.name === 'Read text.js' || place.name.startsWith('Read ')))
  assert.ok(summary.places.some(place => place.kind === 'command'))
  // A place names the steps that went there, so a step can be found from either side.
  const place = summary.places.find(item => item.visits > 1 && item.kind !== 'plan')
  const stepsWithIt = summary.turns.flatMap(turn => turn.steps).filter(step => step.places.includes(place.id))
  assert.equal(stepsWithIt.length, place.visits)
})

test('the summary is deterministic, and does not change the trace it read', () => {
  const before = JSON.stringify(trace)
  assert.deepEqual(starSummaryOf(trace), starSummaryOf(trace))
  assert.equal(JSON.stringify(trace), before)
})

test('the brief is the text a person copies, and answers what the session did', () => {
  const brief = starBriefOf(trace)
  assert.match(brief, /^第 1 轮 · 请求：跑一下测试，把挂的那个修好/)
  assert.match(brief, /1\.1 为了：/)
  assert.match(brief, /做了：/)
  assert.match(brief, /结果：/)
  assert.match(brief, /汇报：/)
  assert.equal(brief.match(/^第 \d+ 轮/gm)?.length, 4)
  // The brief is exactly the text the page copies: one text, two readers.
  assert.equal(brief, digestOf(trace))
  // It is the compact form: well under the log it stands for, and under the read bound.
  assert.ok(brief.length < JSON.stringify(events).length / 2)
  assert.ok(brief.length <= STAR_BRIEF_LIMIT)
})

test('the brief can be kept to the last turns, and says what it left out', () => {
  const last = starBriefOf(trace, { turns: 2 })
  assert.equal(last.match(/^第 \d+ 轮/gm)?.length, 2)
  assert.match(last, /^\(only the last 2 turns are shown; 2 earlier turns are omitted\)\n第 3 轮/)
  assert.doesNotMatch(last, /^第 1 轮/m)
  assert.equal(starBriefOf(trace, { turns: 1 }).match(/^第 \d+ 轮/gm)?.length, 1)
  // More turns than the session has is the whole session, not an error.
  assert.equal(starBriefOf(trace, { turns: 99 }), starBriefOf(trace))
})

test('a long session keeps the brief under the read bound', () => {
  const long = []
  let seq = 0
  for (let n = 1; n <= 400; n += 1) {
    long.push({ type: 'turn/start', seq: seq++, time: n, data: { turn: n } })
    long.push({ type: 'user/message', seq: seq++, time: n, data: { content: [{ type: 'text', text: '第 ' + n + ' 轮的请求：把这一步做完' }] } })
    long.push({ type: 'step/start', seq: seq++, time: n, data: { turn: n, step: 1 } })
    for (let call = 0; call < 6; call += 1) {
      const callId = 'c' + n + '-' + call
      long.push({ type: 'tool/call', seq: seq++, time: n, data: { callId, name: 'read_file', arguments: JSON.stringify({ path: 'docs/file-' + n + '-' + call + '.md' }) } })
      long.push({ type: 'tool/result', seq: seq++, time: n, data: { message: { toolCallId: callId, content: [{ type: 'text', text: 'ok' }] } } })
    }
    long.push({ type: 'step/end', seq: seq++, time: n, data: { turn: n, step: 1 } })
    long.push({ type: 'turn/end', seq: seq++, time: n, data: { turn: n, reason: { kind: 'completed' } } })
  }
  const longTrace = traceOf(long)
  assert.equal(longTrace.turns.length, 400)
  assert.ok(starBriefOf(longTrace).length < 400 * 200, 'the whole session alone would be far longer')
  const brief = starBriefOf(longTrace)
  assert.ok(brief.length <= STAR_BRIEF_LIMIT + 200, 'kept under the bound')
  assert.match(brief, /^\(only the last \d+ turns are shown; \d+ earlier turns are omitted\)/)
  assert.match(brief, /第 400 轮/)
})

test('a turn an advisor note opened keeps the note out of the structured form', () => {
  // The host hands the model an advisor's notes as a user message when the Bot is idle, so the
  // note opens a turn; the user adopting notes from a card opens one the same way.
  const note = '[Advisor notes · turn ended]\nOpinion id: op-7\n0. must: the retry budget is wrong (src/retry.js)'
  const adopted = 'The user adopted 2 of 3 advisor notes (after turn ended). Act on them, then tell the user what you did.\nOpinion id: op-7\n0. must: the retry budget is wrong (src/retry.js)\n1. should: the README is stale'
  const advised = traceOf([
    { type: 'session', data: { id: 's1', createdAt: 1 } },
    { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 1, data: { content: [{ type: 'text', text: note }], source: { kind: ADVISOR_SOURCE_KIND, opinionId: 'op-7' } } },
    { type: 'turn/end', seq: 2, time: 2, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 3, time: 3, data: { turn: 2 } },
    { type: 'user/message', seq: 4, time: 3, data: { content: [{ type: 'text', text: adopted }], source: { advisor: { opinionId: 'op-7', itemIndexes: [0, 1] } } } },
    { type: 'turn/end', seq: 5, time: 4, data: { turn: 2, reason: { kind: 'completed' } } },
  ])
  const summary = starSummaryOf(advised)
  // The marker stays, and the request says what the brief says: that an advisor spoke, not its words.
  assert.equal(summary.turns[0].advisor, 'opinion')
  assert.equal(summary.turns[1].advisor, 'adopted')
  assert.equal(summary.turns[0].request, DIGEST_ZH.opinionRequest)
  assert.equal(summary.turns[1].request, DIGEST_ZH.adoptedRequest.replace('{n}', '2'))
  const brief = starBriefOf(advised)
  for (const turn of summary.turns) assert.ok(brief.includes(turn.request), 'the brief shows the same request')
  // The note text is nowhere in the data.
  assert.doesNotMatch(JSON.stringify(summary), /Opinion id|retry budget|README is stale/)
})
