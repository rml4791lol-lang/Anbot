import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { install, runView } from '../src/host/workflow-runs.js'
import { formatDefinition, listDefinitions, parseDefinition, readDefinition, removeDefinition, saveDefinition, slugOf, validDefinitionId } from '../src/host/workflow-definitions.js'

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
function fixture({ runs, permission, home, jobs = {}, logs = {}, usage = {}, services = {}, headers = {}, readOnly, local = [], budget } = {}) {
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
  const state = { bots: { bot: { id: 'bot', name: 'Bot', ...(permission ? { permission } : {}), ...(budget === undefined ? {} : { workflowBudget: budget }) } }, ...(runs ? { workflow: { runs: structuredClone(runs) } } : {}) }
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

test('a run measures used tokens from each settled member, and its end total is the same', async () => {
  const usage = {
    c1: { uncachedInputTokens: 20, outputTokens: 5, cacheReadTokens: 2 },
    c2: { uncachedInputTokens: 30, outputTokens: 3, cacheReadTokens: 2 },
  }
  const f = fixture({ jobs: { 'job-1': 'running' }, usage, budget: 1000 })
  f.event('chat', startEvent('r1', 1, 1000))
  f.result(
    { name: 'workflow', agent: f.agent('chat'), callId: 'call-1', arguments: { script: 'return 1', meta: { name: 'survey' }, run_in_background: true } },
    { isError: false, value: { kind: 'background', jobId: 'job-1', runId: 'r1' } },
  )
  f.event('chat', memberStart('r1', 1, 'reader', 'Read', 'c1', 1100))
  f.event('chat', memberEnd('r1', 1, 'completed', 1500))
  f.event('chat', memberStart('r1', 2, 'reader', 'Read', 'c2', 1600))
  // A temporary script has no definition, so the Bot's default is its budget. One member
  // has settled and the other is still going: used counts only the measurement there is.
  const during = await f.rt.workflowRunView('r1')
  assert.equal(during.budget, 1000)
  assert.equal(during.used, 27)
  assert.equal(during.tokens, 62)
  f.event('chat', memberEnd('r1', 2, 'completed', 2000))
  f.event('chat', runEnd('r1', 'completed', 2100))
  const ended = await f.rt.workflowRunView('r1')
  assert.equal(ended.used, ended.tokens)
  assert.equal(ended.tokens, 62)
  await tick(120)
  const kept = f.saves.at(-1).runs.find(entry => entry.id === 'r1')
  assert.deepEqual([kept.budget, kept.used, kept.tokens], [1000, 62, 62])
  assert.equal(f.rt.workflowLiveView().find(run => run.id === 'r1'), undefined)
  // A run with no budget still measures what it used, but it has no limit to show.
  const plain = fixture({ usage })
  plain.event('chat', startEvent('r2', 1, 1000))
  plain.event('chat', memberStart('r2', 1, 'reader', 'Read', 'c1', 1100))
  plain.event('chat', memberEnd('r2', 1, 'completed', 1500))
  plain.event('chat', runEnd('r2', 'completed', 1600))
  const bare = await plain.rt.workflowRunView('r2')
  assert.equal(bare.budget, undefined)
  assert.equal(bare.used, 27)
  assert.equal(bare.tokens, 27)
})

test('a definition is the budget owner: a changed budget takes effect on the next run', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-'))
  t.after(() => removeHome(home))
  const executed = []
  let f
  const tools = {
    execute: async (request) => {
      const call = request.calls[0]
      const exec = { name: call.name, callId: call.id, agent: request.agent, arguments: JSON.parse(call.arguments) }
      const decision = await f.decide(exec)
      executed.push(decision)
      if (decision?.kind !== 'allow') {
        return { results: [{ callId: call.id, result: { isError: true, error: { message: decision?.reason ?? 'denied' } } }] }
      }
      const runId = `run-${executed.length}`
      f.event(request.agent.id, startEvent(runId, executed.length, 5000))
      const value = { kind: 'background', jobId: `job-${runId}`, runId }
      f.result(exec, { isError: false, value })
      return { results: [{ callId: call.id, result: { isError: false, value } }] }
    },
  }
  // The Bot's own default must not stand in for a saved definition that has no budget.
  f = fixture({ home, budget: 999, services: { tools }, usage: { c1: { uncachedInputTokens: 5, outputTokens: 5 } } })
  await tick()
  await saveDefinition(join(home, 'workflows'), { name: 'Budgeted', script: 'return 1', budget: 100 })
  const first = await f.rt.workflowRunAgain({ definitionId: 'budgeted', botId: 'bot' })
  const firstRow = f.state.workflow.runs.find(entry => entry.id === first.id)
  assert.deepEqual([firstRow.budget, firstRow.used], [100, 0])
  // An edit before the next run is what that run uses.
  await saveDefinition(join(home, 'workflows'), { name: 'Budgeted', script: 'return 1', budget: 200 }, { overwrite: true })
  const second = await f.rt.workflowRunAgain({ definitionId: 'budgeted', botId: 'bot' })
  const secondRow = f.state.workflow.runs.find(entry => entry.id === second.id)
  assert.equal(secondRow.budget, 200)
  f.event('chat', memberStart(second.id, 1, 'solo', 'Read', 'c1', 6000))
  f.event('chat', memberEnd(second.id, 1, 'completed', 6001))
  f.event('chat', runEnd(second.id, 'completed', 6002))
  const view = await f.rt.workflowRunView(second.id)
  assert.equal(view.budget, 200)
  assert.equal(view.used, 10)
  assert.equal(view.tokens, 10)
  // A definition without a budget has no limit, even when the Bot has a default.
  await saveDefinition(join(home, 'workflows'), { name: 'Free', script: 'return 2' }, { overwrite: true })
  const free = await f.rt.workflowRunAgain({ definitionId: 'free', botId: 'bot' })
  const freeRow = f.state.workflow.runs.find(entry => entry.id === free.id)
  assert.equal(freeRow.budget, undefined)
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
    args: { repos: ['a', 'b'] }, budget: 500, script: "phase('Pick')\nreturn args.repos.length",
  })
  const parsed = parseDefinition(raw, 'check-tricky')
  assert.equal(parsed.name, 'Check /* tricky */')
  assert.equal(parsed.description, 'handles */ safely')
  assert.deepEqual(parsed.phases, [{ title: 'Pick', detail: 'sample' }])
  assert.equal(parsed.budget, 500)
  // A budget must be a whole token count; anything else is read as no limit.
  assert.equal(parseDefinition(formatDefinition({ name: 'Bad budget', budget: -5, script: 'return 1' }), 'bad').budget, undefined)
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
