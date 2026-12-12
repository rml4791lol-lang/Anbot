import test from 'node:test'
import assert from 'node:assert/strict'
import { opensReply, stepActivity } from '../src/features/reply-view/client/turn-reasoning.js'

const step = (n, blocks, status = 'settled') => ({ turn: 1, step: n, status, blocks })
const think = text => ({ kind: 'reasoning', text })
const tool = { kind: 'tool-call' }

test('a reply opens on the first step that says something the reader sees', () => {
  const opener = steps => steps.findIndex(current => opensReply(steps, current))
  // A word before the tools opens the reply.
  assert.equal(opener([step(1, [{ kind: 'text', text: 'Looking' }, tool]), step(2, [think('B'), tool]), step(3, [think('C'), { kind: 'text', text: 'Done' }])]), 0)
  // Reasoning alone opens nothing: the step that answers does.
  assert.equal(opener([step(1, [think('B'), tool]), step(2, [tool]), step(3, [{ kind: 'text', text: 'Done' }])]), 2)
  // Tools alone open nothing.
  assert.equal(opener([step(1, [tool]), step(2, [tool]), step(3, [{ kind: 'text', text: 'Done' }])]), 2)
  assert.equal(opener([step(1, [tool])]), -1)
})

// #009: a step whose whole text is a silent marker says nothing to the reader, so it
// does not open the reply: the step that answers opens it.
test('a step whose text is only a silent marker does not open the reply', () => {
  const opener = steps => steps.findIndex(current => opensReply(steps, current))
  assert.equal(opener([step(1, [{ kind: 'text', text: '[PASS]' }]), step(2, [{ kind: 'text', text: 'Done' }])]), 1)
  assert.equal(opener([step(1, [{ kind: 'text', text: '（静默。）' }])]), -1)
  // A word beside the marker is a reply of its own.
  assert.equal(opener([step(1, [{ kind: 'text', text: '[PASS] and one more thing' }])]), 0)
})

test('a local agent’s own tool calls ride the reasoning as activity lines', () => {
  assert.deepEqual(stepActivity(step(1, [think('▸ running the tests')])), ['running the tests'])
  assert.deepEqual(stepActivity(step(1, [think('a thought')])), [])
  assert.deepEqual(stepActivity(step(1, [think('a thought\n▸ reading the file')])), ['reading the file'])
})
