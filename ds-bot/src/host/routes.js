// The read side of a lead's star map (docs/plans/2026-12-03-evolution-and-grades.md
// §10.3): the Goals of group chats where the lead is the admin, then the lead's own
// Goals. This issue only reads the lead's own list; the write path is #95.
import { routeOf, routeSummaryOf } from '../shared/left-column.js'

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
      routes.push({ ...routeOf(goal, { works, approvals, roomId: room.id }), source: 'group', roomId: room.id })
    }
    for (const goal of Array.isArray(lead?.goals) ? lead.goals : []) {
      if (goal === null || typeof goal !== 'object' || goal.status === 'stopped') continue
      routes.push({ ...routeOf(goal, { works, approvals }), source: 'self' })
    }
    return { routes, summary: routeSummaryOf(routes) }
  }

  Object.assign(rt, { routesOf })
}
