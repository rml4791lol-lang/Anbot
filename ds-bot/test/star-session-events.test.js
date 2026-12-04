import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readSessionEvents } from '../src/host/star-events.js'

test('a session read hands over its header and full raw event log', async () => {
  const events = [{ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }]
  const ctx = { get: name => (name === 'sessionQuery' ? { readSession: async id => ({ session: { id }, events }) } : undefined) }
  const value = await readSessionEvents(ctx, 's-1')
  assert.deepEqual(value, { session: { id: 's-1' }, events })
})

test('a DSH without sessionQuery falls back to the live session log', async () => {
  const events = [{ type: 'step/start', seq: 2, time: 2, data: { turn: 1, step: 1 } }]
  const session = { snapshotEvents: () => events }
  const ctx = { get: name => (name === 'sessions' ? { get: id => (id === 's-2' ? session : undefined) } : undefined) }
  const value = await readSessionEvents(ctx, 's-2')
  assert.deepEqual(value, { session: null, events })
})

test('an unknown session is refused, not read as empty', async () => {
  const ctx = { get: () => undefined }
  await assert.rejects(readSessionEvents(ctx, 's-3'), error => error.code === 'bot/not-found')
})
