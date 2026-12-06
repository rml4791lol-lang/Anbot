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
