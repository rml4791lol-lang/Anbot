// The advisor record a Bot keeps: one layer of configuration, not a second Bot type.
// Absent on a Bot means off with every default below; the store cleans a saved record
// with the same rules, so old or hand-written values read as a valid record.
export const ADVISOR_TRIGGERS = ['plan', 'stage', 'turnEnd', 'failure', 'manual']
export const ADVISOR_SCOPES = ['digest', 'digest-and-changes', 'digest-changes-tests']
export const ADVISOR_DELIVERIES = ['show', 'send', 'block']
export const ADVISOR_DEFAULT_LIMITS = { perTurn: 1, tokensPerDay: 50_000 }
const PER_TURN_MAX = 20
const TOKENS_PER_DAY_MAX = 10_000_000

export const defaultAdvisor = () => ({
  on: false,
  target: null,
  triggers: { plan: true, stage: true, turnEnd: true, failure: true, manual: true },
  scope: 'digest',
  delivery: 'show',
  limits: { ...ADVISOR_DEFAULT_LIMITS },
})

const record = value => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined)
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : '')
const within = (value, min, max, fallback) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback)

// Clean a saved `bot.advisor` record. Undefined means the Bot never opened the advisor;
// an unreadable value is treated the same way instead of keeping a broken layer.
export function normalizeAdvisor(value) {
  const saved = record(value)
  if (saved === undefined) return undefined
  const base = defaultAdvisor()
  if (typeof saved.on === 'boolean') base.on = saved.on
  const target = record(saved.target)
  if (target !== undefined && (target.kind === 'model' || target.kind === 'bot') && text(target.id) !== '') {
    base.target = { kind: target.kind, id: text(target.id) }
  }
  const triggers = record(saved.triggers)
  if (triggers !== undefined) {
    for (const name of ADVISOR_TRIGGERS) if (typeof triggers[name] === 'boolean') base.triggers[name] = triggers[name]
  }
  if (ADVISOR_SCOPES.includes(saved.scope)) base.scope = saved.scope
  if (ADVISOR_DELIVERIES.includes(saved.delivery)) base.delivery = saved.delivery
  const limits = record(saved.limits)
  if (limits !== undefined) {
    base.limits.perTurn = within(limits.perTurn, 0, PER_TURN_MAX, base.limits.perTurn)
    base.limits.tokensPerDay = within(limits.tokensPerDay, 0, TOKENS_PER_DAY_MAX, base.limits.tokensPerDay)
  }
  return base
}

export function advisorConfig(bot) {
  return normalizeAdvisor(bot?.advisor) ?? defaultAdvisor()
}

// The target in effect: the Bot's own choice, else its first manager (one level up).
// Anbot and the other Main Bots have no manager, so they keep no default and must name
// a model themselves; an advisor left unset there does not run.
export function advisorTarget(bot, state) {
  const config = advisorConfig(bot)
  if (config.target !== null) return { target: config.target, source: 'saved' }
  if (bot === undefined || state?.mainBotIds?.includes(bot.id)) return { target: null, source: 'none' }
  const manager = Array.isArray(bot.managers) ? bot.managers[0] : undefined
  if (typeof manager !== 'string' || manager === '' || manager === bot.id || state?.bots?.[manager] === undefined) {
    return { target: null, source: 'none' }
  }
  return { target: { kind: 'bot', id: manager }, source: 'manager' }
}

export const advisorEffective = (bot, state) => {
  const config = advisorConfig(bot)
  return config.on && advisorTarget(bot, state).target !== null
}

// The team's local date, so the daily limit clears at midnight where the owner lives.
const dayFormat = timeZone => new Intl.DateTimeFormat('en-CA', { ...(timeZone ? { timeZone } : {}), year: 'numeric', month: '2-digit', day: '2-digit' })
export const dayKey = (timeZone, time = Date.now()) => dayFormat(timeZone).format(time)
