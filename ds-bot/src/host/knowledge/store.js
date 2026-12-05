// The first storage behind the knowledge interface: one Markdown file per record
// under `records/`, a file per removed id under `tombstones/`, and one conflict file
// per record that two copies changed on the same field. The index is the directory
// listing read again, never a saved file: stopping the host and starting it, or
// discard and rescan, cannot disagree with what is on disk.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { replaceFile } from '../files.js'
import {
  FIELDS, fieldMeta, isKind, isRecordId, newRecordId, parseRecord, recordMeta, recordUpdatedAt,
  serializeRecord, scopeOf, titleOf,
} from './record.js'

const refuse = (message, code = 'bot/invalid') => Object.assign(new Error(message), { code })
const isMissing = error => error?.code === 'ENOENT'

// A record's fields carry their own version chains; writing one field adds the value
// it replaced to the chain, so a later merge can tell a local edit from a concurrent one.
function writeFields(existing, values, at) {
  const fields = {}
  for (const name of FIELDS) {
    const before = existing?.fields?.[name]
    const value = values[name]
    if (existing !== undefined && value === existing[name]) {
      fields[name] = fieldMeta(before.at, [...before.history])
      continue
    }
    fields[name] = fieldMeta(at, existing === undefined ? [] : [...before.history, before.at])
  }
  return fields
}

export function createFileShelf({ dir, now = () => Date.now(), warn = () => {} }) {
  const recordsDir = join(dir, 'records')
  const tombstonesDir = join(dir, 'tombstones')
  const conflictsDir = join(dir, 'conflicts')
  let index
  let queue = Promise.resolve()
  const serial = run => {
    const task = queue.then(run, run)
    queue = task.catch(() => {})
    return task
  }

  async function writeText(path, text, parent) {
    await mkdir(parent, { recursive: true })
    const temp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      await writeFile(temp, text, 'utf8')
      await replaceFile(temp, path)
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
  }

  async function scan() {
    const map = new Map()
    let names
    try {
      names = await readdir(recordsDir)
    } catch (error) {
      if (isMissing(error)) return map
      throw error
    }
    for (const name of names.sort()) {
      if (!name.endsWith('.md')) continue
      let record
      try {
        record = parseRecord(await readFile(join(recordsDir, name), 'utf8'))
      } catch (error) {
        if (!isMissing(error)) warn('ds-bot: knowledge record %s could not be read: %s', name, error?.message ?? error)
        continue
      }
      if (record === undefined) {
        warn('ds-bot: knowledge record %s is not a valid record', name)
        continue
      }
      const kept = map.get(record.id)
      if (kept === undefined || record.updatedAt > kept.updatedAt) map.set(record.id, recordMeta(record))
    }
    return map
  }

  const ensureIndex = async () => index ??= await scan()

  async function tombstoneOf(id) {
    try {
      const value = JSON.parse(await readFile(join(tombstonesDir, id), 'utf8'))
      if (value !== null && typeof value === 'object' && value.id === id) return value
    } catch (error) {
      if (!isMissing(error)) warn('ds-bot: knowledge tombstone %s could not be read: %s', id, error?.message ?? error)
    }
    return undefined
  }

  async function readRecord(id) {
    if (!isRecordId(id)) return undefined
    if (await tombstoneOf(id) !== undefined) return undefined
    try {
      const record = parseRecord(await readFile(join(recordsDir, `${id}.md`), 'utf8'))
      return record?.id === id ? record : undefined
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
  }

  async function readTombstones() {
    const list = []
    let names
    try {
      names = await readdir(tombstonesDir)
    } catch (error) {
      if (isMissing(error)) return list
      throw error
    }
    for (const name of names.sort()) {
      if (!isRecordId(name)) continue
      const tombstone = await tombstoneOf(name)
      if (tombstone !== undefined) list.push(tombstone)
    }
    return list
  }

  return {
    dir,

    list(options = {}) {
      return serial(async () => {
        const { scope, kind } = options ?? {}
        const scopeKey = scopeOf(scope)
        if (scopeKey === undefined) throw refuse('Choose a scope: anbot or project:<folder>')
        if (kind !== undefined && !isKind(kind)) throw refuse('Unknown record kind')
        const records = [...(await ensureIndex()).values()]
        return records
          .filter(record => record.scope === scopeKey && (kind === undefined || record.kind === kind))
          .sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id))
      })
    },

    read(id) {
      return serial(() => readRecord(id))
    },

    async write(input = {}) {
      return serial(async () => {
        const request = input !== null && typeof input === 'object' ? input : {}
        await ensureIndex()
        const existingId = typeof request.id === 'string' && request.id !== ''
        const id = existingId ? request.id : newRecordId()
        if (!isRecordId(id)) throw refuse('A record id has letters, digits, _ or -, and starts with a letter or digit')
        if (await tombstoneOf(id) !== undefined) throw refuse('This record was removed', 'bot/stale')
        const existing = await readRecord(id)
        if (existingId && existing === undefined) throw refuse('Unknown record', 'bot/not-found')
        const scope = request.scope === undefined ? existing?.scope : scopeOf(request.scope)
        if (scope === undefined) throw refuse('Choose a scope: anbot or project:<folder>')
        const kind = request.kind === undefined ? existing?.kind : isKind(request.kind) ? request.kind : undefined
        if (kind === undefined) throw refuse('Unknown record kind')
        const title = request.title === undefined ? existing?.title : titleOf(request.title)
        if (title === undefined) throw refuse('A record needs a title')
        const body = request.body === undefined ? existing?.body ?? '' : typeof request.body === 'string' ? request.body : undefined
        if (body === undefined) throw refuse('A record body is text')
        const base = now()
        const baseAt = Number.isFinite(base) ? base : Date.now()
        const previousAt = existing === undefined
          ? baseAt
          : Math.max(existing.createdAt, ...FIELDS.map(name => existing.fields[name].at))
        const at = Math.max(baseAt, existing === undefined ? baseAt : previousAt + 1)
        const fields = writeFields(existing, { title, body, kind, scope }, at)
        const record = {
          id,
          title,
          body,
          kind,
          scope,
          createdAt: existing?.createdAt ?? at,
          updatedAt: recordUpdatedAt(fields, existing?.createdAt ?? at),
          fields,
        }
        await writeText(join(recordsDir, `${id}.md`), serializeRecord(record), recordsDir)
        index?.set(id, recordMeta(record))
        return record
      })
    },

    async remove(id) {
      return serial(async () => {
        await ensureIndex()
        if (!isRecordId(id)) throw refuse('Unknown record id')
        if (await readRecord(id) === undefined) return false
        const nowMs = now()
        const deletedAt = Number.isFinite(nowMs) ? nowMs : Date.now()
        await writeText(join(tombstonesDir, id), JSON.stringify({ id, deletedAt }), tombstonesDir)
        await unlink(join(recordsDir, `${id}.md`)).catch(error => {
          if (!isMissing(error)) throw error
        })
        index?.delete(id)
        return true
      })
    },

    // Every record and tombstone as it is on disk, for a merge. Not indexed:
    // the body of every record is read.
    snapshot() {
      return serial(async () => {
        const records = []
        let names
        try {
          names = await readdir(recordsDir)
        } catch (error) {
          if (isMissing(error)) names = []
          else throw error
        }
        const kept = new Map()
        for (const name of names.sort()) {
          if (!name.endsWith('.md')) continue
          let record
          try {
            record = parseRecord(await readFile(join(recordsDir, name), 'utf8'))
          } catch (error) {
            if (!isMissing(error)) warn('ds-bot: knowledge record %s could not be read: %s', name, error?.message ?? error)
            continue
          }
          if (record === undefined) {
            warn('ds-bot: knowledge record %s is not a valid record', name)
            continue
          }
          const before = kept.get(record.id)
          if (before === undefined || record.updatedAt > before.updatedAt) kept.set(record.id, record)
        }
        for (const record of kept.values()) records.push(record)
        records.sort((left, right) => left.id.localeCompare(right.id))
        return { records, tombstones: await readTombstones() }
      })
    },

    // Writes a merged snapshot and its conflicts; records the merge no longer
    // holds are removed, and a tombstone says not to bring them back.
    async replaceSnapshot(merged) {
      return serial(async () => {
        const records = merged.records ?? []
        const ids = new Set(records.map(record => record.id))
        await mkdir(recordsDir, { recursive: true })
        for (const record of records) {
          const path = join(recordsDir, `${record.id}.md`)
          const text = serializeRecord(record)
          let current
          try {
            current = await readFile(path, 'utf8')
          } catch (error) {
            if (!isMissing(error)) throw error
          }
          if (current === text) continue
          await writeText(path, text, recordsDir)
        }
        let names = []
        try {
          names = await readdir(recordsDir)
        } catch (error) {
          if (!isMissing(error)) throw error
        }
        for (const name of names) {
          if (!name.endsWith('.md')) continue
          let record
          try {
            record = parseRecord(await readFile(join(recordsDir, name), 'utf8'))
          } catch {
            continue
          }
          if (record !== undefined && !ids.has(record.id)) await unlink(join(recordsDir, name)).catch(() => {})
        }
        for (const tombstone of merged.tombstones ?? []) {
          await writeText(join(tombstonesDir, tombstone.id), JSON.stringify(tombstone), tombstonesDir)
        }
        await mkdir(conflictsDir, { recursive: true })
        for (const conflict of merged.conflicts ?? []) {
          await writeText(join(conflictsDir, `${conflict.id}.md`), conflictFile(conflict), conflictsDir)
        }
        index = undefined
      })
    },

    reindex() {
      return serial(async () => {
        index = undefined
        return ensureIndex()
      })
    },
  }
}

// A conflict file is for the person: both records in full, one under each copy's name.
export function conflictFile(conflict) {
  return [
    '# Merge conflict',
    '',
    `Record: ${conflict.id}`,
    `Kind: ${conflict.kind}`,
    `Scope: ${conflict.scope}`,
    `Title: ${conflict.title}`,
    `Fields both copies changed: ${conflict.fields.join(', ')}`,
    '',
    'Keep one of the two records below, or write a new one. This file is not read back by the host.',
    '',
    '## This shelf',
    '',
    serializeRecord(conflict.left).trimEnd(),
    '',
    '## The other shelf',
    '',
    serializeRecord(conflict.right).trimEnd(),
    '',
  ].join('\n')
}

export async function readShelfSnapshot(dir) {
  return createFileShelf({ dir }).snapshot()
}
