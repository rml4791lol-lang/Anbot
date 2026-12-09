import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { removeHome } from './tmp-home.mjs'
import { fakeContext } from './fake-ctx.js'
import { formatDefinition } from '../src/features/workflow/host/workflow-definitions.js'
import { install as installSchedules } from '../src/features/schedules/host/schedules.js'
import { install as installWorkflowRuns } from '../src/features/workflow/host/workflow-runs.js'

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

const workflow = (meta, script) => formatDefinition({ ...meta, script })
const place = (dir, id, meta, script) => {
  mkdirSync(dir, { recursive: true })
  const content = workflow(meta, script)
  const path = join(dir, `${id}.wf.js`)
  writeFileSync(path, content, 'utf8')
  return { path, content, hash: createHash('sha256').update(content).digest('hex') }
}

// One Bot ("bot") with its chat ("chat") and one group ("room"). DSH's schedule
// service, the tools pipeline, and the workflow job registry are stand-ins; a run
// records itself through the same events (session/event) DSH writes.
function fixture({ home, productDir, teamDir, state } = {}) {
  let f
  const saves = []
  const runs = []
  const tasks = new Map()
  let nextTask = 1
  let nextRun = 0
  const rooms = { room: { id: 'room', name: 'Group', members: ['bot'], admin: 'bot', mode: 'admin' } }
  const service = {
    tasks,
    async create({ title, prompt, timing, target }) {
      const id = `schedule-${nextTask++}`
      tasks.set(id, {
        record: { id, kind: timing.kind, title, prompt, scheduledAt: timing.at ?? '2030-01-01T00:00:00.000Z' },
        target, status: 'active', updatedAt: `2026-01-01T00:00:0${nextTask}.000Z`,
      })
      return { id }
    },
    async catalog() {
      return [...tasks.values()].map(task => ({ ...task.record, target: task.target, status: task.status, updatedAt: task.updatedAt }))
    },
    async edit(request) {
      const task = tasks.get(request.id)
      if (task === undefined) return { id: request.id, code: 'schedule_not_found' }
      if (request.action === 'delete') {
        tasks.delete(request.id)
        return { id: request.id, deleted: true }
      }
      if (request.patch?.active !== undefined) task.status = request.patch.active ? 'active' : 'paused'
      if (request.patch?.target !== undefined) task.target = request.patch.target
      return { ...task.record, target: task.target, status: task.status, updatedAt: task.updatedAt }
    },
    async list({ sessionId }) {
      return [...tasks.values()].filter(task => task.target.kind === 'session' && task.target.sessionId === sessionId).map(task => task.record)
    },
  }
  const startEvent = (runId, time) => ({ type: 'tool-workflow/run-start', seq: 1, time, data: { runId, name: 'workflow' } })
  const tools = {
    async execute(request) {
      const call = request.calls[0]
      const exec = { name: call.name, callId: call.id, agent: request.agent, arguments: JSON.parse(call.arguments) }
      const decision = await f.gate(exec)
      if (decision?.kind !== 'allow') {
        return { results: [{ callId: call.id, result: { isError: true, error: { message: decision?.reason ?? 'denied' } } }] }
      }
      const runId = `run-${++nextRun}`
      runs.push({ runId, exec })
      f.sessionEvent(request.agent.id, startEvent(runId, Date.now()))
      f.ctx.emit('workflow/start', { id: runId, meta: exec.arguments.meta })
      const value = { kind: 'background', jobId: `job-${runId}`, runId }
      return { results: [{ callId: call.id, result: { isError: false, value } }] }
    },
  }
  const ctx = fakeContext({ services: {
    schedule: service,
    tools,
    jobs: { get: () => ({ status: 'running' }), kill: () => 'already-finished' },
    sessionQuery: {
      observeSession: async () => ({ events: [], projections: { values: { tokenUsage: undefined } }, [Symbol.dispose]() {} }),
    },
  } })
  // The Bot records the professional preset its product recipe belongs to (ADR-029).
  const baseState = state ?? {
    version: 1,
    mainBotIds: ['bot'],
    bots: { bot: { id: 'bot', sessionId: 'chat', name: 'Bot', role: 'Tester', preset: 'research', instructions: '', createdAt: 1 } },
    rooms,
    exchanges: [],
    exchangeTurns: {},
    questions: {},
  }
  const rt = {
    ctx, state: baseState, teamTools: [], home,
    ...(productDir === undefined ? {} : { productWorkflowsDir: productDir }),
    ...(teamDir === undefined ? {} : { teamFolder: () => teamDir }),
    chatOwners: new Map([['chat', 'bot']]),
    groupOwners: new Map(),
    pastOwners: new Map(),
    roomOwners: new Map([['group-session', 'room']]),
    taskOwners: new Map(),
    botOf: id => baseState.bots[id],
    roomOf: id => (id === 'room' || id === 'group-session' ? rooms.room : undefined),
    chatOf: id => (id === 'bot' ? 'chat' : undefined),
    sessionOfRoom: () => 'group-session',
    selfOf: id => rt.chatOwners.get(id),
    isBotSession: id => rt.chatOwners.has(id) || rt.roomOwners.has(id),
    isLocalAgentSession: () => false,
    resolveAgent: async id => ({ id, session: { id } }),
    eventsBackwards: async function* () {},
    load: async () => {},
    save: async () => { saves.push(structuredClone(baseState)) },
    warn() {},
  }
  const appended = []
  const agent = {
    id: 'chat',
    session: {
      id: 'chat', header: { origin: 'test' },
      append: (...args) => { appended.push(args); return { seq: appended.length } },
      // What the Bot reads on its next turn: the messages appended so far.
      deriveMessages: () => appended.map(([, data]) => data),
      snapshotEvents: () => [],
    },
    inbox: { remove: () => true },
  }
  installSchedules(rt)
  installWorkflowRuns(rt)
  const listeners = name => ctx.listeners.get(name) ?? []
  const reduce = (list, payload, fallback) => list.reduceRight((next, listener) => () => listener(payload, next), fallback)()
  f = {
    ctx, rt, service, runs, saves, agent, appended, listeners, tasks, state: baseState,
    sessionEvent: (sessionId, event) => {
      for (const listener of listeners('session/event')) listener({ id: sessionId }, event)
    },
    gate: exec => reduce(listeners('tools/pre-execute'), exec, async () => ({ kind: 'allow' })),
    // A claimed reminder reaches pre-step with the turn already open; runtime context
    // stands in for the clock that other listeners append after ours. `step` is DSH's
    // count for the claim (its first step, or a later one); `ended` says whether the turn
    // closes at once.
    preStep: async ({ messages, turn = 1, step = 1, context = [], ended = true }) => {
      const payload = { agent, messages, turn, step, signal: new AbortController().signal, modelSelection: { provider: 'mock', model: 'mock' } }
      f.sessionEvent('chat', { type: 'turn/start', data: { turn } })
      const decision = await reduce(listeners('agent/pre-step'), payload, async () => ({ kind: 'enter', messages: [...messages, ...context] }))
      if (ended) f.endTurn(turn)
      return decision
    },
    endTurn: (turn = 1) => f.sessionEvent('chat', { type: 'turn/end', data: { turn, reason: { kind: 'completed' } } }),
  }
  return f
}

function reminder({ id = 'schedule-1', prompt = 'Start it', occurrenceAt = '2026-12-05T09:00:00.000Z' } = {}) {
  return {
    id: `message-${id}`,
    role: 'user',
    source: { kind: 'schedule' },
    content: [{ type: 'text', text: [
      '[SCHEDULE REMINDER]',
      'This is a scheduled message from the user',
      `schedule_id_json: ${JSON.stringify(id)}`,
      `occurrence_at: ${occurrenceAt}`,
      `reminder_prompt_json: ${JSON.stringify(prompt)}`,
    ].join('\n') }],
  }
}

const meta = { name: 'Nightly survey', description: 'Read the notes', params: { topics: { type: 'array', default: ['alpha'] } } }
const script = 'return args.topics'

test('the settings form binds a workflow and the task view names it with its input', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-workflow-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  const def = place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  const view = await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run the survey',
    when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research', args: { topics: ['beta'] } },
  })
  const [task] = view.tasks
  const binding = f.state.scheduleWorkflows[task.id]
  assert.deepEqual(task.workflow, { name: 'Nightly survey', args: { topics: ['beta'] } })
  assert.equal(binding.botId, 'bot')
  assert.equal(binding.definitionId, 'survey')
  assert.equal(binding.source, 'product')
  assert.equal(binding.preset, 'research')
  assert.equal(binding.hash, def.hash)
  // The declaration fills a missing default, and a missing required parameter is refused
  // before a task is created.
  const filled = f.rt.workflowScheduleBinding('bot', { name: 'Nightly survey', args: {} })
  assert.deepEqual(filled.workflow.args, { topics: ['alpha'] })
  const tasks = f.tasks.size
  await assert.rejects(async () => f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Bad', prompt: 'x', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', args: { topics: 'alpha' } },
  }), /must be an array/)
  assert.equal(f.tasks.size, tasks)
  await assert.rejects(async () => f.rt.scheduleEndpoint('schedule-create', {
    target: 'room', title: 'Group', prompt: 'x', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey' },
  }), /Bot’s own chat/)
})

test('a task a Bot makes with DSH’s own schedule tools carries no binding and is an ordinary reminder', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-unbound-'))
  t.after(() => removeHome(home))
  const f = fixture({ home, teamDir: home })
  await f.rt.load()
  await f.service.create({
    title: 'Bot reminder', prompt: 'Just a reminder', timing: { kind: 'daily', at: '2030-01-01T09:00:00.000Z' },
    target: { kind: 'session', sessionId: 'chat' },
  })
  const view = await f.rt.scheduleEndpoint('schedules', {})
  assert.equal(view.tasks[0].workflow, undefined)
  const message = reminder({ id: 'schedule-1' })
  const decision = await f.preStep({ messages: [message] })
  assert.equal(decision.kind, 'enter')
  assert.deepEqual(decision.messages.map(item => item.id), [message.id])
  assert.equal(f.runs.length, 0)
})

test('a bound reminder starts its workflow before the model step, and its turn closes with no model call', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-start-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  const def = place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research', args: { topics: ['beta'] } },
  })
  // DSH also injects a change notice for the task it just created; a bound task's own
  // notice is consumed with the reminder, so neither asks the model anything.
  const notice = {
    id: 'change-notice', role: 'user', source: { kind: 'schedule' },
    content: [{ type: 'text', text: [
      '[SCHEDULE CHANGE]',
      'A scheduled task involving this session was changed outside this session.',
      'change: created',
      'schedule_id_json: "schedule-1"',
      'schedule_title_json: "Nightly"',
    ].join('\n') }],
  }
  const decision = await f.preStep({ messages: [notice, reminder({ id: 'schedule-1' })], context: [{ id: 'clock', source: { kind: 'time-context' }, content: [] }] })
  assert.deepEqual(decision, { kind: 'reject' })
  assert.equal(f.runs.length, 1)
  const row = f.state.workflow.runs.find(entry => entry.definitionId === 'survey')
  assert.equal(row.by, 'user')
  assert.equal(row.definitionHash, def.hash)
  assert.deepEqual(row.args, { topics: ['beta'] })
  assert.equal(row.sessionId, 'chat')
})

test('a project or global definition that changed or vanished does not start, and the reminder tells the Bot why', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-changed-'))
  t.after(() => removeHome(home))
  const teamDir = join(home, 'team')
  const projectDir = join(teamDir, '.anbot', 'workflows')
  const def = place(projectDir, 'survey', meta, script)
  const f = fixture({ home, teamDir })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'project', args: { topics: ['beta'] } },
  })
  writeFileSync(def.path, `${def.content}\n// one byte`, 'utf8')
  const changed = await f.preStep({ messages: [reminder({ id: 'schedule-1' })] })
  assert.equal(changed.kind, 'enter')
  assert.match(changed.messages[0].content[0].text, /definition file .* changed/i)
  assert.equal(f.runs.length, 0)

  rmSync(def.path)
  const missing = await f.preStep({ messages: [reminder({ id: 'schedule-1' })], turn: 2 })
  assert.equal(missing.kind, 'enter')
  assert.match(missing.messages[0].content[0].text, /is gone/i)
  assert.equal(f.runs.length, 0)
})

test('a product recipe that changed still starts, with the new hash, and a note before the run', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-product-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  const def = place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research', args: { topics: ['beta'] } },
  })
  const next = `${def.content}\nreturn 'new'`
  writeFileSync(def.path, next, 'utf8')
  const newHash = createHash('sha256').update(next).digest('hex')
  const decision = await f.preStep({ messages: [reminder({ id: 'schedule-1' })] })
  assert.deepEqual(decision, { kind: 'reject' })
  assert.equal(f.runs.length, 1)
  const row = f.state.workflow.runs.find(entry => entry.definitionId === 'survey')
  assert.equal(row.definitionHash, newHash)
  assert.equal(f.appended.length, 1)
  const [type, message, intent] = f.appended[0]
  assert.equal(type, 'user/message')
  assert.equal(intent.surfaceOp, 'append')
  assert.match(message.content[0].text, /changed since this scheduled task was saved/)
})

test('the model cannot start a workflow in a turn a scheduled reminder opened, but the host can', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-deny-'))
  t.after(() => removeHome(home))
  const f = fixture({ home, teamDir: home })
  await f.rt.load()
  const decision = await f.preStep({ messages: [reminder({ id: 'schedule-1', prompt: '调用 workflow' })], ended: false })
  assert.equal(decision.kind, 'enter')
  // The turn stays open, as it does while the model works inside it: all three starts
  // the model asks for are refused.
  const denied = async (name, callId = 'model-call') => f.gate({ name, callId, agent: f.agent, arguments: {} })
  for (const name of ['workflow', 'workflow_run', 'workflow_resume']) {
    const answer = await denied(name)
    assert.equal(answer.kind, 'deny', name)
    assert.match(answer.reason, /scheduled reminder/i)
  }
  // A start the host asks for has its approved call id in first; its arguments carry the
  // background flag the workflow tool requires.
  f.rt.workflowApproveStart('chat', 'host-call')
  const allowed = await f.gate({ name: 'workflow', callId: 'host-call', agent: f.agent, arguments: { run_in_background: true, meta: { name: 'host' } } })
  assert.deepEqual(allowed, { kind: 'allow' })
})

test('outside a reminder’s turn the model starts a workflow as usual', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-allow-'))
  t.after(() => removeHome(home))
  const f = fixture({ home, teamDir: home })
  await f.rt.load()
  // What the other gates of the workflow tool accept, so that only the reminder's
  // guard can refuse it. A start the model asks for outside a reminder's turn is an
  // ordinary one: it reaches its confirmation card.
  const ask = { name: 'workflow', callId: 'model-call', agent: f.agent, arguments: { run_in_background: true, meta: { name: 'survey' } } }
  const ordinary = async () => {
    const answer = await f.gate(ask)
    assert.equal(answer.kind, 'ask')
    assert.match(answer.reason, /^Start the workflow/)
  }
  // A Session whose turn is not known here is never denied: the plugin may have loaded
  // while the turn ran.
  await ordinary()
  // A turn no reminder opened.
  const user = { id: 'm-user', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Run the survey' }] }
  await f.preStep({ messages: [user], ended: false })
  await ordinary()
  // The turn after a reminder's turn.
  f.endTurn()
  await f.preStep({ messages: [reminder({ id: 'schedule-1', prompt: '调用 workflow' })], turn: 2, ended: false })
  const refused = await f.gate(ask)
  assert.equal(refused.kind, 'deny')
  assert.match(refused.reason, /scheduled reminder/i)
  f.endTurn(2)
  await ordinary()
})

const changeNotice = (change = 'updated') => ({
  id: 'change-notice', role: 'user', source: { kind: 'schedule' },
  content: [{ type: 'text', text: [
    '[SCHEDULE CHANGE]',
    'A scheduled task involving this session was changed outside this session.',
    `change: ${change}`,
    'schedule_id_json: "schedule-1"',
    'schedule_title_json: "Nightly"',
  ].join('\n') }],
})

test('a notice injected at a later step of the user’s turn is spent without a model call, and the turn stays the user’s', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-tail-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research', args: { topics: ['beta'] } },
  })
  // A due reminder opens a turn of its own. A change notice is the one schedule message
  // DSH injects into the steps of a turn that is already running.
  // A rejected step there would record the user's turn as blocked, which the turn-end
  // handlers read as work that is not finished: the step is only emptied. DSH ends a turn
  // whose last step had ended it, and runs one more step in a turn that is still open.
  const decision = await f.preStep({ messages: [changeNotice()], turn: 3, step: 2, ended: false })
  assert.equal(decision.kind, 'enter')
  assert.deepEqual(decision.messages, [])
  assert.equal(f.runs.length, 0)
  // The turn stays the user's own: a workflow the model starts in it is an ordinary start.
  const answer = await f.gate({ name: 'workflow', callId: 'model-call', agent: f.agent, arguments: { run_in_background: true, meta: { name: 'survey' } } })
  assert.equal(answer.kind, 'ask')
  f.endTurn(3)
})

test('a change notice claimed with the user’s first step is spent, and the turn stays the user’s', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-head-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research', args: { topics: ['beta'] } },
  })
  // A notice DSH injects while the Agent is idle is claimed with the user's next message, at
  // the first step of the user's turn. It is spent there. The turn is no reminder's, so a
  // workflow the model starts in it is an ordinary start.
  const user = { id: 'm-user', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Run the survey' }] }
  const decision = await f.preStep({ messages: [user, changeNotice('created')], turn: 4, step: 1, ended: false })
  assert.equal(decision.kind, 'enter')
  assert.deepEqual(decision.messages, [user])
  assert.equal(f.runs.length, 0)
  const answer = await f.gate({ name: 'workflow', callId: 'model-call', agent: f.agent, arguments: { run_in_background: true, meta: { name: 'survey' } } })
  assert.equal(answer.kind, 'ask')
  f.endTurn(4)
})

test('a bound task of an archived Bot starts nothing and leaves a note instead of a turn', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-archived-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research' },
  })
  f.state.bots.bot.archived = true
  // No new binding for a Bot that takes no new work, and no DSH task left behind.
  const tasks = f.tasks.size
  await assert.rejects(async () => f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'More', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research' },
  }), /is archived/)
  assert.equal(f.tasks.size, tasks)
  const decision = await f.preStep({ messages: [reminder({ id: 'schedule-1' })] })
  assert.deepEqual(decision, { kind: 'reject' })
  assert.equal(f.runs.length, 0)
  const notes = () => f.appended.filter(([, data]) => /Bot is archived, so it takes no new work/u.test(data.content[0].text))
  assert.equal(notes().length, 1)
  assert.match(notes()[0][1].content[0].text, /Bot is archived, so it takes no new work/)
  // The next firing does not say it again: one note waits on the Bot's next turn.
  await f.preStep({ messages: [reminder({ id: 'schedule-1' })], turn: 2 })
  assert.equal(notes().length, 1)
  // Restored, the next reminder starts it as before.
  f.state.bots.bot.archived = false
  await f.preStep({ messages: [reminder({ id: 'schedule-1' })], turn: 3 })
  assert.equal(f.runs.length, 1)
})

test('a Bot cannot change or delete a bound task with DSH’s schedule tools', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-bound-tools-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research' },
  })
  const switchAsk = async (name, id) => f.gate({ name, agent: f.agent, arguments: { id, action: 'delete' }, callId: `${name}-model` })
  const denied = await switchAsk('schedule_edit', 'schedule-1')
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /Only the user/)
  assert.deepEqual(await switchAsk('schedule_view', 'schedule-1'), { kind: 'allow' })
  await f.service.create({ title: 'Free', prompt: 'x', timing: { kind: 'at', at: '2030-01-01T00:00:00.000Z' }, target: { kind: 'session', sessionId: 'chat' } })
  assert.deepEqual(await switchAsk('schedule_edit', 'schedule-2'), { kind: 'allow' })
})

test('a task the DSH service deleted or ended takes its binding with it', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-schedule-prune-'))
  t.after(() => removeHome(home))
  const productDir = join(home, 'package-workflows')
  place(join(productDir, 'research'), 'survey', meta, script)
  const f = fixture({ home, productDir, teamDir: home })
  await f.rt.load()
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Nightly', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research' },
  })
  assert.equal(Object.keys(f.state.scheduleWorkflows).length, 1)
  f.tasks.delete('schedule-1')
  f.ctx.emit('schedule/changed', {})
  for (let i = 0; i < 5; i += 1) await tick()
  assert.deepEqual(f.state.scheduleWorkflows, {})
  const saved = f.saves.at(-1)
  assert.deepEqual(saved.scheduleWorkflows, {})
  // A finished task keeps its row in DSH's catalog but no longer carries a binding.
  await f.rt.scheduleEndpoint('schedule-create', {
    target: 'bot', title: 'Once', prompt: 'Run it', when: { kind: 'daily', time: '09:00', timeZone: 'UTC' },
    workflow: { name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research' },
  })
  f.tasks.get('schedule-2').status = 'ended'
  f.ctx.emit('schedule/changed', {})
  for (let i = 0; i < 5; i += 1) await tick()
  assert.deepEqual(f.state.scheduleWorkflows, {})
})
