import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { install, runView } from '../src/features/workflow/host/workflow-runs.js'
import { install as installBudget } from '../src/features/workflow/host/workflow-budget.js'
import { formatDefinition, listDefinitions, parseDefinition, readDefinition, removeDefinition, saveDefinition, slugOf, validDefinitionId } from '../src/features/workflow/host/workflow-definitions.js'

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const NOT_IN_BACKGROUND = 'In Anbot a workflow runs in the background so the chat stays free. Call workflow again with run_in_background: true.'
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'

// The live half of a run, as install() keeps it.
const live = () => ({ members: new Map(), enteredAt: new Map(), details: new Map(), phase: undefined, lastEntered: undefined, log: [], whole: false, script: undefined, args: undefined, ended: undefined })
const member = (seq, phase, outcome, at = 1000, endedAt = 1500) => ({ seq, label: `m${seq}`, childId: `c${seq}`, ...(phase === undefined ? {} : { phase }), at, ...(outcome === undefined ? {} : { outcome, endedAt }) })

// One Bot with an own chat, a background task, a Session in a group and a task in that
// group; `logs` and `usage` are what DSH holds for each Session, `jobs` its job registry.
// `headers` are the Session headers DSH would resolve (a subagent names its parent).
function fixture({ runs, permission, home, jobs = {}, logs = {}, usage = {}, services = {}, headers = {}, readOnly, local = [] } = {}) {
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
    ctx, state, ...(home === undefined ? {} : { home }),
    // Every task Session is among its Bot's chat owners too (store.js); the room tells a
    // group task apart.
    chatOwners: new Map([['chat', 'bot'], ['task', 'bot'], ['group-task', 'bot']]),
    groupOwners: new Map([['group', { botId: 'bot', roomId: 'room' }]]),
    taskOwners: new Map([['task', { taskId: 't1', botId: 'bot' }], ['group-task', { taskId: 't2', botId: 'bot', roomId: 'room' }]]),
    botOf: id => (id === 'bot' ? state.bots.bot : undefined),
    chatOf: id => (id === 'bot' ? 'chat' : undefined),
    resolveAgent: async id => ({ id, session: { id, ...(headers[id] ? { header: headers[id] } : {}) } }),
    selfOf: id => rt.chatOwners.get(id) ?? rt.groupOwners.get(id)?.botId,
    isBotSession: id => rt.chatOwners.has(id) || rt.groupOwners.has(id),
    isLocalAgentSession: id => local.includes(id),
    load: async () => {},
    save: async () => { saves.push(structuredClone(state.workflow ?? null)) },
    warn() {},
    ...(readOnly === undefined ? {} : { readOnly: () => readOnly }),
  }
  install(rt)
  // The budget half (workflow-budget.js) rides on the run record this module keeps.
  installBudget(rt)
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

test('a group round never starts a workflow, nor does a subagent of a Bot, however deep', async () => {
  const f = fixture({ headers: { child: { origin: 'subagent', parentSession: 'chat' }, deeper: { origin: 'subagent', parentSession: 'child' } } })
  const call = { name: 'workflow', agent: f.agent('group'), arguments: { script: 'x', run_in_background: true } }
  assert.deepEqual(await f.decide(call), { kind: 'deny', reason: IN_GROUP })
  // A task Session is among the Bot's chat owners too; the room is what refuses it.
  assert.deepEqual(await f.decide({ ...call, agent: f.agent('group-task') }), { kind: 'deny', reason: IN_GROUP })
  assert.equal((await f.decide({ ...call, agent: f.agent('task') })).kind, 'ask')
  const child = f.agent('child', { origin: 'subagent', parentSession: 'chat' })
  assert.deepEqual(await f.decide({ ...call, agent: child }), { kind: 'deny', reason: NESTED })
  // What such a child spawns is under the same Bot, whether or not DSH lets it nest.
  assert.deepEqual(await f.decide({ ...call, agent: f.agent('deeper', { origin: 'subagent', parentSession: 'child' }) }), { kind: 'deny', reason: NESTED })
  // A Session the team does not own is left to DSH.
  const plain = f.agent('plain')
  assert.equal(await f.decide({ ...call, agent: plain }), undefined)
  assert.equal(await f.decide({ ...call, agent: f.agent('dsh-child', { origin: 'subagent', parentSession: 'plain' }) }), undefined)
  // Another tool is not this gate's business.
  assert.equal(await f.decide({ ...call, name: 'read', agent: f.agent('group') }), undefined)
})

test('a start the user asked for runs without asking, and only that call; a Bot with full access is asked like any other', async () => {
  const f = fixture()
  const call = { name: 'workflow', callId: 'c9', agent: f.agent('chat'), arguments: { script: 'x', meta: { name: 'survey' }, run_in_background: true } }
  f.rt.workflowApproveStart('chat', 'c9')
  assert.deepEqual(await f.decide(call), { kind: 'allow' })
  // Good for that one call: the same script in the same Session asks again.
  assert.deepEqual(await f.decide(call), { kind: 'ask', reason: 'Start the workflow "survey"' })
  // A call the model makes meanwhile, with the same script, spends nothing of it.
  assert.deepEqual(await f.decide({ ...call, callId: 'model-1' }), { kind: 'ask', reason: 'Start the workflow "survey"' })
  assert.equal((await f.decide({ ...call, agent: f.agent('task') })).kind, 'ask')
  f.rt.workflowApproveStart('chat', 'c10')
  assert.deepEqual(await f.decide({ ...call, callId: 'c10' }), { kind: 'allow' })
  // The design has a run confirmed before it starts: full access is no way around that,
  // nor around the two rules that are not about asking.
  const open = fixture({ permission: 'danger-full-access' })
  assert.equal((await open.decide(call)).kind, 'ask')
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

test('a run whose script went to its end after a subagent failed needs a look', async () => {
  const f = fixture({ jobs: { 'job-1': 'running' } })
  f.event('chat', startEvent('r1', 1, 1000))
  f.event('chat', memberStart('r1', 1, 'reader', 'Read', 'c1', 1100))
  f.event('chat', memberStart('r1', 2, 'reader', 'Read', 'c2', 1100))
  f.event('chat', memberEnd('r1', 1, 'failed', 1500))
  f.event('chat', memberEnd('r1', 2, 'completed', 1500))
  f.event('chat', runEnd('r1', 'completed', 1600))
  const view = await f.rt.workflowRunView('r1')
  // The engine calls the script completed; a failed member still asks for the user.
  assert.deepEqual([view.status, view.agents, view.phases[0].state], ['failed', { started: 2, settled: 2, failed: 1 }, 'failed'])
  assert.deepEqual(f.rt.workflowLiveView().map(run => run.id), ['r1'])
  f.rt.workflowRunDismiss('r1')
  assert.deepEqual(f.rt.workflowLiveView(), [])
  // A clean end stays completed.
  f.event('chat', startEvent('r2', 2, 2000))
  f.event('chat', runEnd('r2', 'completed', 2100))
  assert.equal((await f.rt.workflowRunView('r2')).status, 'completed')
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
  assert.equal((await f.rt.workflowRunStop('live')).status, 'running')
  assert.deepEqual(f.killed, [['j-live', 'chat', 'Stopped by the user']])
  // The job settled in the meantime and no end will come: the run is closed as stopped.
  jobs['j-gone'] = 'completed'
  const stopped = await f.rt.workflowRunStop('gone')
  assert.deepEqual([stopped.status, stopped.reason], ['cancelled', 'stopped'])
  assert.equal((await f.rt.workflowRunView('gone')).status, 'cancelled')
  await assert.rejects(f.rt.workflowRunStop('done'), { code: 'bot/invalid' })
  await assert.rejects(f.rt.workflowRunStop('nowhere'), { code: 'bot/stale' })
  // A run whose job id is not in yet has nothing to stop.
  const bare = fixture({ services: { jobs: undefined } })
  await tick()
  bare.event('chat', startEvent('r9', 1, 1))
  await assert.rejects(bare.rt.workflowRunStop('r9'), { code: 'bot/unavailable' })
})

test('a job registry that no longer runs the job ends the run by its log, or as stopped', async () => {
  // Both runs were watched from their start; the end of the first reached the log without
  // reaching this process, and nothing will ever tell of the second.
  const killed = []
  const f = fixture({ logs: { chat: [runEnd('logged', 'completed', 5)] }, services: { jobs: {
    get: id => ({ id, status: 'running' }),
    kill: (id) => { killed.push(id); if (id === 'j-lost') throw new Error('unknown job'); return 'already-finished' },
  } } })
  for (const [runId, callId, jobId] of [['logged', 'c1', 'j-logged'], ['lost', 'c2', 'j-lost']]) {
    f.event('chat', startEvent(runId, 1, 1, { name: runId }))
    f.result(
      { name: 'workflow', agent: f.agent('chat'), callId, arguments: { script: 'return 1', meta: { name: runId }, run_in_background: true } },
      { isError: false, value: { runId, jobId } },
    )
  }
  assert.deepEqual(f.rt.workflowRunsView({}).map(run => [run.id, run.status]), [['lost', 'running'], ['logged', 'running']])
  assert.equal((await f.rt.workflowRunStop('logged')).status, 'completed')
  const lost = await f.rt.workflowRunStop('lost')
  assert.deepEqual([lost.status, lost.reason], ['cancelled', 'stopped'])
  assert.deepEqual(killed, ['j-logged', 'j-lost'])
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
  // Looking at runs outside the index adds nothing to it and saves nothing, so a read-only
  // host can look too.
  assert.equal(f.state.workflow, undefined)
  await tick(120)
  assert.equal(f.saves.length, 0)
  // A second look sees the same run: the first one is kept in memory, not guessed at again.
  const twice = await f.rt.workflowRunView('old', { sessionId: 'chat' })
  assert.deepEqual([twice.status, twice.name, twice.description, twice.script, twice.phases[0].state], ['completed', 'old', 'The old run', "return 'old'", 'done'])
  assert.deepEqual([(await f.rt.workflowRunView('lost', { sessionId: 'task' })).status, (await f.rt.workflowRunView('lost', { sessionId: 'task' })).reason], ['interrupted', 'restarted'])
  assert.equal(f.saves.length, 0)
  const reader = fixture({ logs, readOnly: 'bot/read-only' })
  const read = await reader.rt.workflowRunView('old', { sessionId: 'chat' })
  assert.deepEqual([read.status, read.name, reader.saves.length], ['completed', 'old', 0])
  assert.deepEqual([(await reader.rt.workflowRunView('old', { sessionId: 'chat' })).status, reader.saves.length], ['completed', 0])
  // Two surfaces asking at once for a run nobody has looked at yet both see the run, even
  // when the second look's read of the log comes back only after the first look is done.
  let arrivals = 0
  let releaseSecond
  const secondGate = new Promise(resolve => { releaseSecond = resolve })
  const raced = fixture({ logs, services: { sessionQuery: { observeSession: async (sessionId, options) => {
    if (arrivals++ === 1) await secondGate
    return { events: logs[sessionId] ?? [], projections: options?.projectionMode === 'none' ? undefined : { values: { tokenUsage: undefined } }, [Symbol.dispose]() {} }
  } } } })
  const firstLook = raced.rt.workflowRunView('old', { sessionId: 'chat' })
  const secondLook = raced.rt.workflowRunView('old', { sessionId: 'chat' })
  assert.equal(arrivals, 2)
  const pair = [await firstLook]
  releaseSecond()
  pair.push(await secondLook)
  assert.deepEqual(pair.map(run => [run.status, run.name, run.phases[0].state]), [['completed', 'old', 'done'], ['completed', 'old', 'done']])
})

test('a read-only host keeps what it sees of the index in memory and writes nothing', async () => {
  const runs = [{ id: 'live', botId: 'bot', sessionId: 'chat', name: 'a', status: 'running', jobId: 'j', at: 1 }]
  const f = fixture({ runs, jobs: { j: 'running' }, readOnly: 'bot/read-only' })
  await tick()
  f.event('chat', runEnd('live', 'completed', 5))
  assert.equal((await f.rt.workflowRunView('live')).status, 'completed')
  assert.equal(f.saves.length, 0)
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
  t.after(async () => { await ctx.dispose(); removeHome(home) })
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

test('the channel mounts, lists and unmounts workflows, reports a missing file, and refuses writes on a read-only host', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-workflow-mounts-'))
  mkdirSync(join(home, 'workflows'), { recursive: true })
  writeFileSync(join(home, 'workflows', 'survey.wf.js'), formatDefinition({
    name: 'Survey', description: 'Read notes', params: { topic: { type: 'string', required: true } }, script: 'return 1',
  }), 'utf8')
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1, mainBotIds: ['m1'], revision: 3,
    bots: { m1: { id: 'm1', sessionId: 'm1c', name: 'Chief', instructions: '', createdAt: 1 } },
    rooms: {}, exchanges: [], exchangeTurns: {}, questions: {},
  }))
  const ctx = fakeContext({ services: { jobs: { get: () => ({ id: 'j1', status: 'running' }), kill: () => 'requested' } } })
  ctx.sessionController = { resolveAgent: async sessionId => ({ agent: { session: { id: sessionId } } }), page: async () => ({ records: [], hasMore: false }) }
  const routes = {}
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { routes[options.path] = options; return register(options) }
  apply(ctx, { home })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const call = async (endpoint, payload) => (await routes['/api/bot'].fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  await tick()
  assert.deepEqual(await call('workflow-mounts', { botId: 'm1' }), { ok: true, value: [] })
  // The write body reaches the Bot's record: name, definition id, source and mode.
  const mounted = await call('workflow-mount', { botId: 'm1', id: 'survey', name: 'Survey', source: 'global', mode: 'catalog' })
  assert.equal(mounted.ok, true)
  assert.deepEqual([mounted.value.name, mounted.value.definitionId, mounted.value.source, mounted.value.mode, mounted.value.valid],
    ['Survey', 'survey', 'global', 'catalog', true])
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.deepEqual(saved.bots.m1.workflowMounts.map(item => [item.name, item.definitionId, item.source, item.mode]),
    [['Survey', 'survey', 'global', 'catalog']])
  const listed = await call('workflow-mounts', { botId: 'm1' })
  assert.deepEqual(listed.value.map(item => [item.name, item.mode, item.valid]), [['Survey', 'catalog', true]])
  // The file goes away: the mount is invalid for that reason, and the channel says so.
  removeDefinition(join(home, 'workflows'), 'survey')
  const missing = await call('workflow-mounts', { botId: 'm1' })
  assert.deepEqual([missing.value[0].valid, missing.value[0].invalidReason], [false, 'missing'])
  // Unmounting goes by name, and the body reaches it too.
  const removed = await call('workflow-unmount', { botId: 'm1', name: 'Survey' })
  assert.equal(removed.ok, true)
  assert.deepEqual((await call('workflow-mounts', { botId: 'm1' })).value, [])

  // A host that only reads the team: the list answers, both writes are refused before
  // they reach the Bot record. A fresh lock from another host is enough to be read-only.
  const lockedHome = mkdtempSync(join(tmpdir(), 'ds-bot-workflow-mounts-locked-'))
  writeFileSync(join(lockedHome, 'state.json'), JSON.stringify({
    version: 1, mainBotIds: ['m1'], revision: 3,
    bots: { m1: { id: 'm1', sessionId: 'm1c', name: 'Chief', instructions: '', createdAt: 1 } },
    rooms: {}, exchanges: [], exchangeTurns: {}, questions: {},
  }))
  writeFileSync(join(lockedHome, 'state.lock'), JSON.stringify({ pid: 1, host: 'another-host', token: 'held', since: Date.now() }))
  const lockedCtx = fakeContext({ services: { jobs: { get: () => ({ id: 'j1', status: 'running' }), kill: () => 'requested' } } })
  lockedCtx.sessionController = ctx.sessionController
  const lockedRoutes = {}
  const lockedRegister = lockedCtx.connection.fetch.register
  lockedCtx.connection.fetch.register = (options) => { lockedRoutes[options.path] = options; return lockedRegister(options) }
  apply(lockedCtx, { home: lockedHome })
  t.after(async () => { await lockedCtx.dispose(); removeHome(lockedHome) })
  const lockedCall = async (endpoint, payload) => (await lockedRoutes['/api/bot'].fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  await tick()
  assert.equal((await lockedCall('workflow-mounts', { botId: 'm1' })).ok, true)
  const refusedMount = await lockedCall('workflow-mount', { botId: 'm1', name: 'Survey', mode: 'always' })
  assert.equal(refusedMount.ok, false)
  assert.equal(refusedMount.error.code, 'bot/read-only')
  const refusedUnmount = await lockedCall('workflow-unmount', { botId: 'm1', name: 'Survey' })
  assert.equal(refusedUnmount.ok, false)
  assert.equal(refusedUnmount.error.code, 'bot/read-only')
})

test('saved workflow definitions round-trip as .wf.js files, guard names, and ask before overwriting', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-wf-defs-'))
  t.after(() => removeHome(dir))
  assert.equal(slugOf('Competitor issue survey'), 'competitor-issue-survey')
  assert.equal(slugOf('竞品调研 2026'), '竞品调研-2026')
  assert.equal(slugOf('con'), 'con-wf')
  assert.equal(slugOf('...'), undefined)
  // A device name Windows reserves is no id either, whoever passes it in.
  assert.equal(validDefinitionId('con'), false)
  assert.equal(readDefinition(dir, 'con'), null)
  await assert.rejects(saveDefinition(dir, { id: 'nul', name: 'Nope', script: 'return 1' }), { code: 'bot/invalid' })
  // A description containing `*/` cannot break out of the header comment.
  const raw = formatDefinition({
    name: 'Check /* tricky */', description: 'handles */ safely', phases: [{ title: 'Pick', detail: 'sample' }],
    args: { repos: ['a', 'b'] }, script: "phase('Pick')\nreturn args.repos.length",
  })
  const parsed = parseDefinition(raw, 'check-tricky')
  assert.equal(parsed.name, 'Check /* tricky */')
  assert.equal(parsed.description, 'handles */ safely')
  assert.deepEqual(parsed.phases, [{ title: 'Pick', detail: 'sample' }])
  // A new definition declares its input as params with defaults; it writes no `args`.
  assert.equal(raw.includes('"args"'), false)
  assert.deepEqual(parsed.params, {
    repos: { type: 'array', default: ['a', 'b'] },
  })
  assert.equal(parsed.script, "phase('Pick')\nreturn args.repos.length")
  // Save, detect name collision, overwrite explicitly, list, read and remove.
  const first = await saveDefinition(dir, { name: 'Daily check', description: 'v1', phases: [{ title: 'Read' }], script: 'return 1' })
  assert.equal(first.saved, true)
  assert.equal(first.definition.id, 'daily-check')
  const clash = await saveDefinition(dir, { name: 'Daily check', description: 'v2', script: 'return 2' })
  assert.deepEqual([clash.saved, clash.exists, clash.id], [false, true, 'daily-check'])
  // Two saves asked for at once both land, and the second wins.
  const [one, two] = await Promise.all([
    saveDefinition(dir, { name: 'Daily check', description: 'v3', script: 'return 3' }, { overwrite: true }),
    saveDefinition(dir, { name: 'Daily check', description: 'v4', script: 'return 4' }, { overwrite: true }),
  ])
  assert.deepEqual([one.saved, two.saved], [true, true])
  assert.equal(readDefinition(dir, 'daily-check').script, 'return 4')
  assert.deepEqual(listDefinitions(dir).map(item => [item.id, item.description]), [['daily-check', 'v4']])
  assert.deepEqual(readdirSync(dir), ['daily-check.wf.js'])
  assert.throws(() => removeDefinition(dir, '../escape'), { code: 'bot/invalid' })
  assert.deepEqual(removeDefinition(dir, 'daily-check'), { removed: true, id: 'daily-check' })
  assert.equal(readDefinition(dir, 'daily-check'), null)
  assert.throws(() => removeDefinition(dir, 'daily-check'), { code: 'bot/not-found' })
})

test('saving a run writes a .wf.js definition, and running again goes through tools.execute without asking', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-again-'))
  t.after(() => removeHome(home))
  const executed = []
  let f
  const tools = {
    execute: async (request) => {
      const call = request.calls[0]
      const args = JSON.parse(call.arguments)
      const exec = { name: call.name, callId: call.id, agent: request.agent, arguments: args }
      const decision = await f.decide(exec)
      executed.push({ args, decision })
      if (decision?.kind !== 'allow') {
        return { results: [{ callId: call.id, result: { isError: true, error: { message: decision?.reason ?? 'denied' } } }] }
      }
      const nextId = `run-${executed.length + 1}`
      f.event(request.agent.id, startEvent(nextId, executed.length, 5000))
      const value = { kind: 'background', jobId: `job-${executed.length + 1}`, runId: nextId }
      f.result(exec, { isError: false, value })
      return { results: [{ callId: call.id, result: { isError: false, value } }] }
    },
  }
  const script = "phase('Pick')\nreturn args.n"
  const logs = {
    chat: [
      { type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script, meta: { name: 'Survey', description: 'Check repos', phases: [{ title: 'Pick' }] }, args: { n: 3 }, run_in_background: true }) } },
      startEvent('r1', 2, 1000),
      runEnd('r1', 'completed', 2000),
    ],
  }
  f = fixture({ home, logs, runs: [{ id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Survey', status: 'completed', at: 1000, endedAt: 2000 }], services: { tools } })
  await tick()
  const saved = await f.rt.workflowRunSave({ runId: 'r1', name: 'Repo survey', description: 'Check repos' })
  assert.equal(saved.saved, true)
  assert.equal(saved.definition.id, 'repo-survey')
  const clash = await f.rt.workflowRunSave({ runId: 'r1', name: 'Repo survey' })
  assert.deepEqual([clash.saved, clash.exists], [false, true])
  assert.equal((await f.rt.workflowRunView('r1')).definitionId, 'repo-survey')
  // Run again from the saved definition: bypasses approval and records by='user' + definitionId.
  const started = await f.rt.workflowRunAgain({ definitionId: 'repo-survey', botId: 'bot' })
  assert.equal(started.id, 'run-2')
  assert.equal(executed.length, 1)
  assert.deepEqual(executed[0].decision, { kind: 'allow' })
  assert.equal(executed[0].args.run_in_background, true)
  assert.deepEqual(executed[0].args.args, { n: 3 })
  assert.equal(f.state.workflow.runs.find(entry => entry.id === 'run-2').by, 'user')
  assert.equal(f.state.workflow.runs.find(entry => entry.id === 'run-2').definitionId, 'repo-survey')
  // After a restart, a rerun has no tool/call in the log, so its script comes back from its saved definition.
  const fresh = fixture({ home, runs: [{ id: 'run-2', botId: 'bot', sessionId: 'chat', name: 'Repo survey', status: 'completed', definitionId: 'repo-survey', at: 5000, endedAt: 6000 }] })
  await tick()
  const restored = await fresh.rt.workflowRunView('run-2')
  assert.equal(restored.script, script)
  assert.deepEqual(restored.args, { n: 3 })
  // Running again directly from a runId also works, for the Bot that ran it: a caller
  // naming another Bot changes nothing, since the script belongs to the first one's workspace.
  const again = await f.rt.workflowRunAgain({ runId: 'r1', botId: 'someone-else' })
  assert.equal(again.id, 'run-3')
  assert.equal(again.botId, 'bot')
  assert.equal(executed.length, 2)
  assert.deepEqual(executed[1].decision, { kind: 'allow' })
  // The permit was for that one call: the same script by the model's own call asks.
  assert.equal((await f.decide({ name: 'workflow', callId: 'model-7', agent: f.agent('chat'), arguments: { script, meta: { name: 'Survey' }, args: { n: 3 }, run_in_background: true } })).kind, 'ask')
  // A Bot on a local agent has no workflow tool to start.
  const cli = fixture({ home, logs, runs: [{ id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Survey', status: 'completed', at: 1000, endedAt: 2000 }], local: ['chat'], services: { tools } })
  await tick()
  await assert.rejects(cli.rt.workflowRunAgain({ runId: 'r1' }), { code: 'bot/invalid' })
  assert.equal(executed.length, 2)
})

test('a rerun and a saved definition reuse the meta the run started with, not the phases on screen', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-meta-'))
  t.after(() => removeHome(home))
  // A script that declares no phase: the screen shows one column named after the run.
  const script = "return await agent('look', { label: 'looker' })"
  const started = { name: 'Loose look', description: 'One look around', whenToUse: 'When unsure' }
  const logs = { chat: [
    { type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script, meta: started, run_in_background: true }) } },
    startEvent('r1', 2, 1000),
    memberStart('r1', 1, 'looker', undefined, 'c1', 1100),
    memberEnd('r1', 1, 'completed', 1500),
    runEnd('r1', 'completed', 1600),
  ] }
  const kept = { id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Loose look', status: 'completed', at: 1000, endedAt: 1600 }
  const executed = []
  const tools = { execute: async (request) => { executed.push(JSON.parse(request.calls[0].arguments)); return { results: [{ result: { isError: false, value: { runId: 'r2' } } }] } } }
  const f = fixture({ home, logs, runs: [kept], services: { tools } })
  await tick()
  assert.deepEqual((await f.rt.workflowRunView('r1')).phases.map(phase => phase.title), ['Loose look'])
  await f.rt.workflowRunAgain({ runId: 'r1' })
  assert.deepEqual(executed, [{ script, meta: started, run_in_background: true }])
  const saved = await f.rt.workflowRunSave({ runId: 'r1' })
  assert.equal(saved.saved, true)
  assert.deepEqual([saved.definition.phases, saved.definition.whenToUse, saved.definition.name], [[], 'When unsure', 'Loose look'])
  // After a restart the meta comes back with the rest of the call.
  const fresh = fixture({ home, logs, runs: [kept] })
  await tick()
  await fresh.rt.workflowRunView('r1')
  const afterRestart = await fresh.rt.workflowRunSave({ runId: 'r1', name: 'Loose look again' })
  assert.deepEqual([afterRestart.definition.phases, afterRestart.definition.whenToUse], [[], 'When unsure'])
})

// Budgets (#74): a run keeps the ceiling it started with, and what it used is measured.
test('a temporary script runs under the Bot\'s default budget, and its used count is what the ended members measured', async () => {
  const f = fixture({ jobs: { 'job-1': 'running' }, usage: { c1: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2 }, c2: { uncachedInputTokens: 30, outputTokens: 10 } } })
  f.state.bots.bot.workflowBudget = 50
  const call = { name: 'workflow', agent: f.agent('chat'), callId: 'c1', arguments: { script: 'return 1', meta: { name: 'survey' }, run_in_background: true } }
  assert.equal((await f.decide(call)).kind, 'ask')
  f.event('chat', startEvent('r1', 1, 1000))
  f.result(call, { isError: false, value: { kind: 'background', jobId: 'job-1', runId: 'r1' } })
  f.event('chat', memberStart('r1', 1, 'picker', 'Pick', 'c1', 1100))
  f.event('chat', memberEnd('r1', 1, 'completed', 1500))
  f.event('chat', memberStart('r1', 2, 'reader', 'Pick', 'c2', 1600))
  // One member ended at 17 tokens; the other is still going and is not counted yet.
  const view = await f.rt.workflowRunView('r1')
  assert.deepEqual([view.budget, view.limit, view.used], [50, 50, 17])
  // The live list the chat card polls says the same three numbers.
  const live = f.rt.workflowLiveView().find(run => run.id === 'r1')
  assert.deepEqual([live.budget, live.limit, live.used], [50, 50, 17])
  f.event('chat', memberEnd('r1', 2, 'completed', 1800))
  f.event('chat', runEnd('r1', 'completed', 1900))
  const ended = await f.rt.workflowRunView('r1')
  // The card's used count and the record's token total are one measurement.
  assert.deepEqual([ended.tokens, ended.used, ended.limit], [57, 57, 50])
  // The index keeps the ceiling the run started with; what was used is read back, not stored.
  const row = f.state.workflow.runs.find(entry => entry.id === 'r1')
  assert.deepEqual([row.budget, row.used, row.limit], [50, undefined, undefined])
})

test('without a budget a run\'s views say nothing of one', async () => {
  const f = fixture({ jobs: { 'job-1': 'running' }, usage: { c1: { outputTokens: 5 } } })
  const call = { name: 'workflow', agent: f.agent('chat'), callId: 'c1', arguments: { script: 'return 1', meta: { name: 'survey' }, run_in_background: true } }
  await f.decide(call)
  f.event('chat', startEvent('r1', 1, 1000))
  f.result(call, { isError: false, value: { kind: 'background', jobId: 'job-1', runId: 'r1' } })
  f.event('chat', memberStart('r1', 1, 'picker', 'Pick', 'c1', 1100))
  f.event('chat', memberEnd('r1', 1, 'completed', 1500))
  const view = await f.rt.workflowRunView('r1')
  assert.equal(view.tokens, 5)
  for (const key of ['budget', 'limit', 'used', 'asking', 'reached']) assert.equal(key in view, false, key)
  const live = f.rt.workflowLiveView().find(run => run.id === 'r1')
  for (const key of ['budget', 'limit', 'used', 'asking', 'reached']) assert.equal(key in live, false, key)
})

test('a rerun of a temporary script takes the Bot\'s current default, or the budget named for that run', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-again-'))
  t.after(() => removeHome(home))
  const script = 'return 1'
  const logs = { chat: [
    { type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script, meta: { name: 'Look', description: 'One look' }, run_in_background: true }) } },
    startEvent('r1', 2, 1000),
    runEnd('r1', 'completed', 2000),
  ] }
  const kept = { id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Look', status: 'completed', at: 1000, endedAt: 2000, budget: 30 }
  let f
  const executed = []
  const tools = { execute: async (request) => {
    const call = request.calls[0]
    executed.push(call.id)
    const runId = `run-${executed.length}`
    const exec = { name: call.name, agent: request.agent, callId: call.id, arguments: JSON.parse(call.arguments) }
    f.event('chat', startEvent(runId, executed.length, 5000))
    f.result(exec, { isError: false, value: { runId } })
    return { results: [{ callId: call.id, result: { isError: false, value: { runId } } }] }
  } }
  f = fixture({ home, logs, runs: [kept], services: { tools } })
  await tick()
  // The Bot's default is read when the rerun starts, not the one the first run had.
  f.state.bots.bot.workflowBudget = 50
  await f.rt.workflowRunAgain({ runId: 'r1' })
  await f.rt.workflowRunAgain({ runId: 'r1', budget: 80 })
  delete f.state.bots.bot.workflowBudget
  await f.rt.workflowRunAgain({ runId: 'r1' })
  await tick(120)
  assert.deepEqual(f.state.workflow.runs.map(entry => [entry.id, entry.budget]), [['run-3', undefined], ['run-2', 80], ['run-1', 50], ['r1', 30]])
})

test('a rerun of a saved definition takes the budget its header has now, and none once it is cleared', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-def-'))
  t.after(() => removeHome(home))
  const executed = []
  let f
  const tools = { execute: async (request) => {
    const call = request.calls[0]
    const exec = { name: call.name, callId: call.id, agent: request.agent, arguments: JSON.parse(call.arguments) }
    executed.push(exec.arguments)
    const decision = await f.decide(exec)
    assert.deepEqual(decision, { kind: 'allow' })
    const runId = `run-${executed.length + 1}`
    f.event(request.agent.id, startEvent(runId, executed.length, 5000))
    const value = { kind: 'background', jobId: `job-${executed.length + 1}`, runId }
    f.result(exec, { isError: false, value })
    return { results: [{ callId: call.id, result: { isError: false, value } }] }
  } }
  const script = 'return 1'
  const logs = { chat: [
    { type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script, meta: { name: 'Survey', description: 'Check repos' }, run_in_background: true }) } },
    startEvent('r1', 2, 1000),
    runEnd('r1', 'completed', 2000),
  ] }
  const kept = { id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Survey', status: 'completed', at: 1000, endedAt: 2000, budget: 30_000 }
  f = fixture({ home, logs, runs: [kept], services: { tools } })
  await tick()
  await f.rt.workflowRunSave({ runId: 'r1', name: 'Repo survey', description: 'Check repos' })
  // The definition's header lost its budget: its rerun has no ceiling, not the old run's.
  await f.rt.workflowRunSave({ runId: 'r1', name: 'Repo survey', budget: null, overwrite: true })
  const bare = await f.rt.workflowRunAgain({ runId: 'r1' })
  assert.equal(bare.id, 'run-2')
  assert.equal('budget' in f.state.workflow.runs.find(entry => entry.id === 'run-2'), false)
  // A budget written back on the definition is the one the next rerun starts under.
  await f.rt.workflowRunSave({ runId: 'r1', budget: 80_000, overwrite: true })
  const raised = await f.rt.workflowRunAgain({ runId: 'r1' })
  assert.equal(raised.id, 'run-3')
  assert.equal(f.state.workflow.runs.find(entry => entry.id === 'run-3').budget, 80_000)
})

test('a saved definition keeps the budget its run had, unless the save names another', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-save-'))
  t.after(() => removeHome(home))
  const logs = { chat: [
    { type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script: 'return 1', meta: { name: 'Look', description: 'One look' }, run_in_background: true }) } },
    startEvent('r1', 2, 1000),
    runEnd('r1', 'completed', 2000),
  ] }
  const kept = { id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Look', status: 'completed', at: 1000, endedAt: 2000, budget: 30_000 }
  const f = fixture({ home, logs, runs: [kept] })
  await tick()
  const saved = await f.rt.workflowRunSave({ runId: 'r1', name: 'Budgeted look' })
  assert.equal(saved.definition.budget, 30_000)
  // `null` saves the definition without one; a number saves that one.
  const cleared = await f.rt.workflowRunSave({ runId: 'r1', name: 'Budgeted look', budget: null, overwrite: true })
  assert.equal(cleared.definition.budget, undefined)
  const raised = await f.rt.workflowRunSave({ runId: 'r1', name: 'Budgeted look', budget: 90_000, overwrite: true })
  assert.equal(raised.definition.budget, 90_000)
  // What is not a whole positive token count is refused before anything is written.
  for (const budget of [-1, 0, 1.5, 'many']) {
    await assert.rejects(f.rt.workflowRunSave({ runId: 'r1', name: 'Budgeted look', budget, overwrite: true }), { code: 'bot/invalid' })
  }
  assert.equal(readDefinition(join(home, 'workflows'), 'budgeted-look').budget, 90_000)
})

test('a start hands the engine its budget, and the model\'s own script the Bot\'s default, which the waiting card shows', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-engine-'))
  t.after(() => removeHome(home))
  const script = 'return 1'
  const logs = { chat: [
    { type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script, meta: { name: 'Look', description: 'One look' }, run_in_background: true }) } },
    startEvent('r1', 2, 1000),
    runEnd('r1', 'completed', 2000),
  ] }
  const kept = { id: 'r1', botId: 'bot', sessionId: 'chat', name: 'Look', status: 'completed', at: 1000, endedAt: 2000, budget: 30 }
  // What the engine would be handed when the start reaches it.
  const handed = []
  let f
  let fail = false
  const tools = { execute: async (request) => {
    const call = request.calls[0]
    handed.push(f.rt.workflowBudgetService.forStart(request.agent.id, JSON.parse(call.arguments).script))
    if (fail) throw new Error('no engine')
    const runId = `run-${handed.length}`
    const exec = { name: call.name, agent: request.agent, callId: call.id, arguments: JSON.parse(call.arguments) }
    f.event('chat', startEvent(runId, handed.length, 5000))
    f.result(exec, { isError: false, value: { runId } })
    return { results: [{ callId: call.id, result: { isError: false, value: { runId } } }] }
  } }
  f = fixture({ home, logs, runs: [kept], services: { tools } })
  await tick()
  // A rerun of a script without a definition takes the Bot's default as it is now.
  f.state.bots.bot.workflowBudget = 30
  await f.rt.workflowRunAgain({ runId: 'r1' })
  // Nothing handed until the engine asks, and once it has, the start's budget is spent.
  assert.deepEqual(handed, [30])
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined)
  // A start that does not reach the engine leaves nothing behind.
  fail = true
  await assert.rejects(f.rt.workflowRunAgain({ runId: 'r1' }), /no engine/)
  assert.deepEqual(handed, [30, 30])
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined)
  // A script the model wrote itself asks first, and the card shows the Bot's default. Its
  // budget is armed when the user answers the approval, never while the card waits.
  delete f.state.bots.bot.workflowBudget
  const own = { name: 'workflow', agent: f.agent('chat'), callId: 'own-1', arguments: { script, meta: { name: 'Look' }, run_in_background: true } }
  assert.equal((await f.decide(own)).kind, 'ask')
  assert.equal('workflow' in (f.rt.workflowRunCallDetail('chat', 'own-1') ?? {}), false)
  f.state.bots.bot.workflowBudget = 50
  assert.equal((await f.decide({ ...own, callId: 'own-2' })).kind, 'ask')
  assert.equal(f.rt.workflowRunCallDetail('chat', 'own-2').workflow.budget, 50)
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined)
  f.event('chat', { type: 'approval/asked', data: { id: 'ask-2', toolName: 'workflow', callId: 'own-2' } })
  f.event('chat', { type: 'approval/decided', data: { id: 'ask-2', outcome: 'allowed-once' } })
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), 50)
  // A refused or unanswered call takes its budget with it.
  f.decide({ ...own, callId: 'own-3' })
  f.event('chat', { type: 'approval/asked', data: { id: 'ask-3', toolName: 'workflow', callId: 'own-3' } })
  f.event('chat', { type: 'approval/decided', data: { id: 'ask-3', outcome: 'rejected' } })
  f.result({ ...own, callId: 'own-3' }, { isError: true, error: { message: 'denied' } })
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined)
})

test('a budget for a start the model asked for is armed when the user answers, not while the card waits', async (t) => {
  const f = fixture({})
  f.state.bots.bot.workflowBudget = 50
  const script = 'return 1'
  const own = { name: 'workflow', agent: f.agent('chat'), callId: 'wait-1', arguments: { script, meta: { name: 'Look' }, run_in_background: true } }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => t.mock.timers.reset())
  assert.equal((await f.decide(own)).kind, 'ask')
  f.event('chat', { type: 'approval/asked', data: { id: 'ask-1', toolName: 'workflow', callId: 'wait-1' } })
  // The card waits, so no engine may take the budget yet.
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined)
  // Approval may outlast the arm's life; the arm's clock starts at the answer.
  t.mock.timers.tick(31 * 60_000)
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined)
  f.event('chat', { type: 'approval/decided', data: { id: 'ask-1', outcome: 'allowed-once' } })
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), 50)
  assert.equal(f.rt.workflowBudgetService.forStart('chat', script), undefined, 'handed once')
})

test('a run stopped at its budget ends as stopped, and says the budget is why', async () => {
  const f = fixture({ jobs: { 'job-1': 'running' }, runs: [{ id: 'r1', botId: 'bot', sessionId: 'chat', name: 'survey', status: 'running', jobId: 'job-1', at: 1000, budget: 50 }] })
  // The engine's word that the run is at its ceiling.
  const atBudget = (used, limit) => f.listeners('anbot-workflow/budget')[0]({ id: 'r1', meta: { name: 'survey' } }, { used, limit })
  atBudget(60, 50)
  let view = await f.rt.workflowRunView('r1')
  assert.deepEqual([view.status, view.limit, view.asking.used, view.asking.limit], ['running', 50, 60, 50])
  // A run that is over is not asked about any more.
  await f.rt.workflowRunStop('r1')
  f.event('chat', runEnd('r1', 'cancelled', 2000))
  view = await f.rt.workflowRunView('r1')
  assert.deepEqual([view.status, view.reason, view.budget, view.limit, 'asking' in view], ['cancelled', 'budget', 50, 50, false])
  assert.equal('budgetAsk' in f.state.workflow.runs[0], false)
  // The word of an engine about a run that is over, or one it does not keep, changes nothing.
  atBudget(70, 50)
  f.listeners('anbot-workflow/budget')[0]({ id: 'r-other' }, { used: 1, limit: 1 })
  assert.equal('asking' in (await f.rt.workflowRunView('r1')), false)
})
