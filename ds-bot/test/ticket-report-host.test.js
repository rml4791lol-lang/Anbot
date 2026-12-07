// The six-state report on the host (ADR-018). A ticket's report is read off what the
// host did with it: it opens, is asked about, closes with evidence, is refused without
// it, fails, or is dropped. Each state is reached through the host's own path, and the
// closed ticket keeps the report it closed with.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTicketHost, team, textOf } from './ticket-host.mjs'

const GOAL = 'Draft the release note'
// The one open work from the lead to Writer.
const openTicket = (host) => Object.entries(host.rt.state.works).find(([, work]) => work.from === 'lead' && work.to === 'writer')
const closedTicket = (host, id) => host.rt.state.closedWorks[id]
// What the lead was sent, in order.
const sentToLead = (host) => host.agentOf('lead').calls.filter(([kind]) => kind === 'followup' || kind === 'steer').map(([, message]) => textOf(message.content))
const command = (host, callId, text = 'npm test') => host.turns.run('writer', callId, 'pwsh', { command: text }, 'green')
// The lead hands Writer a ticket from a turn of its own, the way a delegation starts,
// and ends that turn. Returns the id of the work it opened.
async function handDown(host, fields = {}) {
  host.turns.userTurn('lead', 'have Writer draft it')
  await host.tool('delegate_work', { to: 'Writer', goal: GOAL, ...fields }, 'lead')
  host.turns.end('lead', 'asked Writer')
  return openTicket(host)[0]
}

test('progress: an open ticket reports its checkpoint and the evidence it has left so far', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  const started = host.rt.workReportOf(workId)
  assert.deepEqual({ state: started.state, summary: started.summary }, { state: 'progress', summary: 'Work started.' })
  assert.equal(typeof started.at, 'number')
  // By its #W… ref, the way a Bot names it.
  assert.equal(host.rt.workReportOf(`#${host.rt.state.works[workId].ref}`).state, 'progress')

  host.turns.take('writer')
  command(host, 'c1')
  const report = host.rt.workReportOf(workId)
  assert.equal(report.state, 'progress')
  assert.equal(report.evidenceIds.length, 1)
  assert.equal(report.summary, 'npm test')
  assert.equal(typeof report.at, 'number')
})

test('waiting: a question to the caller, and back to progress once it is answered', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  host.turns.take('writer')
  await host.tool('ask_back', { question: 'Which file should I start from?' }, 'writer')
  const waiting = host.rt.workReportOf(workId)
  assert.deepEqual({ state: waiting.state, reason: waiting.reason }, { state: 'waiting', reason: 'Which file should I start from?' })
  assert.equal(typeof waiting.at, 'number')
  // The question went up to the lead, not to the user.
  assert.ok(sentToLead(host).some(text => text.includes('Which file should I start from?')))

  host.turns.take('lead')
  await host.tool('answer_work', { answer: 'Start from docs/notes.md.' }, 'lead')
  assert.equal(host.rt.workReportOf(workId).state, 'progress')
})

test('ready: a finished reply with executed evidence closes the ticket as ready and returns to the lead', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { evidence_required: 'The test output' })
  assert.match(textOf(host.agentOf('writer').calls[0][1].content), /\[Evidence required\]\nThe test output/)

  host.turns.take('writer')
  command(host, 'c1')
  host.turns.say('writer', 'The note is drafted.')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  await host.waitFor(() => sentToLead(host).length > 0)

  const closed = closedTicket(host, workId)
  assert.equal(closed.status, 'closed')
  assert.equal(closed.report.state, 'ready')
  assert.equal(closed.report.manual, undefined)
  assert.deepEqual(closed.report.evidenceIds, ['ev:tool-result:writer:c1'])
  assert.equal(typeof closed.report.at, 'number')
  // The lead reads the result as before, and the closed ticket still reads as ready.
  assert.ok(sentToLead(host).some(text => text.includes('The note is drafted.')), JSON.stringify(sentToLead(host)))
  assert.equal(host.rt.workReportOf(workId).state, 'ready')
  // The task page keeps the evidence rows after the work left `state.works`.
  host.rt.state.bots.writer.tasks = [{ id: 'task-ready', title: 'Draft', status: 'completed', sessionId: 'writer-task-page', workId, startedAt: 1, endedAt: 2 }]
  const page = await host.rt.taskPage('writer', 'task-ready')
  assert.equal(page.report.state, 'ready')
  assert.deepEqual(page.evidence, [{ id: 'ev:tool-result:writer:c1', at: page.evidence[0].at, summary: 'green', source: 'tool-result' }])
})

test('a ready without evidence is refused: the ticket asks for evidence and the reply left none', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { evidence_required: 'The test output' })
  const before = host.agentOf('lead').calls.length

  // The worker only says it is done. Nothing was executed: not a ready.
  host.turns.take('writer')
  host.turns.say('writer', 'All done, trust me.')
  host.turns.end('writer')
  await host.waitFor(() => host.agentOf('writer').calls.length >= 2)
  assert.notEqual(host.rt.state.works[workId], undefined, 'the ticket closed on a reply with no evidence')
  assert.equal(host.rt.workReportOf(workId).state, 'progress')
  assert.equal(host.rt.state.works[workId].reworkCount, 1)
  // It comes back to the worker as rework, and nothing went up to the lead.
  assert.match(textOf(host.agentOf('writer').calls[1][1].content), /\[Acceptance check failed · attempt 2 of 3\][\s\S]*Evidence is missing: this ticket asks for The test output/)
  assert.equal(host.agentOf('lead').calls.length, before)

  // Two reworks, then the ticket stops as blocked and the lead is told.
  for (const attempt of [2, 3]) {
    host.turns.take('writer')
    host.turns.say('writer', `Still done (${attempt}).`)
    host.turns.end('writer')
    if (attempt < 3) await host.waitFor(() => host.agentOf('writer').calls.length >= attempt + 1)
  }
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  const closed = closedTicket(host, workId)
  assert.equal(closed.report.state, 'blocked')
  assert.match(closed.report.reason, /after 2 reworks/)
  await host.waitFor(() => sentToLead(host).length > 0)
  assert.ok(sentToLead(host).some(text => /\[Acceptance not verified\]/.test(text)), JSON.stringify(sentToLead(host)))
})

test('a ready without evidence is refused the same way when a typed check is declared', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { checks: [{ id: 'tests', kind: 'command', command: 'npm test' }] })
  host.turns.take('writer')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId].reworkCount === 1)
  assert.equal(host.rt.workReportOf(workId).state, 'progress')
  // The check runs: verified, and the closed report is ready with the evidence it bound.
  host.turns.take('writer')
  command(host, 'c2')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  const closed = closedTicket(host, workId)
  assert.deepEqual([closed.verified, closed.report.state, closed.report.verified, closed.report.evidenceIds], [true, 'ready', true, ['ev:tool-result:writer:c2']])
})

test('a ticket that asked for no evidence closes as ready for a person, and says so', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  host.turns.take('writer')
  host.turns.say('writer', 'Here is the answer.')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  const { report } = closedTicket(host, workId)
  assert.deepEqual([report.state, report.manual, report.evidenceIds], ['ready', true, undefined])
})

test('failed: a worker whose turn failed closes the ticket as failed, with the reason', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  host.turns.take('writer')
  host.turns.end('writer', { kind: 'error', error: { code: 'SERVER', status: 503, message: 'upstream busy' } })
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  const { report } = closedTicket(host, workId)
  assert.equal(report.state, 'failed')
  assert.match(report.reason, /worker turn failed.*upstream busy/i)
  assert.equal(host.rt.workReportOf(workId).state, 'failed')
})

test('dropped: a cancelled ticket says who dropped it and why', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  const answer = await host.tool('cancel_work', { target: 'Writer', reason: 'No longer needed.' }, 'lead')
  assert.match(answer, /Cancelled #W\d+ silently/)
  const closed = closedTicket(host, workId)
  assert.deepEqual([closed.status, closed.report.state, closed.report.by, closed.report.reason], ['cancelled', 'dropped', 'lead', 'No longer needed.'])
})

test('dropped: a stopped worker turn and a wait that was given up', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  host.turns.take('writer')
  host.turns.end('writer', { kind: 'aborted' })
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  assert.equal(closedTicket(host, workId).report.state, 'dropped')
  assert.match(closedTicket(host, workId).report.reason, /stopped/i)

  await host.rt.openWork('abandoned', { from: 'lead', to: 'coder', goal: 'Wait for me' })
  await host.rt.closeWork('abandoned', 'Coder', 'No reply came back.', { abandoned: true, abandonedReason: 'restart' })
  const abandoned = closedTicket(host, 'abandoned')
  assert.deepEqual(abandoned.report, { state: 'dropped', at: abandoned.at, reason: 'The work did not complete before DeepSeek Harness restarted.', by: 'restart' })
})

test('blocked on an open ticket: an attempt that stalled is read as blocked', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.rt.openWork('w-stall', { from: 'lead', to: 'writer', goal: 'Keep going' })
  const info = { work: 'w-stall' }
  for (const turn of [1, 2]) {
    host.rt.bindWorkAttempt('writer', info, turn)
    host.rt.finishWorkTurn('writer', info, 'completed')
  }
  const report = host.rt.workReportOf('w-stall')
  assert.equal(report.state, 'blocked')
  assert.match(report.reason, /no new diff, command, artifact, or evidence/)
})

const seededTasks = () => {
  const state = team()
  state.works = {
    'work-progress': { id: 'work-progress', ref: 'W1', state: 'open', from: 'lead', to: 'writer', goal: 'Draft', attempt: { id: 'work-progress:a1', n: 1, status: 'working' }, evidence: [], open: [], results: [], at: 1, checkpoint: { at: 2, kind: 'progress', summary: 'Work started.' } },
    'work-ready': {
      id: 'work-ready', ref: 'W2', state: 'open', from: 'lead', to: 'coder', goal: 'Check', goalTask: { taskId: 'goal:g1:s1:t1' },
      attempt: { id: 'work-ready:a1', n: 1, status: 'working' },
      verification: { state: 'verified', evidenceIds: ['ev:tool-result:coder:c1'], checks: [{ id: 'tests', status: 'verified' }] },
      evidence: [{ id: 'ev:tool-result:coder:c1', state: 'executed', kind: 'executed', source: 'tool-result', at: 5, attemptId: 'work-ready:a1', summary: 'green\nmore', record: { sessionId: 'coder', callId: 'c1' } }],
      open: [], results: [], at: 3,
    },
  }
  state.closedWorks = { 'work-old': { id: 'work-old', ref: 'W0', status: 'closed', from: 'lead', to: 'writer', at: 1 } }
  // A task stays bound to its ticket after it ended: here to one still open, there to one closed.
  state.bots.writer.tasks = [
    { id: 'task-done', title: 'Draft', status: 'completed', sessionId: 'writer-task', workId: 'work-progress', startedAt: 5, endedAt: 6 },
    { id: 'task-old', title: 'Earlier', status: 'completed', sessionId: 'writer-old', workId: 'work-old', startedAt: 1, endedAt: 2 },
  ]
  state.bots.lead.goal = {
    id: 'g1', revision: 0, status: 'active', title: 'Release', objective: '', acceptance: '', constraints: [],
    stages: [{ id: 's1', title: 'Check', acceptance: 'Do it', status: 'active', tasks: [{ id: 't1', botId: 'coder', task: 'Run the checks', status: 'working' }, { id: 't2', botId: 'coder', task: 'Unbound', status: 'pending' }] }],
    current: 0, nudges: 0, by: 'user', createdAt: 1, updatedAt: 1, events: [], counter: { stage: 0, task: 0 },
  }
  return state
}

test('the task list carries a ticket’s report: live while open, kept once closed', async (t) => {
  const host = await startTicketHost(t, { state: seededTasks() })
  const rows = host.rt.taskViewOf(host.rt.state.bots.writer)
  assert.deepEqual(rows.find(row => row.id === 'task-done').report, { state: 'progress', at: 2, summary: 'Work started.' })
  assert.deepEqual(rows.find(row => row.id === 'task-old').report, { state: 'ready', at: 1, manual: true })
  // A task with no ticket has no report field.
  host.rt.state.bots.writer.tasks.push({ id: 'task-plain', title: 'Plain', status: 'completed', sessionId: 'writer-plain', startedAt: 9, endedAt: 10 })
  assert.equal(Object.hasOwn(host.rt.taskViewOf(host.rt.state.bots.writer).find(row => row.id === 'task-plain'), 'report'), false)
  // The same rows reach the window through the roster.
  const view = await host.call('state')
  assert.equal(view.ok, true, JSON.stringify(view))
  const shown = view.value.bots.find(bot => bot.id === 'writer').tasks
  assert.deepEqual(shown.map(row => [row.id, row.report?.state]), [['task-done', 'progress'], ['task-old', 'ready'], ['task-plain', undefined]])
})

test('a Bot-to-Bot task binds its ticket by the exchange that opened its work', async (t) => {
  const host = await startTicketHost(t, { state: seededTasks() })
  host.rt.state.bots.coder.tasks = [{ id: 'task-exchange', title: 'Check', status: 'completed', sessionId: 'coder-exchange', exchangeId: 'work-ready', startedAt: 3, endedAt: 6 }]
  const row = host.rt.taskViewOf(host.rt.state.bots.coder).find(item => item.id === 'task-exchange')
  assert.equal(row.report.state, 'ready')
  assert.deepEqual(row.report.evidenceIds, ['ev:tool-result:coder:c1'])
  const page = await host.rt.taskPage('coder', 'task-exchange')
  assert.equal(page.report.state, 'ready')
  assert.deepEqual(page.evidence, [{ id: 'ev:tool-result:coder:c1', at: 5, summary: 'green', source: 'tool-result' }])
})

test('the task page carries the ticket’s report and the evidence its attempt left', async (t) => {
  const host = await startTicketHost(t, { state: seededTasks() })
  host.rt.state.bots.coder.tasks = [{ id: 'task-coder', title: 'Check', status: 'completed', sessionId: 'coder-task', workId: 'work-ready', startedAt: 3, endedAt: 6 }]
  const page = await host.rt.taskPage('coder', 'task-coder')
  assert.equal(page.report.state, 'ready')
  assert.deepEqual(page.report.evidenceIds, ['ev:tool-result:coder:c1'])
  // Only the first line of what a tool printed, and the newest first.
  assert.deepEqual(page.evidence, [{ id: 'ev:tool-result:coder:c1', at: 5, summary: 'green', source: 'tool-result' }])
})

test('the lead page and the Bot card carry the report of the ticket bound to a task', async (t) => {
  const host = await startTicketHost(t, { state: seededTasks() })
  const { routes } = host.rt.routesOf('lead')
  const [bound, unbound] = routes[0].stages[0].tasks
  assert.equal(bound.report.state, 'ready')
  assert.deepEqual(bound.report.evidenceIds, ['ev:tool-result:coder:c1'])
  assert.equal(Object.hasOwn(unbound, 'report'), false)
  // A professional Bot's card lists the same task with the same report.
  const card = host.rt.botCardOf('coder').tasks
  assert.equal(card[0].report.state, 'ready')
  assert.equal(Object.hasOwn(card[1], 'report'), false)
})

test('tickets saved before reports existed still read as one of the six', async (t) => {
  const state = team()
  state.works = {
    'old-open': { id: 'old-open', state: 'open', from: 'lead', to: 'writer', goal: 'Draft', attempt: { id: 'old-open:a1', status: 'working' }, evidence: [], open: [], results: [], at: 1, checkpoint: { at: 1, kind: 'progress', summary: 'Started.' } },
    'old-ask': { id: 'old-ask', state: 'need_input', from: 'lead', to: 'writer', question: 'Which file?', goal: 'Ask', open: [], results: [], at: 1 },
    'old-paused': { id: 'old-paused', state: 'paused', paused: { reason: 'idle_loop', at: 2 }, from: 'lead', to: 'writer', goal: 'Pause', open: [], results: [], at: 1 },
  }
  state.closedWorks = {
    'old-closed': { id: 'old-closed', ref: 'W7', status: 'closed', from: 'lead', to: 'writer', at: 4 },
    'old-verified': { id: 'old-verified', ref: 'W8', status: 'closed', from: 'lead', to: 'coder', at: 5, verified: true },
    'old-cancelled': { id: 'old-cancelled', ref: 'W9', status: 'cancelled', from: 'lead', to: 'coder', at: 6, by: 'lead', reason: 'Not needed.' },
  }
  const host = await startTicketHost(t, { state })
  assert.deepEqual(host.rt.workReportOf('old-open'), { state: 'progress', at: 1, summary: 'Started.' })
  assert.deepEqual(host.rt.workReportOf('old-ask'), { state: 'waiting', at: 1, reason: 'Which file?' })
  assert.deepEqual(host.rt.workReportOf('old-paused'), { state: 'waiting', at: 2, reason: 'idle_loop' })
  assert.deepEqual(host.rt.workReportOf('old-closed'), { state: 'ready', at: 4, manual: true })
  assert.deepEqual(host.rt.workReportOf('#W8'), { state: 'ready', at: 5, verified: true })
  assert.deepEqual(host.rt.workReportOf('#W9'), { state: 'dropped', at: 6, reason: 'Not needed.' })
  assert.equal(host.rt.workReportOf('no-such-work'), undefined)
})

// Writer's foreground chat is busy, so the delegation lands in a background task of
// its own. Returns the task and the request it was sent.
async function backgroundTicket(host, fields) {
  host.rt.live.set('writer', { turn: 1, toolCount: 1, calls: new Set(), since: Date.now() })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: GOAL, ...fields }, 'lead')
  assert.match(answer, /background task/, answer)
  const task = host.rt.state.bots.writer.tasks.find(item => item.status === 'running')
  assert.ok(task !== undefined, 'the ticket did not open a background task')
  const message = host.agentOf(task.sessionId).calls.findLast(([kind]) => kind === 'followup' || kind === 'steer')?.[1]
  assert.ok(message !== undefined)
  return { task, message }
}

function taskTurn(host, task, message) {
  host.emit(task.sessionId, 'turn/start', { turn: 1 })
  host.emit(task.sessionId, 'user/message', { content: message.content, source: message.source })
}

test('a background task verifies the ticket’s checks before it closes it ready', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { task, message } = await backgroundTicket(host, { checks: [{ id: 'tests', kind: 'command', command: 'npm test' }] })
  taskTurn(host, task, message)
  host.turns.run(task.sessionId, 'c1', 'pwsh', { command: 'npm test' }, 'green')
  host.turns.say(task.sessionId, 'The note is drafted.')
  host.turns.end(task.sessionId)
  await host.waitFor(() => task.status === 'completed')
  await host.waitFor(() => Object.values(host.rt.state.works).length === 0)
  const closed = closedTicket(host, task.exchangeId)
  assert.equal(closed.report.state, 'ready')
  assert.equal(closed.report.verified, true)
  assert.deepEqual(closed.report.evidenceIds, ['ev:tool-result:' + task.sessionId + ':c1'])
})

// A task that carries a work of its own (a foreground turn moved to the background)
// settles through `settleTask`, not through the reply path. A seeded running task is
// interrupted by the restart reconcile at load, so the task and its ticket are armed
// after the host is up, then indexed as the live task it is.
const armTask = (host, fields, evidence = []) => {
  host.rt.state.works['task-work'] = {
    id: 'task-work', ref: 'W5', state: 'open', from: 'lead', to: 'writer', goal: 'Draft',
    attempt: { id: 'task-work:a1', n: 1, status: 'working' }, evidence, open: [], results: [], at: 1,
    ...fields,
  }
  host.rt.state.bots.writer.tasks = [{ id: 'task-w', title: 'Draft', status: 'running', sessionId: 'writer-task', workId: 'task-work', startedAt: 1 }]
  host.rt.indexSessionsAfterRollback()
}
const executedCheck = {
  id: 'ev:tool-result:task-work:c1', state: 'executed', trust: 'executed', kind: 'executed', source: 'tool-result',
  at: 5, attemptId: 'task-work:a1', summary: 'green', command: { text: 'npm test', exitCode: 0 },
}
const endTask = (host, text = 'Done.') => {
  host.emit('writer-task', 'turn/start', { turn: 1 })
  host.emit('writer-task', 'user/message', { content: [{ type: 'text', text: 'Do the work' }], source: { kind: 'user' } })
  host.emit('writer-task', 'assistant/message', { message: { content: [{ type: 'text', text }] } })
  host.emit('writer-task', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
}

test('settleTask closes a checked ticket ready only after verifying its check', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  armTask(host, { checks: [{ id: 'tests', kind: 'command', command: 'npm test' }] }, [executedCheck])
  endTask(host)
  await host.waitFor(() => host.rt.state.bots.writer.tasks[0].status === 'completed')
  await host.waitFor(() => host.rt.state.works['task-work'] === undefined)
  const closed = closedTicket(host, 'task-work')
  assert.equal(closed.report.state, 'ready')
  assert.equal(closed.report.verified, true)
  assert.deepEqual(closed.report.evidenceIds, ['ev:tool-result:task-work:c1'])
})

test('settleTask sends a checked ticket back as rework when the check has no executed evidence', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  armTask(host, { checks: [{ id: 'tests', kind: 'command', command: 'npm test' }] })
  endTask(host, 'All done, trust me.')
  await host.waitFor(() => host.rt.state.bots.writer.tasks[0].status === 'completed')
  await host.waitFor(() => host.rt.state.works['task-work']?.reworkCount === 1)
  assert.equal(closedTicket(host, 'task-work'), undefined)
  assert.equal(host.rt.workReportOf('task-work').state, 'progress')
  const sentToWriter = ([kind, sent]) => (kind === 'followup' || kind === 'steer') && textOf(sent.content).includes('[Acceptance check failed')
  await host.waitFor(() => host.agentOf('writer').calls.some(sentToWriter))
  const rework = host.agentOf('writer').calls.filter(([kind]) => kind === 'followup' || kind === 'steer').map(([, sent]) => textOf(sent.content)).find(text => text.includes('[Acceptance check failed'))
  assert.match(rework, /tests: command "npm test"/)
})

test('settleTask sends an evidence_required ticket back for its evidence, not blocked', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  armTask(host, { evidenceRequired: 'The test output' })
  endTask(host)
  await host.waitFor(() => host.rt.state.bots.writer.tasks[0].status === 'completed')
  await host.waitFor(() => host.rt.state.works['task-work']?.reworkCount === 1)
  assert.equal(closedTicket(host, 'task-work'), undefined)
  assert.equal(host.rt.workReportOf('task-work').state, 'progress')
  const asked = ([kind, sent]) => (kind === 'followup' || kind === 'steer') && textOf(sent.content).includes('Evidence is missing')
  await host.waitFor(() => host.agentOf('writer').calls.some(asked))
  const rework = host.agentOf('writer').calls.filter(([kind]) => kind === 'followup' || kind === 'steer').map(([, sent]) => textOf(sent.content)).find(text => text.includes('Evidence is missing'))
  assert.match(rework, /this ticket asks for The test output/)
})


