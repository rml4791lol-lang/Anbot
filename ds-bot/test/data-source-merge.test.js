import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeRecords, conflictFile } from '../src/host/data-source/merge.js'
import { contentHashOf, normalizeRecord, recordIdFor, serializeRecord } from '../src/host/data-source/record.js'

const ID = recordIdFor('anbot:test:merge')
const T0 = Date.parse('2026-12-05T08:00:00Z')
const at = (hour, minute = 0) => Date.parse(`2026-12-05T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`)
const version = (time, device) => ({ at: time, device })
const all = (time, device) => ({ title: version(time, device), summary: version(time, device), body: version(time, device), type: version(time, device), scope: version(time, device) })

// One record as a device has it: the base text, then the fields a device changed.
function copy({ device, title, body, since = T0, changed = {}, created = T0, extra = {} }) {
  const updated = { ...all(since, device) }
  for (const [field, [time, who]] of Object.entries(changed)) updated[field] = version(time, who)
  return normalizeRecord({ id: ID, type: 'knowledge', scope: 'anbot', title, body, created, device, updated, ...extra })
}
const BASE = { title: 'Deploy', body: 'Run the checks.' }
const gone = (device, time, base = BASE) => copy({ ...base, device, since: T0, extra: { deleted: true, deletedAt: time, deletedBy: device } })

test('the same record arriving again changes nothing', () => {
  const record = copy({ ...BASE, device: 'device-a' })
  const merged = mergeRecords(record, record)
  assert.equal(merged.state, 'unchanged')
  assert.equal(merged.write, false)
  assert.deepEqual(merged.record, record)
  assert.equal(merged.conflict, undefined)
})

test('a record the library does not have is added as it came', () => {
  const incoming = copy({ ...BASE, device: 'device-b' })
  const merged = mergeRecords(undefined, incoming)
  assert.equal(merged.state, 'added')
  assert.equal(merged.write, true)
  assert.deepEqual(merged.record, incoming)
})

test('each field takes the newer change, so two devices editing different fields lose nothing', () => {
  const a = copy({ ...BASE, device: 'device-a', title: 'Deploy first', changed: { title: [at(9), 'device-a'] } })
  const b = copy({ ...BASE, device: 'device-b', body: 'Run the real checks.', changed: { body: [at(10), 'device-b'] } })
  const merged = mergeRecords(a, b)
  assert.equal(merged.state, 'merged')
  assert.equal(merged.write, true)
  assert.equal(merged.record.title, 'Deploy first')
  assert.equal(merged.record.body, 'Run the real checks.')
  assert.equal(merged.record.updated.title.device, 'device-a')
  assert.equal(merged.record.updated.body.device, 'device-b')
  assert.equal(merged.record.device, 'device-b')
  assert.equal(merged.record.created, T0)
  assert.equal(merged.conflict, undefined)
  // Whichever side is the library's, the result is the same record.
  assert.deepEqual(mergeRecords(b, a).record, merged.record)
})

test('the same words with a newer version only move the version on', () => {
  const a = copy({ ...BASE, device: 'device-a' })
  const b = copy({ ...BASE, device: 'device-b', since: at(11) })
  const merged = mergeRecords(a, b)
  assert.equal(merged.state, 'merged')
  assert.equal(merged.write, true)
  assert.equal(contentHashOf(merged.record), contentHashOf(a))
  assert.deepEqual(merged.record.updated.title, { at: at(11), device: 'device-b' })
})

test('a field both devices changed at the same time keeps the larger device and leaves the other in a conflict', () => {
  const a = copy({ ...BASE, device: 'device-a', body: 'From a', changed: { body: [at(10), 'device-a'] } })
  const b = copy({ ...BASE, device: 'device-b', body: 'From b', changed: { body: [at(10), 'device-b'] } })
  const merged = mergeRecords(a, b)
  assert.equal(merged.record.body, 'From b')
  assert.deepEqual(merged.conflict?.fields, ['body'])
  assert.equal(merged.conflict.kept.body, 'From b')
  assert.equal(merged.conflict.other.body, 'From a')
  // The other way round the same device wins.
  const back = mergeRecords(b, a)
  assert.equal(back.record.body, 'From b')
  assert.equal(back.conflict.other.body, 'From a')
  // The same time and the same device cannot be told apart either; the pick does not depend on the side.
  const c = copy({ ...BASE, device: 'device-a', body: 'From c', changed: { body: [at(10), 'device-a'] } })
  assert.equal(mergeRecords(a, c).record.body, mergeRecords(c, a).record.body)
  assert.deepEqual(mergeRecords(a, c).conflict?.fields, ['body'])
})

test('a field changed on one side only is no conflict, whichever device has the library', () => {
  const a = copy({ ...BASE, device: 'device-a' })
  const b = copy({ ...BASE, device: 'device-b', body: 'Run the real checks.', changed: { body: [at(10), 'device-b'] } })
  assert.equal(mergeRecords(a, b).conflict, undefined)
  assert.equal(mergeRecords(b, a).conflict, undefined)
  assert.equal(mergeRecords(b, a).record.body, 'Run the real checks.')
})

test('a delete on one side wins over a change on the other, and the changed copy is kept in a conflict', () => {
  const deleted = gone('device-a', at(11))
  const edited = copy({ ...BASE, device: 'device-b', body: 'Edited after the delete', changed: { body: [at(12), 'device-b'] } })
  const merged = mergeRecords(deleted, edited)
  assert.equal(merged.state, 'deleted')
  assert.equal(merged.write, false)
  assert.equal(merged.record.deleted, true)
  assert.equal(merged.record.deletedBy, 'device-a')
  assert.deepEqual(merged.conflict?.fields, ['body'])
  assert.equal(merged.conflict.kept.deleted, true)
  assert.equal(merged.conflict.other.body, 'Edited after the delete')
  // The other way round: the tombstone comes in and replaces the edited record.
  const back = mergeRecords(edited, deleted)
  assert.equal(back.state, 'deleted')
  assert.equal(back.write, true)
  assert.equal(back.record.deleted, true)
  assert.equal(back.conflict.other.body, 'Edited after the delete')
  // A copy that was not changed since the delete leaves no conflict.
  const untouched = copy({ ...BASE, device: 'device-b' })
  assert.equal(mergeRecords(deleted, untouched).conflict, undefined)
  assert.equal(mergeRecords(untouched, deleted).conflict, undefined)
  assert.equal(mergeRecords(untouched, deleted).state, 'deleted')
})

test('a restore later than the delete brings the record back; one that is not later stays deleted', () => {
  const deleted = gone('device-a', at(11))
  const restored = copy({ ...BASE, device: 'device-b', body: 'Back again', changed: { body: [at(12), 'device-b'] }, extra: { restored: { at: at(12), device: 'device-b' } } })
  const merged = mergeRecords(deleted, restored)
  assert.equal(merged.state, 'restored')
  assert.equal(merged.write, true)
  assert.equal(merged.record.deleted, false)
  assert.equal(merged.record.body, 'Back again')
  assert.equal(merged.record.restored.at, at(12))
  assert.equal(merged.conflict, undefined)
  const early = copy({ ...BASE, device: 'device-b', body: 'Too early', changed: { body: [at(10), 'device-b'] }, extra: { restored: { at: at(10), device: 'device-b' } } })
  assert.equal(mergeRecords(deleted, early).state, 'deleted')
  // A record restored here after a delete that arrives from elsewhere stays.
  assert.equal(mergeRecords(restored, deleted).record.deleted, false)
  assert.equal(mergeRecords(restored, deleted).write, false)
})

test('an edit after a restore keeps the restored mark, so an older delete does not remove the record', () => {
  const deleted = gone('device-a', at(11))
  const restored = copy({ ...BASE, device: 'device-b', body: 'Back again', changed: { body: [at(12), 'device-b'] }, extra: { restored: { at: at(12), device: 'device-b' } } })
  const back = mergeRecords(deleted, restored)
  assert.equal(back.state, 'restored')
  // The other side edited it later and has no restored mark of its own.
  const peer = copy({ ...BASE, device: 'device-c', body: 'Edited after the restore', changed: { body: [at(13), 'device-c'] } })
  const merged = mergeRecords(back.record, peer)
  assert.equal(merged.record.body, 'Edited after the restore')
  assert.deepEqual(merged.record.restored, { at: at(12), device: 'device-b' }, 'the restored mark survives the peer edit')
  assert.deepEqual(mergeRecords(peer, back.record).record, merged.record, 'either side of the library merges the same')
  // The delete the record was already restored from arrives again, stale: it no longer removes it.
  const stale = gone('device-a', at(11))
  const again = mergeRecords(merged.record, stale)
  assert.equal(again.state, 'restored')
  assert.equal(again.record.deleted, false)
  assert.equal(again.record.body, 'Edited after the restore')
  assert.equal(mergeRecords(stale, merged.record).record.deleted, false)
})

test('two deletes keep the later one, and two at the same time settle on the larger device', () => {
  const first = gone('device-a', at(11))
  const second = gone('device-b', at(12))
  assert.equal(mergeRecords(first, second).record.deletedAt, at(12))
  assert.equal(mergeRecords(first, second).write, true)
  assert.equal(mergeRecords(second, first).write, false)
  const sameTime = gone('device-b', at(11))
  assert.equal(mergeRecords(first, sameTime).write, true)
  // Once both hold the same tombstone, the next merge is a no-op.
  assert.equal(mergeRecords(sameTime, first).write, false)
})

test('the conflict file holds both records in full, with the fields and the devices', () => {
  const a = copy({ ...BASE, device: 'device-a', body: 'From a', changed: { body: [at(10), 'device-a'] } })
  const b = copy({ ...BASE, device: 'device-b', body: 'From b', changed: { body: [at(10), 'device-b'] } })
  const text = conflictFile({ id: ID, fields: ['body'], kept: b, other: a })
  assert.match(text, /^# Merge conflict\n\nRecord: [0-9a-f-]{36}\nScope: anbot\nFields both sides changed: body\nKept: device-b\nOther side: device-a\n/)
  assert.equal(text.includes(serializeRecord(a)), true)
  assert.equal(text.includes(serializeRecord(b)), true)
  assert.match(text, /at: 2026-12-05T10:00:00\.000Z/)
})
