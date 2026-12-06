// The library of the unified data source: the files under `<data directory>/library/`, one
// Markdown file per record (docs/plans/2026-12-05-unified-data-source.md §2).
//
//   library/scopes/anbot/{knowledge,docs,glossary}/<id>-<title>.md
//   library/scopes/shared/…            library/scopes/projects/<id or p-hash>/…
//   library/scopes/<scope>/INDEX.md    written from the records, for a person
//   library/conflicts/<id>-<device>-<at>.md
//   library/.index/library.sqlite      the search index; delete it and it is rebuilt
//
// The files are the truth: the catalog in memory is read from them at the first use and
// kept up to date by every write. Changes run one at a time, and each one reads the
// record it changes after it has the turn, so two merges or a merge beside a put never
// write over what the other just wrote (the ledger's must-fix on #82). Each file is
// written whole to a temporary name and renamed into place, so a record is never half
// there. Memory is not in here: its scopes go through memory.js (data-source-memory.js).
import { randomBytes } from 'node:crypto'
import { readdir, readFile, rm, unlink } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { writeWhole } from './files.js'
import { openSearchIndex } from './index.js'
import { conflictFile, mergeRecords } from './merge.js'
import {
  FIELDS, RECORD_KEYS, TYPES, fileNameOf, idOfFileName, invalid, isRecordId, metaOf, normalizeRecord, parseRecord,
  projectPathOf, recordUpdatedAt, scopeDir, scopeKind, scopeOf, serializeRecord, summarize, typeDir,
} from './record.js'
import { rankHits, SEARCH_DEFAULT, SEARCH_MAX, termsOf } from './search.js'

const POSIX = path => path.split(sep).join('/')
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const keyOf = (scope, id) => `${scope}\n${id}`
const isMissing = error => error?.code === 'ENOENT'
const DEVICE = /^device-[0-9a-f]{8}$/
const INDEX_NOTE = 'This index is written by Anbot from the records. Do not edit it.'
const extrasOf = input => Object.fromEntries(Object.entries(input).filter(([key]) => !RECORD_KEYS.includes(key)))
const gone = error => { if (!isMissing(error)) throw error }

function libraryScope(name) {
  const scope = scopeOf(name)
  if (scope === undefined) {
    const kind = scopeKind(name)
    throw invalid(kind === 'team' || kind === 'bot' || kind === 'group'
      ? `The scope ${name} is memory, which memory.js keeps; the library holds anbot, shared and project:<id>`
      : 'A scope is anbot, shared or project:<id>')
  }
  return scope
}

export function createLibrary({ home, now = () => Date.now(), warn = () => {}, canWrite = () => undefined, openIndex = openSearchIndex }) {
  const root = join(home, 'library')
  const conflictsDir = join(root, 'conflicts')
  let catalog
  let catalogOpening
  let searchIndex
  let indexOpening
  let deviceId
  let disposed = false
  let queue = Promise.resolve()
  const written = new Map()
  // The serial line every change waits in. A job that failed does not stop the next.
  const serial = (run) => {
    const task = queue.then(run, run)
    queue = task.catch(() => {})
    return task
  }

  const listDir = async (path) => {
    try {
      return (await readdir(path)).sort()
    } catch (error) {
      if (isMissing(error)) return []
      throw error
    }
  }
  const readEntry = async (entry) => {
    if (entry === undefined) return undefined
    try {
      return parseRecord(await readFile(join(home, entry.path), 'utf8'))
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
  }

  // Every record file, as it is on disk. A file that is not a record, or that is not in
  // the folder of its scope, is left alone and named in the log.
  async function scan() {
    const found = new Map()
    const keep = (record, path, dir) => {
      const entries = found.get(record.scope) ?? new Map()
      found.set(record.scope, entries)
      const before = entries.get(record.id)
      if (before !== undefined) warn('ds-bot: library has two files for %s; %s is read', record.id, before.meta.updatedAt > recordUpdatedAt(record) ? before.path : path)
      if (before !== undefined && before.meta.updatedAt > recordUpdatedAt(record)) return
      entries.set(record.id, { scope: record.scope, id: record.id, path, dir, dead: record.deleted, meta: { ...metaOf(record), path } })
    }
    const scopesRoot = join(root, 'scopes')
    const projects = join(scopesRoot, 'projects')
    const areas = [join(scopesRoot, 'anbot'), join(scopesRoot, 'shared'), ...(await listDir(projects)).map(name => join(projects, name))]
    for (const area of areas) {
      const areaDir = POSIX(relative(root, area))
      for (const type of TYPES) {
        const dir = typeDir(type)
        for (const name of await listDir(join(area, dir))) {
          const path = join(area, dir, name)
          const shown = POSIX(relative(home, path))
          const id = idOfFileName(name)
          if (id === undefined) {
            if (!name.startsWith('.')) warn('ds-bot: %s is not a record file; it is skipped', shown)
            continue
          }
          try {
            const record = parseRecord(await readFile(path, 'utf8'))
            if (record.id !== id) throw new Error(`its header names the id ${record.id}`)
            if (scopeDir(record.scope) !== areaDir) throw new Error(`it says its scope is ${record.scope}`)
            if (typeDir(record.type) !== dir) throw new Error(`it is a ${record.type} record`)
            keep(record, shown, dir)
          } catch (error) {
            warn('ds-bot: library record %s could not be read: %s', shown, error?.message ?? error)
          }
        }
      }
    }
    return found
  }
  const ensureCatalog = () => (catalogOpening ??= scan().then((found) => {
    catalog = found
    return found
  }, (error) => {
    catalogOpening = undefined
    throw error
  }))

  // A read goes from the most specific scope to the widest; an id is read once. A list
  // of tombstones reads the same way, for what was deleted in those scopes.
  const chainOf = scope => (scopeKind(scope) === 'project' ? [scope, 'shared', 'anbot'] : scope === 'shared' ? ['shared', 'anbot'] : [scope])
  const entryOf = (scope, id) => catalog?.get(scope)?.get(id)
  function visible(scope, tombs = false) {
    const seen = new Set()
    const entries = []
    for (const name of chainOf(scope)) {
      for (const [id, entry] of catalog.get(name) ?? []) {
        if (seen.has(id)) continue
        seen.add(id)
        if (entry.dead === tombs) entries.push(entry)
      }
    }
    return entries.sort((left, right) => right.meta.updatedAt - left.meta.updatedAt || byText(left.meta.id, right.meta.id))
  }

  // The indexes a person reads. Only a change in what they say writes them.
  const labelOf = scope => (scope === 'anbot' ? 'anbot' : scope === 'shared' ? 'shared' : `${POSIX(scopeDir(scope)).slice('scopes/'.length)}${projectPathOf(scope) === null ? '' : ` (${projectPathOf(scope)})`}`)
  function rootIndex(conflicts) {
    const lines = ['# Library', '', INDEX_NOTE, '']
    for (const scope of [...catalog.keys()].sort(byText)) {
      lines.push(`- ${labelOf(scope)}: ${[...catalog.get(scope).values()].filter(entry => !entry.dead).length}`)
    }
    if (conflicts > 0) lines.push(`- conflicts: ${conflicts}`)
    return `${lines.join('\n')}\n`
  }
  function scopeIndex(scope) {
    const entries = [...(catalog.get(scope) ?? []).values()]
      .filter(entry => !entry.dead)
      .sort((left, right) => byText(left.dir, right.dir) || byText(left.meta.title, right.meta.title) || byText(left.meta.id, right.meta.id))
    const title = scope === 'anbot' ? 'Anbot' : scope === 'shared' ? 'Shared' : `Project ${projectPathOf(scope) ?? scope.slice('project:'.length)}`
    return [
      `# ${title}`, '', INDEX_NOTE, '',
      ...entries.map(entry => `- [${entry.meta.title}](${entry.dir}/${basename(entry.path)}) · ${entry.meta.type} · ${new Date(entry.meta.updatedAt).toISOString()}`), '',
    ].join('\n')
  }
  async function writeIndexes(dirty) {
    if (dirty.size === 0) return
    for (const scope of dirty) {
      const path = join(root, scopeDir(scope), 'INDEX.md')
      const text = scopeIndex(scope)
      if (written.get(path) !== text) {
        await writeWhole(path, text)
        written.set(path, text)
      }
    }
    const path = join(root, 'INDEX.md')
    const text = rootIndex((await listDir(conflictsDir)).length)
    if (written.get(path) !== text) {
      await writeWhole(path, text)
      written.set(path, text)
    }
  }

  // Writes a record and keeps the catalog and the human indexes in step with it.
  async function store(scope, record, dirty) {
    const current = entryOf(scope, record.id)
    const dir = typeDir(record.type)
    // A record keeps its file name, whatever its title or type becomes.
    const name = current === undefined ? fileNameOf(record) : basename(current.path)
    const folder = join(root, scopeDir(scope), dir)
    const path = join(folder, name)
    const shown = POSIX(relative(home, path))
    await writeWhole(path, serializeRecord(record))
    // A copy that came under another name goes: a record has one file.
    for (const other of await listDir(folder)) {
      if (other !== name && idOfFileName(other) === record.id) await unlink(join(folder, other)).catch(gone)
    }
    if (current !== undefined && current.path !== shown) await unlink(join(home, current.path)).catch(gone)
    const entries = catalog.get(scope) ?? new Map()
    catalog.set(scope, entries)
    entries.set(record.id, { scope, id: record.id, path: shown, dir, dead: record.deleted, meta: { ...metaOf(record), path: shown } })
    dirty.add(scope)
  }

  function assertWritable() {
    if (disposed) throw new Error('The data source is closed')
    const reason = canWrite()
    if (reason !== undefined) throw Object.assign(new Error(`The library cannot change now: ${reason}`), { code: 'bot/read-only' })
  }
  // This device's anonymous id, made the first time it writes one.
  async function deviceIdOf() {
    if (deviceId !== undefined) return deviceId
    const saved = await readFile(join(home, 'device.json'), 'utf8').then(JSON.parse, (error) => {
      if (!isMissing(error)) warn('ds-bot: %s could not be read: %s', join(home, 'device.json'), error?.message ?? error)
      return undefined
    })
    if (typeof saved?.id === 'string' && DEVICE.test(saved.id)) return deviceId = saved.id
    if (canWrite() !== undefined) return undefined
    deviceId = `device-${randomBytes(4).toString('hex')}`
    await writeWhole(join(home, 'device.json'), `${JSON.stringify({ id: deviceId }, null, 2)}\n`)
    return deviceId
  }
  // A change is always later than the one before it, even on a clock that stood still.
  const latestOf = record => Math.max(recordUpdatedAt(record), record.deletedAt ?? 0, record.restored?.at ?? 0)
  const tick = (existing) => (existing === undefined ? now() : Math.max(now(), latestOf(existing) + 1))

  async function put(name, input) {
    const scope = libraryScope(name)
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw invalid('A record is an object')
    const { id } = input
    if (id !== undefined && !isRecordId(id)) throw invalid('A record id is a UUID')
    return serial(async () => {
      assertWritable()
      await ensureCatalog()
      const existing = id === undefined ? undefined : await readEntry(entryOf(scope, id))
      const device = await deviceIdOf()
      const at = tick(existing)
      const dirty = new Set([scope])
      if (input.deleted === true) {
        if (existing === undefined || existing.deleted) throw invalid('No such record to delete')
        // A delete may say why it was made, in fields of its own.
        const { restored: _restored, extra, ...kept } = existing
        const noted = { ...extra, ...extrasOf(input) }
        const record = { ...kept, ...(Object.keys(noted).length > 0 ? { extra: noted } : {}), deleted: true, deletedAt: at, deletedBy: device }
        await store(scope, record, dirty)
        await writeIndexes(dirty)
        return { ...entryOf(scope, id).meta }
      }
      if (existing?.deleted === true && input.deleted !== false) throw invalid('This record was deleted. Pass deleted: false to restore it.')
      // A summary the record took from its body follows a new body; one given to it stays.
      const keepsSummary = existing !== undefined && existing.summary !== summarize(existing.body)
      const next = normalizeRecord({
        ...existing?.extra, ...extrasOf(input),
        id, scope, type: input.type ?? existing?.type,
        title: input.title ?? existing?.title,
        body: input.body ?? existing?.body ?? '',
        ...(keepsSummary ? { summary: input.summary ?? existing.summary } : { summary: input.summary }),
        sources: input.sources ?? existing?.sources ?? [],
        created: existing?.created, updated: existing?.updated,
      }, { now: at, device })
      for (const field of FIELDS) {
        if (existing === undefined || next[field] !== existing[field]) next.updated[field] = { at, device }
      }
      if (!keepsSummary) next.updated.summary = { ...next.updated.body }
      if (existing?.deleted === true) next.restored = { at, device }
      else if (existing?.restored !== undefined) next.restored = { ...existing.restored }
      if (existing !== undefined && !existing.deleted && serializeRecord(next) === serializeRecord(existing)) return { ...entryOf(scope, next.id).meta }
      await store(scope, next, dirty)
      await writeIndexes(dirty)
      return { ...entryOf(scope, next.id).meta }
    })
  }

  async function merge(name, records) {
    const scope = libraryScope(name)
    if (!Array.isArray(records)) throw invalid('A merge takes a list of records')
    const incoming = records.map((record) => {
      if (record === null || typeof record !== 'object' || Array.isArray(record)) throw invalid('A record is an object')
      if (record.scope !== undefined && scopeOf(record.scope) !== scope) throw invalid(`A record merges into its own scope (${record.scope}); this merge is for ${scope}`)
      return normalizeRecord({ ...record, scope })
    })
    const summary = { added: [], updated: [], removed: [], conflicts: [] }
    const note = (list, id) => { if (!list.includes(id)) list.push(id) }
    // One record at a time in the serial line: each is merged into what is on disk when
    // its turn comes, never into a snapshot taken before another change landed.
    for (const record of [...incoming].sort((left, right) => byText(left.id, right.id))) {
      await serial(async () => {
        assertWritable()
        await ensureCatalog()
        const result = mergeRecords(await readEntry(entryOf(scope, record.id)), record)
        const dirty = new Set([scope])
        if (result.write) await store(scope, result.record, dirty)
        if (result.conflict !== undefined) {
          const file = `${result.conflict.id}-${result.conflict.other.device}-${result.conflict.at}.md`
          await writeWhole(join(conflictsDir, file), conflictFile(result.conflict))
          summary.conflicts.push({ id: result.conflict.id, fields: [...result.conflict.fields], file: POSIX(relative(home, join(conflictsDir, file))) })
        }
        if (result.state === 'added') note(summary.added, record.id)
        else if (result.write) note(result.state === 'deleted' ? summary.removed : summary.updated, record.id)
        await writeIndexes(dirty)
      })
    }
    return summary
  }

  // The index catches up with the catalog by content hash, so a record that did not
  // change is not read again.
  async function syncIndex(index) {
    const wanted = new Map()
    for (const [scope, entries] of catalog) {
      for (const entry of entries.values()) if (!entry.dead) wanted.set(keyOf(scope, entry.id), entry)
    }
    const have = index.rows()
    const removals = []
    for (const key of have.keys()) if (!wanted.has(key)) removals.push(key.split('\n'))
    const additions = []
    for (const [key, entry] of wanted) {
      if (have.get(key) === entry.meta.contentHash) continue
      const record = await readEntry(entry)
      if (record !== undefined && !record.deleted) additions.push({ scope: record.scope, id: record.id, hash: entry.meta.contentHash, title: record.title, summary: record.summary, body: record.body })
    }
    if (removals.length > 0 || additions.length > 0) index.replace(removals, additions)
  }
  const searchIndexOf = () => {
    if (indexOpening !== undefined) return indexOpening
    // The opening closes over itself: a result that is no longer the current opening
    // belongs to a plugin that was disposed or an index that was rebuilt meanwhile.
    const opening = indexOpening = openIndex({ file: join(root, '.index', 'library.sqlite'), warn }).then((index) => {
      if (disposed || indexOpening !== opening) return index?.close() ?? null
      searchIndex = index
      return index
    }, (error) => {
      if (indexOpening === opening) indexOpening = undefined
      warn('ds-bot: no library index, search reads every record: %s', error?.message ?? error)
      return null
    })
    return opening
  }

  // The limit is the third argument, as the design note names it, or `{ limit }`.
  const limitOf = (options) => (Number.isFinite(options) ? options : options?.limit)

  async function search(name, query, options) {
    const scope = libraryScope(name)
    await ensureCatalog()
    const terms = termsOf(query)
    const limit = limitOf(options)
    const size = Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), SEARCH_MAX)) : SEARCH_DEFAULT
    const entries = visible(scope)
    if (terms.length === 0 || entries.length === 0) return []
    // The index narrows the records to those holding a word it can match; the rest is
    // read. Without one, every record the scope sees is read.
    const index = await searchIndexOf()
    let candidates = entries
    if (index !== null) {
      await serial(async () => { if (!disposed) await syncIndex(index) })
      const keys = index.candidates([...new Set(entries.map(entry => entry.scope))], [...new Set(entries.map(entry => entry.id))], terms)
      if (keys !== null) candidates = entries.filter(entry => keys.has(keyOf(entry.scope, entry.id)))
    }
    const docs = await Promise.all(candidates.map(async (entry) => {
      const record = await readEntry(entry)
      return record === undefined || record.deleted ? undefined : { id: record.id, title: record.title, summary: record.summary, body: record.body, updatedAt: recordUpdatedAt(record), entry }
    }))
    return rankHits(docs.filter(Boolean), terms).slice(0, size).map(({ doc, score }) => ({ ...doc.entry.meta, score }))
  }

  async function reindex() {
    await serial(async () => {
      searchIndex?.close()
      searchIndex = undefined
      indexOpening = undefined
      catalog = undefined
      catalogOpening = undefined
      await rm(join(root, '.index'), { recursive: true, force: true })
      await ensureCatalog()
      const index = await searchIndexOf()
      if (index !== null) await syncIndex(index)
    })
  }

  async function close() {
    disposed = true
    await queue.catch(() => {})
    searchIndex?.close()
    searchIndex = undefined
  }

  return {
    root,
    get: async (name, id) => {
      const scope = libraryScope(name)
      if (!isRecordId(id)) return undefined
      await ensureCatalog()
      for (const each of chainOf(scope)) {
        const entry = entryOf(each, id)
        if (entry === undefined) continue
        const record = await readEntry(entry)
        return record !== undefined && !record.deleted ? record : undefined
      }
      return undefined
    },
    put,
    list: async (name, filter = {}) => {
      const scope = libraryScope(name)
      if (filter === null || typeof filter !== 'object') throw invalid('A filter is an object')
      if (filter.deleted !== undefined && typeof filter.deleted !== 'boolean') throw invalid('The deleted filter is true or false')
      // `deleted: true` lists the tombstones instead of the live records.
      const tombs = filter.deleted === true
      await ensureCatalog()
      let entries = visible(scope, tombs)
      if (filter.type !== undefined) {
        if (!TYPES.includes(filter.type)) throw invalid('A record type is one of knowledge, doc, term')
        entries = entries.filter(entry => entry.meta.type === filter.type)
      }
      if (Number.isFinite(filter.limit)) entries = entries.slice(0, Math.max(0, Math.trunc(filter.limit)))
      const rows = await Promise.all(entries.map(entry => (filter.bodies === true ? readEntry(entry) : { ...entry.meta })))
      return rows.filter(row => row !== undefined && row.deleted === tombs)
    },
    search,
    merge,
    reindex,
    device: () => serial(deviceIdOf),
    close,
  }
}
