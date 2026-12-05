// The read side of a lead's star map (docs/plans/2026-12-03-evolution-and-grades.md
// §10.3) and of a professional Bot's card (#96): the Goals of group chats where the
// lead is the admin, then the lead's own Goal from its roster entry (`bot.goal`, the
// same shape as a group Goal). Only the read path is here; a Bot that writes its own
// Goal is a later package.
import { routeOf, routeSummaryOf } from '../shared/left-column.js'

const gradeLetterOf = grade => (typeof grade?.letter === 'string' ? grade.letter : null)

export function install(rt) {
  const { state } = rt

  function routesOf(leadId) {
    const lead = rt.botOf(leadId)
    const works = Object.values(state.works ?? {})
    const approvals = rt.approvalsView?.() ?? []
    const routes = []
    for (const room of Object.values(state.rooms ?? {})) {
      if (room?.admin !== leadId) continue
      const goal = room.goal
      if (goal === undefined || goal === null || goal.status === 'stopped') continue
      routes.push({ ...routeOf(goal, { works, approvals, roomId: room.id }), leadId, source: 'group', roomId: room.id })
    }
    const own = lead?.goal
    if (own !== null && typeof own === 'object' && own.status !== 'stopped') {
      routes.push({ ...routeOf(own, { works, approvals }), leadId, source: 'self' })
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
  // and task order. `state` is the task's own status, the same values routesOf gives.
  function tasksOf(bot) {
    const tasks = []
    for (const goal of goalsOf(bot)) {
      for (const stage of Array.isArray(goal.stages) ? goal.stages : []) {
        for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
          if (task?.botId !== bot.id) continue
          tasks.push({
            key: `${goal.id}:${stage.id}:${task.id}`,
            route: goal.title,
            stage: stage.title,
            task: task.task,
            state: task.status,
          })
        }
      }
    }
    return tasks
  }

  // The newest rework of one stage. A rework event sends back every evidence record
  // made before it; the Goal records that time itself.
  const lastReworkAt = (goal, stage) => {
    let at
    for (const event of Array.isArray(goal.events) ? goal.events : []) {
      if (event?.kind !== 'rework' || event.stage !== stage.id || typeof event.at !== 'number') continue
      if (at === undefined || event.at > at) at = event.at
    }
    return at
  }
  // Whether an evidence record was accepted, sent back, or still waits for a review.
  // A done task is accepted; a record made before its stage's latest rework was sent
  // back with that rework; everything else waits.
  const evidenceStateOf = (row, task, reworkAt) => {
    if (task.status === 'done') return 'passed'
    if (typeof row.at === 'number' && reworkAt !== undefined && row.at <= reworkAt) return 'returned'
    return 'waiting'
  }

  // The evidence a Bot's tasks left, newest first, with the verdict the host can
  // prove. A record without a time sorts last and keeps its waiting verdict.
  function evidenceOf(bot) {
    const rows = []
    let serial = 0
    for (const goal of goalsOf(bot)) {
      for (const stage of Array.isArray(goal.stages) ? goal.stages : []) {
        const reworkAt = lastReworkAt(goal, stage)
        for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
          if (task?.botId !== bot.id) continue
          for (const item of Array.isArray(task.evidence) ? task.evidence : []) {
            serial += 1
            rows.push({
              id: typeof item?.id === 'string' && item.id !== '' ? item.id : `${task.id}:${serial}`,
              at: typeof item?.at === 'number' ? item.at : null,
              summary: typeof item?.summary === 'string' ? item.summary : '',
              state: evidenceStateOf(item ?? {}, task, reworkAt),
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
