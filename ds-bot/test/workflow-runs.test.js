import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { install, runView } from '../src/host/workflow-runs.js'

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const NOT_IN_BACKGROUND = 'In Anbot a workflow runs in the background so the chat stays free. Call workflow again with run_in_background: true.'
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'

// The live half of a run, as install() keeps it.
const live = () => ({ members: new Map(), enteredAt: new Map(), details: new Map(), phase: undefined, lastEntered: undefined, log: [], whole: false, script: undefined, args: undefined, ended: undefined })
const member = (seq, phase, outcome, at = 1000, endedAt = 1500) => ({ seq, label: `m${seq}`, childId: `c${seq}`, ...(phase === undefined ? {} : { phase }), at, ...(outcome === undefined ? {} : { outcome, endedAt }) })

// One Bot with an own chat, a background task, a Session in a group and a task in that
// group; `logs` and `usage` are what DSH holds for each Session, `jobs` its job registry.
function fixture({ runs, permission, jobs = {}, logs = {}, usage = {}, services = {} } = {}) {
  const killed = []
  const saves = []
  const ctx = fakeContext({ services: {
    jobs: {
      get: (id) => { if (!(id in jobs)) throw new Error('no such job'); return { id, status: jobs[id] } },
      kill: (id, caller, reason) => {
        killed.push([id, caller, reason])
        return jobs[id] === 'running' || jobs[id] === 'stopping' ? 'requested' : 'already-finished'
      },
    },
    sessionQuery: {
      observeSession: async (sessionId, options) => ({
        events: logs[sessionId] ?? [],
        projections: options?.projectionMode === 'none' ? undefined : { values: { tokenUsage: usage[sessionId] } },
        [Symbol.dispose]() {},
      }),
    },
    ...services,
  } })
  const state = { bots: { bot: { id: 'bot', name: 'Bot', ...(permission ? { permission } : {}) } }, ...(runs ? { workflow: { runs: structuredClone(runs) } } : {}) }
  const rt = {
    ctx, state,
    chatOwners: new Map([['chat', 'bot']]),
    groupOwners: new Map([['group', { botId: 'bot', roomId: 'room' }]]),
    taskOwners: new Map([['task', { taskId: 't1', botId: 'bot' }], ['group-task', { taskId: 't2', botId: 'bot', roomId: 'room' }]]),
    botOf: id => (id === 'bot' ? state.bots.bot : undefined),
    selfOf: id => rt.chatOwners.get(id) ?? rt.groupOwners.get(id)?.botId,
    isBotSession: id => rt.chatOwners.has(id) || rt.groupOwners.has(id),
    load: async () => {},
    save: async () => { saves.push(structuredClone(state.workflow ?? null)) },
    warn() {},
  }
  install(rt)
  const listeners = name => ctx.listeners.get(name) ?? []
  return {
    ctx, rt, state, killed, saves, listeners,
    agent: (id, header) => ({ id, session: { id, ...(header ? { header } : {}) } }),
    // The start gate, with the rest of the pre-execute chain answering `after`.
    decide: (exec, after) => listeners('tools/pre-execute')[0](exec, after ?? (async () => undefined)),
    event: (sessionId, event) => listeners('session/event')[0]({ id: sessionId }, event),
    result: (exec, result) => listeners('tools/result')[0](exec, result),
  }
}

const startEvent = (runId, seq, time, extra = {}) => ({ type: 'tool-workflow/run-start', seq, time, data: { runId, name: 'survey', ...extra } })
const memberStart = (runId, seq, label, phase, childId, time) => ({ type: 'tool-workflow/agent-start', seq: seq + 100, time, data: { runId, seq, label, phase, childId } })
const memberEnd = (runId, seq, outcome, time) => ({ type: 'tool-workflow/agent-end', seq: seq + 200, time, data: { runId, seq, outcome } })
const runEnd = (runId, stopReason, time) => ({ type: 'tool-workflow/run-end', seq: 300, time, data: { runId, stopReason } })

test('a run shows a column per declared phase, then the phases it was seen in', () => {
  const entry = { id: 'r1', name: 'Survey', status: 'running', phases: ['Pick', 'Read'], at: 1000 }
  const record = live()
  record.phase = 'Score'
  record.lastEntered = 'Score'
  record.enteredAt.set('Pick', 1100)
  record.details.set('Read', '22 repositories')
  record.members.set(1, member(1, 'Pick', 'completed'))
  record.members.set(2, member(2, 'Read'))
  record.members.set(3, member(3, 'Score'))
  const view = runView(entry, record, 5000)
  assert.deepEqual(view.phases.map(phase => [phase.title, phase.state, phase.started, phase.settled]), [['Pick', 'done', 1, 1], ['Read', 'active', 1, 0], ['Score', 'active', 1, 0]])
  assert.equal(view.phases[0].at, 1100)
  assert.equal(view.phases[1].detail, '22 repositories')
  // A pipeline overlaps: the last phase entered is the one the count names.
  assert.deepEqual(view.phase, { index: 2, total: 3 })
  assert.deepEqual(view.agents, { started: 3, settled: 1, failed: 0 })
  assert.equal(view.ms, 4000)
  assert.deepEqual(view.phases[0].members, [{ seq: 1, label: 'm1', childId: 'c1', phase: 'Pick', state: 'completed', at: 1000, endedAt: 1500, ms: 500 }])
  assert.equal(view.phases[1].members[0].state, 'running')
})

test('a phase nothing reached is pending; one a stopped run was in is interrupted', () => {
  const entry = { id: 'r1', name: 'Survey', status: 'interrupted', phases: ['Pick', 'Read', 'Write'], at: 1000, endedAt: 3000 }
  const record = live()
  record.lastEntered = 'Read'
  record.members.set(1, member(1, 'Pick', 'completed'))
  record.members.set(2, member(2, 'Read', undefined, 2000, undefined))
  const view = runView(entry, record, 9000)
  assert.deepEqual(view.phases.map(phase => [phase.title, phase.state]), [['Pick', 'done'], ['Read', 'interrupted'], ['Write', 'pending']])
  assert.equal(view.phases[1].members[0].state, 'interrupted')
  // The count names a phase only while the run is going; the length is the run's own.
  assert.equal(view.phase, null)
  assert.equal(view.ms, 2000)
})

test('a failed member marks its phase; a script that names no phase gets one column', () => {
  const failed = { id: 'r1', name: 'Fix', status: 'failed', phases: ['Try'], at: 0, endedAt: 10 }
  const record = live()
  record.members.set(1, member(1, 'Try', 'failed'))
  record.members.set(2, member(2, 'Try', 'completed'))
  const view = runView(failed, record, 20)
  assert.deepEqual(view.phases.map(phase => [phase.state, phase.failed]), [['failed', 1]])
  assert.deepEqual(view.agents, { started: 2, settled: 2, failed: 1 })
  const bare = { id: 'r2', name: 'Bare', status: 'running', at: 0 }
  const plain = live()
  plain.members.set(1, member(1, undefined, undefined, 5, undefined))
  const single = runView(bare, plain, 500)
  assert.deepEqual(single.phases.map(phase => [phase.title, phase.state, phase.members.map(item => item.state)]), [['Bare', 'active', ['running']]])
  assert.deepEqual(single.phase, { index: 0, total: 1 })
  // Nothing started yet: no column to draw, and the count waits.
  assert.deepEqual(runView(bare, live(), 500).phases, [])
})

test('a workflow starts in the background from a Bot\'s own chat or task, and asks first', async () => {
  const f = fixture()
  const call = { name: 'workflow', agent: f.agent('chat'), callId: 'c1', arguments: { script: 'return 1', meta: { name: 'survey' }, run_in_background: true } }
  assert.deepEqual(await f.decide(call), { kind: 'ask', reason: 'Start the workflow "survey"' })
  assert.deepEqual(await f.decide({ ...call, arguments: { script: 'x', meta: { name: 'survey' } } }), { kind: 'deny', reason: NOT_IN_BACKGROUND })
  assert.equal((await f.decide({ ...call, agent: f.agent('task') })).kind, 'ask')
  // What another policy decided first stands.
  assert.deepEqual(await f.decide(call, async () => ({ kind: 'deny', reason: 'A private Bot does not send this' })), { kind: 'deny', reason: 'A private Bot does not send this' })
  assert.deepEqual(await f.decide(call, async () => ({ kind: 'ask', reason: 'Earlier question' })), { kind: 'ask', reason: 'Earlier question' })
})

test('a group round never starts a workflow, nor does a subagent of a Bot', async () => {
  const f = fixture()
  const call = { name: 'workflow', agent: f.agent('group'), arguments: { script: 'x', run_in_background: true } }
  assert.deepEqual(await f.decide(call), { kind: 'deny', reason: IN_GROUP })
  assert.deepEqual(await f.decide({ ...call, agent: f.agent('group-task') }), { kind: 'deny', reason: IN_GROUP })
  const child = f.agent('child', { origin: 'subagent', parentSession: 'chat' })
  assert.deepEqual(await f.decide({ ...call, agent: child }), { kind: 'deny', reason: NESTED })
  // A Session the team does not own is left to DSH.
  const plain = f.agent('plain')
  assert.equal(await f.decide({ ...call, agent: plain }), undefined)
  assert.equal(await f.decide({ ...call, agent: f.agent('dsh-child', { origin: 'subagent', parentSession: 'plain' }) }), undefined)
  // Another tool is not this gate's business.
  assert.equal(await f.decide({ ...call, name: 'read', agent: f.agent('group') }), undefined)
})

test('a start the user asked for, or a Bot with full access, runs without asking', async () => {
  const f = fixture()
  const call = { name: 'workflow', agent: f.agent('chat'), arguments: { script: 'x', meta: { name: 'survey' }, run_in_background: true } }
  f.rt.workflowApproveStart('chat', 'x')
  assert.deepEqual(await f.decide(call), { kind: 'allow' })
  // Good for one call in that Session with that script.
  assert.equal((await f.decide(call)).kind, 'ask')
  assert.equal((await f.decide({ ...call, agent: f.agent('task') })).kind, 'ask')
  const open = fixture({ permission: 'danger-full-access' })
  assert.deepEqual(await open.decide(call), { kind: 'allow' })
  // Full access does not get around the two rules that are not about asking.
  assert.deepEqual(await open.decide({ ...call, arguments: { script: 'x' } }), { kind: 'deny', reason: NOT_IN_BACKGROUND })
  assert.deepEqual(await open.decide({ ...call, agent: open.agent('group') }), { kind: 'deny', reason: IN_GROUP })
})

test('the run DSH writes into the Session log becomes the Bot\'s record', async () => {
  const f = fixture({ jobs: { 'job-1': 'running' }, usage: { c1: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2 } }, logs: { c1: [
    { type: 'tool/call', seq: 1, time: 1, data: { callId: 'k1', name: 'write', arguments: '{}' } },
    { type: 'tool/result', seq: 2, time: 2, data: { callId: 'k1', message: { ok: true, content: [] }, meta: { diffs: [{ path: 'notes/a.md', oldText: '', newText: 'x' }] } } },
  ] } })
  f.ctx.emit('workflow/start', { id: 'r1', meta: { name: 'survey', description: 'Read issues', whenToUse: 'For a survey', phases: [{ title: 'Pick' }, { title: 'Read', detail: '22 repositories' }] } })
  f.event('chat', startEvent('r1', 9, 1000))
  f.result(
    { name: 'workflow', agent: f.agent('chat'), callId: 'c1', arguments: { script: 'return 1', meta: { name: 'survey' }, args: { n: 3 }, run_in_background: true } },
    { isError: false, value: { kind: 'background', jobId: 'job-1', runId: 'r1' } },
  )
  f.event('chat', memberStart('r1', 1, 'picker', 'Pick', 'c1', 1100))
  f.event('chat', memberEnd('r1', 1, 'completed', 1500))
  f.event('chat', memberStart('r1', 2, 'reader', 'Read', 'c2', 1600))
  f.listeners('workflow/phase')[0]({ id: 'r1' }, 'Read')
  f.listeners('workflow/log')[0]({ id: 'r1' }, 'Reading cline')
  const view = await f.rt.workflowRunView('r1')
  assert.equal(view.status, 'running')
  assert.equal(view.description, 'Read issues')
  assert.equal(view.whenToUse, 'For a survey')
  assert.equal(view.script, 'return 1')
  assert.deepEqual(view.args, { n: 3 })
  assert.deepEqual(view.phase, { index: 1, total: 2 })
  assert.deepEqual(view.phases.map(phase => [phase.title, phase.state, phase.started, phase.settled]), [['Pick', 'done', 1, 1], ['Read', 'active', 1, 0]])
  assert.equal(view.phases[0].members[0].tokens, 17)
  assert.equal(view.phases[0].members[0].paths[0], 'notes/a.md')
  assert.equal(view.phases[1].detail, '22 repositories')
  assert.deepEqual(view.log, [{ text: 'Reading cline', at: view.log[0].at }])
  // Tokens are the members' own, so one member in is 17.
  assert.equal(view.tokens, 17)
  assert.deepEqual(view.artifacts, ['notes/a.md'])
  assert.equal(f.rt.workflowRunsActive('chat'), true)
  assert.deepEqual(f.rt.workflowLiveView().map(run => [run.id, run.botId, run.name, run.status, run.number, run.count]), [['r1', 'bot', 'survey', 'running', 2, 2]])
  await tick(120)
  const kept = f.saves.at(-1).runs
  assert.deepEqual(kept.map(run => [run.id, run.botId, run.sessionId, run.jobId, run.callId, run.name, run.status, run.phases]), [['r1', 'bot', 'chat', 'job-1', 'c1', 'survey', 'running', ['Pick', 'Read']]])
  // The script stays out of the team's state file.
  assert.equal(JSON.stringify(kept).includes('return 1'), false)

  f.event('chat', memberEnd('r1', 2, 'failed', 2200))
  f.event('chat', runEnd('r1', 'error', 2300))
  const ended = await f.rt.workflowRunView('r1')
  assert.equal(ended.status, 'failed')
  assert.equal(ended.endedAt, 2300)
  assert.deepEqual(ended.phases.map(phase => phase.state), ['done', 'failed'])
  assert.equal(ended.phase, null)
  assert.equal(f.rt.workflowRunsActive('chat'), false)
})

test('stopping asks for the job in the name of the Session that owns it', async () => {
  const runs = [
    { id: 'live', botId: 'bot', sessionId: 'chat', name: 'a', status: 'running', jobId: 'j-live', at: 1 },
    { id: 'gone', botId: 'bot', sessionId: 'chat', name: 'b', status: 'running', jobId: 'j-gone', at: 1 },
    { id: 'done', botId: 'bot', sessionId: 'chat', name: 'c', status: 'completed', at: 1, endedAt: 2 },
    { id: 'unjobbed', botId: 'bot', sessionId: 'chat', name: 'd', status: 'running', at: 1, jobId: 'j-unjobbed' },
  ]
  const jobs = { 'j-live': 'running', 'j-gone': 'running', 'j-unjobbed': 'running' }
  const f = fixture({ runs, jobs })
  await tick()
  assert.equal(f.rt.workflowRunStop('live').status, 'running')
  assert.deepEqual(f.killed, [['j-live', 'chat', 'Stopped by the user']])
  // The job settled in the meantime and no end will come: the run is closed as stopped.
  jobs['j-gone'] = 'completed'
  assert.equal(f.rt.workflowRunStop('gone').reason, 'stopped')
  assert.equal((await f.rt.workflowRunView('gone')).status, 'interrupted')
  assert.throws(() => f.rt.workflowRunStop('done'), { code: 'bot/invalid' })
  assert.throws(() => f.rt.workflowRunStop('nowhere'), { code: 'bot/stale' })
  // A run whose job id is not in yet has nothing to stop.
  const bare = fixture({ services: { jobs: undefined } })
  await tick()
  bare.event('chat', startEvent('r9', 1, 1))
  assert.throws(() => bare.rt.workflowRunStop('r9'), { code: 'bot/unavailable' })
})

test('after a restart a run still marked running broke off, unless its job is still live', async () => {
  const runs = [
    { id: 'gone', botId: 'bot', sessionId: 'chat', name: 'a', status: 'running', jobId: 'j-gone', at: 1 },
    { id: 'live', botId: 'bot', sessionId: 'chat', name: 'b', status: 'running', jobId: 'j-live', at: 1 },
    { id: 'ended', botId: 'bot', sessionId: 'old', name: 'c', status: 'running', jobId: 'j-ended', at: 1 },
    { id: 'kept', botId: 'bot', sessionId: 'chat', name: 'd', status: 'completed', at: 1, endedAt: 5 },
    { id: 'orphan', botId: 'removed', sessionId: 'x', name: 'e', status: 'failed', at: 1, endedAt: 5 },
  ]
  const logs = { old: [memberStart('ended', 1, 'reader', 'Read', 'c9', 2), memberEnd('ended', 1, 'completed', 3), runEnd('ended', 'error', 4)] }
  const f = fixture({ runs, logs, jobs: { 'j-live': 'running' } })
  await tick()
  const byId = Object.fromEntries(f.rt.workflowRunsView({}).map(run => [run.id, run]))
  assert.deepEqual([byId.gone.status, byId.gone.reason, byId.gone.at], ['interrupted', 'restarted', 1])
  assert.equal(byId.live.status, 'running')
  // Its own log already held the end the index never learned.
  assert.deepEqual([byId.ended.status, byId.ended.endedAt, byId.ended.count], ['failed', 4, 1])
  assert.equal(byId.kept.status, 'completed')
  // A Bot that is gone takes its finished runs with it; its running one waits for its end.
  assert.equal('orphan' in byId, false)
  assert.deepEqual(f.state.workflow.runs.map(run => run.id), ['gone', 'live', 'ended', 'kept'])
  assert.equal(f.saves.length, 1)
})

test('archiving the Session a run belongs to breaks the run off', async () => {
  const runs = [
    { id: 'live', botId: 'bot', sessionId: 'chat', name: 'a', status: 'running', jobId: 'j-live', at: 1 },
    { id: 'other', botId: 'bot', sessionId: 'task', name: 'b', status: 'running', jobId: 'j-task', at: 1 },
  ]
  const f = fixture({ runs, jobs: { 'j-live': 'running', 'j-task': 'running' } })
  await tick()
  f.ctx.emit('workspace/session-stop', { sessionId: 'chat' })
  const byId = Object.fromEntries(f.rt.workflowRunsView({}).map(run => [run.id, run]))
  assert.deepEqual([byId.live.status, byId.live.reason], ['interrupted', 'part-moved'])
  assert.equal(byId.other.status, 'running')
})

test('a run older than the index is read back from its Session', async () => {
  const call = (callId, name) => ({ type: 'tool/call', seq: 1, time: 1, data: { callId, name: 'workflow', arguments: JSON.stringify({ script: `return '${name}'`, meta: { name, description: `The ${name} run` }, args: { a: 1 } }) } })
  const logs = {
    chat: [call('c9', 'old'), startEvent('old', 2, 2, { name: 'old' }), memberStart('old', 1, 'reader', undefined, 'cx', 3), memberEnd('old', 1, 'completed', 4), runEnd('old', 'completed', 5)],
    // A second run with no call of its own: the call above belongs to the first.
    task: [call('c8', 'first'), startEvent('first', 2, 2, { name: 'first' }), startEvent('second', 3, 3, { name: 'second' }), runEnd('second', 'cancelled', 4)],
  }
  const f = fixture({ logs })
  const old = await f.rt.workflowRunView('old', { sessionId: 'chat' })
  assert.equal(old.name, 'old')
  assert.equal(old.description, 'The old run')
  assert.equal(old.script, "return 'old'")
  assert.deepEqual(old.args, { a: 1 })
  assert.equal(old.status, 'completed')
  assert.deepEqual(old.phases.map(phase => [phase.title, phase.state, phase.members[0].state]), [['old', 'done', 'completed']])
  const second = await f.rt.workflowRunView('second', { sessionId: 'task' })
  assert.equal(second.status, 'cancelled')
  assert.equal(second.script, undefined)
  // A run no Session shows is not kept.
  assert.equal(await f.rt.workflowRunView('nowhere', { sessionId: 'chat' }), null)
  assert.equal(await f.rt.workflowRunView('nowhere'), null)
  // A run the log alone knows, with no end and no job, is not going any more.
  logs.task = [startEvent('lost', 2, 2, { name: 'lost' })]
  assert.equal((await f.rt.workflowRunView('lost', { sessionId: 'task' })).reason, 'restarted')
})

test('a run that needs a look leaves the live list once dismissed', async () => {
  const runs = [
    { id: 'going', botId: 'bot', sessionId: 'chat', name: 'c', status: 'running', jobId: 'j', at: 1 },
    { id: 'stopped', botId: 'bot', sessionId: 'chat', name: 'b', status: 'cancelled', at: 1, endedAt: 2 },
    { id: 'failed', botId: 'bot', sessionId: 'chat', name: 'a', status: 'failed', at: 1, endedAt: 2 },
  ]
  const f = fixture({ runs, jobs: { j: 'running' } })
  await tick()
  assert.deepEqual(f.rt.workflowLiveView().map(run => run.id), ['going', 'failed'])
  assert.throws(() => f.rt.workflowRunDismiss('going'), { code: 'bot/invalid' })
  assert.throws(() => f.rt.workflowRunDismiss('nowhere'), { code: 'bot/stale' })
  assert.equal(f.rt.workflowRunDismiss('failed').status, 'failed')
  assert.deepEqual(f.rt.workflowLiveView().map(run => run.id), ['going'])
  assert.deepEqual(f.rt.workflowRunsView({ botId: 'bot' }).map(run => run.id), ['going', 'stopped', 'failed'])
  assert.deepEqual(f.rt.workflowRunsView({ botId: 'other' }), [])
})

test('the client channel reads runs, stops them and carries them with the live state', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-workflow-runs-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1,
    mainBotIds: ['m1'],
    revision: 3,
    bots: { m1: { id: 'm1', sessionId: 'm1c', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 } },
    rooms: {},
    exchanges: [],
    exchangeTurns: {},
    questions: {},
    workflow: { runs: [
      { id: 'r-live', botId: 'm1', sessionId: 'm1c', name: 'survey', status: 'running', jobId: 'j1', at: 1 },
      { id: 'r-old', botId: 'm1', sessionId: 'm1c', name: 'notes', status: 'failed', at: 1, endedAt: 2, dismissed: true },
    ] },
  }))
  const killed = []
  const ctx = fakeContext({ services: { jobs: {
    get: () => ({ id: 'j1', status: 'running' }),
    kill: (id, caller, reason) => { killed.push([id, caller, reason]); return 'requested' },
  } } })
  ctx.sessionController = { resolveAgent: async sessionId => ({ agent: { session: { id: sessionId } } }), page: async () => ({ records: [], hasMore: false }) }
  const routes = {}
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { routes[options.path] = options; return register(options) }
  apply(ctx, { home })
  t.after(async () => { await ctx.dispose(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }) })
  const call = async (endpoint, payload) => (await routes['/api/bot'].fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  await tick()
  const run = await call('workflow-run', { runId: 'r-live', sessionId: 'm1c' })
  assert.equal(run.ok, true)
  assert.deepEqual([run.value.status, run.value.name], ['running', 'survey'])
  assert.deepEqual((await call('workflow-run', { runId: 'missing' })), { ok: true, value: null })
  assert.deepEqual((await call('workflow-runs', { botId: 'm1' })).value.map(item => item.id), ['r-live', 'r-old'])
  // Only what is going or waits for a look rides on every state answer.
  const state = await call('state')
  assert.deepEqual(state.value.workflow.map(item => item.id), ['r-live'])
  const stopped = await call('workflow-run-cancel', { runId: 'r-live' })
  assert.deepEqual([stopped.ok, stopped.value.id, stopped.value.status, stopped.value.name], [true, 'r-live', 'running', 'survey'])
  assert.deepEqual(killed, [['j1', 'm1c', 'Stopped by the user']])
  assert.equal((await call('workflow-run-cancel', { runId: 'r-old' })).error.code, 'bot/invalid')
  assert.equal((await call('workflow-run-cancel', { runId: 'missing' })).error.code, 'bot/stale')
  assert.equal((await call('workflow-run-dismiss', { runId: 'r-live' })).error.code, 'bot/invalid')
})
