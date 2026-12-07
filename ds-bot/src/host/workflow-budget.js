// Workflow budgets (#74). A budget is a ceiling in tokens on one run. It is stored on a
// definition's header, or on the Bot as the default for a script that has no definition; a
// run keeps the ceiling it started with. What a run used is measured, never estimated: the
// tokens of each subagent that ended, read from its own Session.
//
// This file holds what is true of a budget wherever it is read. `install(rt)` adds the part
// that talks to Anbot's engine: the budget a start runs under, the moment the engine stops a
// run at its ceiling, and the user's answer to that.

// A budget is a token count: a whole positive number. A definition or Bot record without one
// has no ceiling at all; anything that is not a count reads as no ceiling too.
export function cleanBudget(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

// What the subagents that ended measured. One still going is not counted yet, and a member
// whose Session could not be read adds nothing.
export const usedOf = members => [...members].reduce((sum, member) => sum + (member.outcome !== undefined && Number.isFinite(member.tokens) ? member.tokens : 0), 0)

// What the run views say of a run's budget: the ceiling in force (`limit`, the budget until
// the user continues a run), what was measured (`used`), the question the engine is waiting
// to have answered (`asking`), and how often the ceiling was reached (`reached`). A run
// without a budget says nothing: no bar and no estimate.
export function budgetView(entry, members) {
  const budget = cleanBudget(entry?.budget)
  if (budget === undefined) return {}
  const ended = entry.status !== 'running'
  // An ended run counts what the record kept as its total, the same number its card showed.
  const used = ended ? entry.tokens : usedOf(members)
  return {
    budget,
    limit: cleanBudget(entry.limit) ?? budget,
    ...(used === undefined ? {} : { used }),
    ...(!ended && entry.budgetAsk !== undefined ? { asking: entry.budgetAsk } : {}),
    ...(entry.budgetReached?.length > 0 ? { reached: entry.budgetReached.length } : {}),
  }
}

// Anbot's engine (ds-bot/workflow-engine) reaches ds-bot through a service of this name and
// says a run reached its ceiling through an event of that name.
const ENGINE_SERVICE = 'dsBotWorkflowBudget'
const ENGINE_EVENT = 'anbot-workflow/budget'
// A start's budget is kept from the moment its call is let through until the engine takes
// it. A call the user never answers, or a profile that runs DSH's base engine, leaves it to
// drop off by itself.
const ARMED_MS = 30 * 60_000
const ARMED_MAX = 16

const text = value => (typeof value === 'string' && value.trim() !== '' ? value : undefined)
const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const stale = message => Object.assign(new Error(message), { code: 'bot/stale' })
const unavailable = message => Object.assign(new Error(message), { code: 'bot/unavailable' })
const NOT_A_COUNT = 'A workflow budget is a whole number of tokens above zero'

export function install(rt) {
  const { ctx } = rt

  // What a start will run under, by the Session and the call that carries it. The engine
  // takes it when the run starts, matched by the Session and the script: DSH's start request
  // names neither the call nor a budget.
  const armed = new Map()
  const keyOf = (sessionId, callId) => JSON.stringify([sessionId, callId])
  const forget = (sessionId, callId) => {
    const key = keyOf(sessionId, callId)
    const hint = armed.get(key)
    if (hint === undefined) return
    clearTimeout(hint.timer)
    armed.delete(key)
  }
  const arm = (sessionId, callId, script, budget) => {
    if (sessionId === undefined || typeof callId !== 'string' || text(script) === undefined) return
    forget(sessionId, callId)
    const ceiling = cleanBudget(budget)
    // A start without a budget hands the engine nothing.
    if (ceiling === undefined) return
    const key = keyOf(sessionId, callId)
    const hint = { sessionId, callId, script, budget: ceiling }
    hint.timer = setTimeout(() => { if (armed.get(key) === hint) armed.delete(key) }, ARMED_MS)
    hint.timer.unref?.()
    armed.set(key, hint)
    while (armed.size > ARMED_MAX) armed.delete(armed.keys().next().value)
  }

  const forStart = (sessionId, script) => {
    for (const hint of armed.values()) {
      if (hint.sessionId !== sessionId || hint.script !== script) continue
      // Handed once: a second start of the same script in the same Session is another call.
      forget(hint.sessionId, hint.callId)
      return hint.budget
    }
    return undefined
  }

  // The engines that can continue a run they stopped, one handle each: a preset mounts the
  // engine row once.
  const handles = new Set()
  const service = {
    forStart,
    register(handle) {
      if (typeof handle?.continueBudget !== 'function') return () => {}
      handles.add(handle)
      return () => { handles.delete(handle) }
    },
  }
  if (typeof ctx.provide === 'function') ctx.provide(ENGINE_SERVICE, service)

  // The engine stopped a run at its ceiling and starts nothing new. That is the run's
  // question to the user, and it stays open until the run is continued, stops or ends.
  ctx.on?.(ENGINE_EVENT, (info, payload) => {
    const entry = rt.workflowRunEntryOf?.(info?.id)
    if (entry === undefined || entry.status !== 'running') return
    entry.budgetAsk ??= {
      at: Date.now(),
      ...(Number.isFinite(payload?.used) ? { used: payload.used } : {}),
      limit: cleanBudget(payload?.limit) ?? entry.limit ?? entry.budget,
    }
    rt.workflowRunPersist?.()
  })

  // The user's answer to a run stopped at its budget: the same run goes on under a higher
  // ceiling. With no amount named, one budget more is released.
  async function continueRun({ runId, release } = {}) {
    const readOnly = rt.readOnly?.()
    if (readOnly !== undefined) throw new Error(readOnly)
    const entry = rt.workflowRunEntryOf?.(text(runId))
    if (entry === undefined) throw stale('This workflow run is no longer kept')
    const ask = entry.budgetAsk
    if (entry.status !== 'running' || ask === undefined) throw invalid('This workflow run is not waiting at its budget')
    if (release !== undefined && release !== null && cleanBudget(release) === undefined) throw invalid(NOT_A_COUNT)
    const addition = cleanBudget(release) ?? cleanBudget(entry.budget)
    if (addition === undefined) throw invalid(NOT_A_COUNT)
    // The engine that holds the run says where the ceiling went: it alone knows what the
    // run measured since it stopped.
    let ceiling = false
    for (const handle of handles) {
      ceiling = handle.continueBudget(entry.id, addition)
      if (ceiling !== false) break
    }
    if (ceiling === false) throw unavailable('This workflow run is no longer waiting at its budget')
    entry.limit = cleanBudget(ceiling) ?? Math.max(ask.limit ?? entry.budget, ask.used ?? 0) + addition
    // The record keeps that the ceiling was reached, and what was used and allowed then.
    entry.budgetReached = [...(entry.budgetReached ?? []), ask]
    delete entry.budgetAsk
    rt.workflowRunPersist?.()
    return rt.workflowRunView(entry.id, { sessionId: entry.sessionId })
  }

  Object.assign(rt, {
    workflowBudgetService: service,
    workflowBudgetArm: arm,
    workflowBudgetForget: forget,
    workflowRunBudgetContinue: continueRun,
  })
}
