import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CAPABILITIES, capabilityFor, capabilityFromPreset, presetForCapability } from '../src/features/team/host/capability.js'

test('a capability maps to its one shared Agent preset', () => {
  assert.deepEqual(CAPABILITIES, ['lead', 'bot', 'lite'])
  assert.equal(presetForCapability('lead'), 'anbot-lead')
  assert.equal(presetForCapability('bot'), 'anbot-bot')
  assert.equal(presetForCapability('lite'), 'anbot-lite')
  assert.equal(presetForCapability('admin'), undefined)
  assert.equal(presetForCapability(undefined), undefined)
})

test('only the three shared presets name a capability', () => {
  for (const capability of CAPABILITIES) assert.equal(capabilityFromPreset(`anbot-${capability}`), capability)
  for (const value of ['standard', 'anbot-preset-1234', 'minimal', '', undefined, null]) assert.equal(capabilityFromPreset(value), undefined)
})

test('a Main Bot leads, a professional Bot defaults to the professional boundary', () => {
  assert.equal(capabilityFor({ main: true }), 'lead')
  assert.equal(capabilityFor({ main: true, requested: 'lite' }), 'lead')
  assert.equal(capabilityFor({ requested: 'lite' }), 'lite')
  assert.equal(capabilityFor({ requested: 'bot' }), 'bot')
  // A professional Bot cannot take the lead boundary, even when asked for it.
  assert.equal(capabilityFor({ requested: 'lead' }), 'bot')
  assert.equal(capabilityFor({}), 'bot')
})

test('an old Bot keeps the boundary of the preset it was cloned from', () => {
  // DSH's minimal preset is the read-only one, so an old Bot on it was a lite Bot.
  assert.equal(capabilityFor({ base: 'minimal' }), 'lite')
  assert.equal(capabilityFor({ base: 'standard' }), 'bot')
  assert.equal(capabilityFor({ base: 'ptc' }), 'bot')
  // A Bot saved by this build already names the shared preset; lite survives a reload.
  assert.equal(capabilityFor({ agentPreset: 'anbot-lite' }), 'lite')
  assert.equal(capabilityFor({ agentPreset: 'anbot-bot' }), 'bot')
  assert.equal(capabilityFromPreset('anbot-preset-1234'), undefined)
})
