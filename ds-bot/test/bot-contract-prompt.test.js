import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contractPrompt, normalizeSpec } from '../src/features/bot-spec/host/bot-contract.js'
import { install as installPrompt } from '../src/host/prompt.js'
import { fakeContext } from './fake-ctx.js'

// The prompt section alone: one Bot with a contract, one without, and the Sessions it
// speaks from.
function prompt(spec) {
  const ctx = fakeContext()
  const bot = { name: 'Backend', role: 'Backend', instructions: 'Ship the API.', ...(spec === undefined ? {} : { spec }) }
  const rt = {
    ctx,
    roomOf: () => undefined,
    isMain: () => false,
    botOf: id => (id === 'bot' ? bot : undefined),
    selfOf: () => 'bot',
    chatOf: () => 'direct',
  }
  installPrompt(rt)
  return { bot, text: id => ctx.sections.get('bot-identity').text({ agent: { id } }) }
}

const CONTRACT = normalizeSpec({
  domain: 'Code migrations',
  notResponsible: ['Frontend work'],
  inputs: ['The failing logs'],
  deliverables: 'A focused diff and the test results.',
  dod: ['The focused tests pass'],
  escalation: 'A production key is needed.',
  stopRules: ['The same command fails twice'],
})

test('a contract reaches the prompt with its done and delivery sections', () => {
  const read = prompt(CONTRACT).text('direct')
  assert.match(read, /## Your job contract/)
  assert.match(read, /Your job covers: Code migrations/)
  assert.match(read, /Done means:\n- The focused tests pass/)
  assert.match(read, /You hand back: A focused diff and the test results\./)
  assert.match(read, /Outside your job:\n- Frontend work/)
  assert.match(read, /Stop when:\n- The same command fails twice/)
  // `inputs` and `escalation` are stored but wait for their own decision (#9).
  assert.doesNotMatch(read, /The failing logs/)
  assert.doesNotMatch(read, /A production key is needed/)
  // The eight global sections are not repeated in the identity section.
  assert.doesNotMatch(read, /### 1\. Identity and scope/)
})

test('a Bot without a contract reads exactly as it did before contracts existed', () => {
  const { text } = prompt(undefined)
  const before = [
    '# Your identity',
    "You are Backend, a Bot on the user's team in Anbot. Your role: Backend.",
    '\nShip the API.',
  ].join('\n')
  assert.equal(text('direct'), before)
  assert.doesNotMatch(text('direct'), /job contract/i)
  assert.equal(contractPrompt(undefined), '')
  assert.equal(contractPrompt({}), '')
})

test('a contract is the same in every conversation of the Bot', () => {
  const { text } = prompt(CONTRACT)
  assert.match(text('direct'), /Code migrations/)
  assert.match(text('group-member'), /Code migrations/)
  assert.match(text('task-part'), /Code migrations/)
})
