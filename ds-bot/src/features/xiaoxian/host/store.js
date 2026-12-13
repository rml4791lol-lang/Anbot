// Where the task spaces live: one index.json for names and goals, one directory per space
// holding its context.md. A write carries the revision it read; a stale one is refused with
// the current text returned so the writer can reload.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  contextRevision,
  contextSkeleton,
  contextTooLong,
  mergeSections,
  parseContext,
  parseGoal,
  renderContext,
} from './space-context.js'

// The one line a list row shows: the first line of the brief that is not a heading.
function previewOf(summary) {
  const line = String(summary ?? '').split('\n').map(text => text.trim())
    .find(text => text !== '' && !/^#{1,6}\s/.test(text))
  return (line ?? '').slice(0, 90)
}

export function createSpaceStore(root) {
  mkdirSync(root, { recursive: true })
  const indexPath = join(root, 'index.json')
  let spaces = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : []

  const save = () => writeFileSync(indexPath, `${JSON.stringify(spaces, null, 2)}\n`)
  const contextPath = id => join(root, id, 'context.md')
  const find = id => spaces.find(space => space.id === id)

  function requireSpace(id) {
    const space = find(id)
    if (!space) throw new Error(`没有这个事项：${id}`)
    return space
  }

  function writeContext(space, summary) {
    mkdirSync(join(root, space.id), { recursive: true })
    writeFileSync(contextPath(space.id), renderContext(space.goal, summary))
    space.summary = summary
    space.revision = contextRevision(summary)
    space.updated_at = new Date().toISOString()
    save()
  }

  return {
    list() {
      return spaces.map(({ id, name, goal, updated_at, revision, summary }) => ({
        id, name, goal, updated_at, revision, preview: previewOf(summary),
      }))
    },

    get(id) {
      const space = requireSpace(id)
      const text = existsSync(contextPath(id)) ? readFileSync(contextPath(id), 'utf8') : ''
      return {
        ...space,
        summary: parseContext(text) || space.summary,
        goal: parseGoal(text) || space.goal,
      }
    },

    create({ name, goal = '' } = {}) {
      if (typeof name !== 'string' || !name.trim()) throw new Error('事项要有个名字')
      const summary = contextSkeleton()
      const now = new Date().toISOString()
      const space = {
        id: `sp_${randomBytes(4).toString('hex')}`,
        name: name.trim(),
        goal: String(goal ?? '').trim(),
        summary,
        revision: contextRevision(summary),
        created_at: now,
        updated_at: now,
      }
      spaces = [...spaces, space]
      writeContext(space, summary)
      return { ...space }
    },

    update(id, patch = {}) {
      const space = requireSpace(id)
      if (patch.name !== undefined) {
        if (!String(patch.name).trim()) throw new Error('事项要有个名字')
        space.name = String(patch.name).trim()
      }
      if (patch.goal !== undefined) space.goal = String(patch.goal).trim()
      writeContext(space, space.summary)
      return { ...space }
    },

    readContext(id) {
      const space = requireSpace(id)
      const text = existsSync(contextPath(id)) ? readFileSync(contextPath(id), 'utf8') : ''
      const summary = parseContext(text)
      return { summary, revision: contextRevision(summary), goal: parseGoal(text) || space.goal, content: text }
    },

    // A write names the revision it read; a stale one comes back with the current revision
    // and text so the caller can reload and write again.
    writeContext(id, { summary, sections, revision } = {}) {
      const space = requireSpace(id)
      const current = this.readContext(id)
      if (revision !== current.revision) {
        return {
          ok: false,
          code: 'SPACE_CONTEXT_CONFLICT',
          current_revision: current.revision,
          current_summary: current.summary,
          current_content_truncated: false,
        }
      }
      const hasSummary = summary !== undefined
      const hasSections = sections !== undefined
      if (hasSummary === hasSections) throw new Error('summary 和 sections 二选一')

      const next = hasSummary
        ? String(summary)
        : mergeSections(current.summary, sections.map(section => ({ heading: section.heading, content: section.content })))

      const tooLong = contextTooLong(next)
      if (tooLong) throw new Error(tooLong)

      writeContext(space, next)
      return { ok: true, summary: next, revision: contextRevision(next) }
    },
  }
}
