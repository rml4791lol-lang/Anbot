// One record of the unified data source: a stable id, a kind and a scope in the
// Markdown header, and the body as the rest of the file. Every field carries the
// timestamp of its value and the timestamps it descends from, so a merge of two
// copies can tell "this side edited" from "both sides edited" without a CRDT.
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'

export const KINDS = ['memory', 'glossary', 'knowledge', 'document']
const KIND_SET = new Set(KINDS)
export const FIELDS = ['title', 'body', 'kind', 'scope']
// A field whose value changed only a few edits ago is still told apart from a
// concurrent edit; older ancestry beyond this is treated as unrelated.
const HISTORY_MAX = 64
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/
const ANBOT_SCOPE = 'anbot'
const PROJECT_PREFIX = 'project:'

export const newRecordId = () => `kn_${randomUUID().replace(/-/g, '')}`

export const isRecordId = value => typeof value === 'string' && ID_PATTERN.test(value)
export const isKind = value => typeof value === 'string' && KIND_SET.has(value)

// `anbot` is Anbot's own scope; a project scope is keyed by the folder's absolute
// path. The returned string is the one stored in the record and the one compared.
export function scopeOf(value) {
  if (value === ANBOT_SCOPE) return ANBOT_SCOPE
  if (typeof value !== 'string' || !value.startsWith(PROJECT_PREFIX)) return undefined
  const path = value.slice(PROJECT_PREFIX.length)
  if (path === '' || !isAbsolute(path)) return undefined
  return `${PROJECT_PREFIX}${resolve(path)}`
}

export function titleOf(value) {
  if (typeof value !== 'string') return undefined
  const title = value.trim()
  return title === '' ? undefined : title
}

export function fieldMeta(at, history = []) {
  return { at, history: trimHistory(history) }
}

export function trimHistory(history) {
  const seen = new Set()
  const kept = []
  for (const at of history) {
    if (!Number.isFinite(at) || seen.has(at)) continue
    seen.add(at)
    kept.push(at)
  }
  return kept.slice(-HISTORY_MAX)
}

export function recordUpdatedAt(fields, createdAt) {
  let updatedAt = createdAt
  for (const name of FIELDS) {
    const at = fields?.[name]?.at
    if (Number.isFinite(at) && at > updatedAt) updatedAt = at
  }
  return updatedAt
}

export function recordMeta(record) {
  return {
    id: record.id,
    kind: record.kind,
    scope: record.scope,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function headerValue(raw) {
  const text = raw.trim()
  if (text.startsWith('"') || text.startsWith('{') || text.startsWith('[')) {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text)
  return text
}

const numberList = value => (Array.isArray(value) ? value.filter(item => Number.isFinite(item)) : [])

// A record file: `---` header, the values and per-field metadata, `---`, body.
// Missing per-field metadata is read as one timestamp at the record's `updatedAt`.
export function parseRecord(raw) {
  if (typeof raw !== 'string') return undefined
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (match === null) return undefined
  const header = {}
  for (const line of match[1].split(/\r?\n/)) {
    const at = line.indexOf(':')
    if (at <= 0) continue
    const key = line.slice(0, at).trim()
    if (!/^[A-Za-z][\w.-]*$/.test(key)) continue
    header[key] = headerValue(line.slice(at + 1))
  }
  const id = header.id
  if (!isRecordId(id)) return undefined
  const kind = isKind(header.kind) ? header.kind : undefined
  if (kind === undefined) return undefined
  const scope = scopeOf(header.scope)
  if (scope === undefined) return undefined
  const title = titleOf(header.title)
  if (title === undefined) return undefined
  const updatedAt = Number.isFinite(header.updatedAt) ? header.updatedAt : undefined
  if (updatedAt === undefined) return undefined
  const createdAt = Number.isFinite(header.createdAt) ? header.createdAt : updatedAt
  let body = raw.slice(match[0].length)
  const saved = header.fields !== null && typeof header.fields === 'object' && !Array.isArray(header.fields) ? header.fields : {}
  const fields = {}
  for (const name of FIELDS) {
    const meta = saved[name]
    const at = Number.isFinite(meta?.at) ? meta.at : updatedAt
    fields[name] = fieldMeta(at, numberList(meta?.history))
  }
  return { id, kind, scope, title, body, createdAt, updatedAt, fields }
}

export function serializeRecord(record) {
  const lines = [
    `id: ${record.id}`,
    `kind: ${record.kind}`,
    `scope: ${JSON.stringify(record.scope)}`,
    `title: ${JSON.stringify(record.title)}`,
    `createdAt: ${record.createdAt}`,
    `updatedAt: ${record.updatedAt}`,
    `fields: ${JSON.stringify(record.fields)}`,
  ]
  const body = typeof record.body === 'string' ? record.body : ''
  return `---\n${lines.join('\n')}\n---\n${body}`
}
