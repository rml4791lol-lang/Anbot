import assert from 'node:assert/strict'
import test from 'node:test'
import { indexRoster, withGrades } from '../src/features/reply-view/client/sources.js'

const bot = (id, extra = {}) => ({
  id, name: id, sessionId: `session-${id}`, parts: [`part-${id}`],
  lastAt: 1234, preview: `${id} said something`, ...extra,
})
const roster = () => indexRoster({
  revision: 7,
  bots: [bot('chief', { grade: 'E' }), bot('writer', { grade: 'F' })],
  rooms: [{ id: 'room', name: 'Room', sessionId: 'session-room', ownParts: ['part-room'] }],
  agents: [{ id: 'agent', sessions: ['session-agent'] }],
  sections: [{ id: 'section' }],
})
const row = (merged, id) => merged.bots.find(item => item.id === id)
const apply = (grades) => {
  const base = roster()
  const patch = withGrades(base, grades)
  assert.ok(patch)
  return { base, patch, merged: { ...base, ...patch } }
}

test('a live grade letter updates the Bot row and every byId alias', () => {
  const { merged } = apply({ chief: 'D', writer: 'E' })
  assert.equal(row(merged, 'chief').grade, 'D')
  assert.equal(row(merged, 'writer').grade, 'E')
  assert.equal(row(merged, 'chief').lastAt, 1234)
  assert.equal(row(merged, 'chief').preview, 'chief said something')
  assert.equal(merged.byId.chief.grade, 'D')
  assert.equal(merged.byId['session-chief'].grade, 'D')
  assert.equal(merged.byId['part-chief'].grade, 'D')
  assert.equal(merged.byId.writer.grade, 'E')
  // The other slices and rows are not touched.
  assert.deepEqual(merged.rooms, roster().rooms)
  assert.deepEqual(merged.agents, roster().agents)
  assert.deepEqual(merged.sections, roster().sections)
  assert.equal(merged.revision, 7)
})

test('a missing live letter removes the grade and its ring', () => {
  const { merged } = apply({})
  assert.equal('grade' in row(merged, 'chief'), false)
  assert.equal('grade' in row(merged, 'writer'), false)
  assert.equal('grade' in merged.byId.chief, false)
  assert.equal(merged.byId['part-chief'].grade, undefined)
})

test('the same letters change nothing', () => {
  const base = roster()
  assert.equal(withGrades(base, { chief: 'E', writer: 'F' }), null)
  assert.equal(withGrades(base, {}).bots.length, 2)
})
