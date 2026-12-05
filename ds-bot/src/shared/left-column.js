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

// A professional Bot's fixed category. A record without one counts as industry, so
// nothing becomes Anbot-direct by accident (§10.2).
export const categoryOf = bot => (BOT_CATEGORIES.includes(bot?.category) ? bot.category : 'industry')

// A professional Bot is counted as direct when its managers list is empty or holds only
// Anbot; it is a valid direct Bot when it is counted and its category is research or
// thinking (§10.2). A missing category is industry, so never valid.
export function directStateOfBot(bot, mainIds) {
  const mainList = Array.isArray(mainIds) ? mainIds : []
  const managers = managersOf(bot, mainList)
  const anbotId = mainList[0] ?? null
  const category = categoryOf(bot)
  const counted = managers.length === 0 || (managers.length === 1 && managers[0] === anbotId)
  return { counted, valid: counted && DIRECT_CATEGORIES.includes(category), managers, category, anbotId }
}

export function directStateOf(roster, botId) {
  const bot = botsByIdOf(roster).get(botId)
  if (bot === undefined || tierOf(roster, botId) !== 'professional') return undefined
  return directStateOfBot(bot, mainIdsOf(roster))
}

// The left column: each lead with the professional Bots folded under its first
// manager, then Anbot-direct. A counted Bot without a research or thinking category is
// listed there as unassigned; nothing here assigns it or deletes it.
export function pyramidOf(roster) {
  const mainIds = mainIdsOf(roster)
  const anbotId = mainIds[0] ?? null
  const leads = mainIds.slice(1).map(id => ({ id, bots: [] }))
  const direct = []
  const unassigned = []
  for (const bot of listOf(roster?.bots)) {
    if (bot === null || typeof bot !== 'object' || tierOf(roster, bot.id) !== 'professional') continue
    const state = directStateOfBot(bot, mainIds)
    if (state.counted) {
      direct.push(bot)
      if (!state.valid) unassigned.push(bot)
      continue
    }
    if (state.managers[0] === anbotId) direct.push(bot)
    else {
      const lead = leads.find(entry => entry.id === state.managers[0])
      if (lead !== undefined) lead.bots.push(bot)
      else direct.push(bot)
    }
  }
  return { anbotId, leads, direct, unassigned }
}

// The number the cap counts: professional Bots whose managers hold only Anbot, plus
// the ones without managers. A list that also names another Main Bot is not counted.
export function directCountOf(roster) {
  const mainIds = mainIdsOf(roster)
  let count = 0
  for (const bot of listOf(roster?.bots)) {
    if (tierOf(roster, bot?.id) !== 'professional') continue
    if (directStateOfBot(bot, mainIds).counted) count += 1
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
  const bot = botsByIdOf(roster).get(botId)
  const before = bot === undefined ? undefined : directStateOfBot(bot, mainIds)
  const count = Math.max(0, directCountOf(roster) - (before?.counted ? 1 : 0))
  const name = bot?.name ?? 'This Bot'
  const effective = category === undefined ? 'industry' : category
  if (mainIds.length === 0 || count >= DIRECT_CAP) {
    return {
      ok: false,
      reason: 'cap',
      code: 'bot/direct-cap',
      message: `Anbot can lead at most ${DIRECT_CAP} professional Bots directly; this one would be one more. Give it to a lead instead.`,
    }
  }
  if (!directCategoryEligible(effective)) {
    return {
      ok: false,
      reason: 'category',
      code: 'bot/direct-category',
      message: `Anbot only leads research and thinking Bots directly; ${name}'s fixed category is ${effective}. Give it to a lead instead.`,
    }
  }
  return { ok: true }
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
