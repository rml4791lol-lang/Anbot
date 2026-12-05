// Merge two copies of a shelf. Pure: it reads two snapshots and returns the one
// combined snapshot, plus the records whose same field both copies changed.
// By id a record is kept once; a field takes the newer value, and a field changed
// on both copies is a conflict that the person resolves from the two contents.
import { FIELDS, fieldMeta, recordUpdatedAt } from './record.js'

const cloneRecord = record => ({
  ...record,
  fields: Object.fromEntries(FIELDS.map(name => [name, fieldMeta(record.fields[name].at, [...record.fields[name].history])])),
})

// A field's own version chain: `history` holds the timestamps its value descends
// from. A version that is in the other copy's history is an ancestor of it, so the
// copy that descends from the other's current value is the one that edited.
function mergeField(name, a, b) {
  const fa = a.fields[name]
  const fb = b.fields[name]
  const av = a[name]
  const bv = b[name]
  const both = [...fa.history, ...fb.history]
  if (av === bv) {
    return {
      value: av,
      meta: fieldMeta(Math.max(fa.at, fb.at), [...both, fa.at, fb.at]),
      conflict: false,
    }
  }
  const aDescends = fa.history.includes(fb.at)
  const bDescends = fb.history.includes(fa.at)
  if (aDescends !== bDescends) {
    const winner = aDescends ? fa : fb
    return {
      value: aDescends ? av : bv,
      meta: fieldMeta(winner.at, [...both, winner.at]),
      conflict: false,
    }
  }
  // Both changed the field since they last agreed, or their chains crossed. The
  // newer value stands provisionally; the losing version is not called an ancestor
  // so that the next merge still names the conflict.
  const winner = fa.at >= fb.at ? fa : fb
  const loserAt = winner === fa ? fb.at : fa.at
  return {
    value: winner === fa ? av : bv,
    meta: fieldMeta(winner.at, [...both, winner.at].filter(at => at !== loserAt)),
    conflict: true,
  }
}

function mergeRecord(a, b) {
  const values = {}
  const fields = {}
  const conflictFields = []
  for (const name of FIELDS) {
    const merged = mergeField(name, a, b)
    values[name] = merged.value
    fields[name] = merged.meta
    if (merged.conflict) conflictFields.push(name)
  }
  const record = {
    id: a.id,
    ...values,
    createdAt: Math.min(a.createdAt, b.createdAt),
    updatedAt: Math.max(recordUpdatedAt(fields, Math.min(a.createdAt, b.createdAt)), a.updatedAt, b.updatedAt),
    fields,
  }
  return {
    record,
    conflict: conflictFields.length === 0 ? undefined : {
      id: a.id,
      kind: record.kind,
      scope: record.scope,
      title: record.title,
      fields: conflictFields,
      left: cloneRecord(a),
      right: cloneRecord(b),
    },
  }
}

// `shelf` is `{ records: Record[], tombstones: [{ id, deletedAt }] }`. The result
// has the same shape plus `conflicts`, each with the two full records for the file.
export function merge(a, b) {
  const recordsA = new Map((a.records ?? []).map(record => [record.id, record]))
  const recordsB = new Map((b.records ?? []).map(record => [record.id, record]))
  const tombstones = new Map()
  for (const tombstone of [...(a.tombstones ?? []), ...(b.tombstones ?? [])]) {
    if (typeof tombstone?.id !== 'string') continue
    const deletedAt = Number.isFinite(tombstone.deletedAt) ? tombstone.deletedAt : 0
    const kept = tombstones.get(tombstone.id)
    if (kept === undefined || deletedAt > kept.deletedAt) tombstones.set(tombstone.id, { id: tombstone.id, deletedAt })
  }
  const ids = [...new Set([...recordsA.keys(), ...recordsB.keys()])].sort()
  const records = []
  const conflicts = []
  for (const id of ids) {
    // A tombstone wins over any live copy on either side, so a merge never brings
    // a removed record back.
    if (tombstones.has(id)) continue
    const recordA = recordsA.get(id)
    const recordB = recordsB.get(id)
    if (recordA === undefined) {
      records.push(cloneRecord(recordB))
      continue
    }
    if (recordB === undefined) {
      records.push(cloneRecord(recordA))
      continue
    }
    const merged = mergeRecord(recordA, recordB)
    records.push(merged.record)
    if (merged.conflict !== undefined) conflicts.push(merged.conflict)
  }
  return {
    records,
    tombstones: [...tombstones.values()].sort((left, right) => left.id.localeCompare(right.id)),
    conflicts,
  }
}
