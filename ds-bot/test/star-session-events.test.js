import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeEvents, traceOf } from '../src/shared/star-trace.js'
import { STAR_EVENTS_PAGE, readSessionEvents } from '../src/features/star-map/host/star-events.js'

const runtime = ({ events = [], query = true, selfOf = () => undefined, botOf = () => undefined, roomOf = () => undefined, agentOf = () => undefined, pastOwners = new Map() } = {}) => ({
  ctx: {
    get: name => (name === 'sessionQuery' && query
      ? { readSession: async id => ({ session: { id }, events }) }
      : name === 'sessions'
        ? { get: () => ({ snapshotEvents: () => events }) }
        : undefined),
  },
  selfOf,
  botOf,
  roomOf,
  agentOf,
  pastOwners,
})

test('a Bot session hands over its header and the first page of its log', async () => {
  const events = [{ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }]
  const rt = runtime({ events, selfOf: () => 'b1', botOf: id => (id === 'b1' ? { id } : undefined) })
  const value = await readSessionEvents(rt, 's-1')
  assert.deepEqual(value, { session: { id: 's-1' }, events, hasMore: false, cursor: null })
})

test('a group session and an adopted DSH Agent Session are allowed', async () => {
  const events = [{ type: 'step/start', seq: 2, time: 2, data: { turn: 1, step: 1 } }]
  const group = runtime({ events, roomOf: id => (id === 'g-1' ? { id } : undefined) })
  assert.equal((await readSessionEvents(group, 'g-1')).events.length, 1)
  const agent = runtime({ events, agentOf: id => (id === 'a-1' ? { id } : undefined) })
  assert.equal((await readSessionEvents(agent, 'a-1')).events.length, 1)
})

test('an earlier group part is resolved through its room, like the other read routes', async () => {
  const events = []
  const past = new Map([['old-group', { roomId: 'r-1' }]])
  const rt = runtime({ events, pastOwners: past, roomOf: id => (id === 'r-1' ? { id } : undefined) })
  assert.equal((await readSessionEvents(rt, 'old-group')).events.length, 0)
})

test('a foreign id and a stranger\'s Bot session are not found', async () => {
  const rt = runtime()
  await assert.rejects(readSessionEvents(rt, 'foreign'), error => error.code === 'bot/not-found')
  const stranger = runtime({ selfOf: () => 'someone-else', botOf: () => undefined })
  await assert.rejects(readSessionEvents(stranger, 'stranger-bot-session'), error => error.code === 'bot/not-found')
})

test('a DSH without sessionQuery falls back to the live session log', async () => {
  const events = [{ type: 'step/start', seq: 2, time: 2, data: { turn: 1, step: 1 } }]
  const rt = runtime({ events, query: false, selfOf: () => 'b2', botOf: id => (id === 'b2' ? { id } : undefined) })
  const value = await readSessionEvents(rt, 's-2')
  assert.deepEqual(value, { session: null, events, hasMore: false, cursor: null })
})

test('one snapshot serves every page of a read', async () => {
  const events = []
  for (let n = 1; n <= 1100; n += 1) {
    events.push({ type: 'turn/start', seq: events.length, time: n, data: { turn: n } })
    events.push({ type: 'step/start', seq: events.length, time: n, data: { turn: n, step: 1 } })
  }
  let reads = 0
  const rt = {
    ctx: { get: name => (name === 'sessionQuery' ? { readSession: async () => { reads += 1; return { session: null, events } } } : undefined) },
    selfOf: () => 'b1',
    botOf: id => (id === 'b1' ? { id } : undefined),
    roomOf: () => undefined,
    agentOf: () => undefined,
    pastOwners: new Map(),
  }
  const first = await readSessionEvents(rt, 's-cache', 0)
  assert.equal(first.hasMore, true)
  const second = await readSessionEvents(rt, 's-cache', first.cursor)
  assert.equal(second.events.length, events.length - STAR_EVENTS_PAGE)
  assert.equal(second.hasMore, false)
  assert.equal(reads, 1)
})

test('a log longer than the bound is paged and stays in order', async () => {
  const events = []
  for (let n = 1; n <= 1100; n += 1) {
    events.push({ type: 'turn/start', seq: events.length, time: n, data: { turn: n } })
    events.push({ type: 'step/start', seq: events.length, time: n, data: { turn: n, step: 1 } })
  }
  const rt = runtime({ events, selfOf: () => 'b1', botOf: id => (id === 'b1' ? { id } : undefined) })
  const first = await readSessionEvents(rt, 's-1', 0)
  assert.equal(first.events.length, STAR_EVENTS_PAGE)
  assert.equal(first.hasMore, true)
  assert.equal(first.cursor, STAR_EVENTS_PAGE)
  const second = await readSessionEvents(rt, 's-1', first.cursor)
  assert.equal(second.events.length, events.length - STAR_EVENTS_PAGE)
  assert.equal(second.hasMore, false)
  assert.equal(second.cursor, null)
  const trace = traceOf(mergeEvents(first.events, second.events))
  assert.equal(trace.turns.length, 1100)
  assert.equal(trace.turns[0].n, 1)
  assert.equal(trace.turns.at(-1).n, 1100)
})
