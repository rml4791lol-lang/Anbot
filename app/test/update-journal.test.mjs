// The record of an update that installs while the app is closed (issue #36): the intent written
// before the quit, the outcome an installer or the swap script leaves, and what the next start
// makes of the two.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature', detail: 'codesign said no' })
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
