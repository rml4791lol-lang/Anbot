// 事项的存放：一份 index.json 记名字和目标，每个事项一个目录，里面是 context.md。
// 写入带 revision，revision 过期就拒绝并把当前内容带回去。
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

// 列表里的一行摘要：摘要里第一行不是标题的内容。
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

    // 带着 revision 来写；对不上就把当前的 revision 和现状一起带回去。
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
