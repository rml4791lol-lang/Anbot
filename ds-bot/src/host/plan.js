// The plan: one saved record per team — which tier it is on and when that began — and
// the read-only view the Plans page reads. Tiers are a table in code; this version has
// no write path, so nothing can change a plan yet.

export const PLAN_TIERS = [
  { id: 'free', name: 'Free' },
  { id: 'basic', name: 'Basic' },
  { id: 'pro', name: 'Pro' },
]

export const PLAN_IDS = new Set(PLAN_TIERS.map(tier => tier.id))
export const DEFAULT_PLAN_ID = 'free'

// A saved plan record made valid: an id outside the table falls back to free, and a
// team saved before plans existed starts now. `changed` tells the store to save it.
export function normalizePlan(value, now = Date.now()) {
  const record = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  const id = record !== null && typeof record.id === 'string' && PLAN_IDS.has(record.id) ? record.id : DEFAULT_PLAN_ID
  const since = record !== null && Number.isFinite(record.since) ? record.since : now
  const changed = record === null || record.id !== id || record.since !== since
  return { plan: { id, since }, changed }
}

// The three counts a plan card shows, each from its own record. Professional Bots are
// the roster entries outside `mainBotIds`; scheduled tasks are the team's tasks DSH
// lists; working folders are the paths saved on Bot records (`workDir` and `extraDirs`).
export function planCounts(state, scheduleView) {
  const mains = new Set(state.mainBotIds ?? [])
  const folders = new Set()
  let professionalBots = 0
  for (const [id, bot] of Object.entries(state.bots ?? {})) {
    if (!mains.has(id)) professionalBots += 1
    if (bot?.workDir) folders.add(bot.workDir)
    for (const dir of bot?.extraDirs ?? []) folders.add(dir)
  }
  return {
    professionalBots,
    scheduledTasks: scheduleView?.tasks?.length ?? 0,
    workFolders: folders.size,
  }
}

export function install(rt) {
  const planView = async () => {
    await rt.load()
    const scheduleView = await rt.scheduleEndpoint?.('schedules', {})
    const { plan } = normalizePlan(rt.state.plan)
    return {
      current: plan,
      plans: PLAN_TIERS.map(tier => ({ id: tier.id, name: tier.name })),
      counts: planCounts(rt.state, scheduleView),
    }
  }
  Object.assign(rt, { planView })
}
