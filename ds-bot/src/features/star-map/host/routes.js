// The read side of a lead's star map (docs/plans/2026-12-03-evolution-and-grades.md
// §10.3) and of a professional Bot's card (#96): the Goals of group chats where the
// lead is the admin, then the lead's own Goal from its roster entry (`bot.goal`, the
// same shape as a group Goal). Only the read path is here; a Bot that writes its own
// Goal is a later package.
import { evidenceRoleOf, routeOf, routeSummaryOf } from '../../../shared/left-column.js'
import { reportOf } from '../../tasks/host.js'

const gradeLetterOf = grade => (typeof grade?.letter === 'string' ? grade.letter : null)

export function install(rt) {
  const { state } = rt

  // The ticket bound to each Goal task, by the task id a work names in its `goalTask`.
  // An open work comes first; a closed one keeps the report it closed with.
  function boundTickets() {
    const byTask = new Map()
    for (const work of [...Object.values(state.works ?? {}), ...Object.values(state.closedWorks ?? {})]) {
      const taskId = work?.goalTask?.taskId
      if (typeof taskId === 'string' && taskId !== '' && !byTask.has(taskId)) byTask.set(taskId, work)
    }
    return byTask
  }

  function routesOf(leadId) {
    const lead = rt.botOf(leadId)
    const works = Object.values(state.works ?? {})
    const approvals = rt.approvalsView?.() ?? []
    // Each stage task carries the six-state report of the ticket bound to it.
    const reports = Object.fromEntries([...boundTickets()].map(([taskId, work]) => [taskId, reportOf(work)]))
    const routes = []
    for (const room of Object.values(state.rooms ?? {})) {
      if (room?.admin !== leadId) continue
      const goal = room.goal
      if (goal === undefined || goal === null || goal.status === 'stopped') continue
      routes.push({ ...routeOf(goal, { works, approvals, reports, roomId: room.id }), leadId, source: 'group', roomId: room.id })
    }
    const own = lead?.goal
    if (own !== null && typeof own === 'object' && own.status !== 'stopped') {
      routes.push({ ...routeOf(own, { works, approvals, reports }), leadId, source: 'self' })
    }
    routes.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    return { routes, summary: routeSummaryOf(routes) }
  }

  // Every Goal a professional Bot's tasks come from: the groups each of its managers
  // is the admin of, and each manager's own Goal. The same facts the lead page reads,
  // so a card and a map never disagree.
  function goalsOf(bot) {
    const goals = new Map()
    const managers = (Array.isArray(bot.managers) ? bot.managers : [])
      .filter(id => typeof id === 'string' && rt.isMain(id))
    for (const managerId of managers) {
      for (const room of Object.values(state.rooms ?? {})) {
        if (room?.admin !== managerId) continue
        const goal = room.goal
        if (goal === undefined || goal === null || goal.status === 'stopped') continue
        goals.set(goal.id, goal)
      }
      const own = rt.botOf(managerId)?.goal
      if (own !== null && typeof own === 'object' && own.status !== 'stopped') goals.set(own.id, own)
    }
    return [...goals.values()].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  }

  // The tasks a Bot carries, one line each, in Goal creation order and then in stage
  // and task order. `state` is the task's own status, the same values routesOf gives;
  // `report` is the six-state report of the ticket bound to the task, when there is one.
  function tasksOf(bot) {
    const tasks = []
    const bound = boundTickets()
    for (const goal of goalsOf(bot)) {
      for (const stage of Array.isArray(goal.stages) ? goal.stages : []) {
        for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
          if (task?.botId !== bot.id) continue
          const ticket = bound.get(`goal:${goal.id}:${stage.id}:${task.id}`)
          const report = ticket === undefined ? undefined : reportOf(ticket)
          tasks.push({
            key: `${goal.id}:${stage.id}:${task.id}`,
            route: goal.title,
            stage: stage.title,
            task: task.task,
            state: task.status,
            ...(report === undefined ? {} : { report }),
          })
        }
      }
    }
    return tasks
  }

  // The unit an evidence row is, in one line: the source and the id it was written under.
  const summaryOf = (row) => {
    const unit = typeof row?.ref?.id === 'string' && row.ref.id !== '' ? row.ref.id : String(row?.id ?? '')
    const source = typeof row?.source === 'string' ? row.source : ''
    return source === '' ? unit : `${source} ${unit}`
  }
  // What the row's own outcome proves, in the lead page's four roles: a completed unit passed,
  // a failed or dropped one failed, an unjudged one is only what the Bot said.
  const roleOf = (row) => {
    if (row?.completion === true) return 'passed'
    if (row?.outcome === 'unjudged') return 'said'
    if (row?.outcome === 'failed' || row?.outcome === 'dropped') return 'failed'
    return 'none'
  }

  // The evidence a Bot left, newest first. It is the growth ledger the grade is read from, so
  // the list and the grade count the same units — the goal tasks are only the writer's view.
  // A Bot that ledger has nothing for (a team written before the ledger, or a host without
  // one) falls back to the records its goal tasks carry, each with the role the lead page's
  // rule proves (evidenceRoleOf). A record without a time sorts last.
  function evidenceOf(bot) {
    const ledger = rt.growthEvidence?.rowsForBot?.(bot.id, { since: 0, until: Date.now() })
    if (Array.isArray(ledger) && ledger.length > 0) {
      return ledger
        .map(row => ({ id: row.id, at: Number.isFinite(row.atMs) ? row.atMs : null, summary: summaryOf(row), role: roleOf(row) }))
        .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    }
    const rows = []
    let serial = 0
    for (const goal of goalsOf(bot)) {
      for (const stage of Array.isArray(goal.stages) ? goal.stages : []) {
        for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
          if (task?.botId !== bot.id) continue
          for (const item of Array.isArray(task.evidence) ? task.evidence : []) {
            serial += 1
            rows.push({
              id: typeof item?.id === 'string' && item.id !== '' ? item.id : `${task.id}:${serial}`,
              at: typeof item?.at === 'number' ? item.at : null,
              summary: typeof item?.summary === 'string' ? item.summary : '',
              role: evidenceRoleOf(item, task, stage),
            })
          }
        }
      }
    }
    return rows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  }

  // The skills the shortlist names, in its order. A host that never wrote a shortlist
  // has no names, not a made-up list.
  function skillsOf(bot) {
    const list = Array.isArray(bot.skillShortlist) ? bot.skillShortlist : []
    return list.map(skill => (typeof skill === 'string' ? skill : skill?.name))
      .filter(name => typeof name === 'string' && name !== '')
  }

  // The newest line of the Bot's own chat, when the host has read one. A tail still
  // being filled, or a chat with no line, gives nothing rather than a guess.
  function saidOf(bot) {
    const tail = rt.chatTail?.(rt.chatOf(bot.id))
    const preview = typeof tail?.preview === 'string' ? tail.preview.trim() : ''
    return preview === '' ? null : preview
  }

  // The grade has no stored field: the dex read model (#93) derives it. When that
  // model is not installed, the card carries none and draws no circle.
  function gradeOf(bot) {
    const detail = rt.growthDex?.detail
    if (typeof detail !== 'function') return null
    try {
      const grade = detail(bot.id)?.grade
      return gradeLetterOf(grade) === null ? null : grade
    } catch {
      return null
    }
  }

  function botCardOf(botId) {
    const bot = rt.botOf(botId)
    if (bot === undefined) return undefined
    return {
      tasks: tasksOf(bot),
      evidence: evidenceOf(bot),
      skills: skillsOf(bot),
      said: saidOf(bot),
      grade: gradeOf(bot),
    }
  }

  Object.assign(rt, { routesOf, botCardOf })
}
