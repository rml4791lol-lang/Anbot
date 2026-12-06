// The unified data source of the host (docs/plans/2026-12-05-unified-data-source.md §1):
// one entrance for memory, knowledge, documents and terms, with five methods. The storage
// sits behind it. Today the library is files under `<data directory>/library/`
// (data-source/library.js), and memory stays where memory.js keeps it.
//
//   rt.dataSource.get(scope, id)                the record, or undefined
//   rt.dataSource.put(scope, record)            create, change, delete (deleted: true), restore
//   rt.dataSource.list(scope, { type, bodies, limit })
//   rt.dataSource.search(scope, query, limit)   records that match, best first
//   rt.dataSource.merge(scope, records)         { added, updated, removed, conflicts }
//
// A caller names the scope; nothing is guessed. `anbot`, `shared` and `project:<id>` are
// the library's, read from the most specific to the widest. `team`, `bot:<id>` and
// `group:<id>` are memory's: they go through memory.js's own changes, never around it.
import { createLibrary } from './data-source/library.js'
import { scopeKind } from './data-source/record.js'

const MEMORY = new Set(['team', 'bot', 'group'])

export function install(rt) {
  const library = createLibrary({
    home: rt.home,
    warn: (...args) => rt.warn?.(...args),
    canWrite: () => rt.readOnly?.(),
  })
  rt.ctx.effect(() => () => library.close(), 'ds-bot: data source')

  const storeOf = (scope) => {
    if (MEMORY.has(scopeKind(scope))) {
      const memory = rt.memorySource
      if (memory === undefined) throw Object.assign(new Error('Memory is turned off on this host'), { code: 'memory/off' })
      return memory
    }
    return library
  }

  rt.dataSource = {
    get: async (scope, id) => storeOf(scope).get(scope, id),
    put: async (scope, record) => storeOf(scope).put(scope, record),
    list: async (scope, filter) => storeOf(scope).list(scope, filter),
    search: async (scope, query, options) => storeOf(scope).search(scope, query, options),
    merge: async (scope, records) => storeOf(scope).merge(scope, records),
    device: async () => library.device(),
    reindex: async () => library.reindex(),
  }
}
