// Merges two versions of one record, by the four rules of the design note (docs/plans/
// 2026-12-05-unified-data-source.md §5): the same record again is a no-op; every field
// takes the newer change; a field changed on both sides at the same time keeps one
// deterministic copy and leaves the other for a conflict file; a delete is a tombstone
// that wins, unless a later restore brings the record back. A change made on the other
// side of a delete is never dropped silently: it goes into the conflict file too.
// Pure: the caller reads and writes the files, one record at a time.
import { invalid, FIELDS, recordUpdatedAt, serializeRecord, summarize } from './record.js'

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
// The later version: by time, then by the larger device id, so both devices pick the same one.
const compareVersion = (a, b) => (a.at - b.at) || compareText(a.device, b.device)
const later = (a, b) => (compareVersion(a, b) >= 0 ? a : b)

function mergeField(field, a, b) {
  if (a[field] === b[field]) return { value: a[field], version: { ...later(a.updated[field], b.updated[field]) }, conflict: false }
  // Same time and device cannot be told apart; the larger text is then the one both keep.
  const winner = (compareVersion(a.updated[field], b.updated[field]) || compareText(a[field], b[field])) >= 0 ? a : b
  return { value: winner[field], version: { ...winner.updated[field] }, conflict: a.updated[field].at === b.updated[field].at }
}

// The fields two records disagree in. A summary both sides take from their own body
// changed with that body; it is not named on its own.
const changedFields = (a, b) => FIELDS.filter(field => a[field] !== b[field]
  && !(field === 'summary' && a.summary === summarize(a.body) && b.summary === summarize(b.body)))

function mergeLive(a, b) {
  const values = {}
  const updated = {}
  for (const field of FIELDS) {
    const merged = mergeField(field, a, b)
    values[field] = merged.value
    updated[field] = merged.version
  }
  const conflicts = changedFields(a, b).filter(field => a.updated[field].at === b.updated[field].at)
  const newest = Object.values(updated).reduce(later)
  const stampOf = record => ({ at: recordUpdatedAt(record), device: record.device })
  // What the record says about itself beyond its fields comes from the side that wrote last.
  const last = compareVersion(stampOf(a), stampOf(b)) >= 0 ? a : b
  const record = {
    id: a.id,
    type: values.type,
    scope: values.scope,
    title: values.title,
    summary: values.summary,
    body: values.body,
    created: Math.min(a.created, b.created),
    updated,
    sources: last.sources.map(source => ({ ...source })),
    device: newest.device,
    deleted: false,
  }
  // A restore is a fact about the record, not a field one side rewrote: a later edit
  // elsewhere does not undo the mark, so the delete it answered cannot bury the record.
  const restored = a.restored === undefined ? b.restored
    : b.restored === undefined ? a.restored
    : later(a.restored, b.restored)
  if (restored !== undefined) record.restored = { ...restored }
  if (last.extra !== undefined) record.extra = { ...last.extra }
  // The conflict file names the side every conflicting field was taken from; when the
  // fields split between the two, the merged record is what was kept.
  const fromA = conflicts.filter(field => values[field] === a[field]).length
  const kept = fromA === conflicts.length ? a : fromA === 0 ? b : record
  const conflict = conflicts.length === 0 ? undefined : { id: a.id, fields: conflicts, kept, other: kept === a ? b : a, at: a.updated[conflicts[0]].at }
  return { record, conflict }
}

// `local` is the record the library has (none when it has no such id) and `incoming`
// the record that arrived from another copy. The result says what to have on disk
// (`record`), whether that differs from `local` (`write`), and what to save for the
// person (`conflict`).
export function mergeRecords(local, incoming) {
  if (local === undefined) return { record: incoming, state: 'added', write: true, conflict: undefined }
  if (local.id !== incoming.id) throw invalid('Two records merge only when they have the same id')
  if (serializeRecord(local) === serializeRecord(incoming)) return { record: local, state: 'unchanged', write: false, conflict: undefined }

  if (local.deleted && incoming.deleted) {
    const incomingLater = compareVersion({ at: incoming.deletedAt, device: incoming.deletedBy }, { at: local.deletedAt, device: local.deletedBy }) > 0
    return { record: incomingLater ? incoming : local, state: 'deleted', write: incomingLater, conflict: undefined }
  }
  if (local.deleted || incoming.deleted) {
    const tomb = local.deleted ? local : incoming
    const live = local.deleted ? incoming : local
    if (live.restored !== undefined && live.restored.at > tomb.deletedAt) {
      return { record: live, state: 'restored', write: live !== local, conflict: undefined }
    }
    const changed = changedFields(live, tomb)
    return {
      record: tomb,
      state: 'deleted',
      write: tomb !== local,
      conflict: changed.length === 0 ? undefined : { id: tomb.id, fields: changed, kept: tomb, other: live, at: recordUpdatedAt(live) },
    }
  }
  const { record, conflict } = mergeLive(local, incoming)
  return { record, state: 'merged', write: conflict !== undefined || serializeRecord(record) !== serializeRecord(local), conflict }
}

// The file a person reads to settle a conflict: both records in full, with the fields
// and the devices. The host never reads it back.
export function conflictFile({ fields, kept, other }) {
  return [
    '# Merge conflict',
    '',
    `Record: ${kept.id}`,
    `Scope: ${kept.scope}`,
    `Fields both sides changed: ${fields.join(', ')}`,
    `Kept: ${kept.device}`,
    `Other side: ${other.device}`,
    '',
    'The library keeps the first record. The other side is kept here to copy from; this file is not read back by the host.',
    '',
    '## Kept',
    '',
    serializeRecord(kept).trimEnd(),
    '',
    '## Other side',
    '',
    serializeRecord(other).trimEnd(),
    '',
  ].join('\n')
}
