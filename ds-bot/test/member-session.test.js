import assert from 'node:assert/strict'
import { test } from 'node:test'
import { memberBotsOf } from '../src/shared/chat-of-session.js'
import { EMPTY_ROSTER, indexRoster } from '../src/features/reply-view/client.sources.js'

// A group member's Session has carried its Bot in its own log since bot-identity (25bee9d).
// The Sessions made before that are known only from the room's list of them, which is
// what the host sends with each room.

test('a room names the Bot of each member Session it holds', () => {
  const sessions = { a: 'member-a', b: 'member-b' }
  const segments = { a: [{ sessionId: 'member-a-old' }, { sessionId: 'member-a-2' }] }
  assert.deepEqual(memberBotsOf(sessions, segments), { 'member-a': 'a', 'member-b': 'b', 'member-a-old': 'a', 'member-a-2': 'a' })
  assert.deepEqual(memberBotsOf(undefined, undefined), {})
})

test('the roster index finds a member Session\'s Bot while that Bot is in the roster', () => {
  const bot = { id: 'a', name: 'Chief', sessionId: 'a' }
  const rooms = [{ id: 'g', members: ['a', 'left'], sessionBots: { 'member-a': 'a', 'member-left': 'left' } }]
  const roster = indexRoster({ bots: [bot], rooms })
  assert.equal(roster.memberBotOf['member-a'], 'a')
  assert.equal(roster.memberBotOf['member-left'], undefined, 'a Bot that left the roster names no Session')
  assert.equal(roster.byId['member-a'], undefined, 'the member Session is not read as the Bot\'s own chat')
  assert.deepEqual(EMPTY_ROSTER.memberBotOf, {})
  // A grade refresh re-indexes the same rooms, so the list stays.
  assert.equal(indexRoster({ ...roster, bots: [bot] }).memberBotOf['member-a'], 'a')
})
