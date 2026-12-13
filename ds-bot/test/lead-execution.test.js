// A Main Bot works directly by default (D-238): the Super-agent layer's design note keeps
// it that way. Switched off, it only coordinates: the host refuses the tools that do the
// work, and a professional Bot keeps them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeAllowedTools, readOnlyTools } from '../src/features/local-agents/host/local-agents/claude.js'
import { mainCoordinatesOnly } from '../src/features/local-agents/host/local-agents/adapter.js'
import { ANBOT_EXECUTION_REFUSAL, leadMayCall } from '../src/features/lead/host/lead-execution.js'
import { startTicketHost, team } from './ticket-host.mjs'

test('coordination tools stay, and the tools that do the work do not', () => {
  for (const name of ['delegate_work', 'ask_user', 'read_inbox', 'list_bots', 'task_list', 'task_read', 'task_stop', 'create_bot', 'skill', 'schedule_create']) {
    assert.equal(leadMayCall(name), true, name)
  }
  for (const name of ['bash', 'read', 'edit', 'grep', 'web_search', 'todo_write', 'task_start', 'task_send', 'workflow_run', 'read_browser', 'read_document', 'cua', 'subagent']) {
    assert.equal(leadMayCall(name), false, name)
  }
})

test('by default a Main Bot keeps the tools that do the work, and only the question tools stay closed', async (t) => {
  const state = team()
  state.bots.anbot.tasks = [{ id: 't1', title: 'Look', sessionId: 'anbot-task', status: 'running' }]
  const host = await startTicketHost(t, { state })
  assert.equal(host.rt.featureEnabled('anbot:lead-executes'), true)
  assert.equal(host.rt.featureEnabledFor('lead', 'anbot:lead-executes'), true)
  assert.equal(host.rt.featureEnabledFor('anbot', 'anbot:lead-executes'), true)
  // The request filter does not drop the work.
  const filter = host.ctx.listeners.get('llm/stream').find(fn => fn.name === 'hideLeadExecution')
  const tools = ['bash', 'read', 'edit', 'grep', 'web_search', 'todo_write', 'task_start', 'delegate_work', 'skill'].map(name => ({ name }))
  const kept = filter({ sessionId: 'lead', tools }, () => ({ tools }))
  assert.deepEqual(kept.tools.map(tool => tool.name), tools.map(tool => tool.name))
  // The guard lets the work through for a Main Bot, in its own chat, in a group and
  // on a background task of its own.
  for (const sessionId of ['anbot', 'room-anbot', 'lead', 'room-lead', 'anbot-task']) {
    assert.equal(host.guardFor('bash', sessionId), undefined, sessionId)
    assert.equal(host.guardFor('read', sessionId), undefined, sessionId)
    assert.equal(host.guardFor('task_start', sessionId), undefined, sessionId)
    assert.equal(host.guardFor('delegate_work', sessionId), undefined, sessionId)
  }
  assert.deepEqual(filter({ sessionId: 'anbot-task', tools }, () => ({ tools })).tools.map(tool => tool.name), tools.map(tool => tool.name))
  // Its CLI process is treated as one that works, not as one that only coordinates.
  const coordinationOnly = sessionId => mainCoordinatesOnly({ rt: host.rt }, sessionId)
  assert.equal(coordinationOnly('lead'), false)
  assert.equal(coordinationOnly('anbot-task'), false)
  // The prompt says it may do the work itself, and no longer that it does not execute.
  for (const id of ['lead', 'anbot']) {
    const identity = host.ctx.sections.get('bot-identity').text({ agent: host.agentOf(id) })
    assert.doesNotMatch(identity, /You do not execute the work/, id)
    assert.match(identity, /You may do the work yourself/, id)
  }
  // The assembly still drops the question and goal tools, and the guard refuses them.
  const assemble = host.ctx.listeners.get('system-prompt/assemble').find(listener => listener.name === 'scopeTeamTools')
  const offered = await assemble({}, { agent: host.agentOf('lead') }, async () => ({
    tools: ['bash', 'read', 'ask_user_question', 'create_goal'].map(name => ({ name })),
    sections: ['tool:bash', 'tool:read', 'tool:ask_user_question', 'tool:create_goal'].map(name => ({ name })),
  }))
  assert.deepEqual(offered.tools.map(tool => tool.name), ['bash', 'read'])
  assert.deepEqual(offered.sections.map(section => section.name), ['tool:bash', 'tool:read'])
  assert.match(host.guardFor('ask_user_question', 'lead'), /cannot use ask_user_question/)
})

// DSH's question tool and the goal tools are out of every Bot's tool list. The guard
// holds them for a Main Bot too, and not only where the switch says it only coordinates.
test('the question and the goal tools stay closed to a Main Bot, whatever the switch says', async (t) => {
  for (const plugins of [undefined, OFF]) {
    const state = team(plugins === undefined ? {} : { plugins })
    // A background task and an older part of the lead's chat.
    state.bots.lead.tasks = [{ id: 't1', title: 'Look', sessionId: 'lead-task', status: 'running' }]
    state.bots.lead.segments = [{ sessionId: 'lead-old' }]
    const host = await startTicketHost(t, { state })
    for (const sessionId of ['lead', 'room-lead', 'lead-task', 'lead-old', 'anbot', 'room-anbot']) {
      assert.match(host.guardFor('ask_user_question', sessionId), /Bots cannot use ask_user_question/, `${sessionId}, ${JSON.stringify(plugins)}`)
      assert.equal(host.guardFor('create_goal', sessionId), 'Bot chats do not run /goal. To give a group a goal, use Set a goal in its + menu.', sessionId)
      assert.equal(host.guardFor('get_goal', sessionId), 'Bot chats do not run /goal. To give a group a goal, use Set a goal in its + menu.', sessionId)
    }
    // A professional Bot and a Session without a Bot are held where they always were.
    assert.equal(host.guardFor('create_goal', 'writer'), undefined)
    assert.equal(host.guardFor('create_goal', 'plain'), undefined)
  }
})

// A team that turned the switch off keeps it off: the explicit answer wins over the default.
const OFF = { enabled: { 'anbot:lead-executes': false }, offFor: {} }

test('switched off, the guard refuses execution for Anbot and a lead, and a professional Bot still runs it', async (t) => {
  const state = team({ plugins: OFF })
  state.bots.lead.segments = [{ sessionId: 'lead-old' }]
  const host = await startTicketHost(t, { state })
  assert.equal(host.rt.featureEnabled('anbot:lead-executes'), false)
  assert.equal(host.rt.featureEnabledFor('lead', 'anbot:lead-executes'), false)
  for (const sessionId of ['anbot', 'room-anbot']) {
    assert.match(host.guardFor('bash', sessionId), /Anbot does not do the work/, sessionId)
    assert.match(host.guardFor('bash', sessionId), /Tell the user only that result/, sessionId)
  }
  for (const sessionId of ['lead', 'room-lead']) {
    assert.match(host.guardFor('bash', sessionId), /A 负责人 does not do the work/, sessionId)
    assert.match(host.guardFor('bash', sessionId), /report it to Anbot/, sessionId)
    assert.match(host.guardFor('bash', sessionId), /Do not tell the user/, sessionId)
  }
  for (const sessionId of ['anbot', 'lead', 'room-anbot', 'room-lead']) {
    assert.match(host.guardFor('task_start', sessionId), /delegate_work/, sessionId)
    assert.equal(host.guardFor('delegate_work', sessionId), undefined, sessionId)
    assert.equal(host.guardFor('read_inbox', sessionId), undefined, sessionId)
    assert.equal(host.guardFor('ask_user', sessionId), undefined, sessionId)
  }
  // Every tool that is the work is refused the same way: a file, a workflow, and a
  // tool the user attached to the Main Bot.
  for (const sessionId of ['anbot', 'lead']) {
    for (const name of ['read', 'edit', 'workflow', 'web_search', 'mcp__echo__echo']) {
      assert.match(host.guardFor(name, sessionId), /does not do the work/, `${name} in ${sessionId}`)
    }
  }
  // So is an older part of its chat, and its CLI process is back to coordination only.
  assert.match(host.guardFor('bash', 'lead-old'), /A 负责人 does not do the work/)
  const coordinationOnly = sessionId => mainCoordinatesOnly({ rt: host.rt }, sessionId)
  assert.equal(coordinationOnly('lead'), true)
  assert.equal(coordinationOnly('lead-old'), true)
  assert.equal(coordinationOnly('writer'), false)
  assert.equal(host.guardFor('bash', 'writer'), undefined)
  assert.equal(host.guardFor('task_start', 'writer'), undefined)
  assert.equal(host.guardFor('read', 'coder'), undefined)
  // The professional refusal stays the one a professional Bot hears.
  assert.match(host.guardFor('ask_user', 'writer'), /A professional Bot does not ask the user/)
  assert.equal(host.guardFor('bash', 'nobody'), undefined)
})

test('switched off, a Main Bot\'s background task cannot execute either', async (t) => {
  const state = team({ plugins: OFF })
  state.bots.anbot.tasks = [{ id: 't1', title: 'Look', sessionId: 'anbot-task', status: 'running' }]
  state.bots.writer.tasks = [{ id: 't2', title: 'Write', sessionId: 'writer-task', status: 'running' }]
  const host = await startTicketHost(t, { state })
  assert.match(host.guardFor('bash', 'anbot-task'), new RegExp(ANBOT_EXECUTION_REFUSAL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(host.guardFor('task_read', 'anbot-task'), undefined)
  assert.equal(host.guardFor('bash', 'writer-task'), undefined)
})

test('switched off, the model request for a Main Bot drops every tool that is not coordination', async (t) => {
  const host = await startTicketHost(t, { state: team({ plugins: OFF }) })
  const filter = host.ctx.listeners.get('llm/stream').find(fn => fn.name === 'hideLeadExecution')
  assert.equal(typeof filter, 'function')
  host.ctx.llm.stream = options => filter(options, () => ({ tools: options.tools }))
  const tools = ['bash', 'read', 'workflow', 'mcp__echo__echo', 'delegate_work', 'read_inbox', 'task_start', 'skill'].map(name => ({ name }))
  assert.deepEqual(
    filter({ sessionId: 'lead', tools }, () => { throw new Error('a Main Bot request must be filtered') }).tools.map(tool => tool.name),
    ['delegate_work', 'read_inbox', 'skill'],
  )
  assert.deepEqual(
    filter({ sessionId: 'anbot', tools }, () => { throw new Error('Anbot must be filtered') }).tools.map(tool => tool.name),
    ['delegate_work', 'read_inbox', 'skill'],
  )
  const worker = filter({ sessionId: 'writer', tools }, () => ({ tools }))
  assert.deepEqual(worker.tools.map(tool => tool.name), tools.map(tool => tool.name))
  const plain = { sessionId: 'plain', tools }
  assert.equal(filter(plain, () => plain), plain)
})

test('switched off for one Main Bot, that Bot still coordinates and the other works directly', async (t) => {
  const host = await startTicketHost(t, {
    state: team({ plugins: { offFor: { 'anbot:lead-executes': ['lead'] } } }),
  })
  assert.equal(host.rt.featureEnabledFor('lead', 'anbot:lead-executes'), false)
  assert.equal(host.rt.featureEnabledFor('anbot', 'anbot:lead-executes'), true)
  for (const sessionId of ['lead', 'room-lead']) {
    assert.match(host.guardFor('bash', sessionId), /A 负责人 does not do the work/, sessionId)
  }
  assert.equal(host.guardFor('bash', 'anbot'), undefined)
  // The filter drops the work for the Bot the switch is off for, and only that one.
  const filter = host.ctx.listeners.get('llm/stream').find(fn => fn.name === 'hideLeadExecution')
  host.ctx.llm.stream = options => filter(options, () => ({ tools: options.tools }))
  const tools = ['bash', 'delegate_work'].map(name => ({ name }))
  const dropped = filter({ sessionId: 'lead', tools }, () => { throw new Error('the lead must be filtered') })
  assert.deepEqual(dropped.tools.map(tool => tool.name), ['delegate_work'])
  const kept = filter({ sessionId: 'anbot', tools }, () => ({ tools }))
  assert.deepEqual(kept.tools.map(tool => tool.name), ['bash', 'delegate_work'])
})

test('a Main Bot\'s Claude process is not pre-approved for a shell while it only coordinates', () => {
  const mcp = { url: 'http://127.0.0.1/mcp', token: 't' }
  assert.deepEqual(claudeAllowedTools({ mcp, coordinationOnly: true }), ['mcp__anbot'])
  assert.deepEqual(claudeAllowedTools({ coordinationOnly: true }), [])
  const ordinary = claudeAllowedTools({ mcp })
  assert.equal(ordinary[0], 'mcp__anbot')
  assert.ok(ordinary.length > readOnlyTools().length)
  const rt = {
    selfOf: id => (id === 'lead-chat' ? 'lead' : id === 'writer-chat' ? 'writer' : undefined),
    isMain: id => id === 'lead',
    featureEnabledFor: () => false,
  }
  assert.equal(mainCoordinatesOnly({ rt }, 'lead-chat'), true)
  assert.equal(mainCoordinatesOnly({ rt }, 'writer-chat'), false)
  const executing = { ...rt, featureEnabledFor: (botId, id) => botId === 'lead' && id === 'anbot:lead-executes' }
  // With the switch on the process is no longer held to coordination: it is pre-approved for the read-only checkers, like a professional Bot's.
  assert.equal(mainCoordinatesOnly({ rt: executing }, 'lead-chat'), false)
  assert.equal(mainCoordinatesOnly({ rt: executing }, 'writer-chat'), false)
  assert.equal(mainCoordinatesOnly({ rt: { selfOf: () => { throw new Error('down') }, isMain: () => true } }, 'x'), false)
})
