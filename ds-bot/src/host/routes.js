// The read side of a lead's star map (docs/plans/2026-12-03-evolution-and-grades.md
// §10.3): the Goals of group chats where the lead is the admin, then the lead's own
// Goal from its roster entry (`bot.goal`, the same shape as a group Goal). Only the
// read path is here; a Bot that writes its own Goal is a later package.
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
      routes.push({ ...routeOf(goal, { works, approvals, roomId: room.id }), leadId, source: 'group', roomId: room.id })
    }
    const own = lead?.goal
    if (own !== null && typeof own === 'object' && own.status !== 'stopped') {
      routes.push({ ...routeOf(own, { works, approvals }), leadId, source: 'self' })
    }
    routes.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    return { routes, summary: routeSummaryOf(routes) }
  }

  Object.assign(rt, { routesOf })
}
