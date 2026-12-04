// What the column says under a lead's name, from its routes: how many it has going on, and what
// waits. What needs the person comes first (a block, then work under way), and the count of
// finished steps only when nothing does; the line is short enough not to be cut off.
import { t } from '@client/i18n.js'
import { DEMO_OFFERS, GOALS } from './goals-demo.js'
import { routeCounts, routesOf } from './routes.js'

export function leadLine(leadId) {
  const c = routeCounts(routesOf(GOALS, leadId, DEMO_OFFERS))
  if (c.routes === 0) return ''
  const state = c.blocked > 0 ? t('{count} blocked', { count: c.blocked })
    : c.working > 0 ? t('{count} working', { count: c.working })
      : t('{done}/{steps} done', { done: c.done, steps: c.steps })
  return `${t('{routes} routes', { routes: c.routes })} · ${state}`
}
