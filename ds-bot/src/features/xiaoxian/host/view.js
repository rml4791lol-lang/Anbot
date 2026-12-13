// The host side of the Xiao An panel: list, read, change. The revision rule and the 32000
// character limit stay in the store.
import { xiaoxianRoot } from './root.js'
import { createSpaceStore } from './store.js'

export function installView(rt) {
  const store = () => createSpaceStore(xiaoxianRoot(rt))

  Object.assign(rt, {
    async xiaoxianView(body = {}) {
      const spaces = store().list()
      const wanted = typeof body.id === 'string' && body.id !== '' ? body.id : spaces[0]?.id
      let detail = null
      if (wanted !== undefined && spaces.some(space => space.id === wanted)) {
        const space = store().get(wanted)
        const context = store().readContext(wanted)
        detail = {
          id: space.id,
          name: space.name,
          goal: context.goal,
          revision: context.revision,
          summary: context.summary,
          updated_at: space.updated_at,
        }
      }
      return { spaces, detail }
    },

    async xiaoxianCreate(body = {}) {
      return store().create({ name: body.name, goal: body.goal })
    },

    async xiaoxianUpdate(body = {}) {
      return store().update(String(body.id ?? ''), { name: body.name, goal: body.goal })
    },

    async xiaoxianWriteContext(body = {}) {
      const written = store().writeContext(String(body.id ?? ''), {
        summary: body.summary,
        sections: body.sections,
        revision: body.revision,
      })
      if (written.ok === false) return written
      const context = store().readContext(String(body.id ?? ''))
      return { ok: true, revision: context.revision, summary: context.summary }
    },
  })
}
