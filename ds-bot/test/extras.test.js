// Tests for the optional extras (src/host/extras.js): what a team has on, what it
// contributes to the capability library, and the promise that turning one off
// takes back exactly what turning it on gave.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  bundledCapabilities, chosenOf, DEFAULT_CHOICE, extras, extrasView, extraNames,
  forgetBundled, isBundled, rememberBundled, takeAppAnswer,
} from '../src/host/extras.js'

describe('the optional extras', () => {
  test('each one says what it is, and a CLI names the command it installs', () => {
    const all = extras()
    assert.deepEqual(extraNames(), ['library-docs', 'context7', 'claude-code', 'codex-cli'])
    for (const extra of Object.values(all)) {
      assert.equal(typeof extra.title, 'string')
      assert.equal(typeof extra.about, 'string')
      assert.ok(extra.capability !== undefined || extra.cli !== undefined, `${extra.id} offers something`)
    }
    for (const extra of Object.values(all).filter(entry => entry.cli !== undefined)) {
      assert.ok(Array.isArray(extra.cli.install) && extra.cli.install.length > 2, `${extra.id} names an installer`)
      assert.ok(extra.capability === undefined, `${extra.id} is a program, not a saved capability`)
      assert.equal(isBundled(extra.id), false, `${extra.id} contributes no capability item`)
    }
    for (const extra of Object.values(all).filter(entry => entry.capability !== undefined)) {
      assert.equal(isBundled(extra.capability.name), true)
    }
  })

  test('a new team starts with the two that need nothing from the user', () => {
    assert.deepEqual([...DEFAULT_CHOICE], ['library-docs', 'context7'])
    const items = bundledCapabilities({})
    assert.deepEqual(Object.keys(items).sort(), ['context7', 'library-docs'])
    assert.equal(items['library-docs'].kind, 'skill')
    assert.equal(items.context7.transport, 'streamable-http')
    // Context7 needs no sign-in, so no approval card blocks the first turn.
    assert.equal(items.context7.approved, true)
    // The skill carries the whole guidance, not just its description.
    assert.ok(items['library-docs'].content.length > 200)
    assert.ok(items['library-docs'].description.includes('library'))
  })

  test('a subset is exactly what the team gets: an unchosen extra contributes nothing', () => {
    const items = bundledCapabilities({ extras: { chosen: ['library-docs'] } })
    assert.deepEqual(Object.keys(items), ['library-docs'])
    assert.equal(bundledCapabilities({ extras: { chosen: [] } })['library-docs'], undefined)
  })

  test('turning one off takes its contribution away, and a recorded removal keeps it away', () => {
    const off = { extras: { chosen: [], removed: ['library-docs'] } }
    assert.deepEqual(bundledCapabilities(off), {})
    // On again, without the removal.
    const on = { extras: { chosen: ['library-docs'], removed: [] } }
    assert.deepEqual(Object.keys(bundledCapabilities(on)), ['library-docs'])
  })

  test('removing a bundled name is remembered once, and choosing it again takes the record away', () => {
    const state = { extras: { chosen: [...DEFAULT_CHOICE], removed: [] } }
    assert.equal(forgetBundled(state, 'context7'), true)
    assert.equal(forgetBundled(state, 'context7'), false, 'the second removal is a no-change')
    assert.deepEqual(bundledCapabilities(state), bundledCapabilities({ extras: { chosen: ['library-docs'] } }))
    assert.equal(rememberBundled(state, 'context7'), true)
    assert.deepEqual(state.extras.removed, [])
    assert.equal(rememberBundled(state, 'not-there'), false)
  })

  test('a name this version does not ship is never recorded as removed', () => {
    const state = { extras: { removed: [] } }
    assert.equal(forgetBundled(state, 'my-own-skill'), false)
    assert.deepEqual(state.extras.removed, [])
  })

  test('an unknown id in the choice is dropped instead of counted', () => {
    assert.deepEqual(chosenOf({ extras: { chosen: ['library-docs', 'not-a-real-extra'] } }), ['library-docs'])
  })

  test('a team that never chose keeps the defaults, and a saved choice is kept as it is', () => {
    assert.deepEqual(chosenOf({}), [...DEFAULT_CHOICE])
    assert.deepEqual(chosenOf({ extras: { chosen: ['codex-cli'] } }), ['codex-cli'])
    // A saved name this version no longer ships goes; the rest stays.
    assert.deepEqual(chosenOf({ extras: { chosen: ['codex-cli', 'gone'] } }), ['codex-cli'])
  })

  test('a saved copy the user edited shadows the bundled one', () => {
    // The merge is done by capabilities.js; the bundled view never contains a
    // saved item, so a saved name simply wins when the two are merged.
    const bundled = bundledCapabilities({ extras: { chosen: ['library-docs'] } })
    const saved = { 'library-docs': { name: 'library-docs', kind: 'skill', content: 'mine' } }
    assert.deepEqual({ ...bundled, ...saved }['library-docs'], saved['library-docs'])
  })

  test('the view with no program on the machine offers no install and claims nothing', () => {
    const view = extrasView([...DEFAULT_CHOICE], () => undefined, { canInstall: false })
    const byId = Object.fromEntries(view.map(entry => [entry.id, entry]))
    for (const id of ['library-docs', 'context7']) {
      assert.equal(byId[id].on, true, `${id} is on with nothing installed`)
      assert.equal(byId[id].kind, 'capability')
    }
    for (const [id, extra] of Object.entries(extras())) {
      if (extra.cli === undefined) continue
      assert.equal(byId[id].kind, 'cli')
      assert.equal(byId[id].installed, false)
      assert.equal(byId[id].on, false, `${id} is off until the user turns it on`)
      assert.equal(byId[id].installable, undefined, `${id} offers no install without npm`)
    }
  })

  test('an installer is offered only where npm is, and never for a program already there', () => {
    const missing = extrasView(['library-docs'], () => undefined, { canInstall: true })
    const present = extrasView(['library-docs'], name => (name === 'claude' ? '/usr/local/bin/claude' : undefined), { canInstall: true })
    const claude = list => list.find(entry => entry.id === 'claude-code')
    assert.equal(claude(missing).installable, true, 'npm can install the missing program')
    assert.equal(claude(present).installed, true)
    assert.equal(claude(present).installable, undefined, 'nothing is installed twice')
  })

  test('an install in flight is shown as such', () => {
    const view = extrasView(['library-docs'], () => undefined, { installing: new Set(['codex-cli']), canInstall: true })
    assert.equal(view.find(entry => entry.id === 'codex-cli').installing, true)
  })

  test('the app answer is read once and then removed', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-bot-extras-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, 'extras.json'), JSON.stringify({ chosen: ['library-docs', 'codex-cli'] }))
    assert.deepEqual(takeAppAnswer(dir), ['library-docs', 'codex-cli'])
    // Removed, so a later start never re-applies it.
    assert.equal(takeAppAnswer(dir), undefined)
  })

  test('no answer file, an unreadable one, or no folder is simply no answer', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'ds-bot-extras-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    assert.equal(takeAppAnswer(dir), undefined)
    writeFileSync(join(dir, 'extras.json'), 'not json')
    assert.equal(takeAppAnswer(dir), undefined)
    writeFileSync(join(dir, 'extras.json'), JSON.stringify({ chosen: 'library-docs' }))
    assert.equal(takeAppAnswer(dir), undefined)
    assert.equal(takeAppAnswer(undefined), undefined)
  })
})
