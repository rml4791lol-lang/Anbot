import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leadLineOf } from '../src/client/lead-line.js'

const stages = (...states) => states.map(state => ({ state }))
const route = (...states) => ({ stages: stages(...states) })

test('a lead line names the paths and what waits in them', () => {
  assert.equal(leadLineOf({ routes: [], summary: { routes: 0, working: 0, stuck: 0 } }), '')
  assert.equal(leadLineOf({ routes: [route('working'), route('done')], summary: { routes: 2, working: 1, stuck: 0 } }), '2 routes · 1 working')
  assert.equal(leadLineOf({ routes: [route('stuck'), route('working')], summary: { routes: 2, working: 1, stuck: 1 } }), '2 routes · 1 blocked')
  assert.equal(leadLineOf({ routes: [route('done'), route('pending', 'pending')], summary: { routes: 2, working: 0, stuck: 0 } }), '2 routes · 1/3 done')
})

test('a response without a summary counts its own stages', () => {
  assert.equal(leadLineOf([route('done'), route('pending')]), '2 routes · 1/2 done')
  assert.equal(leadLineOf([route('stuck')]), '1 routes · 1 blocked')
})
