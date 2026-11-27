import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install, parseSuggestions } from '../src/host/suggestions.js'

function bench({ reply = 'Run the tests first\nWhy did the filter not apply?\n- 3. Go ahead', calls = [] } = {}) {
  const ctx = {
    llm: {
      listProviders: () => [{ id: 'deepseek' }],
      listModels: async () => [{ id: 'v4-flash' }],
      resolveModelInfo: async () => ({}),
      async* stream(options) {
        calls.push(options)
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    on: () => () => {},
    effect: () => () => {},
  }
  const state = { bots: { b1: { id: 'b1', model: 'deepseek/v4-flash', appliedModel: 'deepseek/v4-flash' } } }
  const rt = {
    ctx, state, warn: () => {},
    botOf: id => state.bots[id],
    selfOf: id => id,
    isLocalAgentRef: () => false,
    desiredModel: async bot => bot.model,
    defaultModel: async () => 'deepseek/v4-flash',
    tagUsage: messages => messages,
  }
  install(rt)
  return { rt, calls }
}

const messages = [
  { role: 'user', content: [{ type: 'text', text: 'the filter does nothing' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'It looks at the wrong field. Shall I fix it?' }] },
]

test('suggestions come back as clean short lines and keep the model out of the chat', async () => {
  const { rt, calls } = bench()
  const lines = await rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages })
  assert.deepEqual(lines, ['Run the tests first', 'Why did the filter not apply?', 'Go ahead'])
  assert.equal(calls.length, 1)
  // The question is tagged apart from the Bot's own turns, and the conversation
  // reaches it as a transcript with the roles named.
  assert.equal(calls[0].messages[0].role, 'system')
  assert.match(calls[0].messages[1].content[0].text, /^User: the filter does nothing\nBot: It looks at the wrong field/)
})

test('the answer for a turn is kept, so a second look costs nothing', async () => {
  const { rt, calls } = bench()
  await rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages })
  await rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages })
  assert.equal(calls.length, 1)
  // A new turn is a new question.
  await rt.suggestionsFor({ sessionId: 'b1', turn: 4, messages })
  assert.equal(calls.length, 2)
})

test('two windows asking at once join the same question', async () => {
  const { rt, calls } = bench()
  const [a, b] = await Promise.all([
    rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages }),
    rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages }),
  ])
  assert.deepEqual(a, b)
  assert.equal(calls.length, 1)
})

test('a failure is no suggestion, and is not kept', async () => {
  const { rt, calls } = bench()
  rt.assembleLlm = async () => { throw new Error('route down') }
  assert.deepEqual(await rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages }), [])
  rt.assembleLlm = undefined
  assert.equal((await rt.suggestionsFor({ sessionId: 'b1', turn: 3, messages })).length, 3)
  assert.equal(calls.length, 1)
})

test('parsing drops numbering, quotes, blanks and repeats', () => {
  assert.deepEqual(parseSuggestions('\n1. Run it\n"Run it"\n\n2) Ship it\n- Run it\n'), ['Run it', 'Ship it'])
  assert.deepEqual(parseSuggestions(''), [])
  assert.deepEqual(parseSuggestions('x'.repeat(300)), [], 'an overlong line is not a suggestion')
})
