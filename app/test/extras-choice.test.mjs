// The first start's extras card: what it offers, what it starts with, and the file
// it hands to the plugin. A machine without Codex or Claude Code is the point of
// most of this: nothing here may require one.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { EXTRAS_FILE, EXTRAS_OFFER, defaultChosen, normalizeChosen, saveExtras } from '../src/extras-choice.mjs'

test('the card offers only what installs without an agent CLI, and the CLI ones start off', () => {
  // Two that need nothing from the machine are on; the two CLIs are offered and off.
  assert.deepEqual(defaultChosen(), ['library-docs', 'context7'])
  for (const extra of EXTRAS_OFFER) {
    assert.equal(typeof extra.id, 'string')
    assert.equal(typeof extra.title, 'string')
    assert.equal(typeof extra.about, 'string')
    assert.equal(typeof extra.on, 'boolean')
    if (extra.cli === undefined) assert.equal(extra.on, true, `${extra.id} needs no CLI, so it starts on`)
    else assert.equal(extra.on, false, `${extra.id} is a CLI, so it starts off`)
  }
})

test('an id the card does not offer is dropped, a repeat is kept once, and the order is the card\'s', () => {
  assert.deepEqual(normalizeChosen(['codex-cli', 'not-an-extra', 'library-docs', 'codex-cli']), ['codex-cli', 'library-docs'])
  assert.deepEqual(normalizeChosen([]), [])
  assert.deepEqual(normalizeChosen(undefined), [])
  assert.deepEqual(normalizeChosen('library-docs'), [])
})

test('the answer is written where the plugin reads it, and only what the card offers', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-extras-choice-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  saveExtras(dir, ['library-docs', 'made-up'])
  const written = JSON.parse(readFileSync(join(dir, EXTRAS_FILE), 'utf8'))
  assert.deepEqual(written.chosen, ['library-docs'])
  assert.equal(typeof written.at, 'number')
  // A later answer replaces the earlier one rather than adding to it.
  saveExtras(dir, [])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, EXTRAS_FILE), 'utf8')).chosen, [])
})

test('ticking nothing writes an empty answer, not no answer', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-extras-choice-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  saveExtras(dir, [])
  // An empty answer means "install none of them", which the plugin must not read as
  // "no answer, so use the defaults".
  assert.deepEqual(JSON.parse(readFileSync(join(dir, EXTRAS_FILE), 'utf8')).chosen, [])
})

test('the file is written whole: a reader never sees half of it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-extras-choice-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, EXTRAS_FILE)
  writeFileSync(file, JSON.stringify({ chosen: ['library-docs'] }))
  saveExtras(dir, ['context7'])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).chosen, ['context7'])
})
