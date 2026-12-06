import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FIRST_PASS_MIN, earnedTagsOf, formOf, lineageOf, originOf } from '../src/host/dex-detail.js'
import { ENGINES, engineOf } from '../src/host/local-agents/engines.js'

const row = (firstPass, extra = {}) => ({
  fitItems: firstPass === undefined ? [] : [{ key: 'firstPass', ok: firstPass }],
  ...extra,
})
const run = () => row(undefined)

test('origin is native for a Bot on a local agent route and custom for every other Bot', () => {
  assert.equal(originOf(true), 'native')
  assert.equal(originOf(false), 'custom')
})

test('an earned tag needs a run of first-pass units; nothing shorter earns one', () => {
  assert.equal(FIRST_PASS_MIN, 3)
  assert.deepEqual(earnedTagsOf([]), [])
  assert.deepEqual(earnedTagsOf([row(true), row(true)]), [])
  assert.deepEqual(earnedTagsOf([row(true), row(true), row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  assert.deepEqual(earnedTagsOf(Array.from({ length: 12 }, () => row(true))), [{ kind: 'earned', text: 'First pass ×{count}', count: 12 }])
})

test('a reworked unit ends the run, and rows without a first-pass item do not', () => {
  // Three clean, then one reworked, then two clean: the run is the last two.
  assert.deepEqual(earnedTagsOf([row(true), row(true), row(true), row(false), row(true), row(true)]), [])
  // A workflow run and a hand-off without a check have no first-pass item; they are not a break.
  assert.deepEqual(earnedTagsOf([row(true), run(), row(true), run(), row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  // A rework further back is already behind the run.
  assert.deepEqual(earnedTagsOf([row(false), row(true), row(true), row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  assert.deepEqual(earnedTagsOf([row(false), row(false), row(false)]), [])
})

test('a malformed evidence row is skipped, not counted and not a break', () => {
  assert.deepEqual(earnedTagsOf([row(true), null, row(true), { fitItems: 'x' }, row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  assert.deepEqual(earnedTagsOf([row(true), { fitItems: [{ key: 'firstPass' }] }, row(true)]), [])
})

test('a Bot with no evolution on record is in its first form, named after itself', () => {
  const bot = { id: 'pro', name: 'Painter', createdAt: Date.UTC(2026, 11, 6, 8, 30) }
  assert.deepEqual(lineageOf(bot), [{ id: 'base:pro', kind: 'base', name: 'Painter', at: '2026-12-06T08:30:00.000Z' }])
  assert.deepEqual(formOf(bot), { id: 'base:pro', kind: 'base', name: 'Painter' })
})

test('a Bot record without a creation time still has a first form, with no date on it', () => {
  for (const createdAt of [undefined, null, 'last week', NaN]) {
    const bot = { id: 'old', name: 'Old', createdAt }
    assert.deepEqual(lineageOf(bot), [{ id: 'base:old', kind: 'base', name: 'Old' }])
    assert.deepEqual(formOf(bot), { id: 'base:old', kind: 'base', name: 'Old' })
  }
})

test('every persona an engine declares is an approved live persona of the cast', () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/personas/manifest.json', import.meta.url), 'utf8'))
  const live = new Map(manifest.personas.filter(persona => persona.kind === 'live' && persona.status === 'approved').map(persona => [persona.id, persona]))
  const declared = Object.values(ENGINES).filter(engine => engine.persona !== undefined).map(engine => [engine.id, engine.persona])
  // The owner's decision names Claude Code and Codex (#79).
  assert.deepEqual(declared.filter(([id]) => ['claude-code', 'codex-cli'].includes(id)), [['claude-code', 'claude'], ['codex-cli', 'gpt']])
  for (const [id, persona] of declared) {
    assert.ok(live.has(persona), `${id} declares ${persona}, which is not an approved live persona`)
    assert.ok(!id.startsWith('acp-'), 'a custom agent declares no persona')
  }
  // An engine that declares none stays without one, and an override cannot add one.
  assert.equal(ENGINES['local-devin-cli'].persona, undefined)
  assert.equal(engineOf('local-claude-code', [], { 'local-claude-code': { persona: 'glm' } }).persona, 'claude')
  assert.equal(engineOf('local-devin-cli', [], { 'local-devin-cli': { persona: 'glm' } }).persona, undefined)
})
