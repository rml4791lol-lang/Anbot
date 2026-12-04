// The left column's three layers and what the lead page reads. Pure, so the host and
// the browser bundle derive the same tiers, the same Anbot-direct cap and the same
// stage states from the same facts. Design: docs/plans/2026-12-03-evolution-and-grades.md §10.
//
// A roster is { mainBotIds, bots } where `bots` is an object or a list of Bot records.

export const DIRECT_CAP = 3
// The fixed categories of §10.2: research, thinking and industry. A record without
// one counts as industry, so nothing becomes Anbot-direct by accident.
export const BOT_CATEGORIES = Object.freeze(['research', 'thinking', 'industry'])
// The categories Anbot may lead directly (§10.2). A Bot's category comes from its
// preset; this module only judges the value it is given.
export const DIRECT_CATEGORIES = Object.freeze(['research', 'thinking'])

const listOf = bots => (Array.isArray(bots) ? bots : Object.values(bots ?? {}))
const mainIdsOf = roster => (Array.isArray(roster?.mainBotIds) ? roster.mainBotIds.filter(id => typeof id === 'string') : [])
const botsByIdOf = roster => {
  const map = new Map()
  for (const bot of listOf(roster?.bots)) {
    if (bot !== null && typeof bot === 'object' && typeof bot.id === 'string') map.set(bot.id, bot)
  }
  return map
}
// `managers` holds Main Bot ids; anything else is not a fact about who owns the Bot.
const managersOf = (bot, mainIds) => {
  const list = Array.isArray(bot?.managers) ? bot.managers.filter(id => typeof id === 'string' && mainIds.includes(id)) : []
  return [...new Set(list)]
}

// 'anbot' for mainBotIds[0], 'lead' for the other Main Bots, 'professional' for the rest.
export function tierOf(roster, botId) {
  if (typeof botId !== 'string' || !botsByIdOf(roster).has(botId)) return undefined
  const mainIds = mainIdsOf(roster)
  if (mainIds[0] === botId) return 'anbot'
  if (mainIds.includes(botId)) return 'lead'
  return 'professional'
}

// A professional Bot's owner: its first manager, else its creator when that is a
// Main Bot, else Anbot. Main Bots own themselves, so they have no owner here.
export function ownerOf(roster, botId) {
  if (tierOf(roster, botId) !== 'professional') return undefined
  const mainIds = mainIdsOf(roster)
  const bot = botsByIdOf(roster).get(botId)
  const managers = managersOf(bot, mainIds)
  if (managers.length > 0) return managers[0]
  if (typeof bot.createdBy === 'string' && mainIds.includes(bot.createdBy)) return bot.createdBy
  return mainIds[0]
}

// The left column: each lead with the professional Bots folded under its first
// manager, then Anbot-direct. An unassigned professional Bot is listed under Anbot
// direct (§10.1) and stays unassigned; nothing here assigns it.
export function pyramidOf(roster) {
  const mainIds = mainIdsOf(roster)
  const anbotId = mainIds[0] ?? null
  const leads = mainIds.slice(1).map(id => ({ id, bots: [] }))
  const direct = []
  const unassigned = []
  for (const bot of listOf(roster?.bots)) {
    if (bot === null || typeof bot !== 'object' || tierOf(roster, bot.id) !== 'professional') continue
    const managers = managersOf(bot, mainIds)
    if (managers.length === 0) {
      direct.push(bot)
      unassigned.push(bot)
      continue
    }
    const lead = leads.find(entry => entry.id === managers[0])
    if (lead !== undefined) lead.bots.push(bot)
    else direct.push(bot)
  }
  return { anbotId, leads, direct, unassigned }
}

// The number the cap counts: professional Bots whose managers hold only Anbot, plus
// the unassigned ones. A list that also names another Main Bot is not Anbot-direct.
export function directCountOf(roster) {
  const mainIds = mainIdsOf(roster)
  const anbotId = mainIds[0]
  let count = 0
  for (const bot of listOf(roster?.bots)) {
    if (tierOf(roster, bot?.id) !== 'professional') continue
    const managers = managersOf(bot, mainIds)
    if (managers.length === 0 || (managers.length === 1 && managers[0] === anbotId)) count += 1
  }
  return count
}

// True while a new Bot may still be made Anbot-direct. The column hides its add
// button when this is false (§10.2).
export function canAddDirect(roster) {
  return directCountOf(roster) < DIRECT_CAP
}

export function directCategoryEligible(category) {
  return DIRECT_CATEGORIES.includes(category)
}

// Whether a professional Bot may be made Anbot-direct: the cap, then the fixed
// category. The returned reason is meant to be acted on (give the Bot to a lead).
export function directCheck(roster, botId, { category } = {}) {
  const mainIds = mainIdsOf(roster)
  const count = Math.max(0, directCountOf(roster) - (countedAsDirect(roster, botId) ? 1 : 0))
  const name = botsByIdOf(roster).get(botId)?.name ?? 'This Bot'
  if (mainIds.length === 0 || count >= DIRECT_CAP) {
    return {
      ok: false,
      reason: 'cap',
      code: 'bot/direct-cap',
      message: `Anbot can lead at most ${DIRECT_CAP} professional Bots directly; this one would be one more. Give it to a lead instead.`,
    }
  }
  if (!directCategoryEligible(category)) {
    return {
      ok: false,
      reason: 'category',
      code: 'bot/direct-category',
      message: category === undefined
        ? `Anbot only leads research and thinking Bots directly; ${name}'s preset has no fixed category, so it cannot be Anbot direct. Give it to a lead instead.`
        : `Anbot only leads research and thinking Bots directly; ${name}'s fixed category is ${category}. Give it to a lead instead.`,
    }
  }
  return { ok: true }
}

const countedAsDirect = (roster, botId) => {
  const mainIds = mainIdsOf(roster)
  const bot = botsByIdOf(roster).get(botId)
  if (bot === undefined || tierOf(roster, botId) !== 'professional') return false
  const managers = managersOf(bot, mainIds)
  return managers.length === 0 || (managers.length === 1 && managers[0] === mainIds[0])
}

// A stage is a star on the lead page. Its state comes only from the Goal's own facts
// (§10.3): the stage's status, its tasks' statuses, the work tickets bound to them
// and the members waiting for an approval. `facts` is
// { works: [...], approvals: [{ botId, roomId? }], roomId? }.
export function stageStateOf(goal, index, facts = {}) {
  const stage = goal?.stages?.[index]
  if (stage === undefined) return undefined
  if (stage.status === 'passed') return 'done'
  if (stage.status !== 'active') return 'pending'
  const tasks = Array.isArray(stage.tasks) ? stage.tasks : []
  const bound = new Set(tasks.map(task => `goal:${goal.id}:${stage.id}:${task.id}`))
  const works = Array.isArray(facts.works) ? facts.works : Object.values(facts.works ?? {})
  const approvals = Array.isArray(facts.approvals) ? facts.approvals : Object.values(facts.approvals ?? {})
  const blockedWork = works.some(work => (work?.state === 'needs-review' || work?.state === 'need_input')
    && typeof work.goalTask?.taskId === 'string' && bound.has(work.goalTask.taskId))
  const blockedTask = tasks.some(task => task.status === 'needs-review')
  const waiting = approvals.some((approval) => {
    if (typeof approval?.botId !== 'string' || !tasks.some(task => task.botId === approval.botId)) return false
    return facts.roomId === undefined ? approval.roomId === undefined : approval.roomId === facts.roomId
  })
  if (blockedWork || blockedTask || waiting) return 'stuck'
  if (tasks.length > 0 && tasks.every(task => task.status === 'reported' || task.status === 'done')) return 'acceptance'
  if (tasks.some(task => task.status === 'working')) return 'working'
  return 'pending'
}

// One path: the Goal itself and each stage as a star, with `state` and `end` (the
// path's last stage). The Goal is carried whole so the page can show its acceptance.
export function routeOf(goal, facts = {}) {
  if (goal === null || typeof goal !== 'object') return undefined
  const list = Array.isArray(goal.stages) ? goal.stages : []
  const stages = list.map((stage, index) => {
    const tasks = (Array.isArray(stage.tasks) ? stage.tasks : []).map(task => ({
      id: task.id,
      botId: task.botId,
      task: task.task,
      status: task.status,
      ...(task.evidence !== undefined ? { evidence: task.evidence } : {}),
    }))
    return {
      id: stage.id,
      title: stage.title,
      acceptance: stage.acceptance,
      status: stage.status,
      state: stageStateOf(goal, index, facts),
      end: index === list.length - 1,
      tasks,
      evidenceCount: tasks.reduce((count, task) => count + (Array.isArray(task.evidence) ? task.evidence.length : 0), 0),
      ...(stage.evidence !== undefined ? { evidence: stage.evidence } : {}),
      ...(stage.feedback !== undefined ? { feedback: stage.feedback } : {}),
      ...(stage.note !== undefined ? { note: stage.note } : {}),
      ...(stage.reworks !== undefined ? { reworks: stage.reworks } : {}),
      ...(stage.verification !== undefined ? { verification: stage.verification } : {}),
    }
  })
  return { id: goal.id, title: goal.title, status: goal.status, goal, stages }
}

// One line under a lead's name: how many paths, stages working, stages stuck.
export function routeSummaryOf(routes) {
  const stages = (routes ?? []).flatMap(route => route?.stages ?? [])
  return {
    routes: (routes ?? []).length,
    working: stages.filter(stage => stage.state === 'working').length,
    stuck: stages.filter(stage => stage.state === 'stuck').length,
  }
}
