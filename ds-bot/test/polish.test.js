import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install } from '../src/host/polish.js'

// A host stand-in with one model, a Bot on it, and a stream that answers with
// `reply` and records what it was asked.
function bench({ reply = 'the rewritten draft', finishKind = 'stop', bots = { b1: { id: 'b1', model: 'deepseek/v4-flash', appliedModel: 'deepseek/v4-flash' } } } = {}) {
  const asked = []
  const ctx = {
    llm: {
      listProviders: () => [{ id: 'deepseek' }],
      listModels: async () => [{ id: 'v4-flash' }, { id: 'v4-pro' }],
      resolveModelInfo: async () => ({}),
      async* stream(options) {
        asked.push(options)
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: finishKind } }
      },
    },
    on: () => () => {},
    effect: () => () => {},
  }
  const state = { bots }
  const rt = {
    ctx, state, warn: () => {}, save: async () => {},
    botOf: id => state.bots[id],
    selfOf: id => id,
    isLocalAgentRef: () => false,
    desiredModel: async bot => bot.model,
    defaultModel: async () => 'deepseek/v4-flash',
    tagUsage: messages => messages,
  }
  install(rt)
  return { rt, asked }
}

test('polish asks one hidden question about the draft and returns the rewrite', async () => {
  const { rt, asked } = bench()
  assert.equal(await rt.polish({ sessionId: 'b1', text: '  fix the scrollbar  ' }), 'the rewritten draft')
  assert.equal(asked.length, 1)
  const [call] = asked
  assert.equal(`${call.provider}/${call.model}`, 'deepseek/v4-flash')
  assert.match(call.messages[0].content[0].text, /<draft>\nfix the scrollbar\n<\/draft>/, 'the draft is trimmed and framed as data')
  assert.ok(call.system.length > 0, 'the instruction rides as a system prompt, not into the draft')
  assert.equal(call.maxTokens > 0, true)
})

test('polish refuses an empty draft and an overlong one before it spends a call', async () => {
  const { rt, asked } = bench()
  await assert.rejects(rt.polish({ sessionId: 'b1', text: '   ' }), /Write something to polish first/)
  await assert.rejects(rt.polish({ sessionId: 'b1', text: 'x'.repeat(9000) }), /at most/)
  assert.equal(asked.length, 0)
})

test('a rewrite that came back empty or cut off is a failure, not a replacement', async () => {
  const empty = bench({ reply: '' })
  await assert.rejects(empty.rt.polish({ sessionId: 'b1', text: 'a draft' }), /returned nothing/)
  const cut = bench({ finishKind: 'max-tokens' })
  await assert.rejects(cut.rt.polish({ sessionId: 'b1', text: 'a draft' }), /too long to finish/)
})

test('a Bot on a local agent polishes with the team default, never through its CLI', async () => {
  const { rt, asked } = bench({ bots: { b1: { id: 'b1', model: 'local-codex-cli/default', appliedModel: 'local-codex-cli/default' } } })
  rt.isLocalAgentRef = ref => String(ref).startsWith('local-')
  rt.desiredModel = async bot => bot.model
  rt.defaultModel = async () => 'deepseek/v4-flash'
  await rt.polish({ sessionId: 'b1', text: 'a draft' })
  assert.equal(`${asked[0].provider}/${asked[0].model}`, 'deepseek/v4-flash')
})
