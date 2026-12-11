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
    if (state.counted && !state.valid) unassigned.push(bot)
    // t209: a professional Bot is drawn under every 负责人 that manages it, so a Bot
    // shared by several leads appears under each. Only a Bot no lead manages is
    // Anbot-direct, and that one keeps the small separate group.
    const owners = leads.filter(entry => state.managers.includes(entry.id))
    if (owners.length === 0) direct.push(bot)
    else for (const lead of owners) lead.bots.push(bot)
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

// A stage is a star on the lead page. Its state comes only from the Goal's own facts
// (§10.3): the stage's status, its tasks' statuses, the work tickets bound to them
// and the members waiting for an approval. `facts` is
// { works: [...], approvals: [{ botId, roomId? }], roomId? }.
export function stageStateOf(goal, index, facts = {}) {
  const stage = goal?.stages?.[index]
  if (stage === undefined) return undefined
  if (stage.status === 'passed') return 'done'
  if (stage.status !== 'active') return 'next'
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
  if (blockedWork || blockedTask || waiting) return 'blocked'
  if (tasks.length > 0 && tasks.every(task => task.status === 'reported' || task.status === 'done')) return 'review'
  if (tasks.some(task => task.status === 'working')) return 'working'
  return 'next'
}

// What the host can prove about one evidence record: acceptance decides, not who said it
// (§2 of the evolution note: a Bot's own words are no evidence). `passed` only for a record
// the stage's verification names; `failed` only for a record of a rejected unit, a task
// waiting for its review or one of a stage sent back for rework that has not passed since.
// A Bot's own words are `said` and count nowhere, not even where the stage was verified; the
// rest is `none`.
export function evidenceRoleOf(row, task, stage) {
  if (row?.state === 'reported') return 'said'
  const verification = stage?.verification
  if (verification?.state === 'verified'
    && (verification.evidenceIds ?? Object.values(verification.checkEvidence ?? {})).includes(row?.id)) return 'passed'
  return (stage?.status === 'active' && stage.feedback !== undefined) || task?.status === 'needs-review' ? 'failed' : 'none'
}

// A stage task as a node lists it. `facts.reports` holds, by the task id a ticket names,
// the six-state report of the ticket bound to that task; a task without one has no field.
function taskNode(task, goal, stage, facts) {
  const report = facts.reports?.[`goal:${goal.id}:${stage.id}:${task.id}`]
  return {
    id: task.id,
    botId: task.botId,
    task: task.task,
    status: task.status,
    ...(task.evidence !== undefined ? { evidence: task.evidence } : {}),
    ...(report === undefined ? {} : { report }),
  }
}

// One step on the lead page: what the stage is, how it is judged, who carries it,
// how often it came back, what passing left and every task evidence record, newest
// first. `note` has no host source yet, so it is not part of the node.
function nodeOf(goal, stage, index, facts) {
  const tasks = (Array.isArray(stage.tasks) ? stage.tasks : []).map(task => taskNode(task, goal, stage, facts))
  const verification = stage.verification
  const evidence = tasks
    .flatMap(task => (Array.isArray(task.evidence) ? task.evidence : []).map(row => ({ ...row, role: evidenceRoleOf(row, task, stage) })))
    .slice()
    .sort((a, b) => (b?.at ?? 0) - (a?.at ?? 0))
  return {
    id: stage.id,
    label: stage.title,
    state: stageStateOf(goal, index, facts),
    how: stage.acceptance,
    by: [...new Set(tasks.map(task => task.botId).filter(id => typeof id === 'string'))],
    reworks: stage.reworks ?? 0,
    passed: typeof stage.evidence === 'string' ? stage.evidence : '',
    ...(verification !== undefined ? { verification } : {}),
    evidence,
  }
}

// One path: the Goal itself and each stage as a star, with `state` and `end` (the
// path's last stage). The Goal is carried whole so the page can show its acceptance.
export function routeOf(goal, facts = {}) {
  if (goal === null || typeof goal !== 'object') return undefined
  const list = Array.isArray(goal.stages) ? goal.stages : []
  const nodes = list.map((stage, index) => nodeOf(goal, stage, index, facts))
  const stages = list.map((stage, index) => {
    const tasks = (Array.isArray(stage.tasks) ? stage.tasks : []).map(task => taskNode(task, goal, stage, facts))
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
  return {
    id: goal.id,
    title: goal.title,
    status: goal.status,
    createdAt: goal.createdAt,
    goal,
    nodes,
    stages,
  }
}

// One line under a lead's name: how many paths, stages working, stages blocked.
export function routeSummaryOf(routes) {
  const nodes = (routes ?? []).flatMap(route => route?.nodes ?? route?.stages ?? [])
  return {
    routes: (routes ?? []).length,
    working: nodes.filter(node => node.state === 'working').length,
    blocked: nodes.filter(node => node.state === 'blocked').length,
  }
}
