// The record of an update that installs while the app is closed (issue #36): the intent written
// before the quit, the outcome an installer or the swap script leaves, and what the next start
// makes of the two.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  beginUpdate, clearUpdateJournal, readUpdateJournal, recordUpdateResult, updateJournalDir, updateVerdict,
} from '../src/update-journal.mjs'

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-update-journal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('the journal sits beside the app data, not in the folder a finished update clears', () => {
  assert.equal(updateJournalDir('/data'), join('/data', 'update-journal'))
})

test('an intent and a failed outcome are what the next start reads', (t) => {
  const dir = updateJournalDir(tmp(t))
  assert.equal(beginUpdate({ dir, version: '0.0.5', via: 'swap' }), true)
  assert.deepEqual(readUpdateJournal({ dir }).pending?.version, '0.0.5')
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature' })
  const journal = readUpdateJournal({ dir })
  assert.equal(journal.result?.outcome, 'failed')
  assert.equal(journal.result?.reason, 'signature')
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'signature' })
})

test('the version that was to install starting is the update that took', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  assert.deepEqual(updateVerdict({ dir, version: '0.0.5' }), { outcome: 'installed', version: '0.0.5' })
})

test('an old version with no result at all still reports, with a reason it cannot name', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'unknown' })
})

test('a result written as installed by a start that is the old version is a failure too', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  recordUpdateResult({ dir, outcome: 'installed' })
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'unknown' })
})

test('beginning an update forgets the result of the one before', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'zip' })
  beginUpdate({ dir, version: '0.0.6' })
  assert.equal(readUpdateJournal({ dir }).result, undefined)
  assert.deepEqual(updateVerdict({ dir, version: '0.0.5' }), { outcome: 'failed', version: '0.0.6', reason: 'unknown' })
})

test('a pending file that is not readable, not JSON or not a version is no update', (t) => {
  const dir = updateJournalDir(tmp(t))
  assert.equal(updateVerdict({ dir, version: '0.0.4' }), undefined)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pending.json'), '{')
  assert.equal(updateVerdict({ dir, version: '0.0.4' }), undefined)
  writeFileSync(join(dir, 'pending.json'), JSON.stringify({ version: 'not a version' }))
  assert.equal(updateVerdict({ dir, version: '0.0.4' }), undefined)
  writeFileSync(join(dir, 'pending.json'), JSON.stringify({ version: 7 }))
  assert.equal(updateVerdict({ dir, version: '0.0.4' }), undefined)
})

test('a reason the app does not know is read as one that was not recorded', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'a reason with spaces' })
  assert.equal(updateVerdict({ dir, version: '0.0.4' }).reason, 'unknown')
  writeFileSync(join(dir, 'reason'), 'reason.update.unknown\n')
  assert.equal(updateVerdict({ dir, version: '0.0.4' }).reason, 'unknown')
})

test('the journal holds the name of the stage folder and nothing else of it', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5', via: 'swap' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'restore', where: '.anbot-update-Ab3_x9' })
  assert.deepEqual(readUpdateJournal({ dir }).result, { outcome: 'failed', reason: 'restore', where: '.anbot-update-Ab3_x9' })
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'restore', where: '.anbot-update-Ab3_x9' })
  // The version that installed is the one that drops the stage.
  assert.deepEqual(updateVerdict({ dir, version: '0.0.5' }), { outcome: 'installed', version: '0.0.5', where: '.anbot-update-Ab3_x9' })
  // A path, a name with a folder in it or a name of another shape is not a stage folder's name:
  // nothing of it is written.
  for (const where of ['/a/b/.anbot-update-Ab3_x9', '../.anbot-update-Ab3_x9', '.anbot-update-', '.anbot-update-'.repeat(10), 'x'.repeat(80)]) {
    beginUpdate({ dir, version: '0.0.5' })
    recordUpdateResult({ dir, outcome: 'failed', reason: 'restore', where })
    assert.equal(existsSync(join(dir, 'where')), false, where)
    assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'restore' })
  }
})

test('nothing but the outcome, the reason and the stage name is written', (t) => {
  const dir = updateJournalDir(tmp(t))
  // A detail an older build left behind goes when the next attempt begins.
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'detail'), 'the old app is left at /a/b/.anbot-update-Ab3_x9/previous.app')
  beginUpdate({ dir, version: '0.0.5' })
  // A caller that still passes a detail writes none of it.
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature', detail: 'codesign: code object is not signed at all' })
  assert.deepEqual(readdirSync(dir).sort(), ['pending.json', 'reason', 'result'])
})

test('a torn result, reason or stage name ends in a verdict that is defined', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  writeFileSync(join(dir, 'result'), 'inst')
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'unknown' })
  writeFileSync(join(dir, 'result'), 'installed\n')
  writeFileSync(join(dir, 'reason'), '')
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'unknown' })
  // A reason cut short is still a token, and one no card knows: it reads as none recorded.
  writeFileSync(join(dir, 'result'), 'failed')
  writeFileSync(join(dir, 'reason'), 'rest')
  writeFileSync(join(dir, 'where'), '.anbot-upd')
  assert.deepEqual(updateVerdict({ dir, version: '0.0.4' }), { outcome: 'failed', version: '0.0.5', reason: 'rest' })
  assert.equal(updateVerdict({ dir, version: '0.0.5' })?.where, undefined)
})

test('a cleared journal leaves nothing to tell', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'open' })
  clearUpdateJournal({ dir })
  assert.equal(existsSync(dir), false)
  assert.equal(updateVerdict({ dir, version: '0.0.4' }), undefined)
})

test('the write is atomic: no temporary file is left behind', (t) => {
  const dir = updateJournalDir(tmp(t))
  beginUpdate({ dir, version: '0.0.5' })
  assert.equal(existsSync(join(dir, 'pending.json.tmp')), false)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'pending.json'), 'utf8')).version, '0.0.5')
})
