// The unified data source's host side: a file-first Markdown shelf behind the
// list/read/write/remove interface. Records are Anbot's own or a project's (keyed by
// the trusted folder's path), in four kinds. Bots use it through an ordinary skill
// and file reads; this module adds no tool and no prompt text.
import { realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { within } from '../folders.js'
import { merge } from './merge.js'
import { isKind, isRecordId, scopeOf } from './record.js'
import { createFileShelf, readShelfSnapshot } from './store.js'

const refuse = (message, code = 'bot/invalid') => Object.assign(new Error(message), { code })
const PROJECT_PREFIX = 'project:'

const visibleSame = (left, right) => left !== undefined && right !== undefined
  && left.kind === right.kind && left.scope === right.scope && left.title === right.title && left.body === right.body
  && left.createdAt === right.createdAt && left.updatedAt === right.updatedAt

export function install(rt) {
  const dir = join(rt.home, 'knowledge')
  const shelf = createFileShelf({ dir, warn: (...args) => rt.warn?.(...args) })

  // Package 0 fills this hook: a project scope is trusted only when the folder is.
  // Until it exists every absolute folder path is accepted.
  const trusted = async (scope) => {
    if (scope === 'anbot' || !scope.startsWith(PROJECT_PREFIX)) return true
    const check = rt.knowledgeProjectTrust
    if (typeof check !== 'function') return true
    return (await check(scope.slice(PROJECT_PREFIX.length))) !== false
  }

  const shelfPathOf = async (value) => {
    if (typeof value !== 'string' || value.trim() === '' || !isAbsolute(value)) throw refuse('Choose the other shelf folder')
    const root = await realpath(rt.home).catch(() => resolve(rt.home))
    const target = await realpath(resolve(value)).catch(() => undefined)
    if (target === undefined) throw refuse('That shelf folder is not there')
    if (!within(target, root)) throw refuse('Only a shelf inside the Anbot data directory can be merged')
    return target
  }

  const endpoint = async (name, payload, { remote = false } = {}) => {
    const body = payload !== null && typeof payload === 'object' ? payload : {}
    switch (name) {
      case 'knowledge-list': {
        const scope = scopeOf(body.scope)
        if (scope === undefined) throw refuse('Choose a scope: anbot or project:<folder>')
        if (body.kind !== undefined && !isKind(body.kind)) throw refuse('Unknown record kind')
        return { records: await shelf.list({ scope, kind: body.kind }) }
      }
      case 'knowledge-read': {
        if (!isRecordId(body.id)) throw refuse('Unknown record id')
        const record = await shelf.read(body.id)
        if (record === undefined) throw refuse('This record is not there', 'bot/not-found')
        return { record }
      }
      case 'knowledge-write': {
        if (remote) throw refuse('Knowledge is written on the computer', 'bot/refused')
        const scope = body.scope === undefined ? undefined : scopeOf(body.scope)
        if (body.scope !== undefined && scope === undefined) throw refuse('Choose a scope: anbot or project:<folder>')
        if (scope !== undefined && !await trusted(scope)) throw refuse('This folder is not a trusted project')
        return { record: await shelf.write({ ...body, ...(scope === undefined ? {} : { scope }) }) }
      }
      case 'knowledge-remove': {
        if (remote) throw refuse('Knowledge is removed on the computer', 'bot/refused')
        if (!isRecordId(body.id)) throw refuse('Unknown record id')
        return { removed: await shelf.remove(body.id) }
      }
      case 'knowledge-merge': {
        if (remote) throw refuse('Shelves are merged on the computer', 'bot/refused')
        const otherDir = await shelfPathOf(body.otherShelfPath)
        const before = await shelf.snapshot()
        const other = await readShelfSnapshot(otherDir)
        const merged = merge(before, other)
        await shelf.replaceSnapshot(merged)
        const beforeIds = new Map(before.records.map(record => [record.id, record]))
        const afterIds = new Map(merged.records.map(record => [record.id, record]))
        const liveBefore = new Set([...beforeIds.keys(), ...other.records.map(record => record.id)])
        const added = []
        const updated = []
        for (const [id, record] of afterIds) {
          if (!beforeIds.has(id)) added.push(id)
          else if (!visibleSame(beforeIds.get(id), record)) updated.push(id)
        }
        const removed = [...liveBefore].filter(id => !afterIds.has(id))
        return {
          added,
          updated,
          removed,
          conflicts: merged.conflicts.map(conflict => ({
            id: conflict.id,
            kind: conflict.kind,
            scope: conflict.scope,
            title: conflict.title,
            fields: conflict.fields,
            file: `conflicts/${conflict.id}.md`,
          })),
          records: merged.records.length,
          tombstones: merged.tombstones.length,
        }
      }
      default:
        throw refuse('Unknown knowledge endpoint', 'bot/not-found')
    }
  }

  Object.assign(rt, {
    knowledgeDir: dir,
    knowledgeStore: shelf,
    knowledgeReindex: () => shelf.reindex(),
    knowledgeEndpoint: endpoint,
  })
  // The first listing builds the index from the directory; this scan only makes a
  // corrupt file known at start, before a page asks for the list.
  void shelf.reindex().catch(error => rt.warn?.('ds-bot: knowledge index failed at start: %s', error?.message ?? error))
}
