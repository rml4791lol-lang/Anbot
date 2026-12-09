// What the column says under a lead's name: how many paths it has going on, what waits,
// and how much is finished. The read is kept here so the lead page (#95) can reuse it.
import { useEffect, useRef, useState } from 'react'
import { routeSummaryOf } from '../../../shared/left-column.js'
import { t } from '../../../client/i18n.js'

export function leadLineOf(result) {
  const routes = Array.isArray(result) ? result : (result?.routes ?? [])
  const summary = result?.summary ?? routeSummaryOf(routes)
  if ((summary.routes ?? 0) === 0) return ''
  const stages = routes.flatMap(route => (Array.isArray(route?.stages) ? route.stages : []))
  const done = stages.filter(stage => stage?.state === 'done').length
  const state = (summary.blocked ?? 0) > 0
    ? t('{count} blocked', { count: summary.blocked })
    : (summary.working ?? 0) > 0
      ? t('{count} in progress', { count: summary.working })
      : t('{done}/{steps} done', { done, steps: stages.length })
  return `${t(summary.routes === 1 ? '{routes} path' : '{routes} paths', { routes: summary.routes })} · ${state}`
}

// An answer that says the same as the one shown keeps it: the page holds on to what it has,
// and its depth map keeps the camera, through a revision that changed nothing here.
const saysTheSame = (shown, answer) => shown !== null && JSON.stringify(shown) === JSON.stringify(answer)

// One lead's paths, read through the host's `bot-routes`. Absent on hosts without it.
// The read follows the roster's revision, so a Goal, task or evidence change arrives
// without reopening the page; a failure is kept apart from the loading state.
export function useLeadRoutes(leadId, actions, revision) {
  const [value, setValue] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const previous = useRef(null)
  useEffect(() => {
    if (leadId === undefined || typeof actions?.botRoutes !== 'function') return undefined
    if (previous.current !== leadId) { previous.current = leadId; setValue(null) }
    let live = true
    setFailed(false)
    Promise.resolve(actions.botRoutes(leadId)).then(
      result => { if (live) setValue(current => (saysTheSame(current, result) ? current : result)) },
      () => { if (live) setFailed(true) },
    )
    return () => { live = false }
  }, [leadId, actions, revision, attempt])
  return { value, failed, retry: () => setAttempt(count => count + 1) }
}

// The lines for every lead, read once per roster revision so a new Goal or task
// updates the line without one read per render. The raw result is kept and turned
// into text at render, so a language change relabels it.
export function useLeadNotes(leads, actions, revision) {
  const ids = (leads ?? []).map(lead => lead?.id ?? lead).filter(id => typeof id === 'string')
  const key = ids.join('|')
  const [results, setResults] = useState({})
  useEffect(() => {
    if (key === '' || typeof actions?.botRoutes !== 'function') return undefined
    let live = true
    const list = key.split('|')
    void Promise.all(list.map(id => Promise.resolve(actions.botRoutes(id)).then(
      result => [id, result],
      () => [id, null],
    ))).then((pairs) => { if (live) setResults(Object.fromEntries(pairs)) })
    return () => { live = false }
  }, [key, revision, actions])
  return Object.fromEntries(Object.entries(results).map(([id, result]) => [id, leadLineOf(result)]))
}
