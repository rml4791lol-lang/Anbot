// #68 host half (workflow-journal.js): the engine's journal lives with the team's data, a run
// the user or the Bot resumes starts the same script through the ordinary path and says which
// run it continues, and a registration stands in the way of any other start in that Session.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { RunJournal, sha256 } from '../src/workflow-engine/journal.js'
import { install as installRegistry } from '../src/features/workflow/host/workflow-engine-registry.js'
import { install as installJournal } from '../src/features/workflow/host/workflow-journal.js'
import { install as installRuns } from '../src/features/workflow/host/workflow-runs.js'

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'
const HELD = 'A resumed workflow is starting in this chat. Try again in a moment.'
const ON = { journal: true, resume: true, escalate: true, holes: true, world: false, report: false, budget: false }
const META = { name: 'two', description: 'Two steps', phases: [{ title: 'Read', detail: 'the notes' }] }
const SCRIPT = "phase('Read')\nconst a = await agent('do a', { label: 'a' })\nconst b = await agent('do b', { label: 'b' })\nreturn { a, b }"
const startEvent = (runId, seq, time, extra = {}) => ({ type: 'tool-workflow/run-start', seq, time, data: { runId, name: 'two', ...extra } })
const memberStart = (runId, seq, label, phase, childId, time) => ({ type: 'tool-workflow/agent-start', seq: seq + 100, time, data: { runId, seq, label, phase, childId } })
const memberEnd = (runId, seq, outcome, time) => ({ type: 'tool-workflow/agent-end', seq: seq + 200, time, data: { runId, seq, outcome } })
const call = (callId, script = SCRIPT) => ({ type: 'tool/call', seq: 1, time: 1000, data: { callId, name: 'workflow', arguments: JSON.stringify({ script, meta: META, args: { n: 3 }, run_in_background: true }) } })
const journalPath = (home, runId) => join(home, 'workflow-journal', `${runId}.jsonl`)

// The journal the engine writes for SCRIPT when the app closed while the second subagent was
// going: the first completed, the second has no end.
function writeJournal(home, runId, { script = SCRIPT, cut = true } = {}) {
  const journal = new RunJournal({ dir: join(home, 'workflow-journal'), runId })
  journal.append('run', { meta: META, scriptHash: sha256(script), argsHash: sha256('{"n":3}') })
  journal.append('phase', { title: 'Read' })
  journal.append('agent', { seq: 1, label: 'a', phase: 'Read', prompt: 'do a', options: {} })
  journal.append('agent-end', { seq: 1, childId: 'c1', outcome: 'completed', result: { output: [{ type: 'text', text: 'A' }], stopReason: 'completed' } })
  journal.append('agent', { seq: 2, label: 'b', phase: 'Read', prompt: 'do b', options: {} })
  if (!cut) {
    journal.append('agent-end', { seq: 2, childId: 'c2', outcome: 'completed', result: { output: [{ type: 'text', text: 'B' }], stopReason: 'completed' } })
    journal.append('end', { stopReason: 'completed', agentsStarted: 2 })
  }
  return journalPath(home, runId)
}

// Two Bots with an own chat each; the first also has a background task and a task in a group.
// `logs` is what DSH holds for each Session, `tools` what `tools.execute` does, `jobStatus`
// what the job registry says of every job, `looked` the Sessions whose usage was read.
function fixture({ runs, logs = {}, capabilities = ON, tools, local = [], home, ttl, jobStatus = 'completed' } = {}) {
  const dir = home ?? mkdtempSync(join(tmpdir(), 'ds-bot-wf-journal-host-'))
  const looked = []
  const services = {
    jobs: { get: () => ({ id: 'job', status: jobStatus }), kill: () => 'already-finished' },
    sessionQuery: {
      observeSession: async (sessionId, options) => {
        if (options?.projectionMode !== 'none') looked.push(sessionId)
        return { events: logs[sessionId] ?? [], projections: options?.projectionMode === 'none' ? undefined : { values: { tokenUsage: { outputTokens: 5 } } }, [Symbol.dispose]() {} }
      },
    },
    ...(tools === undefined ? {} : { tools }),
  }
  const ctx = fakeContext({ services })
  const provided = {}
  ctx.provide = (name, value) => { provided[name] = value; services[name] = value }
  const saves = []
  const state = {
    bots: { bot: { id: 'bot', name: 'Bot' }, other: { id: 'other', name: 'Other' } },
    ...(runs ? { workflow: { runs: structuredClone(runs) } } : {}),
  }
  const rt = {
    ctx, state, home: dir, ...(ttl === undefined ? {} : { workflowResumeTtlMs: ttl }),
    chatOwners: new Map([['chat', 'bot'], ['task', 'bot'], ['group-task', 'bot'], ['other-chat', 'other']]),
    groupOwners: new Map([['group', { botId: 'bot', roomId: 'room' }]]),
    taskOwners: new Map([['task', { taskId: 't1', botId: 'bot' }], ['group-task', { taskId: 't2', botId: 'bot', roomId: 'room' }]]),
    botOf: id => (id === 'bot' ? state.bots.bot : id === 'other' ? state.bots.other : undefined),
    chatOf: id => ({ bot: 'chat', other: 'other-chat' })[id],
    resolveAgent: async id => ({ id, session: { id } }),
    selfOf: id => rt.chatOwners.get(id) ?? rt.groupOwners.get(id)?.botId,
    isBotSession: id => rt.chatOwners.has(id) || rt.groupOwners.has(id),
    isLocalAgentSession: id => local.includes(id),
    localAgentOf: bot => (local.includes(bot?.id) ? {} : undefined),
    load: async () => {},
    save: async () => { saves.push(structuredClone(state.workflow ?? null)) },
    warn() {},
  }
  installRegistry(rt)
  installRuns(rt)
  installJournal(rt)
  if (capabilities) provided.dsBotWorkflowEngine.register({ name: 'ds-bot/workflow-engine', version: 'test', capabilities })
  const listeners = name => ctx.listeners.get(name) ?? []
  return {
    ctx, rt, state, saves, provided, looked, home: dir,
    agent: (id, header) => ({ id, session: { id, ...(header ? { header } : {}) } }),
    listeners,
    // The start gate for `workflow` (the first pre-execute listener), as workflow-runs.test.js drives it.
    decide: (exec, after) => listeners('tools/pre-execute')[0](exec, after ?? (async () => undefined)),
    // The `workflow_resume` gate: the listener workflow-journal.js adds after the two of workflow-runs.js.
    resumeGate: (exec, after) => listeners('tools/pre-execute')[2](exec, after ?? (async () => undefined)),
    // DSH's record of a run, as every listener of the Session's events gets it.
    event: (sessionId, event) => { for (const listener of listeners('session/event')) listener({ id: sessionId }, event) },
    // What the engine tells the host: every listener of an event, in the order they were added.
    fire: (name, info, payload) => { for (const listener of listeners(name)) listener(info, payload) },
    result: (exec, value) => listeners('tools/result')[0](exec, value),
    dispose: () => removeHome(dir),
  }
}

// A run the app closed on, with its call in the Session log and its journal on disk. `entry`
// replaces what the index keeps of it; the other options go to the fixture.
function interrupted({ entry, ...options } = {}) {
  const RUN = randomUUID()
  const f = fixture({
    runs: [{ id: RUN, botId: 'bot', sessionId: 'chat', name: 'two', status: 'interrupted', reason: 'restarted', at: 1000, endedAt: 3000, callId: 'c9', ...entry }],
    logs: { chat: [call('c9'), startEvent(RUN, 2, 1000), memberStart(RUN, 1, 'a', 'Read', 'c1', 1100), memberEnd(RUN, 1, 'completed', 1500), memberStart(RUN, 2, 'b', 'Read', 'c2', 1600)] },
    ...options,
  })
  writeJournal(f.home, RUN)
  return { RUN, f }
}

// A `tools.execute` that lets the start through, hands the registration to the engine as the
// engine takes it, and reports what the engine then would: the resume, a reused member and
// the run's own events. What went out is kept in `seen`. `host.f` is the fixture once there
// is one.
function startingTools(host, seen) {
  return { execute: async (request) => {
    const { f } = host
    const call = request.calls[0]
    const args = JSON.parse(call.arguments)
    const exec = { name: call.name, callId: call.id, agent: request.agent, arguments: args }
    const decision = await f.decide(exec)
    const pending = f.rt.workflowJournalPending(request.agent.id)
    const taken = f.provided.dsBotWorkflowJournal.takeResume(request.agent.id)
    seen.push({ args, decision, pending, taken })
    const id = `run-${seen.length}`
    const value = { kind: 'background', jobId: `job-${seen.length}`, runId: id }
    if (taken !== undefined) {
      f.fire('anbot-workflow/resume', { id, meta: args.meta }, { resumedFrom: taken.fromRunId, mode: 'resume', by: taken.by, step: 2 })
      f.fire('anbot-workflow/reuse', { id, meta: args.meta }, { seq: 1, childId: 'c1', fromRunId: taken.fromRunId })
    }
    f.event(request.agent.id, startEvent(id, 3, 5000))
    f.event(request.agent.id, memberStart(id, 1, 'a', 'Read', 'c1', 5001))
    f.event(request.agent.id, memberEnd(id, 1, 'completed', 5002))
    f.result(exec, { isError: false, value })
    return { results: [{ callId: call.id, result: { isError: false, value } }] }
  } }
}
// An interrupted run whose chat can start workflows through `tools.execute`.
function startable(options = {}) {
  const seen = []
  const host = {}
  const made = interrupted({ ...options, tools: startingTools(host, seen) })
  host.f = made.f
  return { ...made, seen }
}

test('the journal service hands the engine its directory and one resume registration per Session', async (t) => {
  const { RUN, f } = interrupted({ ttl: 40 })
  t.after(f.dispose)
  const service = f.provided.dsBotWorkflowJournal
  assert.equal(service.dir, join(f.home, 'workflow-journal'))
  assert.equal(service.takeResume('chat'), undefined)
  f.rt.workflowJournalRegister('chat', { fromRunId: RUN, mode: 'resume', by: 'user' })
  assert.equal(f.rt.workflowJournalPending('chat'), true)
  // One registration at a time: the next start in that Session is the one that carries it.
  assert.throws(() => f.rt.workflowJournalRegister('chat', { fromRunId: RUN, mode: 'resume', by: 'user' }), { code: 'bot/busy' })
  assert.equal(f.rt.workflowJournalPending('task'), false)
  // The engine takes it once; asking again finds nothing.
  assert.deepEqual(service.takeResume('chat'), { fromRunId: RUN, mode: 'resume', by: 'user' })
  assert.deepEqual([service.takeResume('chat'), f.rt.workflowJournalPending('chat')], [undefined, false])
  // A call that never comes releases the Session by itself.
  f.rt.workflowJournalRegister('chat', { fromRunId: RUN, mode: 'resume', by: 'user' })
  await tick(90)
  assert.deepEqual([f.rt.workflowJournalPending('chat'), service.takeResume('chat')], [false, undefined])
  // Only a run the engine minted is registered.
  assert.throws(() => f.rt.workflowJournalRegister('chat', { fromRunId: 'run-1', mode: 'resume', by: 'user' }), { code: 'bot/invalid' })
})

test('a run says whether it can be resumed and from which step, or why not', async (t) => {
  const { RUN, f } = interrupted()
  t.after(f.dispose)
  const view = await f.rt.workflowRunView(RUN)
  assert.deepEqual(view.resumable, { ok: true, step: 2, reused: 1 })
  assert.equal('resumedFrom' in view, false)
  // The summaries that ride on every state answer do not read the journal.
  assert.equal('resumable' in f.rt.workflowRunsView({})[0], false)
})

test('why not: no engine, still going, done, no journal, a journal past its limit, one that does not verify, a script gone or changed', async (t) => {
  const off = interrupted({ capabilities: null })
  t.after(off.f.dispose)
  assert.deepEqual((await off.f.rt.workflowRunView(off.RUN)).resumable, { ok: false, reason: 'engine-off' })
  const half = interrupted({ capabilities: { ...ON, resume: false } })
  t.after(half.f.dispose)
  assert.deepEqual((await half.f.rt.workflowRunView(half.RUN)).resumable, { ok: false, reason: 'engine-off' })

  const live = interrupted({ entry: { status: 'running', jobId: 'job-2' }, jobStatus: 'running' })
  t.after(live.f.dispose)
  const going = await live.f.rt.workflowRunView(live.RUN)
  assert.deepEqual([going.status, going.resumable], ['running', undefined])

  const missing = randomUUID()
  const none = fixture({ runs: [{ id: missing, botId: 'bot', sessionId: 'chat', name: 'two', status: 'cancelled', at: 1000, endedAt: 2000, callId: 'c9' }], logs: { chat: [call('c9')] } })
  t.after(none.dispose)
  assert.deepEqual((await none.rt.workflowRunView(missing)).resumable, { ok: false, reason: 'missing' })
  // A run that went to its end is not offered either, and does not ask for a journal.
  const done = randomUUID()
  none.event('chat', startEvent(done, 5, 6000))
  none.event('chat', { type: 'tool-workflow/run-end', seq: 300, time: 7000, data: { runId: done, stopReason: 'completed' } })
  assert.deepEqual((await none.rt.workflowRunView(done)).resumable, { ok: false, reason: 'completed' })

  const over = randomUUID()
  const limited = fixture({ runs: [{ id: over, botId: 'bot', sessionId: 'chat', name: 'two', status: 'completed', at: 1000, endedAt: 2000, callId: 'c9' }], logs: { chat: [call('c9')] } })
  t.after(limited.dispose)
  const journal = new RunJournal({ dir: join(limited.home, 'workflow-journal'), runId: over, limit: 420 })
  journal.append('run', { meta: META, scriptHash: sha256(SCRIPT), argsHash: 'x' })
  for (let seq = 1; seq < 9; seq += 1) journal.append('agent', { seq, label: `a${seq}`, prompt: 'p'.repeat(80), options: {} })
  assert.deepEqual((await limited.rt.workflowRunView(over)).resumable, { ok: false, reason: 'limit' })

  const edited = randomUUID()
  const broken = fixture({ runs: [{ id: edited, botId: 'bot', sessionId: 'chat', name: 'two', status: 'cancelled', at: 1000, endedAt: 2000, callId: 'c9' }], logs: { chat: [call('c9')] } })
  t.after(broken.dispose)
  const path = writeJournal(broken.home, edited)
  writeFileSync(path, readFileSync(path, 'utf8').replace('"A"', '"X"'))
  assert.deepEqual((await broken.rt.workflowRunView(edited)).resumable, { ok: false, reason: 'corrupt' })

  const gone = randomUUID()
  const silent = fixture({ runs: [{ id: gone, botId: 'bot', sessionId: 'chat', name: 'two', status: 'interrupted', at: 1000, endedAt: 2000 }], logs: { chat: [startEvent(gone, 2, 1000)] } })
  t.after(silent.dispose)
  writeJournal(silent.home, gone)
  assert.deepEqual((await silent.rt.workflowRunView(gone)).resumable, { ok: false, reason: 'script-missing' })

  const stale = randomUUID()
  const changed = fixture({ runs: [{ id: stale, botId: 'bot', sessionId: 'chat', name: 'two', status: 'interrupted', at: 1000, endedAt: 2000, callId: 'c9' }], logs: { chat: [call('c9', `${SCRIPT}\n// one line more`)] } })
  t.after(changed.dispose)
  writeJournal(changed.home, stale)
  assert.deepEqual((await changed.rt.workflowRunView(stale)).resumable, { ok: false, reason: 'script-changed' })

  const cli = interrupted({ local: ['chat'] })
  t.after(cli.f.dispose)
  assert.deepEqual((await cli.f.rt.workflowRunView(cli.RUN)).resumable, { ok: false, reason: 'local-agent' })
})

test('a resume starts the same script without asking, and the new run says which run it continues', async (t) => {
  const { RUN, f, seen } = startable()
  t.after(f.dispose)
  const started = await f.rt.workflowRunResume({ runId: RUN, sessionId: 'chat' })
  assert.deepEqual([started.id, started.status, started.resumedFrom, started.resumedStep], ['run-1', 'running', RUN, 2])
  assert.deepEqual(seen, [{
    args: { script: SCRIPT, meta: META, args: { n: 3 }, run_in_background: true },
    decision: { kind: 'allow' }, pending: true, taken: { fromRunId: RUN, mode: 'resume', by: 'user' },
  }])
  const row = f.state.workflow.runs.find(entry => entry.id === 'run-1')
  assert.deepEqual([row.by, row.resumedFrom, row.resumedStep, row.resumedBy, row.reusedSeqs], ['user', RUN, 2, 'user', [1]])
  const view = await f.rt.workflowRunView('run-1')
  assert.deepEqual([view.resumedFrom, view.resumedStep, view.resumedBy, view.reusedSeqs, view.phases[0].members[0].reused, view.tokens], [RUN, 2, 'user', [1], true, undefined])
  // The old run keeps its record and says where it went; it is not offered a second time.
  const source = await f.rt.workflowRunView(RUN)
  assert.deepEqual([source.status, source.resumedTo, source.resumable], ['interrupted', 'run-1', { ok: false, reason: 'resumed' }])
  assert.equal(f.rt.workflowJournalPending('chat'), false)
  await tick(120)
  const kept = f.saves.at(-1).runs
  assert.deepEqual(kept.map(entry => [entry.id, entry.resumedFrom, entry.resumedStep, entry.reusedSeqs, entry.resumedTo]), [['run-1', RUN, 2, [1], undefined], [RUN, undefined, undefined, undefined, 'run-1']])
})

test('a resume runs with the input the run had, not one the caller sends', async (t) => {
  const { RUN, f, seen } = startable()
  t.after(f.dispose)
  // The channel hands the whole body to resume(); the input of a resume is the recorded one.
  const started = await f.rt.workflowRunResume({ runId: RUN, sessionId: 'chat', args: { n: 999 } })
  assert.deepEqual([started.id, seen[0].args.args], ['run-1', { n: 3 }])
})

test('after a restart the resumed run still shows what it reused, and reads nothing from the old children', async (t) => {
  const OLD = randomUUID()
  const f = fixture({ jobStatus: 'running', runs: [
    { id: 'run-2', botId: 'bot', sessionId: 'chat', name: 'two', status: 'running', jobId: 'job-2', callId: 'wf-1', at: 5000, resumedFrom: OLD, resumedStep: 2, resumedBy: 'user', reusedSeqs: [1] },
    { id: OLD, botId: 'bot', sessionId: 'chat', name: 'two', status: 'interrupted', reason: 'restarted', at: 1000, endedAt: 3000, callId: 'c9', resumedTo: 'run-2' },
  ], logs: {
    chat: [call('wf-1'), startEvent('run-2', 3, 5000), memberStart('run-2', 1, 'a', 'Read', 'c1', 5001), memberEnd('run-2', 1, 'completed', 5002), memberStart('run-2', 2, 'b', 'Read', 'c2', 5003)],
  } })
  t.after(f.dispose)
  // The job registry still runs the resumed run, so the restart did not interrupt it.
  const view = await f.rt.workflowRunView('run-2')
  assert.deepEqual([view.status, view.resumedFrom, view.resumedStep, view.phases[0].members.map(member => [member.seq, member.state, member.reused])], ['running', OLD, 2, [[1, 'completed', true], [2, 'running', undefined]]])
  assert.deepEqual(f.looked, ['c2'])
})

test('a run only its Session log knows is resumed once that Session showed it', async (t) => {
  const RUN = randomUUID()
  const seen = []
  const host = {}
  const f = fixture({
    logs: { chat: [call('c9'), startEvent(RUN, 2, 1000), memberStart(RUN, 1, 'a', 'Read', 'c1', 1100), memberEnd(RUN, 1, 'completed', 1500), memberStart(RUN, 2, 'b', 'Read', 'c2', 1600)] },
    tools: startingTools(host, seen),
  })
  host.f = f
  writeJournal(f.home, RUN)
  t.after(f.dispose)
  // Older than the index: the view reads it from its own chat and offers the resume.
  const view = await f.rt.workflowRunView(RUN, { sessionId: 'chat' })
  assert.deepEqual(view.resumable, { ok: true, step: 2, reused: 1 })
  // The resume finds the same run the view kept, instead of the index only.
  const started = await f.rt.workflowRunResume({ runId: RUN })
  assert.deepEqual([started.id, started.status, started.resumedFrom], ['run-1', 'running', RUN])
  assert.deepEqual(seen.map(item => item.taken), [{ fromRunId: RUN, mode: 'resume', by: 'user' }])
  const source = await f.rt.workflowRunView(RUN, { sessionId: 'chat' })
  assert.deepEqual([source.status, source.resumedTo, source.resumable], ['interrupted', 'run-1', { ok: false, reason: 'resumed' }])
})

test('a resume is refused for a run that cannot be resumed, and stays with the Bot that ran it', async (t) => {
  const off = interrupted({ capabilities: { ...ON, journal: false } })
  t.after(off.f.dispose)
  await assert.rejects(off.f.rt.workflowRunResume({ runId: off.RUN, sessionId: 'chat' }), { code: 'bot/invalid', message: /engine settings/ })
  await assert.rejects(off.f.rt.workflowRunResume({ runId: randomUUID(), sessionId: 'chat' }), { code: 'bot/stale' })
  const cli = interrupted({ local: ['chat'] })
  t.after(cli.f.dispose)
  await assert.rejects(cli.f.rt.workflowRunResume({ runId: cli.RUN, sessionId: 'chat' }), { code: 'bot/invalid', message: /local agent/ })
  // Another Bot asking for it changes nothing: the run is resumed by its own Bot, in its own chat.
  const own = startable()
  t.after(own.f.dispose)
  const started = await own.f.rt.workflowRunResume({ runId: own.RUN, sessionId: 'other-chat', botId: 'other' })
  assert.deepEqual([started.id, started.botId, started.sessionId, own.f.state.workflow.runs[0].by], ['run-1', 'bot', 'chat', 'user'])
  // A start that does not go out releases the Session again.
  const failing = interrupted({ tools: { execute: async () => ({ results: [{ result: { isError: true, error: { message: 'no engine' } } }] }) } })
  t.after(failing.f.dispose)
  await assert.rejects(failing.f.rt.workflowRunResume({ runId: failing.RUN, sessionId: 'chat' }), { code: 'bot/invalid', message: /no engine/ })
  assert.equal(failing.f.rt.workflowJournalPending('chat'), false)
})

test('while a resume is on its way, no other workflow starts in that Session; once it expires, starts recover', async (t) => {
  const { RUN, f } = interrupted({ ttl: 60 })
  t.after(f.dispose)
  const model = { name: 'workflow', callId: 'model-1', agent: f.agent('chat'), arguments: { script: 'x', meta: { name: 'survey' }, run_in_background: true } }
  assert.equal((await f.decide(model)).kind, 'ask')
  f.rt.workflowJournalRegister('chat', { fromRunId: RUN, mode: 'resume', by: 'user' })
  assert.deepEqual(await f.decide(model), { kind: 'deny', reason: HELD })
  // The call that carries the resume is the one the host approved; another Session is not held.
  f.rt.workflowApproveStart('chat', 'wf-start-1')
  assert.deepEqual(await f.decide({ ...model, callId: 'wf-start-1' }), { kind: 'allow' })
  assert.equal((await f.decide({ ...model, agent: f.agent('task') })).kind, 'ask')
  // A start the host makes itself in the held Session waits too.
  await assert.rejects(f.rt.workflowRunAgain({ runId: RUN, sessionId: 'chat' }), { code: 'bot/busy', message: HELD })
  await tick(120)
  assert.equal((await f.decide(model)).kind, 'ask')
})

test('the model resumes through workflow_resume: it asks first, and only for its own runs', async (t) => {
  const { RUN, f } = interrupted()
  t.after(f.dispose)
  const ask = { name: 'workflow_resume', callId: 'c1', agent: f.agent('chat'), arguments: { runId: RUN } }
  assert.deepEqual(await f.resumeGate(ask), { kind: 'ask', reason: 'Resume the workflow "two" from step 2' })
  assert.deepEqual(f.rt.workflowRunCallDetail('chat', 'c1'), { text: 'Two steps', workflow: { name: 'two', description: 'Two steps', args: { n: 3 }, resumedFrom: RUN, step: 2, reused: 1 } })
  assert.deepEqual(await f.resumeGate({ ...ask, agent: f.agent('task') }), { kind: 'ask', reason: 'Resume the workflow "two" from step 2' })
  assert.deepEqual(await f.resumeGate({ ...ask, agent: f.agent('group') }), { kind: 'deny', reason: IN_GROUP })
  assert.deepEqual(await f.resumeGate({ ...ask, agent: f.agent('group-task') }), { kind: 'deny', reason: IN_GROUP })
  assert.deepEqual(await f.resumeGate({ ...ask, agent: f.agent('child', { origin: 'subagent', parentSession: 'chat' }) }), { kind: 'deny', reason: NESTED })
  assert.deepEqual(await f.resumeGate({ ...ask, agent: f.agent('other-chat') }), { kind: 'deny', reason: 'Only the Bot that ran a workflow can resume it.' })
  assert.deepEqual(await f.resumeGate({ ...ask, agent: f.agent('dsh') }), undefined)
  assert.deepEqual(await f.resumeGate({ ...ask, arguments: {} }), { kind: 'deny', reason: 'Name the run to resume, by its id.' })
  assert.deepEqual(await f.resumeGate({ ...ask, arguments: { runId: randomUUID() } }), { kind: 'deny', reason: 'This workflow run is no longer kept.' })
  // What another policy decided first stands.
  assert.deepEqual(await f.resumeGate(ask, async () => ({ kind: 'deny', reason: 'A private Bot does not send this' })), { kind: 'deny', reason: 'A private Bot does not send this' })
  assert.deepEqual(await f.resumeGate(ask, async () => ({ kind: 'ask', reason: 'Earlier question' })), { kind: 'ask', reason: 'Earlier question' })
  const going = randomUUID()
  f.event('chat', startEvent(going, 5, 6000))
  assert.deepEqual(await f.resumeGate({ ...ask, arguments: { runId: going } }), { kind: 'deny', reason: 'This workflow run is still going.' })
})

test('workflow_resume starts the run for the model as a model start, and reports the step', async (t) => {
  const { RUN, f, seen } = startable()
  t.after(f.dispose)
  // The tool promises the completed prefix only: a later branch the run already finished can
  // run again after the interruption (the journal ends reuse at the first uncovered call).
  const tool = f.rt.teamTools.find(item => item.name === 'workflow_resume')
  assert.match(tool.description, /The completed prefix is not run again/)
  const answer = await f.rt.workflowResumeTool({ runId: RUN }, { agent: f.agent('chat') })
  assert.equal(answer, 'Resumed the workflow "two" from step 2; run run-1. The completed prefix is not run again. Its result comes back to this chat when it finishes.')
  assert.deepEqual(seen.map(item => [item.decision, item.pending, item.taken]), [[{ kind: 'allow' }, true, { fromRunId: RUN, mode: 'resume', by: 'model' }]])
  assert.deepEqual(seen[0].args, { script: SCRIPT, meta: META, args: { n: 3 }, run_in_background: true })
  const row = f.state.workflow.runs[0]
  assert.deepEqual([row.id, row.by, row.resumedBy, row.resumedStep], ['run-1', 'model', 'model', 2])
  // The tool answers in words where it cannot resume; nothing is left registered.
  assert.equal(await f.rt.workflowResumeTool({ runId: RUN }, { agent: f.agent('other-chat') }), 'Only the Bot that ran a workflow can resume it.')
  assert.equal(await f.rt.workflowResumeTool({ runId: RUN }, { agent: f.agent('chat') }), `This workflow run was already resumed.`)
  assert.equal(f.rt.workflowJournalPending('chat'), false)
})

test('a journal the index no longer points at is removed after its retention; the others stay', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-journal-prune-'))
  t.after(() => removeHome(home))
  const kept = randomUUID()
  const fresh = randomUUID()
  const old = randomUUID()
  const f = fixture({ home, runs: [{ id: kept, botId: 'bot', sessionId: 'chat', name: 'two', status: 'completed', at: 1, endedAt: 2 }] })
  for (const runId of [kept, fresh, old]) writeJournal(home, runId, { cut: false })
  const day = 24 * 3600 * 1000
  const ago = new Date(Date.now() - 20 * day)
  utimesSync(journalPath(home, old), ago, ago)
  await tick(20)
  assert.deepEqual(readdirSync(join(home, 'workflow-journal')).sort(), [`${fresh}.jsonl`, `${kept}.jsonl`].sort())
  assert.equal(f.saves.length, 0)
  assert.equal(f.rt.workflowJournalPending('chat'), false)
})

test('the client channel resumes a run and the run view carries the resume', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-journal-channel-'))
  const RUN = randomUUID()
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1, mainBotIds: ['m1'], revision: 3,
    bots: { m1: { id: 'm1', sessionId: 'm1c', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 } },
    rooms: {}, exchanges: [], exchangeTurns: [], questions: {},
    workflow: { runs: [{ id: RUN, botId: 'm1', sessionId: 'm1c', name: 'two', status: 'interrupted', reason: 'restarted', at: 1, endedAt: 2, callId: 'c9' }] },
  }))
  writeJournal(home, RUN)
  const ctx = fakeContext({ services: {
    jobs: { get: () => ({ id: 'job', status: 'completed' }), kill: () => 'already-finished' },
    sessionQuery: { observeSession: async sessionId => ({ events: sessionId === 'm1c' ? [call('c9'), startEvent(RUN, 2, 1000)] : [], projections: undefined, [Symbol.dispose]() {} }) },
  } })
  ctx.sessionController = { resolveAgent: async sessionId => ({ agent: { session: { id: sessionId } } }), page: async () => ({ records: [], hasMore: false }) }
  const routes = {}
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { routes[options.path] = options; return register(options) }
  apply(ctx, { home })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const post = async (endpoint, payload) => (await routes['/api/bot'].fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  await tick()
  const run = await post('workflow-run', { runId: RUN, sessionId: 'm1c' })
  assert.equal(run.ok, true)
  // Without Anbot's engine registered the team has no resume: the view says so.
  assert.deepEqual(run.value.resumable, { ok: false, reason: 'engine-off' })
  const resumed = await post('workflow-run-resume', { runId: RUN, sessionId: 'm1c' })
  assert.equal(resumed.ok, false)
  assert.equal(resumed.error.code, 'bot/invalid')
  const refused = await post('workflow-run-resume', { runId: 'nowhere' })
  assert.equal(refused.ok, false)
  assert.equal(refused.error.code, 'bot/stale')
  assert.equal(refused.error.message, 'This workflow run is no longer kept')
})
