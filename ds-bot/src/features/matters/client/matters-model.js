// What is running, read off the roster the host already sends. No second
// journal: a row is a background task, grouped by the folder it works in.
// The active set is the same one the composer's "N tasks running" counts
// (bot-tasks.js ACTIVE_TASK_STATUSES), so the two numbers stay one number.

const ACTIVE = new Set(['running', 'queued', 'waiting_work', 'waiting_approval'])

const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : '')

export const matterIsActive = task => task !== undefined && task !== null && ACTIVE.has(task.status)

// The folder a task is working in: its own directory, else the Bot's. The
// group name is the last path segment; two folders with the same name keep
// the parent in the label so they do not look like one project.
export function projectOf(dir) {
  const raw = text(dir)
  if (raw === '') return { id: '', name: '', parent: '' }
  const trimmed = raw.replace(/[\\/]+$/, '')
  const parts = trimmed.split(/[\\/]/).filter(Boolean)
  const name = parts.at(-1) ?? trimmed
  const parent = parts.length > 1 ? parts.at(-2) : ''
  return { id: trimmed, name, parent }
}

function folderOf(task, bot) {
  return projectOf(text(task?.workDir) || text(bot?.workDir))
}

function stepOf(task) {
  const report = task?.report
  if (report !== null && typeof report === 'object' && !Array.isArray(report)) {
    const summary = text(report.summary)
    if (summary !== '') return summary
    const reason = text(report.reason)
    if (reason !== '') return reason
  }
  return text(task?.summary) || text(task?.error)
}

function subtasksOf(task) {
  const list = task?.report?.subtasks ?? task?.subtasks
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    const title = text(item?.title)
    if (title === '') continue
    out.push({ title, status: text(item?.status) })
  }
  return out
}

// One list for the workbench's first screen. Active work is first, inside
// each project and across projects. A task with no folder is ungrouped.
export function mattersOf(roster) {
  const items = []
  for (const bot of roster?.bots ?? []) {
    if (bot === null || typeof bot !== 'object') continue
    for (const task of bot.tasks ?? []) {
      if (typeof task?.id !== 'string' || task.id === '') continue
      const folder = folderOf(task, bot)
      items.push({
        id: task.id,
        title: text(task.title) || task.id,
        botId: bot.id,
        botName: text(bot.name),
        sessionId: typeof task.sessionId === 'string' ? task.sessionId : '',
        chatId: text(task.roomId) || text(bot.sessionId) || text(bot.id),
        projectId: folder.id,
        projectName: folder.name,
        projectParent: folder.parent,
        status: task.status,
        active: matterIsActive(task),
        step: stepOf(task),
        startedAt: Number.isInteger(task.startedAt) ? task.startedAt : undefined,
        subtasks: subtasksOf(task),
      })
    }
  }
  items.sort((a, b) => Number(b.active) - Number(a.active) || (b.startedAt ?? 0) - (a.startedAt ?? 0))
  const groups = []
  const byId = new Map()
  for (const item of items) {
    let group = byId.get(item.projectId)
    if (group === undefined) {
      group = { id: item.projectId, name: item.projectName, parent: item.projectParent, label: item.projectName, items: [] }
      byId.set(item.projectId, group)
      groups.push(group)
    }
    group.items.push(item)
  }
  const nameCount = new Map()
  for (const group of groups) {
    if (group.name === '') continue
    nameCount.set(group.name, (nameCount.get(group.name) ?? 0) + 1)
  }
  for (const group of groups) {
    group.label = group.name !== '' && nameCount.get(group.name) > 1 && group.parent !== ''
      ? `${group.parent}/${group.name}`
      : group.name
  }
  groups.sort((a, b) => {
    const rank = group => (group.items.some(item => item.active) ? 0 : group.id === '' ? 2 : 1)
    const byRank = rank(a) - rank(b)
    if (byRank !== 0) return byRank
    return a.label.localeCompare(b.label)
  })
  return { items, groups, active: items.filter(item => item.active).length }
}
