// What the column says under a lead's name: how many paths it has going on, what waits,
// and how much is finished. The read is kept here so the lead page (#95) can reuse it.
import { useEffect, useState } from 'react'
import { routeSummaryOf } from '../shared/left-column.js'
import { t } from './i18n.js'

export function leadLineOf(result) {
  const routes = Array.isArray(result) ? result : (result?.routes ?? [])
  const summary = result?.summary ?? routeSummaryOf(routes)
  if ((summary.routes ?? 0) === 0) return ''
  const stages = routes.flatMap(route => (Array.isArray(route?.stages) ? route.stages : []))
  const done = stages.filter(stage => stage?.state === 'done').length
  const state = (summary.stuck ?? 0) > 0
    ? t('{count} blocked', { count: summary.stuck })
    : (summary.working ?? 0) > 0
      ? t('{count} working', { count: summary.working })
      : t('{done}/{steps} done', { done, steps: stages.length })
  return `${t('{routes} routes', { routes: summary.routes })} · ${state}`
}

// One lead's paths, read through the host's `bot-routes`. Absent on hosts without it.
export function useLeadRoutes(leadId, actions) {
  const [routes, setRoutes] = useState(null)
  useEffect(() => {
    if (leadId === undefined || typeof actions?.botRoutes !== 'function') return undefined
    let live = true
    Promise.resolve(actions.botRoutes(leadId)).then(
      value => { if (live) setRoutes(value) },
      () => { if (live) setRoutes(null) },
    )
    return () => { live = false }
  }, [leadId, actions])
  return routes
}

// The lines for every lead, read once as a group so the column does not refetch per render.
export function useLeadNotes(leads, actions) {
  const ids = (leads ?? []).map(lead => lead?.id ?? lead).filter(id => typeof id === 'string')
  const key = ids.join('|')
  const [notes, setNotes] = useState({})
  useEffect(() => {
    if (key === '' || typeof actions?.botRoutes !== 'function') return undefined
    let live = true
    const list = key.split('|')
    void Promise.all(list.map(id => Promise.resolve(actions.botRoutes(id)).then(
      result => [id, leadLineOf(result)],
      () => [id, ''],
    ))).then((pairs) => { if (live) setNotes(Object.fromEntries(pairs)) })
    return () => { live = false }
  }, [key, actions])
  return notes
}
