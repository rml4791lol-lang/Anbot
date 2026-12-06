// One record of the unified data source (docs/plans/2026-12-05-unified-data-source.md
// §2): a Markdown file whose frontmatter carries a stable id, a type, a scope, the time
// and device of every field, where the record came from, and whether it was deleted.
// Times are milliseconds in memory and ISO dates in the file, as the design note shows
// them. Nothing here touches the disk.
import { createHash, randomBytes } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { dump, JSON_SCHEMA, load } from 'js-yaml'

export const TYPES = ['knowledge', 'doc', 'term']
export const FIELDS = ['title', 'summary', 'body', 'type', 'scope']
export const TITLE_MAX = 200
export const SUMMARY_MAX = 200
export const BODY_MAX = 512 * 1024
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const DEVICE = /^[\w-]{1,64}$/
const SOURCE_KIND = /^[a-z][a-z0-9-]{0,31}$/
const PROJECT_ID = /^[\w][\w.-]{0,127}$/
const MEMORY_KEY = /^[\w.-]{1,128}$/
// The name space of the ids given to documents bundled with Anbot, so that two devices
// with the same bundle give the same document the same id.
const NAMESPACE = '1b6f0c2e-5d3a-4b7e-9f21-0c4a8d6e1f37'
const HEADER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
// Keys stay in the record's own order, long lines are not folded, and a date stays a
// plain string: the core schema would quote it as if it could be read back as a date.
const DUMP = { lineWidth: -1, noCompatMode: true, sortKeys: false, schema: JSON_SCHEMA }
// The keys a record has of its own; any other key of the header is kept, unread, in `extra`.
export const RECORD_KEYS = ['id', 'type', 'scope', 'title', 'summary', 'body', 'created', 'updated', 'sources', 'device', 'deleted', 'deletedAt', 'deletedBy', 'restored']
const TYPE_DIRS = { knowledge: 'knowledge', doc: 'docs', term: 'glossary' }

export const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const refused = (message, cause) => invalid(cause === undefined ? message : `${message} (${String(cause).slice(0, 120)})`)

const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
const uuidOf = bytes => {
  const digits = hex(bytes)
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}-${digits.slice(16, 20)}-${digits.slice(20)}`
}

export const isRecordId = value => typeof value === 'string' && ID.test(value)

// UUIDv7: the first 48 bits are the time, so ids sort by creation.
export function newRecordId() {
  const bytes = randomBytes(16)
  bytes.writeUIntBE(Date.now(), 0, 6)
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return uuidOf(bytes)
}

// A UUIDv5-shaped id for a name, the same on every device.
export function recordIdFor(name) {
  const bytes = createHash('sha1').update(`${NAMESPACE}${name}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return uuidOf(bytes)
}

// A scope's kind: the library's (`anbot`, `shared`, `project`) or one of memory.js's
// (`team`, `bot`, `group`).
export function scopeKind(value) {
  if (value === 'anbot' || value === 'shared') return value
  if (value === 'team') return 'team'
  if (typeof value !== 'string') return undefined
  const at = value.indexOf(':')
  if (at <= 0) return undefined
  const key = value.slice(at + 1)
  if (key === '') return undefined
  if (value.startsWith('project:')) return 'project'
  if (MEMORY_KEY.test(key) && value.startsWith('bot:')) return 'bot'
  if (MEMORY_KEY.test(key) && value.startsWith('group:')) return 'group'
  return undefined
}

// The scope as the record stores it. Memory scopes are not the library's, and memory.js
// keeps them; a project is named by an id or by its folder's absolute path.
export function scopeOf(value) {
  const kind = scopeKind(value)
  if (kind === undefined || kind === 'team' || kind === 'bot' || kind === 'group') return undefined
  if (kind !== 'project') return value
  const key = value.slice('project:'.length)
  if (isAbsolute(key)) return `project:${resolve(key)}`
  return PROJECT_ID.test(key) ? value : undefined
}

const projectKeyOf = scope => scope.slice('project:'.length)
const projectDirOf = (scope) => {
  const key = projectKeyOf(scope)
  return PROJECT_ID.test(key) ? key : `p-${createHash('sha256').update(key).digest('hex').slice(0, 16)}`
}
// The folder of a scope under `library/`; the path of a project scope, for a person reading.
export const scopeDir = scope => (scope === 'anbot' ? 'scopes/anbot' : scope === 'shared' ? 'scopes/shared' : `scopes/projects/${projectDirOf(scope)}`)
export const projectPathOf = scope => (isAbsolute(projectKeyOf(scope)) ? projectKeyOf(scope) : null)
export const typeDir = type => TYPE_DIRS[type]

// The ASCII words of a title: a few, and short, so the file name stays readable.
export function slugOf(title) {
  const words = String(title ?? '').normalize('NFKC').toLowerCase().match(/[a-z0-9]+/g) ?? []
  const kept = []
  for (const word of words) {
    if (kept.length >= 5 || kept.join('-').length + word.length + 1 > 28) break
    kept.push(word)
  }
  return kept.join('-')
}

export const fileNameOf = record => `${record.id}${slugOf(record.title) ? `-${slugOf(record.title)}` : ''}.md`

export function idOfFileName(name) {
  if (typeof name !== 'string') return undefined
  const found = /^([0-9a-f-]{36})(?:-[a-z0-9-]*)?\.md$/.exec(name)
  return found !== null && isRecordId(found[1]) ? found[1] : undefined
}

// What a record says, without when or where it was written.
export const contentHashOf = record => createHash('sha256')
  .update(JSON.stringify([record.type, record.scope, record.title, record.summary, record.body]))
  .digest('hex')

export function summarize(body) {
  const paragraph = []
  let fenced = false
  for (const line of String(body ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced || /^\s{0,3}(#{1,6}\s|<!--.*-->\s*$)/.test(line)) continue
    if (line.trim() === '') {
      if (paragraph.length > 0) break
      continue
    }
    paragraph.push(line)
  }
  const text = paragraph.join(' ').replace(/\s+/g, ' ').trim()
  return text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX - 1)}…` : text
}

const timeOf = (value, fallback, what) => {
  if (value === undefined || value === null || value === '') return fallback
  const ms = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : Date.parse(value)
  if (!Number.isFinite(ms)) throw refused(`${what} is a time`, value)
  return ms
}
const iso = ms => new Date(ms).toISOString()
const textOf = (value) => {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw invalid('A record has text in its text fields')
  return value.replace(/\s+/g, ' ').trim()
}

// Checks a record and brings it to one shape, whichever way it came in: a caller's
// object or a parsed header. A field with no version of its own takes the latest version
// the record states, else its creation time, else now.
export function normalizeRecord(input, { now = Date.now(), device } = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw invalid('A record is an object')
  const id = input.id ?? newRecordId()
  if (!isRecordId(id)) throw refused('A record id is a UUID', input.id)
  if (input.type === 'norm') throw invalid('Norms are not part of the library yet')
  if (input.type === 'memory') throw invalid('Memory is kept by memory.js; write it through a memory scope')
  if (!TYPES.includes(input.type)) throw refused('A record type is one of knowledge, doc, term', input.type)
  const scope = scopeOf(input.scope)
  if (scope === undefined) throw refused('A record needs a scope: anbot, shared or project:<id>', input.scope)
  const title = textOf(input.title) ?? ''
  if (title === '') throw invalid('A record needs a title')
  if (title.length > TITLE_MAX) throw invalid(`A title holds at most ${TITLE_MAX} characters`)
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') throw refused('A record body is text', input.body)
  const body = input.body ?? ''
  if (body.length > BODY_MAX) throw invalid(`A record body holds at most ${BODY_MAX} characters`)
  const stated = textOf(input.summary)
  const summary = stated === undefined || stated === '' ? summarize(body) : (stated.length > SUMMARY_MAX ? `${stated.slice(0, SUMMARY_MAX - 1)}…` : stated)
  const who = input.device ?? device
  if (typeof who !== 'string' || !DEVICE.test(who)) throw refused('A device id has letters, digits, _ or -', who)

  const statedTimes = []
  for (const field of FIELDS) {
    const version = input.updated?.[field]
    if (version !== undefined && version !== null) statedTimes.push(timeOf(version.at, undefined, `updated.${field}.at`) ?? NaN)
  }
  if (statedTimes.some(at => Number.isNaN(at))) throw invalid('A field version is { at, device } with its time')
  const latest = statedTimes.length > 0 ? Math.max(...statedTimes) : undefined
  const created = timeOf(input.created, latest ?? now, 'created')
  // A summary taken from the body is part of the body: it has the body's version, so a
  // merge sees one change where the person made one.
  const updated = {}
  for (const field of FIELDS) {
    const version = input.updated?.[field] ?? {}
    const writer = version.device ?? who
    if (typeof writer !== 'string' || !DEVICE.test(writer)) throw refused('A device id has letters, digits, _ or -', writer)
    updated[field] = { at: timeOf(version.at, latest ?? created, `updated.${field}.at`), device: writer }
  }
  if (stated === undefined || stated === '') updated.summary = { ...updated.body }

  const sources = []
  for (const source of Array.isArray(input.sources) ? input.sources : []) {
    if (source === null || typeof source !== 'object' || typeof source.kind !== 'string' || !SOURCE_KIND.test(source.kind)) throw refused('A source is { kind, ref } with a lower-case kind', source?.kind)
    const ref = textOf(source.ref)
    if (ref === undefined || ref === '' || ref.length > 500) throw refused('A source names where the record came from', source?.ref)
    sources.push({ kind: source.kind, ref })
  }

  const deleted = input.deleted === true
  const deletedAt = deleted ? timeOf(input.deletedAt, undefined, 'deletedAt') : undefined
  if (deleted && deletedAt === undefined) throw invalid('A deleted record says when it was deleted (deletedAt)')
  const deletedBy = deleted ? (input.deletedBy ?? who) : undefined
  if (deleted && (typeof deletedBy !== 'string' || !DEVICE.test(deletedBy))) throw refused('deletedBy is a device id', deletedBy)
  const restored = input.restored === undefined || input.restored === null ? undefined : input.restored
  const restoredAt = restored === undefined ? undefined : timeOf(restored.at, undefined, 'restored.at')
  if (restored !== undefined && restoredAt === undefined) throw invalid('A restored record says when it was restored (restored.at)')

  const record = { id, type: input.type, scope, title, summary, body, created, updated, sources, device: who, deleted }
  if (deleted) Object.assign(record, { deletedAt, deletedBy })
  if (restored !== undefined) record.restored = { at: restoredAt, device: restored.device ?? who }
  const extra = Object.fromEntries(Object.entries(input).filter(([key]) => !RECORD_KEYS.includes(key)))
  if (Object.keys(extra).length > 0) record.extra = extra
  return record
}

// The file of a record: the header as the design note writes it, then the body.
export function serializeRecord(record) {
  const { body, extra = {} } = record
  const head = {
    id: record.id,
    type: record.type,
    scope: record.scope,
    title: record.title,
    summary: record.summary,
    created: iso(record.created),
    updated: Object.fromEntries(FIELDS.map(field => [field, { at: iso(record.updated[field].at), device: record.updated[field].device }])),
    sources: record.sources,
    device: record.device,
    deleted: record.deleted,
    ...(record.deleted ? { deletedAt: iso(record.deletedAt), deletedBy: record.deletedBy } : {}),
    ...(record.restored === undefined ? {} : { restored: { at: iso(record.restored.at), device: record.restored.device } }),
    ...extra,
  }
  return `---\n${dump(head, DUMP)}---\n${body}`
}

// The record in a file. Throws `bot/invalid` for what cannot be a record.
export function parseRecord(raw) {
  if (typeof raw !== 'string') throw invalid('A record is text')
  const match = HEADER.exec(raw)
  if (match === null) throw invalid('A record starts with a frontmatter header')
  let header
  try {
    header = load(match[1], { schema: JSON_SCHEMA })
  } catch (error) {
    throw refused('The record header is not YAML', error?.reason ?? error?.message)
  }
  if (header === null || typeof header !== 'object' || Array.isArray(header)) throw invalid('The record header is a list of fields')
  // JSON_SCHEMA reads `null` as null; every optional field reads absent the same way.
  const input = Object.fromEntries(Object.entries(header).filter(([, value]) => value !== null))
  return normalizeRecord({ ...input, body: typeof input.body === 'string' ? input.body : raw.slice(match[0].length) })
}

export const recordUpdatedAt = record => Math.max(record.created, ...FIELDS.map(field => record.updated[field].at))

// What a list shows: the record without its body and without the per-field versions,
// which only a merge reads. Times are milliseconds, as everywhere in the interface.
export const metaOf = record => {
  const { body: _body, extra, updated: _updated, created, deletedAt, ...meta } = record
  return {
    ...meta,
    ...extra,
    createdAt: created,
    updatedAt: recordUpdatedAt(record),
    ...(record.deleted ? { deletedAt } : {}),
    contentHash: contentHashOf(record),
  }
}
