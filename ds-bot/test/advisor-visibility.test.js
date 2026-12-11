import assert from 'node:assert/strict'
import { test } from 'node:test'
import { opinionInChat } from '../src/features/advisor/client/advisor-visibility.js'

const bot = delivery => ({ advisor: { delivery } })

test('notes that reached the Bot stay out of the user chat', () => {
  assert.equal(opinionInChat({ delivered: true, delivery: 'send' }, bot('send')), false)
  assert.equal(opinionInChat({ delivered: true, delivery: 'show' }, bot('show')), false)
})

test('a failed hand-off, a show, and a block stay in the chat', () => {
  assert.equal(opinionInChat({ delivered: false, delivery: 'send' }, bot('send')), true)
  assert.equal(opinionInChat({ delivery: 'show' }, bot('show')), true)
  assert.equal(opinionInChat({ delivery: 'block' }, bot('block')), true)
  assert.equal(opinionInChat({ delivery: 'show' }, bot('send')), true)
})

test('an older look with no flag follows the Bot’s current delivery', () => {
  assert.equal(opinionInChat({ id: 'old' }, bot('send')), false)
  assert.equal(opinionInChat({ id: 'old' }, bot('show')), true)
  assert.equal(opinionInChat({ id: 'old' }, undefined), true)
  assert.equal(opinionInChat(null, bot('send')), false)
})
