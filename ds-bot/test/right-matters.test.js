import test from 'node:test'
import assert from 'node:assert/strict'
import { isChiefSession } from '../src/features/my-matters/client/right-matters.js'

test('the right panel shows 我的事项 only for the Anbot main Bot session (t212)', () => {
  const roster = { mainBotId: 'chief', mainBotIds: ['chief', 'lead'], byId: { chief: { id: 'chief', sessionId: 'session-chief' }, lead: { id: 'lead', sessionId: 'session-lead' } } }
  assert.equal(isChiefSession(roster, 'session-chief'), true)
  assert.equal(isChiefSession(roster, 'chief'), true)
  assert.equal(isChiefSession(roster, 'session-lead'), false)
  assert.equal(isChiefSession(roster, 'lead'), false)
  assert.equal(isChiefSession(roster, ''), false)
  assert.equal(isChiefSession(null, 'chief'), false)
})
