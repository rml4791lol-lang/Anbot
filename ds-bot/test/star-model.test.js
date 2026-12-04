import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DICTIONARY } from '../src/client/i18n.js'
import { digestOf, mapOf, outcomeOf, whatOfStep, whyLabel, whyOf } from '../src/client/star-model.js'
import { durableEventOf, traceOf } from '../src/client/star-trace.js'

// One real DSH v4 session: four turns, 62 steps, 59 tool calls. The paths and the
// provider names were replaced with neutral ones; every shape is the log's own.
const events = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))

test('a session log becomes a trace of its turns and steps', () => {
  const trace = traceOf(events)
  assert.equal(trace.turns.length, 4)
  assert.equal(trace.steps ?? trace.turns.reduce((count, turn) => count + turn.steps.length, 0), 62)
  assert.equal(trace.calls, 59)
  assert.equal(trace.failed, 4)
  assert.equal(trace.unfinished, 0)
  assert.equal(trace.model, 'mock-model')
  assert.equal(trace.title, '修复文本工具测试并补文档')
  assert.deepEqual(trace.turns.map(turn => turn.prompt.text), [
    '跑一下测试，把挂的那个修好',
    '把 README 的用法补上',
    '再看看还有没有类似的毛病',
    '查一下官方文档，把出处写进 README',
  ])
  assert.deepEqual(trace.turns.map(turn => turn.steps.length), [18, 18, 18, 8])
})

test('the client live window is adapted at one boundary', () => {
  const event = { type: 'step/start', seq: 7, time: 7, data: { turn: 1, step: 1 } }
  assert.deepEqual(durableEventOf({ type: 'event', event }), event)
  assert.equal(durableEventOf({ type: 'transient', event: { type: 'assistant/live-chunk', seq: 8, time: 8, data: {} } }), null)
  assert.equal(durableEventOf(null), null)
})

test('a step keeps what the model wrote before it acted, as the why', () => {
  const trace = traceOf(events)
  const step = trace.turns[0].steps[3]
  assert.equal(step.n, 4)
  assert.equal(whyOf(step).text, '同时读失败测试和实现，省一个来回。')
  assert.equal(whyOf(step).said, false)
  assert.equal(step.calls.length, 2)
  assert.equal(trace.turns[0].steps[0].thinking, '')
})

test('a failed call is read from its own result, not only from isError', () => {
  const trace = traceOf(events)
  const failing = trace.turns[0].steps[0].calls[0]
  const out = outcomeOf(failing)
  assert.equal(out.tone, 'bad')
  assert.match(out.text, /slugify lowercases and joins words/)
  const search = trace.turns[3].steps[0].calls[0]
  const web = trace.turns[3].steps[2].calls[0]
  assert.equal(search.status, 401)
  assert.equal(outcomeOf(search).tone, 'bad')
  assert.match(outcomeOf(search).text, /HTTP 401/)
  assert.equal(web.status, 404)
  assert.equal(outcomeOf(web).tone, 'bad')
  assert.match(outcomeOf(web).text, /HTTP 404/)
})

test('the map finds one star per place, with visits, state and a name', () => {
  const model = mapOf(traceOf(events))
  assert.equal(model.steps.length, 62)
  assert.equal(model.stars.length, 29)
  assert.equal(model.stats.turns, 4)
  assert.equal(model.stats.calls, 59)
  assert.equal(model.stats.majors, 10)
  assert.equal(model.stats.filesWritten, 5)
  assert.equal(model.stats.failed, 4)
  const command = model.stars.find(star => star.key === 'command:npm test')
  assert.ok(command)
  assert.equal(command.kind, 'command')
  assert.equal(command.visits.length, 5)
  assert.equal(command.state, 'mixed')
  assert.equal(command.major, true)
  assert.equal(command.caption, 'Run npm test')
  const file = model.stars.find(star => star.key === 'file:src/text.js')
  assert.equal(file.state, 'done')
  assert.equal(file.written, true)
  assert.equal(file.caption, 'Edit text.js')
  const search = model.stars.find(star => star.key === 'search:web:node.js assert 官方文档')
  assert.equal(search.kind, 'search')
  assert.equal(search.state, 'failed')
  assert.equal(search.caption, 'Search node.js assert 官方文档')
})

test('the digest is one block a turn: request, one line a step, report', () => {
  const digest = digestOf(traceOf(events))
  assert.equal(digest.match(/^第 \d+ 轮 · 请求：/gm).length, 4)
  assert.equal(digest.split('\n').filter(line => /^\d+\.\d+ /.test(line)).length, 62)
  assert.equal(digest.split('为了：').length - 1, 62)
  assert.equal(digest.split('做了：').length - 1, 62)
  assert.equal(digest.split('结果：').length - 1, 62)
  assert.equal(digest.split('汇报：').length - 1, 4)
  assert.match(digest, /请求：跑一下测试，把挂的那个修好/)
  assert.match(digest, /1\.1 为了：我先跑一遍测试，看看哪个用例挂了。/)
  assert.match(digest, /结果：失败 · ✖ slugify lowercases and joins words/)
  assert.match(digest, /结果：搜索失败 · HTTP 401/)
  assert.match(digest, /汇报：测试已通过。原因是 `slugify` 少了小写转换/)
  const blocks = digest.split('\n\n').filter(Boolean)
  assert.equal(blocks.length, 4)
})

test('a step without a reason says so, and one still going says it is thinking', () => {
  const trace = traceOf(events)
  const silent = { thinking: '', text: '', calls: [], end: 2000 }
  assert.equal(whyOf(silent).text, '')
  assert.equal(whyLabel(silent), 'No reason given')
  assert.equal(whyLabel({ thinking: '', text: '', calls: [], end: null }), 'Still thinking…')
  const acting = trace.turns[0].steps[0]
  assert.equal(whatOfStep(acting), 'Run npm test · Run the Node test suite')
  const last = trace.turns[0].steps.at(-1)
  assert.equal(whatOfStep(last), 'Said one sentence to you')
})

test('every star-map string the digest and cards use has all seven locales', () => {
  // The literal strings are enforced by i18n.test.js; these are the labels the map
  // looks up through variables, plus the phrases the digest prints.
  const keys = [
    'Slow', 'Normal', 'Fast', 'Why', 'What', 'Outcome', 'Now',
    'Replaying', 'Succeeded', 'read', 'write', 'edit', 'run', 'open', 'search', 'find', 'dispatch',
    'ask', 'update', 'use', 'Web', 'Search', 'Find', 'File', 'Command', 'Subagent', 'Question',
    'Plan', 'Other', 'No reason given', 'Still thinking…', 'Thinking', 'A report', 'All files',
    'Page did not open', 'Search failed', 'Failed · {line}', 'Read {file}', 'Changed {file}',
    '{count} things all done', 'Working', 'Done', 'Failed', 'Mixed',
  ]
  const locales = ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']
  const missing = []
  for (const key of keys) {
    for (const locale of locales) {
      const text = DICTIONARY[locale]?.[key]
      if (typeof text !== 'string' || text === '') missing.push(`${locale}:${key}`)
    }
  }
  assert.deepEqual(missing, [])
})