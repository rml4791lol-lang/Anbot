// #68 engine half: the execution journal is append-only and chained, a run resumes from the
// last completed boundary without starting the subagents that already completed, and with the
// switch off (or without anbot's service) the engine writes nothing and stays at parity.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { removeHome } from './tmp-home.mjs'
import * as anbotEngine from '../workflow-engine.js'
import { JOURNAL_LIMIT, RunJournal, isRunId, journalPath, readJournal, reusableAt, reusePlan, sha256 } from '../src/workflow-engine/journal.js'

const EVENTS = ['workflow/start', 'workflow/phase', 'workflow/log', 'workflow/agent-start', 'workflow/agent-end', 'workflow/end', 'anbot-workflow/resume', 'anbot-workflow/reuse']

const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-wf-journal-'))
  t.after(() => removeHome(dir))
  return dir
}
const bodyOf = (line) => line.slice(0, line.lastIndexOf(',"hash":'))
const linesOf = (dir, runId) => readFileSync(journalPath(dir, runId), 'utf8').split('\n').filter(Boolean)
const agent = (seq, label, prompt, extra = {}) => ({ seq, label, prompt, options: {}, ...extra })
const ended = (seq, childId, outcome, result) => ({ seq, childId, outcome, ...result === undefined ? {} : { result } })
const done = (seq, text) => ended(seq, `child-${seq}`, 'completed', { output: [{ type: 'text', text }], stopReason: 'completed' })
const SCRIPT_HASH = sha256("phase('One')\nreturn 1")
// A journal as the engine writes it for a run of three agents one after the other. `cut`
// stops it at that agent's own record, as a crash mid-run does (the run then wrote no end
// record); `stop` adds the record a run leaves when something stopped it before its end.
const WHOLE = [
  { type: 'run', data: { meta: { name: 'x', description: 'y' }, scriptHash: SCRIPT_HASH, argsHash: sha256('{"n":1}') } },
  { type: 'phase', data: { title: 'One' } },
  { type: 'agent', data: agent(1, 'a', 'do a') }, { type: 'agent-end', data: done(1, 'A') },
  { type: 'agent', data: agent(2, 'b', 'do b') }, { type: 'agent-end', data: done(2, 'B') },
  { type: 'agent', data: agent(3, 'c', 'do c') }, { type: 'agent-end', data: done(3, 'C') },
  { type: 'end', data: { stopReason: 'completed', agentsStarted: 3 } },
]
const journalOf = ({ cut, stop } = {}) => {
  // A copy: a test may change one record of the journal it writes.
  if (cut === undefined) return [...WHOLE]
  const at = WHOLE.findIndex(record => record.type === 'agent' && record.data.seq === cut)
  return [...(at === -1 ? WHOLE.slice(0, 2) : WHOLE.slice(0, at + 1)), ...(stop === undefined ? [] : [{ type: 'stop', data: { reason: stop } }])]
}
const write = (dir, runId, records) => {
  mkdirSync(dir, { recursive: true })
  const journal = new RunJournal({ dir, runId })
  for (const record of records) journal.append(record.type, record.data)
  return journal
}
// Ask a plan for the subagent a run is about to start, as the engine does before every child.
const ask = (plan, seq, patch = {}) => reusableAt(plan, { seq, label: 'abcd'[seq - 1] ?? `x${seq}`, prompt: `do ${'abcd'[seq - 1] ?? `x${seq}`}`, options: {}, ...patch })

test('a journal only appends, and every record chains to the one before it', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  const journal = new RunJournal({ dir, runId })
  const first = journal.append('run', { meta: { name: 'x' }, scriptHash: SCRIPT_HASH })
  const afterFirst = readFileSync(journalPath(dir, runId), 'utf8')
  const second = journal.append('agent', agent(1, 'a', 'do a'))
  // What was written stays byte for byte; a new record only follows it.
  assert.ok(readFileSync(journalPath(dir, runId), 'utf8').startsWith(afterFirst))
  const third = journal.append('agent-end', done(1, 'A'))
  assert.deepEqual([first.seq, second.seq, third.seq], [1, 2, 3])
  assert.deepEqual([first.prev, second.prev, third.prev], [null, first.hash, second.hash])
  assert.deepEqual(readdirSync(dir), [`${runId}.jsonl`])
  const lines = linesOf(dir, runId)
  assert.deepEqual(lines.map(line => JSON.parse(line).type), ['run', 'agent', 'agent-end'])
  for (const [index, line] of lines.entries()) {
    const record = JSON.parse(line)
    assert.deepEqual(Object.keys(record), ['seq', 'at', 'type', 'data', 'prev', 'hash'])
    assert.equal(record.seq, index + 1)
    assert.equal(record.hash, sha256(bodyOf(line)), 'the hash covers everything before it')
  }
  assert.deepEqual(JSON.parse(lines[2]).data, done(1, 'A'))
})

test('reading verifies the chain: a changed, deleted or swapped record makes the journal unusable from there', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  write(dir, runId, journalOf())
  const whole = readJournal(dir, runId)
  assert.deepEqual([whole.exists, whole.ok, whole.records.length, whole.overflow, whole.size], [true, true, 9, false, readFileSync(journalPath(dir, runId)).length])
  assert.equal(whole.records[1].data.title, 'One')
  const cases = {
    // One character of a result changed in the middle of the file.
    changed: lines => lines.map((line, index) => (index === 5 ? line.replace('"B"', '"X"') : line)),
    // The same edit, with the record's own hash recomputed: the next record no longer chains.
    relinked: lines => lines.map((line, index) => (index === 5 ? `${bodyOf(line).replace('"B"', '"X"')},"hash":"${sha256(bodyOf(line).replace('"B"', '"X"'))}"}` : line)),
    deleted: lines => lines.filter((_line, index) => index !== 5),
    swapped: lines => lines.map((line, index) => (index === 4 ? lines[5] : index === 5 ? lines[4] : line)),
  }
  // `brokenAt` is the position of the first record that does not verify: the edited one when
  // its own hash no longer fits, the one after it when only the chain was broken.
  for (const [name, brokenAt] of [['changed', 6], ['relinked', 7], ['deleted', 6], ['swapped', 5]]) {
    const lines = cases[name](linesOf(dir, runId))
    writeFileSync(journalPath(dir, runId), `${lines.join('\n')}\n`)
    const read = readJournal(dir, runId)
    assert.deepEqual([read.exists, read.ok, read.reason, read.brokenAt], [true, false, 'corrupt', brokenAt], name)
    assert.equal(read.records.length, 0, `${name}: a corrupt journal reuses nothing`)
    assert.equal(reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH }).ok, false, name)
  }
})

test('a torn last line is left out, and what was written before it still reads', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  write(dir, runId, journalOf({ cut: 2 }))
  const path = journalPath(dir, runId)
  // A process that died part-way through its write: no newline, no hash.
  appendFileSync(path, '{"seq":8,"at":1,"type":"agent-end","data":{"seq":2,"outcome":"comp')
  const read = readJournal(dir, runId)
  assert.deepEqual([read.ok, read.torn, read.records.length, read.records.at(-1).type], [true, true, 5, 'agent'])
  const plan = reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH })
  assert.deepEqual([ask(plan, 1)?.result.output[0].text, ask(plan, 2)], ['A', undefined])
})

test('a journal past its limit stops recording, says so once, and the run is not resumable', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  const journal = new RunJournal({ dir, runId, limit: 700 })
  assert.equal(journal.append('run', { meta: { name: 'x' }, scriptHash: SCRIPT_HASH }).type, 'run')
  const written = []
  for (let index = 1; index <= 12; index += 1) written.push(journal.append('agent', agent(index, `a${index}`, 'p'.repeat(60))))
  const over = written.findIndex(record => record?.type === 'overflow')
  assert.ok(over > 0 && written.slice(0, over).every(record => record?.type === 'agent'), `the records before the limit: ${written.map(record => record?.type)}`)
  assert.ok(written.slice(over + 1).every(record => record === undefined), 'nothing is written after the overflow record')
  assert.equal(journal.append('agent', agent(99, 'late', 'p')), undefined)
  const read = readJournal(dir, runId)
  assert.deepEqual([read.ok, read.reason, read.overflow, read.records.at(-1).type], [false, 'limit', true, 'overflow'])
  assert.equal(reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH }).ok, false)
  assert.equal(JOURNAL_LIMIT, 20 * 1024 * 1024)
})

test('a journal that cannot be written stops recording and never fails the run', (t) => {
  const dir = temp(t)
  // The directory is a file, so no journal can be created under it.
  writeFileSync(join(dir, 'journal'), 'not a directory')
  const journal = new RunJournal({ dir: join(dir, 'journal'), runId: randomUUID() })
  assert.equal(journal.append('run', {}), undefined)
  assert.deepEqual([journal.off, journal.reason], [true, 'write'])
})

test('only a run id the engine minted becomes a file name', (t) => {
  const dir = temp(t)
  assert.equal(isRunId(randomUUID()), true)
  for (const bad of ['../x', 'run-1', 'ABC', '', undefined, `${randomUUID()}.jsonl`, '/etc/passwd']) {
    assert.equal(isRunId(bad), false, String(bad))
    assert.deepEqual(readJournal(dir, bad), { exists: false })
    assert.throws(() => new RunJournal({ dir, runId: bad }), /run id/)
  }
  assert.deepEqual(readJournal(dir, randomUUID()), { exists: false })
})

test('a resume reuses the completed prefix and reruns everything from the first agent that did not complete', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  write(dir, runId, journalOf({ cut: 2 }))
  const plan = reusePlan(readJournal(dir, runId), { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH })
  assert.equal(plan.ok, true)
  assert.equal(plan.step, 2)
  // The second agent was still going when the app closed: it runs again, and so does all that follows.
  assert.deepEqual([ask(plan, 1)?.result.output[0].text, ask(plan, 2), ask(plan, 3)], ['A', undefined, undefined])
  assert.equal(ask(plan, 2), undefined, 'asking twice does not bring it back')
  // A member that failed ends the prefix too: it and everything after it run again, even the
  // ones the journal shows as completed after the failure.
  const failedId = randomUUID()
  const failed = journalOf(0)
  failed[5] = { type: 'agent-end', data: ended(2, 'child-2', 'failed') }
  write(dir, failedId, failed)
  const after = reusePlan(readJournal(dir, failedId), { fromRunId: failedId, mode: 'resume', scriptHash: SCRIPT_HASH })
  assert.deepEqual([after.step, ask(after, 1)?.result.output[0].text, ask(after, 2), ask(after, 3)], [2, 'A', undefined, undefined])
})

test('a resume needs the very script the journal was written for, and reuses only an identical call', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  write(dir, runId, journalOf())
  const read = readJournal(dir, runId)
  const mismatch = reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: sha256('return 2') })
  assert.deepEqual([mismatch.ok, mismatch.problem.code], [false, 'RESUME_MISMATCH'])
  assert.match(mismatch.problem.message, /script/i)
  const plan = reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH })
  assert.equal(ask(plan, 1)?.result.output[0].text, 'A')
  // A call that got past the same sequence number with another prompt, label, phase or
  // options is not the one the journal shows: nothing from there on is reused.
  for (const patch of [{ prompt: 'do a again' }, { label: 'other' }, { phase: 'Two' }, { options: { model: 'x' } }]) {
    const own = reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH })
    assert.equal(ask(own, 1, patch), undefined, JSON.stringify(patch))
    assert.equal(ask(own, 2), undefined, `${JSON.stringify(patch)}: the first mismatch ends reuse`)
  }
  assert.equal(ask(plan, 3)?.result.output[0].text, 'C')
})

test('rerunning an edited script reuses by prompt up to the first call that differs', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  write(dir, runId, journalOf())
  const read = readJournal(dir, runId)
  const planOf = () => reusePlan(read, { fromRunId: runId, mode: 'rerun', scriptHash: sha256('return 2') })
  const plan = planOf()
  assert.equal(plan.ok, true)
  // The calls that did not change are taken from the journal, in their order.
  assert.deepEqual([1, 2, 3].map(seq => ask(plan, seq)?.result.output[0].text), ['A', 'B', 'C'])
  assert.equal(ask(plan, 4, { prompt: 'do d', label: 'd' }), undefined, 'a call the journal never saw runs')
  // A changed prompt ends reuse: it and every call after it run again, whatever they ask.
  const edited = planOf()
  assert.equal(ask(edited, 1)?.result.output[0].text, 'A')
  assert.equal(ask(edited, 2, { prompt: 'do b differently' }), undefined)
  assert.equal(ask(edited, 3), undefined)
})

test('a run that stopped for its budget leaves a record a resume knows', (t) => {
  const dir = temp(t)
  const runId = randomUUID()
  write(dir, runId, journalOf({ cut: 2, stop: 'budget' }))
  const read = readJournal(dir, runId)
  assert.deepEqual(read.stopped, { reason: 'budget' })
  const plan = reusePlan(read, { fromRunId: runId, mode: 'resume', scriptHash: SCRIPT_HASH })
  assert.deepEqual([plan.ok, plan.step, plan.stopped], [true, 2, 'budget'])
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
// that fails, and `hang` one that never settles. Every start is recorded; child ids keep
// counting across runs, as DSH's do.
function fakeSubagents(answers = {}) {
  const starts = []
  let made = 0
  return {
    starts,
    getProvider: provider => (provider === 'spawn' ? { id: 'spawn' } : undefined),
    async startActivation(request) {
      // The prompt arrives as content blocks; the script's own text is what tells calls apart.
      const prompt = request.prompt.map(block => block.text ?? '').join('')
      starts.push(prompt)
      const childId = `child-${++made}`
      const answer = Object.hasOwn(answers, prompt) ? answers[prompt] : `done: ${prompt}`
      const result = answer === 'hang'
        ? new Promise(() => {})
        : Promise.resolve({ output: [{ type: 'text', text: answer ?? '' }], stopReason: answer === null ? 'error' : 'completed' })
      return { childId, result, dispose: async () => {} }
    },
  }
}

async function fixture(t, { config = {}, answers, dir, registrations = new Map() } = {}) {
  const ctx = new Context()
  const home = temp(t)
  const subagents = fakeSubagents(answers)
  const journalDir = typeof dir === 'string' ? dir : join(home, 'journal')
  ctx.provide('subagents', subagents)
  ctx.provide('ptcRuntime', fakeRuntime())
  ctx.provide('sandboxPolicy', { defaultMode: 'danger-full-access', resolve: () => ({ mode: 'danger-full-access', sessionId: 'parent-session' }) })
  ctx.provide('workingDirectory', { ensure: async () => home })
  ctx.provide('anbotWorkflowEngine', { register: () => () => {}, view: () => ({}) })
  if (dir !== false) {
    ctx.provide('anbotWorkflowJournal', {
      dir: journalDir,
      // The host hands over the registration of a resume for that Session, once.
      takeResume: (sessionId) => {
        const registration = registrations.get(sessionId)
        registrations.delete(sessionId)
        return registration
      },
    })
  }
  const events = []
  for (const name of EVENTS) ctx.on(name, (info, payload) => { events.push([name, info, payload]) })
  await ctx.plugin(anbotEngine, { journal: true, resume: true, ...config })
  return {
    events,
    starts: subagents.starts,
    journalDir,
    register: (registration) => { registrations.set('parent-session', registration) },
    engine: () => ctx.get('workflowEngine'),
    of: (runId, name) => events.filter(([event, info]) => event === name && info.id === runId),
    stop: async () => { await ctx.fiber.dispose(); removeHome(home) },
  }
}

const PARENT = { id: 'parent', session: { id: 'parent-session' } }
const THREE = {
  meta: { name: 'three', description: 'Three agents one after the other', phases: [{ title: 'One' }] },
  script: "phase('One')\nconst a = await agent('do a', { label: 'a' })\nconst b = await agent('do b', { label: 'b' })\nconst c = await agent('do c', { label: 'c' })\nreturn { a, b, c }",
}
const start = (f, script = THREE) => f.engine().start({ script: script.script, meta: script.meta, args: { n: 1 }, parent: PARENT })
const until = async (condition, ms = 3000) => {
  const deadline = Date.now() + ms
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(condition(), 'the condition never became true')
}

test('with the journal on, a run writes what it did; with the switch off or without the anbot plugin, nothing', async (t) => {
  const f = await fixture(t)
  const run = start(f)
  const result = await run.result
  await run.dispose()
  assert.equal(result.stopReason, 'completed')
  const read = readJournal(f.journalDir, run.id)
  assert.equal(read.ok, true)
  assert.deepEqual(read.records.map(record => [record.type, record.data.seq ?? record.data.title ?? record.data.stopReason]), [
    ['run', undefined], ['phase', 'One'], ['agent', 1], ['agent-end', 1], ['agent', 2], ['agent-end', 2], ['agent', 3], ['agent-end', 3], ['end', 'completed'],
  ])
  assert.equal(read.records[0].data.scriptHash, sha256(THREE.script))
  assert.deepEqual([read.records[2].data.label, read.records[2].data.prompt, read.records[2].data.phase], ['a', 'do a', 'One'])
  assert.equal(read.records[3].data.childId, 'child-1')
  assert.equal(read.records[3].data.result.output[0].text, 'done: do a')
  assert.equal(read.records[8].data.value.a, 'done: do a')
  await f.stop()

  for (const off of [{ config: { journal: false } }, { dir: false }]) {
    const quiet = await fixture(t, off)
    const plain = start(quiet)
    assert.equal((await plain.result).stopReason, 'completed')
    await plain.dispose()
    assert.equal(existsSync(quiet.journalDir), false, `a journal was written for ${JSON.stringify(off)}`)
    assert.deepEqual(f.of(plain.id, 'anbot-workflow/resume'), [])
    await quiet.stop()
  }
})

test('after the app went away mid-run, a resume does not start the subagents that completed', async (t) => {
  const answers = { 'do b': 'hang' }
  const f = await fixture(t, { answers })
  const first = start(f)
  await until(() => f.starts.length === 2)
  // The app closes: the job is killed and the run is cancelled with a subagent still going.
  first.cancel('app closed')
  assert.equal((await first.result).stopReason, 'cancelled')
  await first.dispose()
  // On the resume the model answers; only the calls the journal does not show as completed go out.
  answers['do b'] = 'done: do b'
  f.register({ fromRunId: first.id, mode: 'resume', by: 'user' })
  f.starts.length = 0
  const second = start(f)
  const result = await second.result
  await second.dispose()
  assert.deepEqual(f.starts, ['do b', 'do c'])
  assert.deepEqual([result.stopReason, result.value, result.agentsStarted], ['completed', { a: 'done: do a', b: 'done: do b', c: 'done: do c' }, 3])
  // The host learns that this run resumes the first, and which member it reused.
  assert.deepEqual(f.of(second.id, 'anbot-workflow/resume').map(([, , payload]) => payload), [{ resumedFrom: first.id, mode: 'resume', by: 'user', step: 2 }])
  assert.deepEqual(f.of(second.id, 'anbot-workflow/reuse').map(([, , payload]) => payload), [{ seq: 1, childId: 'child-1', fromRunId: first.id }])
  // A reused member still shows in the run's events, under the child it had the first time.
  const started = f.of(second.id, 'workflow/agent-start').map(([, , agent]) => [agent.seq, agent.childId, agent.label])
  assert.deepEqual(started, [[1, 'child-1', 'a'], [2, 'child-3', 'b'], [3, 'child-4', 'c']])
  // The new journal says what was reused, so a second interruption resumes the same way.
  const read = readJournal(f.journalDir, second.id)
  assert.deepEqual(read.records[0].data.resumedFrom, first.id)
  assert.deepEqual(read.records.filter(record => record.type === 'agent').map(record => record.data.reusedFrom), [{ runId: first.id, seq: 1 }, undefined, undefined])
  await f.stop()
})

test('a resume reuses a completed call that named a model, and starts only the calls after it', async (t) => {
  // The guest sends provider/model/schema at the top of the request; the journal keeps them
  // under `options`. A resume must compare the two in the same shape, or the prefix is lost.
  const modelled = {
    meta: { name: 'modelled', description: 'One call names a model, the next does not', phases: [{ title: 'One' }] },
    script: "phase('One')\nconst a = await agent('do a', { label: 'a', model: 'fast' })\nconst b = await agent('do b', { label: 'b' })\nreturn { a, b }",
  }
  const answers = { 'do b': 'hang' }
  const f = await fixture(t, { answers })
  const first = start(f, modelled)
  await until(() => f.starts.length === 2)
  first.cancel('app closed')
  assert.equal((await first.result).stopReason, 'cancelled')
  await first.dispose()
  answers['do b'] = 'done: do b'
  f.register({ fromRunId: first.id, mode: 'resume', by: 'user' })
  f.starts.length = 0
  const second = start(f, modelled)
  const result = await second.result
  await second.dispose()
  assert.deepEqual(f.starts, ['do b'])
  assert.deepEqual([result.stopReason, result.value], ['completed', { a: 'done: do a', b: 'done: do b' }])
  // What the host is told (step 2, one reuse) is what the engine did.
  assert.deepEqual(f.of(second.id, 'anbot-workflow/resume').map(([, , payload]) => payload), [{ resumedFrom: first.id, mode: 'resume', by: 'user', step: 2 }])
  assert.deepEqual(f.of(second.id, 'anbot-workflow/reuse').map(([, , payload]) => payload), [{ seq: 1, childId: 'child-1', fromRunId: first.id }])
  const read = readJournal(f.journalDir, second.id)
  assert.deepEqual(read.records.filter(record => record.type === 'agent').map(record => [record.data.seq, record.data.options, record.data.reusedFrom]), [
    [1, { model: 'fast' }, { runId: first.id, seq: 1 }],
    [2, {}, undefined],
  ])
  await f.stop()
})

test('a rerun starts a call whose options were added, instead of reusing the old one', async (t) => {
  const plain = {
    meta: { name: 'plain', description: 'Two calls without options', phases: [{ title: 'One' }] },
    script: "phase('One')\nconst a = await agent('do a', { label: 'a' })\nconst b = await agent('do b', { label: 'b' })\nreturn { a, b }",
  }
  const edited = {
    meta: plain.meta,
    script: "phase('One')\nconst a = await agent('do a', { label: 'a', model: 'fast' })\nconst b = await agent('do b', { label: 'b', schema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false } })\nreturn { a, b }",
  }
  const f = await fixture(t)
  const first = start(f, plain)
  await first.result
  await first.dispose()
  f.register({ fromRunId: first.id, mode: 'rerun', by: 'user' })
  f.starts.length = 0
  const second = start(f, edited)
  await second.result
  await second.dispose()
  // Both calls changed (one gained a model, the next a schema): neither may take the old result.
  assert.deepEqual(f.starts, ['do a', 'do b'])
  assert.deepEqual(f.of(second.id, 'anbot-workflow/reuse'), [])
  await f.stop()
})

test('after a subagent failed on a model error, a resume keeps what completed before it and runs the rest again', async (t) => {
  const answers = { 'do b': null }
  const f = await fixture(t, { answers })
  const first = start(f)
  const failed = await first.result
  await first.dispose()
  assert.deepEqual([failed.stopReason, failed.value], ['completed', { a: 'done: do a', b: null, c: 'done: do c' }])
  answers['do b'] = 'done: do b'
  f.register({ fromRunId: first.id, mode: 'resume', by: 'model' })
  f.starts.length = 0
  const second = start(f)
  const result = await second.result
  await second.dispose()
  assert.deepEqual(f.starts, ['do b', 'do c'])
  assert.deepEqual(result.value, { a: 'done: do a', b: 'done: do b', c: 'done: do c' })
  await f.stop()
})

test('a resume whose script is not the one the journal was written for fails before any subagent starts', async (t) => {
  const f = await fixture(t)
  const first = start(f)
  await first.result
  await first.dispose()
  f.register({ fromRunId: first.id, mode: 'resume', by: 'user' })
  f.starts.length = 0
  assert.throws(() => start(f, { ...THREE, script: `${THREE.script}\n// edited` }), (error) => error.code === 'RESUME_MISMATCH' && /script/.test(error.message))
  assert.equal(f.starts.length, 0)
  // The registration was spent on that call: the next start is an ordinary run.
  const plain = start(f)
  await plain.result
  await plain.dispose()
  assert.deepEqual(f.of(plain.id, 'anbot-workflow/resume'), [])
  await f.stop()
})

test('a journal that could not be read or chained fails the resume; a run without a registration is ordinary', async (t) => {
  const f = await fixture(t)
  const first = start(f)
  await first.result
  await first.dispose()
  const lines = linesOf(f.journalDir, first.id)
  writeFileSync(journalPath(f.journalDir, first.id), lines.filter((_line, index) => index !== 3).join('\n'))
  f.register({ fromRunId: first.id, mode: 'resume', by: 'user' })
  assert.throws(() => start(f), (error) => error.code === 'RESUME_CORRUPT')
  f.register({ fromRunId: randomUUID(), mode: 'resume', by: 'user' })
  assert.throws(() => start(f), (error) => error.code === 'RESUME_MISSING')
  assert.equal(f.starts.length, 3)
  await f.stop()
})
