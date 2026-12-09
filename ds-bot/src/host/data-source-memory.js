// The data source's memory adapter: the memory scopes (`team`, `bot:<id>`, `group:<id>`)
// behind the five methods of rt.dataSource. memory.js stays the only writer of memory
// (ADR-006): every change here is one of its own changes, with the checks of the tools
// and a row in its change log, and this file writes no memory file itself.
//
// An entry is a record view, as the design note says: its id is the entry's id and its
// time the day it was added, which is all an entry keeps. A merge keeps the four rules as
// far as that goes. The same entry again is a no-op. A later day wins. Two changes on one
// day keep the larger text on both devices and leave the other in a conflict file. A
// delete made through the data source is remembered here, so a copy that still has the
// entry does not bring it back; an entry removed by bot_forget or the memory panel is
// not, because memory.js keeps no tombstones.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanDay, cleanEntry, cleanTopic, entryId, isEntryId, newEntryId, squash } from '../features/memory/host/memory-entries.js'
import { rankEntries } from '../features/memory/host/memory-search.js'
import { writeWhole } from './data-source/files.js'
import { conflictFile } from './data-source/merge.js'
import { invalid, metaOf, recordUpdatedAt } from './data-source/record.js'
import { SEARCH_DEFAULT, SEARCH_MAX, termsOf } from './data-source/search.js'

const SOURCE = 'unified data source'
// Entries say no device; the text alone decides between two changes of one day.
const DEVICE = 'memory'
const META_KEYS = ['by', 'source', 'until', 'pinned']
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const utcDay = ms => new Date(ms).toISOString().slice(0, 10)
const dayMs = (day) => {
  const clean = cleanDay(day)
  return clean === undefined ? 0 : Date.parse(`${clean}T00:00:00Z`)
}
const dayOf = entry => cleanDay(entry.meta.added) ?? ''

export function createMemorySource({ home, rt, TEAM, ownScope, groupScope, settled, searchEntries, addEntry, replaceEntry, removeEntry, userEntry, entryProblem, today, USER }) {
  const conflictsDir = join(home, 'library', 'conflicts')
  // The entries this device deleted through the data source: `scope\nid` → when.
  const markerPath = join(home, 'library', 'memory-deleted.json')
  let markers
  let markersOpening
  let queue = Promise.resolve()
  const serial = (run) => {
    const task = queue.then(run, run)
    queue = task.catch(() => {})
    return task
  }
  const markersOf = () => markersOpening ??= (async () => {
    const map = new Map()
    try {
      const saved = JSON.parse(await readFile(markerPath, 'utf8'))
      for (const [key, value] of Object.entries(saved?.entries ?? {})) {
        if (value !== null && typeof value === 'object' && typeof value.day === 'string') map.set(key, value)
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') rt.warn('ds-bot: %s could not be read: %s', markerPath, error?.message ?? error)
    }
    return markers = map
  })()
  const saveMarkers = () => writeWhole(markerPath, `${JSON.stringify({ version: 1, entries: Object.fromEntries(markers) }, null, 2)}\n`)

  function scopeOf(key) {
    if (key === 'team') return TEAM
    if (key.startsWith('bot:')) {
      if (rt.botOf(key.slice(4)) === undefined) throw invalid('Unknown Bot')
      return ownScope(key.slice(4))
    }
    if (rt.roomOf(key.slice(6)) === undefined) throw invalid('Unknown group chat')
    return groupScope(key.slice(6))
  }
  const labelOf = key => (key === 'team' ? 'the team memory' : key.startsWith('group:') ? 'the group memory' : `${rt.botOf(key.slice(4))?.name ?? 'that Bot'}'s memory`)
  const entriesOf = scope => settled(() => searchEntries(scope))
  const find = (entries, id) => entries.find(entry => entryId(entry) === id)

  function viewOf(key, entry) {
    const version = { at: dayMs(entry.meta.added), device: DEVICE }
    const { id: _id, ...extra } = entry.meta
    return {
      id: entryId(entry),
      type: 'memory',
      scope: key,
      title: entry.text,
      summary: '',
      body: entry.text,
      created: version.at,
      updated: { title: version, summary: version, body: version, type: version, scope: version },
      sources: [{ kind: 'memory', ref: entry.file.topic === undefined ? 'MEMORY.md' : `${entry.file.topic}.md` }],
      device: DEVICE,
      ...(Object.keys(extra).length === 0 ? {} : { extra }),
    }
  }
  const metaOfView = view => ({ ...metaOf(view), ...(view.extra === undefined ? {} : { extra: view.extra }) })
  const limitOf = (options, fallback) => (Number.isFinite(options) ? options : options?.limit) ?? fallback

  async function put(key, input) {
    const scope = scopeOf(key)
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw invalid('A record is an object')
    if (input.type !== undefined && input.type !== 'memory') throw invalid('A memory scope holds records of type memory')
    const topic = input.topic === undefined || input.topic === null ? undefined : cleanTopic(input.topic)
    if (input.topic !== undefined && topic === undefined) throw invalid('A topic name has letters, digits, _ or -')
    const label = labelOf(key)
    return serial(async () => {
      const id = input.id === undefined ? undefined : String(input.id).toLowerCase()
      const local = id === undefined ? undefined : find(await entriesOf(scope), id)
      const markerKey = id === undefined ? undefined : `${key}\n${id}`
      if (input.deleted === true) {
        if (local === undefined) throw invalid('No such record to delete')
        await removeEntry({ scope, topic: local.file.topic, match: { id, hasMetaId: true }, actor: USER, label })
        const remembered = await markersOf()
        const deleted = { day: dayOf(local), at: Date.now(), by: (await rt.dataSource.device()) ?? DEVICE, text: local.text }
        remembered.set(markerKey, deleted)
        await saveMarkers()
        return { ...metaOfView(viewOf(key, local)), deleted: true, deletedAt: deleted.at, deletedBy: deleted.by }
      }
      const text = userEntry(input.body ?? input.text)
      // A new entry takes the id memory.js gives; a named id only brings back a deleted
      // entry, and only when asked to.
      const remembered = id === undefined ? undefined : await markersOf()
      if (id !== undefined && local === undefined && !remembered.has(markerKey)) throw invalid('No such record')
      if (id !== undefined && local === undefined && input.deleted !== false) throw invalid('This record was deleted. Pass deleted: false to restore it.')
      const fresh = id ?? newEntryId(await entriesOf(scope))
      const meta = { source: SOURCE, by: 'user', added: today() }
      if (local === undefined) await addEntry({ scope, topic, text, meta: { ...meta, id: fresh }, actor: USER, label })
      else if (local.text !== text) await replaceEntry({ scope, topic: local.file.topic, match: { id, hasMetaId: true }, text, meta, actor: USER, label })
      if (remembered?.has(markerKey)) {
        remembered.delete(markerKey)
        await saveMarkers()
      }
      // The same words may already be there under another id; memory.js adds no copy.
      const saved = find(await entriesOf(scope), fresh) ?? (await entriesOf(scope)).find(entry => squash(entry.text) === squash(text))
      return metaOfView(viewOf(key, saved))
    })
  }

  // What another copy sends: the entry's id and words, the day it was added, who wrote it.
  function incomingOf(key, record) {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) throw invalid('A record is an object')
    if (record.type !== undefined && record.type !== 'memory') throw invalid('A memory scope takes records of type memory')
    if (record.scope !== undefined && record.scope !== key) throw invalid(`A record merges into its own scope (${record.scope}); this merge is for ${key}`)
    const id = typeof record.id === 'string' ? record.id.toLowerCase() : ''
    if (!isEntryId(id)) throw invalid('A memory record carries the short id of its entry')
    const text = cleanEntry(record.body ?? record.text ?? record.title ?? '')
    const problem = entryProblem(text)
    if (problem) throw invalid(problem)
    const extra = record.extra ?? record.meta ?? {}
    const meta = Object.fromEntries(META_KEYS.filter(name => typeof extra[name] === 'string').map(name => [name, extra[name]]))
    const ref = record.sources?.[0]?.ref
    const day = cleanDay(extra.added) ?? (Number.isFinite(record.created) ? utcDay(record.created) : undefined)
    return {
      id, text, day, meta,
      topic: typeof ref === 'string' && ref !== 'MEMORY.md' && ref.endsWith('.md') ? cleanTopic(ref.slice(0, -3)) : undefined,
    }
  }

  async function merge(key, records) {
    const scope = scopeOf(key)
    if (!Array.isArray(records)) throw invalid('A merge takes a list of records')
    const summary = { added: [], updated: [], removed: [], conflicts: [] }
    const label = labelOf(key)
    for (const record of records.map(item => incomingOf(key, item))) {
      const { id } = record
      await serial(async () => {
        const marker = (await markersOf()).get(`${key}\n${id}`)
        const local = find(await entriesOf(scope), id)
        // Deleted here. The delete stands; a copy changed after it is kept for the person.
        if (marker !== undefined) {
          if (record.day !== undefined && record.day > marker.day) {
            const kept = { ...viewOf(key, { text: marker.text, meta: { id, added: marker.day }, file: {} }), deleted: true, deletedAt: marker.at, deletedBy: marker.by }
            const other = viewOf(key, { text: record.text, meta: { id, ...record.meta, added: record.day }, file: {} })
            summary.conflicts.push(await keepConflict(key, kept, other, marker.at))
          }
          return
        }
        if (local === undefined) {
          await addEntry({ scope, topic: record.topic, text: record.text, meta: { ...record.meta, id, added: record.day ?? today() }, actor: USER, label })
          if (find(await entriesOf(scope), id) !== undefined) summary.added.push(id)
          return
        }
        const day = dayOf(local)
        if (local.text === record.text || record.day === undefined || record.day < day) return
        // Two changes on one day: the larger text, so both devices keep the same one.
        const sameDay = record.day === day
        if (!sameDay || record.text > local.text) {
          await replaceEntry({ scope, topic: local.file.topic, match: { id, hasMetaId: true }, text: record.text, meta: { ...record.meta, added: record.day }, actor: USER, label })
          summary.updated.push(id)
        }
        if (sameDay) {
          const other = viewOf(key, { text: record.text, meta: { id, ...record.meta, added: record.day }, file: local.file })
          summary.conflicts.push(await keepConflict(key, record.text > local.text ? other : viewOf(key, local), record.text > local.text ? viewOf(key, local) : other, dayMs(day)))
        }
      })
    }
    return summary
  }

  // An id that is not the short form (it cannot be, after incomingOf's check) still
  // names no path: the conflict file takes a hash of it.
  const safeId = id => (isEntryId(id) ? id : createHash('sha256').update(String(id)).digest('hex').slice(0, 12))
  const keepConflict = async (key, kept, other, at) => {
    const file = `${key.replace(':', '-')}-${safeId(kept.id)}-${at}.md`
    await writeWhole(join(conflictsDir, file), conflictFile({ id: kept.id, fields: ['body'], kept, other }))
    return { id: kept.id, fields: ['body'], file: `library/conflicts/${file}` }
  }

  return {
    get: async (key, id) => {
      const scope = scopeOf(key)
      if (typeof id !== 'string') return undefined
      const entry = find(await entriesOf(scope), id.toLowerCase())
      return entry === undefined ? undefined : viewOf(key, entry)
    },
    put,
    list: async (key, filter = {}) => {
      const scope = scopeOf(key)
      if (filter?.type !== undefined && filter.type !== 'memory') return []
      const views = (await entriesOf(scope))
        .map(entry => viewOf(key, entry))
        .sort((left, right) => recordUpdatedAt(right) - recordUpdatedAt(left) || byText(left.id, right.id))
      const limit = limitOf(filter?.limit, views.length)
      const shown = views.slice(0, Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : views.length)
      return filter?.bodies === true ? shown : shown.map(metaOfView)
    },
    search: async (key, query, options) => {
      const scope = scopeOf(key)
      if (termsOf(query).length === 0) return []
      const limit = limitOf(options, SEARCH_DEFAULT)
      const size = Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), SEARCH_MAX)) : SEARCH_DEFAULT
      return rankEntries(await entriesOf(scope), query)
        .slice(0, size)
        .map(({ entry, score }) => ({ ...metaOfView(viewOf(key, entry)), score }))
    },
    merge,
  }
}
