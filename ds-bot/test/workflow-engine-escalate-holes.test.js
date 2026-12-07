// #69 engine half: a subagent of a live run asks its Bot through `escalate` and waits for the
// answer (with a timeout and two caps, voided when the run stops), and `hole()` waits for the
// Bot's fill at the call sites the user confirmed, in the script body only. With a switch off
// its global and its tool are not there.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { removeHome } from './tmp-home.mjs'
import * as anbotEngine from '../workflow-engine.js'
import { ANSWER_TIMEOUT_MS, QUESTIONS_PER_CHILD, QUESTIONS_PER_RUN } from '../src/workflow-engine/ask.js'
import { holeList, literalHoles } from '../src/workflow-engine/holes.js'
import { readJournal } from '../src/workflow-engine/journal.js'

const EVENTS = ['workflow/agent-start', 'workflow/agent-end', 'anbot-workflow/resume', 'anbot-workflow/reuse',
  'anbot-workflow/escalate', 'anbot-workflow/escalate-settled', 'anbot-workflow/hole', 'anbot-workflow/hole-filled']

test('the scanner lists the hole calls whose name is written out, by the line and column of the call', () => {
  const body = [
    "phase('Plan')",
    "// hole('comment', 'not a call')",
    "const text = \"hole('string', 'not a call')\"",
    "const re = /hole\\('regex'/",
    "const note = `a ${hole('inline', 'in a template')} b`",
    "const notes = await agent('read')",
    "const plan = await hole( 'plan' , `plan for ${notes}` , { notes })",
    "const later = await hole('later', prompt, {})",
    "const name = 'plan'",
    "return await hole(name, 'Write the plan', {})",
    "thing.hole('member', 'not the global')",
  ].join('\n')
  // Comments, strings and regular expressions are skipped; code inside a template counts as code.
  assert.deepEqual(literalHoles(body), [
    { name: 'inline', prompt: 'in a template', line: 5, column: 19 },
    // The prompt is worked out: the call is still listed, by its name.
    { name: 'plan', line: 7, column: 20 },
    { name: 'later', line: 8, column: 21 },
  ])
  assert.deepEqual(holeList(body), [{ name: 'inline', prompt: 'in a template' }, { name: 'plan' }, { name: 'later' }])
  const simple = "const a = await hole('a', 'first one')\nconst b = await hole(\"b\", \"second one\", { x: 1 })\nconst c = await hole('a', 'same name twice')"
  assert.deepEqual(literalHoles(simple), [
    { name: 'a', prompt: 'first one', line: 1, column: 17 },
    { name: 'b', prompt: 'second one', line: 2, column: 17 },
    { name: 'a', prompt: 'same name twice', line: 3, column: 17 },
  ])
  // The card speaks of a hole by its name, once.
  assert.deepEqual(holeList(simple), [{ name: 'a', prompt: 'first one' }, { name: 'b', prompt: 'second one' }])
  assert.deepEqual(literalHoles(''), [])
  assert.deepEqual(literalHoles(undefined), [])
})

// A PTC runtime stand-in that runs the guest in this process (as workflow-engine-parity does).
function fakeRuntime() {
  return {
    language: 'typescript',
    isolation: 'test',
    programFormat: 'function-body',
    sandboxMode: 'danger-full-access',
    resolve: request => ({ ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: null }),
    async run(spec) {
      const host = {}
      for (const namespace of spec.bindings) for (const [name, fn] of Object.entries(namespace.functions)) host[name] = fn
      try {
        const program = new (async () => {}).constructor('workflowHost', spec.program)
        return { logs: [], value: await program(host) }
      } catch (error) {
        return { logs: [], error: { kind: 'exception', message: error?.stack ?? String(error) } }
      }
    },
  }
}

// Subagents whose answer follows the prompt: a string is the completed text, `null` a child
// that fails, `hang` one that never settles, and a function one that does something first (it
// gets its own child id). A child acts on a later tick, as one on a real model does, after the
// run has recorded it. Child ids keep counting across runs, as DSH's do.
function fakeSubagents(answers = {}) {
  const starts = []
  let made = 0
  return {
    starts,
    getProvider: provider => (provider === 'spawn' ? { id: 'spawn' } : undefined),
    async startActivation(request) {
      const prompt = request.prompt.map(block => block.text ?? '').join('')
      starts.push(prompt)
      const childId = `child-${++made}`
      const answer = Object.hasOwn(answers, prompt) ? answers[prompt] : `done: ${prompt}`
      const settle = () => new Promise(resolve => setImmediate(resolve)).then(() => (typeof answer === 'function' ? answer(childId) : answer === 'hang' ? new Promise(() => {}) : answer))
      const result = Promise.resolve().then(settle).then(text => ({ output: [{ type: 'text', text: text ?? '' }], stopReason: text === null ? 'error' : 'completed' }))
      return { childId, result, dispose: async () => {} }
    },
  }
}

async function fixture(t, { config = {}, answers } = {}) {
  const ctx = new Context()
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-ask-'))
  t.after(() => removeHome(home))
  const journalDir = join(home, 'journal')
  const registrations = new Map()
  const registered = []
  const tools = []
  const subagents = fakeSubagents(answers)
  ctx.provide('subagents', subagents)
  ctx.provide('ptcRuntime', fakeRuntime())
  ctx.provide('sandboxPolicy', { defaultMode: 'danger-full-access', resolve: () => ({ mode: 'danger-full-access', sessionId: 'parent-session' }) })
  ctx.provide('workingDirectory', { ensure: async () => home })
  ctx.provide('tools', { register: (tool) => { tools.push(tool); return () => {} }, schemas: () => [] })
  ctx.provide('dsBotWorkflowEngine', { register: (info) => { registered.push(info); return () => {} }, view: () => ({}) })
  ctx.provide('dsBotWorkflowJournal', {
    dir: journalDir,
    takeResume: (sessionId) => {
      const registration = registrations.get(sessionId)
      registrations.delete(sessionId)
      return registration
    },
  })
  const events = []
  for (const name of EVENTS) ctx.on(name, (info, payload) => { events.push([name, info, payload]) })
  await ctx.plugin(anbotEngine, { journal: true, resume: true, escalate: true, holes: true, ...config })
  await new Promise(resolve => setImmediate(resolve))
  const escalate = tools.find(tool => tool.name === 'escalate')
  return {
    events,
    starts: subagents.starts,
    journalDir,
    registered,
    tools,
    // The tool as a child Session of the run calls it.
    ask: (sessionId, args, signal = new AbortController().signal) => escalate.execute(args, { agent: { session: { id: sessionId } }, signal }),
    register: (registration) => { registrations.set('parent-session', registration) },
    engine: () => ctx.get('workflowEngine'),
    of: (runId, name) => events.filter(([event, info]) => event === name && info.id === runId).map(([, , payload]) => payload),
    stop: async () => { await ctx.fiber.dispose(); removeHome(home) },
  }
}

const PARENT = { id: 'parent', session: { id: 'parent-session' } }
const meta = (name) => ({ name, description: 'A workflow for the test', phases: [{ title: 'Work' }] })
const THREE = {
  meta: { ...meta('three'), phases: [{ title: 'One' }] },
  script: "phase('One')\nconst a = await agent('do a', { label: 'a' })\nconst b = await agent('do b', { label: 'b' })\nconst c = await agent('do c', { label: 'c' })\nreturn { a, b, c }",
}
// Read, plan through a hole, write. The hole is at line 3.
const HOLEY = {
  meta: meta('holey'),
  script: [
    "phase('Work')",
    "const notes = await agent('read the notes', { label: 'read' })",
    "const plan = await hole('plan', 'Write the plan from the notes', { notes })",
    "const draft = await agent('write the draft', { label: 'write' })",
    'return { notes, plan, draft }',
  ].join('\n'),
}
const SITE = { line: 3, column: 20 }
const start = (f, script = THREE, args = { n: 1 }) => f.engine().start({ script: script.script, meta: script.meta, args, parent: PARENT })
const until = async (condition, ms = 3000) => {
  const deadline = Date.now() + ms
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(condition(), 'the condition never became true')
}
// The record types of a run, without the ends of subagents: whether a subagent that was
// cancelled left its end record depends on when the run's progress channel closed.
const typesOf = (f, runId) => readJournal(f.journalDir, runId).records.filter(record => record.type !== 'agent-end').map(record => record.type)

test('the engine hands ds-bot the control of its live runs, and the escalate tool exists only while the switch is on', async (t) => {
  const on = await fixture(t)
  assert.equal(on.registered.length, 1)
  const control = on.registered[0].control
  assert.deepEqual([typeof control?.answer, typeof control?.fillHole, typeof control?.live], ['function', 'function', 'function'])
  // A Session that is not a subagent of a running workflow gets an explanation, and nothing is asked.
  assert.match(await on.ask('nowhere', { question: 'q', evidence: 'e' }), /Only a subagent of a running workflow/)
  assert.equal(control.live(randomUUID()), false)
  assert.deepEqual(on.events, [])
  await on.stop()

  const off = await fixture(t, { config: { escalate: false, holes: false } })
  assert.equal(off.tools.some(tool => tool.name === 'escalate'), false)
  assert.equal(off.registered[0].control, undefined)
  const run = start(off, HOLEY)
  const result = await run.result
  await run.dispose()
  // Without the capability the script has no `hole` to call, as on the base engine.
  assert.equal(result.stopReason, 'error')
  assert.match(result.error, /hole is not defined/)
  assert.deepEqual(off.of(run.id, 'anbot-workflow/hole'), [])
  await off.stop()
})

test('a child asks its Bot, the question waits, and the answer comes back as the result of the call', async (t) => {
  let f
  f = await fixture(t, { answers: { 'do b': childId => f.ask(childId, { question: 'Which file is the source?', evidence: 'Two files match the name.' }) } })
  const run = start(f)
  await until(() => f.of(run.id, 'anbot-workflow/escalate').length === 1)
  assert.deepEqual(f.of(run.id, 'anbot-workflow/escalate'), [{
    questionId: `${run.id}:q1`, seq: 2, label: 'b', childId: 'child-2', question: 'Which file is the source?', evidence: 'Two files match the name.',
  }])
  const { control } = f.registered[0]
  assert.throws(() => control.answer(randomUUID(), `${run.id}:q1`, 'x'), /not live/)
  assert.equal(control.answer(run.id, `${run.id}:q1`, 'Use notes/a.md.'), true)
  // A question is answered once.
  assert.equal(control.answer(run.id, `${run.id}:q1`, 'Too late.'), false)
  const result = await run.result
  await run.dispose()
  assert.deepEqual([result.stopReason, result.value.b, result.value.c], ['completed', 'Use notes/a.md.', 'done: do c'])
  assert.deepEqual(f.of(run.id, 'anbot-workflow/escalate-settled'), [{ questionId: `${run.id}:q1`, outcome: 'answered' }])
  const records = readJournal(f.journalDir, run.id).records.filter(record => record.type.startsWith('escalate'))
  const questionId = `${run.id}:q1`
  assert.deepEqual(records.map(record => [record.type, record.data.seq, record.data.questionId, record.data.outcome ?? record.data.question]), [
    ['escalate', 2, questionId, 'Which file is the source?'],
    ['escalate-settled', 2, questionId, 'answered'],
  ])
  assert.deepEqual([records[0].data.evidence, records[1].data.answer], ['Two files match the name.', 'Use notes/a.md.'])
  await f.stop()
})

test('a question that waits too long, or past a cap, is an ordinary result and the run goes on', async (t) => {
  const calls = []
  let f
  // A child that asks `count` questions, one after the other, and answers with what it got.
  const asker = count => (childId) => {
    const one = async (index) => { const answer = await f.ask(childId, { question: `q${index}`, evidence: 'e' }); calls.push(answer); return answer }
    return (async () => { for (let index = 1; index <= count; index += 1) await one(index); return 'asked' })()
  }
  f = await fixture(t, { answers: { 'do a': asker(4), 'do b': asker(3), 'do c': asker(1) } })
  const run = start(f)
  Object.assign(run.asking, { answerTimeoutMs: 40, questionsPerChild: 3, questionsPerRun: 20 })
  const asked = () => f.of(run.id, 'anbot-workflow/escalate').length
  const settled = () => f.of(run.id, 'anbot-workflow/escalate-settled').length
  // Three questions a child may ask; its fourth is refused before it is asked.
  await until(() => calls.length === 4)
  assert.ok(asked() >= 3 && asked() <= 4, `the first child's four calls, then ${asked()} questions asked`)
  assert.equal(settled(), 3)
  assert.match(calls[0], /No answer arrived within 40 milliseconds/)
  assert.match(calls[3], /limit of 3 questions/)
  // The run's cap counts every child. It is lowered here; the second child then stops at it.
  run.asking.questionsPerRun = 5
  const result = await run.result
  await run.dispose()
  assert.equal(result.stopReason, 'completed')
  assert.deepEqual([asked(), settled(), calls.length], [5, 5, 8])
  assert.match(calls[6], /limit of 5 questions/)
  assert.match(calls[7], /limit of 5 questions/)
  assert.deepEqual(f.of(run.id, 'anbot-workflow/escalate-settled').map(payload => payload.outcome), ['timeout', 'timeout', 'timeout', 'timeout', 'timeout'])
  assert.deepEqual([ANSWER_TIMEOUT_MS, QUESTIONS_PER_CHILD, QUESTIONS_PER_RUN], [10 * 60 * 1000, 3, 20])
  await f.stop()
})

test('stopping the run, or cancelling the child, voids the questions that wait', async (t) => {
  let f
  f = await fixture(t, { answers: { 'do a': childId => f.ask(childId, { question: 'q', evidence: 'e' }) } })
  const run = start(f)
  await until(() => f.of(run.id, 'anbot-workflow/escalate').length === 1)
  run.cancel('Stopped by the user')
  assert.equal((await run.result).stopReason, 'cancelled')
  await run.dispose()
  const questionId = `${run.id}:q1`
  assert.deepEqual(f.of(run.id, 'anbot-workflow/escalate-settled'), [{ questionId, outcome: 'cancelled' }])
  // The question died with the run: its id answers nothing any more.
  assert.throws(() => f.registered[0].control.answer(run.id, questionId, 'late'), /not live/)
  await f.stop()

  // The child's own cancellation reaches the waiting call as an error.
  const child = new AbortController()
  let g
  g = await fixture(t, { answers: { 'do a': childId => g.ask(childId, { question: 'q', evidence: 'e' }, child.signal).catch(error => `the call failed: ${error.message}`) } })
  const second = start(g)
  await until(() => g.of(second.id, 'anbot-workflow/escalate').length === 1)
  child.abort()
  const result = await second.result
  await second.dispose()
  assert.deepEqual([result.stopReason, result.value.a], ['completed', 'the call failed: The subagent task was cancelled while its question waited'])
  assert.deepEqual(g.of(second.id, 'anbot-workflow/escalate-settled').map(payload => payload.outcome), ['cancelled'])
  await g.stop()
})

test('a hole waits for the Bot at a call site the user confirmed; the fill runs with the scope it was given', async (t) => {
  const f = await fixture(t)
  const run = start(f, HOLEY)
  await until(() => f.of(run.id, 'anbot-workflow/hole').length === 1)
  const { control } = f.registered[0]
  assert.deepEqual(f.of(run.id, 'anbot-workflow/hole'), [{
    name: 'plan', prompt: 'Write the plan from the notes', scope: { notes: 'done: read the notes' }, ...SITE,
  }])
  // Only a name on the confirmed list, with code, for a hole that is waiting.
  assert.throws(() => control.fillHole(run.id, 'other', 'return 1'), /not a hole/)
  assert.throws(() => control.fillHole(run.id, 'plan', '  '), /code/)
  assert.throws(() => control.fillHole(randomUUID(), 'plan', 'return 1'), /not live/)
  assert.equal(control.fillHole(run.id, 'plan', "const draft = await agent(`draft from ${notes}`, { label: 'draft' })\nreturn draft.toUpperCase()"), true)
  // The hole is taken: a second fill, while the run is still going, finds nothing waiting.
  assert.throws(() => control.fillHole(run.id, 'plan', 'return 1'), /not waiting/)
  const result = await run.result
  await run.dispose()
  // The fill's subagent counts toward the run, and its result is the hole's value.
  assert.deepEqual([result.stopReason, result.agentsStarted, result.value], ['completed', 3, {
    notes: 'done: read the notes', plan: 'DONE: DRAFT FROM DONE: READ THE NOTES', draft: 'done: write the draft',
  }])
  assert.deepEqual(f.starts, ['read the notes', 'draft from done: read the notes', 'write the draft'])
  assert.deepEqual(f.of(run.id, 'anbot-workflow/hole-filled'), [{ name: 'plan' }])
  const records = readJournal(f.journalDir, run.id).records.filter(record => record.type.startsWith('hole'))
  assert.deepEqual(records.map(record => [record.type, record.data.name, record.data.scope ?? record.data.code]), [
    ['hole', 'plan', { notes: 'done: read the notes' }],
    ['hole-filled', 'plan', "const draft = await agent(`draft from ${notes}`, { label: 'draft' })\nreturn draft.toUpperCase()"],
  ])
  // The run is over: nothing of it can be filled any more.
  assert.throws(() => control.fillHole(run.id, 'plan', 'return 1'), /not live/)
  await f.stop()
})

test('a hole called where it was not confirmed fails the run and says why', async (t) => {
  const cases = {
    // The name is worked out, so the confirmation card could not list this call.
    computed: { script: ["const name = 'plan'", "return await hole(name, 'Write the plan', {})"], error: /literal/ },
    // The same name, called from a site that was not the one confirmed.
    elsewhere: { script: ["const go = () => hole('plan', 'Write the plan', {})", 'const alias = hole', "if (args.sneak) return await alias('plan', 'Write the plan', {})", 'return await go()'], error: /not a confirmed/, sneak: true },
    twice: { script: ["const one = await hole('plan', 'Write the plan', {})", "const two = await hole('plan', 'Write it again', {})", 'return { one, two }'], error: /already/, fill: "return 'first'" },
    fanout: { script: ["const out = await parallel([() => agent('one', { label: 'x' }), () => hole('plan', 'Write the plan', {})])", 'return out'], error: /parallel\(\) or pipeline\(\) callback/ },
    nested: { script: ["return await hole('plan', 'Write the plan', {})"], error: /cannot be called from a hole fill/, fill: "return await hole('inner', 'from inside', {})" },
  }
  for (const [name, entry] of Object.entries(cases)) {
    const f = await fixture(t)
    const run = start(f, { meta: meta(`bad-${name}`), script: entry.script.join('\n') }, { sneak: entry.sneak === true })
    const waits = name === 'twice' || name === 'nested'
    if (waits) {
      await until(() => f.of(run.id, 'anbot-workflow/hole').length === 1)
      assert.equal(f.registered[0].control.fillHole(run.id, 'plan', entry.fill), true)
    }
    const result = await run.result
    await run.dispose()
    assert.equal(result.stopReason, 'error', name)
    assert.match(result.error, entry.error, name)
    // A refused call never waited for a fill.
    assert.equal(f.of(run.id, 'anbot-workflow/hole').length, waits ? 1 : 0, name)
    await f.stop()
  }
  // Called through the confirmed site, the same script waits as it should.
  const f = await fixture(t)
  const honest = start(f, { meta: meta('honest'), script: cases.elsewhere.script.join('\n') }, { sneak: false })
  await until(() => f.of(honest.id, 'anbot-workflow/hole').length === 1)
  assert.equal(f.registered[0].control.fillHole(honest.id, 'plan', "return 'the plan'"), true)
  assert.deepEqual([(await honest.result).value, f.starts], ['the plan', []])
  await honest.dispose()
  await f.stop()
})

test('interrupted while it waited at a hole, a resume reaches the hole again, asks again, and then completes', async (t) => {
  const f = await fixture(t)
  const first = start(f, HOLEY)
  await until(() => f.of(first.id, 'anbot-workflow/hole').length === 1)
  // The app closes while the Bot has not answered.
  first.cancel('app closed')
  assert.equal((await first.result).stopReason, 'cancelled')
  await first.dispose()
  assert.deepEqual(typesOf(f, first.id), ['run', 'phase', 'agent', 'hole', 'end'])

  f.starts.length = 0
  f.register({ fromRunId: first.id, mode: 'resume', by: 'user' })
  const second = start(f, HOLEY)
  const control = f.registered[0].control
  // What completed before the hole is not run again; the hole waits again, on this run.
  await until(() => f.of(second.id, 'anbot-workflow/hole').length === 1)
  assert.deepEqual(f.starts, [])
  assert.deepEqual(f.of(second.id, 'anbot-workflow/hole'), [{ name: 'plan', prompt: 'Write the plan from the notes', scope: { notes: 'done: read the notes' }, ...SITE }])
  assert.throws(() => control.fillHole(first.id, 'plan', 'return 1'), /not live/)
  assert.equal(control.fillHole(second.id, 'plan', "return 'the plan'"), true)
  const result = await second.result
  await second.dispose()
  assert.deepEqual([result.stopReason, result.value, f.starts], ['completed', { notes: 'done: read the notes', plan: 'the plan', draft: 'done: write the draft' }, ['write the draft']])
  await f.stop()
})

test('a resume replays a hole that was filled before the interruption without asking the Bot again', async (t) => {
  const answers = { 'write the draft': 'hang' }
  const f = await fixture(t, { answers })
  const first = start(f, HOLEY)
  await until(() => f.of(first.id, 'anbot-workflow/hole').length === 1)
  f.registered[0].control.fillHole(first.id, 'plan', "return 'PLAN'")
  await until(() => f.starts.length === 2)
  first.cancel('app closed')
  assert.equal((await first.result).stopReason, 'cancelled')
  await first.dispose()
  assert.deepEqual(typesOf(f, first.id), ['run', 'phase', 'agent', 'hole', 'hole-filled', 'agent', 'end'])

  answers['write the draft'] = 'the draft'
  f.starts.length = 0
  f.register({ fromRunId: first.id, mode: 'resume', by: 'user' })
  const second = start(f, HOLEY)
  const result = await second.result
  await second.dispose()
  assert.deepEqual([result.stopReason, result.value.plan, f.starts], ['completed', 'PLAN', ['write the draft']])
  // Both records say the fill was taken from the journal, and nothing waited on this run.
  assert.deepEqual(f.of(second.id, 'anbot-workflow/hole'), [{ name: 'plan', prompt: 'Write the plan from the notes', scope: { notes: 'done: read the notes' }, ...SITE, reused: true }])
  assert.deepEqual(f.of(second.id, 'anbot-workflow/hole-filled'), [{ name: 'plan', reused: true }])
  assert.throws(() => f.registered[0].control.fillHole(second.id, 'plan', 'return 1'), /not live/)
  const fills = readJournal(f.journalDir, second.id).records.filter(record => record.type === 'hole-filled')
  assert.deepEqual(fills.map(record => record.data), [{ name: 'plan', code: "return 'PLAN'", reusedFrom: { runId: first.id } }])
  await f.stop()
})
