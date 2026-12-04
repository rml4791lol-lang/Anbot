// A lead's routes are its Goals: a Goal is a line on the star map, a stage is a star.
// A star's state is derived from the Goal's own facts (docs/plans/2026-12-03-evolution-and-grades.md §10.3);
// nothing here is stored, and nothing here draws.
const REPORTED = new Set(['reported', 'done'])

// done | working | review | blocked | evolve | next
export function stageState(goal, index, offers = new Set()) {
  const stage = goal.stages[index]
  const tasks = stage.tasks ?? []
  if (stage.status === 'passed') return 'done'
  if (stage.status !== 'active') return 'next'
  if (goal.idle === true || tasks.some(task => task.status === 'needs-review')) return 'blocked'
  if (tasks.length > 0 && tasks.every(task => REPORTED.has(task.status))) return tasks.some(task => offers.has(task.botId)) ? 'evolve' : 'review'
  return tasks.some(task => task.status === 'working') ? 'working' : 'next'
}

// One star: what the stage is, how it is judged, who carries it, and the evidence for it.
// The stage's own pass text is the acceptance result, not one more record.
export function nodeOf(goal, index, offers = new Set()) {
  const stage = goal.stages[index]
  const tasks = stage.tasks ?? []
  const rows = tasks.flatMap(task => task.evidence ?? []).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  return {
    label: stage.title,
    state: stageState(goal, index, offers),
    how: stage.acceptance,
    by: [...new Set(tasks.map(task => task.botId))],
    note: stage.note,
    reworks: stage.reworks ?? 0,
    passed: typeof stage.evidence === 'string' ? stage.evidence : '',
    evidence: rows,
  }
}

export function routesOf(goals, leadId, offers = new Set()) {
  return goals.filter(goal => goal.leadId === leadId && goal.status !== 'stopped').map(goal => ({
    id: goal.id, name: goal.title, status: goal.status, nodes: goal.stages.map((_, index) => nodeOf(goal, index, offers)),
  }))
}

// What the column says under a lead's name: how much is going on and what waits.
export function routeCounts(routes) {
  const nodes = routes.flatMap(route => route.nodes)
  const count = state => nodes.filter(node => node.state === state).length
  return { routes: routes.length, steps: nodes.length, done: count('done'), working: count('working'), review: count('review'), blocked: count('blocked'), evolve: count('evolve') }
}
