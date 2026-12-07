// A professional Bot does the work and never talks with the user; the host holds that
// line, not a prompt (ADR-018). Three guarantees, each by the host's own path: its
// Sessions are offered no tool that asks the user, no work is handed to it as a reply
// meant for the user, and the user's words never reach one of its Sessions.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTicketHost, team, textOf } from './ticket-host.mjs'

const GOAL = 'Draft the release note'
const REFUSAL = /This professional Bot does not talk with people\. Tell Lead instead\./

test('a professional Bot’s Session is offered no ask_user; a Main Bot keeps it', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.ctx.emitAsync('agent/created', { agent: host.agentOf('writer') })
  await host.ctx.emitAsync('agent/created', { agent: host.agentOf('lead') })
  assert.equal(host.registered.get('writer').includes('ask_user'), false)
  assert.equal(host.registered.get('lead').includes('ask_user'), true)
  // The rest of the team's tools are still offered.
  assert.equal(host.registered.get('writer').includes('delegate_work'), true)
  // The guard refuses it should a profile serve it anyway, and only there.
  assert.match(host.guardFor('ask_user', 'writer'), /A professional Bot does not ask the user/)
  assert.equal(host.guardFor('ask_user', 'lead'), undefined)
  assert.equal(host.guardFor('read', 'writer'), undefined)
  // And the tool itself refuses when called all the same.
  await assert.rejects(host.tool('ask_user', { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }, 'writer'), /A professional Bot does not ask the user/)
  assert.equal(host.rt.state.questions.writer, undefined)
})

test('a professional Bot may show a result but not a card the user must answer', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  // A display view is a result: it goes on screen and waits for no one.
  assert.equal(await host.tool('show_view', { title: 'Result', view: { type: 'text', text: '12 tests passed' } }, 'writer'), 'The view is on screen.')
  // A choice, a form or a confirmation waits for the user, so it is refused before a card exists.
  for (const view of [{ type: 'confirm', id: 'go' }, { type: 'options', id: 'pick', options: [{ label: 'A' }] }]) {
    await assert.rejects(host.tool('show_view', { title: 'Answer this', view }, 'writer'), /A professional Bot shows results, not a card the user must answer/)
    assert.equal(host.rt.state.views.writer, undefined)
  }
  // A Main Bot still shows the interactive card.
  assert.match(await host.tool('show_view', { title: 'Proceed?', view: { type: 'confirm', id: 'go' } }, 'lead'), /The view is on screen/)
  assert.equal(host.rt.state.views.lead.view.type, 'confirm')
})

test('work is not handed to a professional Bot as a reply meant for the user', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: GOAL, deliver_to: 'user' }, 'lead')
  assert.match(answer, /Not sent: Writer is a professional Bot and does not talk with the user\. Delegate the work with deliver_to "me"/)
  assert.equal(host.agentOf('writer').calls.length, 0)
  // The older name of the same choice is refused too.
  assert.match(await host.tool('delegate_work', { to: 'Coder', goal: GOAL, reply_to: 'user' }, 'lead'), /is a professional Bot and does not talk with the user/)
  // Work that returns to the caller goes as before.
  assert.match(await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead'), /Delegated/)
  // A Main Bot may still answer the user in its own chat.
  assert.match(await host.tool('delegate_work', { to: 'Anbot', goal: GOAL, deliver_to: 'user' }, 'lead'), /Delegated to Anbot/)
})

test('the user channel refuses a professional Bot’s own chat, an earlier part, a task Session and a group Session', async (t) => {
  const state = team()
  state.bots.writer.segments = [{ sessionId: 'writer-old', endedAt: 4 }]
  const host = await startTicketHost(t, { state })
  // A background task of the professional Bot, running in a Session of its own.
  host.rt.taskOwners.set('writer-task', { botId: 'writer' })
  for (const sessionId of ['writer', 'writer-old', 'writer-task', 'room-writer']) {
    const answer = await host.call('send', { sessionId, text: 'Hello' })
    assert.equal(answer.ok, false, `${sessionId}: ${JSON.stringify(answer)}`)
    assert.equal(answer.error.code, 'bot/refused')
    assert.match(answer.error.message, REFUSAL)
  }
  // By Bot id as well, and nothing reached any of its Sessions.
  assert.match((await host.call('send', { sessionId: 'coder', text: 'Hello' })).error.message, /Tell Lead instead/)
  for (const id of ['writer', 'writer-old', 'writer-task', 'room-writer', 'coder']) assert.equal(host.agentOf(id).calls.length, 0, `${id} was sent something`)
  // A Main Bot's chat and the group's own Session still take the user's message.
  assert.equal((await host.call('send', { sessionId: 'lead', text: 'Hello' })).ok, true)
  assert.equal(host.agentOf('lead').calls.length, 1)
  assert.equal((await host.call('send', { sessionId: 'r1', text: 'Hello all' })).ok, true)
})

test('the refusal points at the Bot’s own lead', async (t) => {
  const state = team()
  // Coder is Anbot's direct Bot: no lead but Anbot.
  state.bots.coder.managers = []
  const host = await startTicketHost(t, { state })
  assert.match((await host.call('send', { sessionId: 'coder', text: 'Hello' })).error.message, /Tell Anbot instead\./)
  assert.match((await host.call('send', { sessionId: 'writer', text: 'Hello' })).error.message, /Tell Lead instead\./)
})

test('a follow-up to a professional Bot’s background task is refused', async (t) => {
  const state = team()
  state.bots.writer.tasks = [{ id: 'task-1', title: 'Draft', status: 'completed', sessionId: 'writer-task', startedAt: 1, endedAt: 2 }]
  state.bots.lead.tasks = [{ id: 'task-2', title: 'Plan', status: 'completed', sessionId: 'lead-task', startedAt: 1, endedAt: 2 }]
  const host = await startTicketHost(t, { state })
  // Both tasks are live again (a task seeded as running is interrupted at load).
  host.rt.state.bots.writer.tasks[0].status = 'running'
  host.rt.state.bots.lead.tasks[0].status = 'running'
  const answer = await host.call('bot-task-send', { botId: 'writer', taskId: 'task-1', text: 'Please change it' })
  assert.equal(answer.ok, false)
  assert.equal(answer.error.code, 'bot/refused')
  assert.match(answer.error.message, REFUSAL)
  assert.equal(host.agentOf('writer-task').calls.length, 0)
  // A Main Bot's task still takes the user's follow-up.
  const followUp = await host.call('bot-task-send', { botId: 'lead', taskId: 'task-2', text: 'Please change it' })
  assert.equal(followUp.ok, true, JSON.stringify(followUp))
  assert.equal(host.agentOf('lead-task').calls.length, 1)
})

test('answering a stale card in a professional Bot’s Session is refused, and the card stays', async (t) => {
  const state = team()
  state.questions = { writer: { id: 'q1', question: 'Which?', options: [{ label: 'A' }], askedAt: 1 } }
  state.views = { writer: { id: 'v1', title: 'Pick', view: { type: 'confirm', id: 'go' }, askedAt: 1 } }
  const host = await startTicketHost(t, { state })
  const question = await host.call('answer-question', { sessionId: 'writer', questionId: 'q1', answer: { selected: ['A'] } })
  assert.equal(question.ok, false)
  assert.match(question.error.message, REFUSAL)
  assert.equal(host.rt.state.questions.q1 === undefined && host.rt.state.questions.writer !== undefined, true, 'the question card was claimed')
  const view = await host.call('view-reply', { sessionId: 'writer', viewId: 'v1', action: 'go', values: {} })
  assert.equal(view.ok, false)
  assert.match(view.error.message, REFUSAL)
  assert.ok(host.rt.state.views.writer !== undefined, 'the view card was claimed')
  assert.equal(host.agentOf('writer').calls.length, 0)
})

test('in a group, the user’s message calls Main Bots only: a professional member it names is not called', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const handle = host.round('r1', '@Writer please draft this')
  t.after(() => handle.stop())
  await host.waitFor(() => host.agentOf('room-lead').calls.length >= 1)
  // The group's admin, a Main Bot, reads the mention and hands the work on itself.
  assert.equal(host.agentOf('room-writer').calls.length, 0, 'the professional Bot was called')
  assert.equal(host.agentOf('room-coder').calls.length, 0)
  assert.match(textOf(host.agentOf('room-lead').calls[0][1].content), /@Writer/)
})

test('in a group where every member answers in turn, a plain message from the user queues the Main Bots alone', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  host.rt.state.rooms.r1.mode = 'everyone'
  const handle = host.round('r1', 'Good morning')
  t.after(() => handle.stop())
  await host.waitFor(() => [...host.rt.roomProgress.values()].some(entry => entry.roomId === 'r1' && entry.slots.length >= 2))
  const round = [...host.rt.roomProgress.values()].find(entry => entry.roomId === 'r1')
  assert.deepEqual([...round.slots].map(slot => slot.id).sort(), ['anbot', 'lead'])
  assert.equal(host.agentOf('room-writer').calls.length, 0)
  assert.equal(host.agentOf('room-coder').calls.length, 0)
})

test('a group whose admin is a professional Bot: the user’s message goes to the Main Bot members', async (t) => {
  const state = team()
  state.rooms.r1.admin = 'writer'
  const host = await startTicketHost(t, { state })
  const handle = host.round('r1', 'Hello everyone')
  t.after(() => handle.stop())
  await host.waitFor(() => [...host.rt.roomProgress.values()].some(entry => entry.roomId === 'r1' && entry.slots.length >= 1))
  const round = [...host.rt.roomProgress.values()].find(entry => entry.roomId === 'r1')
  assert.equal([...round.slots].some(slot => slot.id === 'writer'), false)
  assert.equal(host.agentOf('room-writer').calls.length, 0)
})

test('the user may write in a group whose admin is a professional Bot, but not into the Bot’s own chat', async (t) => {
  const state = team()
  state.rooms.r1.admin = 'writer'
  // The group's own Session is the admin's, as it is in a real team; an older part
  // of it is still the group's chat.
  state.rooms.r1.sessionId = 'room-writer'
  state.rooms.r1.parts = [{ sessionId: 'room-writer-old', startedAt: 4, endedAt: 5 }]
  const host = await startTicketHost(t, { state })
  // The group's own chat is the group's: its round routes to the Main Bots, so the
  // user's line is taken even when the Session that carries it is the admin's.
  assert.equal((await host.call('send', { sessionId: 'r1', text: 'Hello everyone' })).ok, true)
  assert.equal(host.agentOf('room-writer').calls.length, 1)
  // Its current Session and an older part are the same group chat.
  assert.equal((await host.call('send', { sessionId: 'room-writer', text: 'Hello again' })).ok, true)
  assert.equal((await host.call('send', { sessionId: 'room-writer-old', text: 'Hello once more' })).ok, true)
  assert.equal(host.agentOf('room-writer').calls.length, 3)
  // The professional Bot's own chat, outside the group, still refuses.
  const own = await host.call('send', { sessionId: 'writer', text: 'Hello' })
  assert.equal(own.ok, false)
  assert.match(own.error.message, REFUSAL)
  assert.equal(host.agentOf('room-writer').calls.length, 3)
})
