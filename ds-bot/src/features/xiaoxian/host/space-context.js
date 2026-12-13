// A task space's context.md: the goal is written from the space itself, the brief is kept by
// Xiao An. The shape, the revision semantics, the section merge and the 32000 limit follow the
// way MiniMax Code's Bunny keeps its briefs; this implementation is Anbot's own.
import { createHash } from 'node:crypto'

export const CONTEXT_LIMIT = 32000

export const CONTEXT_COMMENT = '<!-- 目标由事项同步写出，不要手改；现状由小安维护。 -->'

export const CONTEXT_SECTIONS = ['最新进展', '推进建议', '约定', '已定事项', '进展', '待定问题', '下一步']

export function contextRevision(summary) {
  return createHash('sha256').update(summary).digest('hex').slice(0, 12)
}

/** context.md 里 <summary> 的内容；没有标签的整篇当现状。 */
export function parseContext(text) {
  const start = text.lastIndexOf('<summary>')
  const end = text.lastIndexOf('</summary>')
  if (start >= 0 && end > start) return text.slice(start + '<summary>'.length, end).trim()
  return text
    .replace(/<goal>[\s\S]*?<\/goal>/, '')
    .replace(/^\s*<!--[\s\S]*?-->/, '')
    .trim()
}

export function parseGoal(text) {
  const start = text.indexOf('<goal>')
  const end = text.indexOf('</goal>')
  return start >= 0 && end > start ? text.slice(start + '<goal>'.length, end).trim() : ''
}

export function renderContext(goal, summary) {
  return [
    CONTEXT_COMMENT,
    '<goal>',
    ...(goal.trim() ? [goal.trim()] : []),
    '</goal>',
    '',
    '<summary>',
    ...(summary.trim() ? [summary.trim()] : []),
    '</summary>',
    '',
  ].join('\n')
}

export function contextSkeleton() {
  return CONTEXT_SECTIONS.map(heading => `## ${heading}`).join('\n\n')
}

/** 每节一条：{ heading, body }。 */
export function contextSections(text) {
  const sections = []
  let heading = ''
  let body = []
  const flush = () => {
    const content = body.join('\n').trim()
    if (heading || content) sections.push({ heading, body: content })
  }
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^##\s+(.+?)\s*$/.exec(line)
    if (!match) {
      body.push(line)
      continue
    }
    flush()
    heading = match[1]
    body = []
  }
  flush()
  return sections
}

function renderSections(sections) {
  return sections
    .filter(section => section.heading || section.body)
    .map(section => (section.heading ? `## ${section.heading}\n\n${section.body}`.trim() : section.body))
    .join('\n\n')
    .trim()
}

/** 按标题合并：已有的换正文，没有的接在最后；顺序沿用原文件。 */
export function mergeSections(summary, updates) {
  const sections = contextSections(summary)
  for (const update of updates) {
    const heading = String(update.heading ?? '').trim()
    if (!heading) throw new Error('sections need a heading')
    const body = String(update.content ?? '').trim()
    const index = sections.findIndex(section => section.heading === heading)
    if (index < 0) sections.push({ heading, body })
    else sections[index] = { heading, body }
  }
  return renderSections(sections)
}

export function contextTooLong(summary) {
  if (summary.length <= CONTEXT_LIMIT) return undefined
  return `当前 ${summary.length} 个字符，上限 ${CONTEXT_LIMIT}，至少要删掉 ${summary.length - CONTEXT_LIMIT} 个字符。`
}
