import { createElement as h, useEffect, useState } from 'react'
import { call } from './api.js'
import { t } from './i18n.js'
import { presetName } from './permission-picker.js'
import { CompositionBar, EvidenceRow, Gauge } from './xray-readout.js'

const STATUS = { ready: 'Available', unavailable: 'Unavailable', unobserved: 'Unverified',
  error: 'Failed', connecting: 'Connecting', 'needs-approval': 'Needs approval' }
const BUDGET_UNAVAILABLE = {
  'no-request': 'Send a message to measure context.',
  'meter-unavailable': 'The DSH token meter is unavailable.',
  'capacity-unavailable': 'The model did not report its context window.',
}

const num = value => new Intl.NumberFormat().format(value)
const compactTokens = count => (count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${(count / 1e3).toFixed(1)}K` : String(count))

// What the next prompt is made of, when DSH's meter reports it: the split is a
// heuristic estimate, so it is drawn apart from the measured occupancy.
function compositionOf(breakdown) {
  if (breakdown === undefined || breakdown === null) return undefined
  const parts = [
    { key: 'messages', label: t('Conversation'), value: breakdown.messageTokens ?? 0 },
    { key: 'tools', label: t('Tool definitions'), value: breakdown.toolsTokens ?? 0 },
    { key: 'system', label: t('System prompt'), value: breakdown.systemTokens ?? 0 },
  ]
  return parts.some(part => part.value > 0) ? parts : undefined
}

// The context figure: a ring when there is a ceiling to measure against, the bare
// number when there is not. The check and hard thresholds stay one tap away.
function ContextReadout({ budget }) {
  if (budget.status === 'unavailable') return h('p', { className: 'bt-note' }, t(BUDGET_UNAVAILABLE[budget.reason]))
  const share = budget.usable > 0 ? budget.usedTokens / budget.usable : 0
  const tone = share >= 0.9 ? 'danger' : share >= 0.75 ? 'warn' : 'accent'
  return h('details', { className: 'bt-xr-context' },
    h('summary', null,
      h(Gauge, {
        value: share,
        tone,
        detail: `${Math.min(100, Math.round(share * 100))}%`,
        label: t('Context'),
        caption: `${compactTokens(budget.usedTokens)} / ${compactTokens(budget.usable)}`,
      })),
    h('p', { className: 'bt-note' }, t('Context check at {check} tokens. Hard threshold at {hard}.', { check: num(budget.check), hard: num(budget.hard) })),
    budget.measuredFrom !== 'usage' ? h('p', { className: 'bt-note' }, t('Token usage is estimated.')) : null)
}

export function BotRuntime({ botId, sessionId, running, readOnly }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [resuming, setResuming] = useState(false)
  const [history, setHistory] = useState(null)
  useEffect(() => {
    const request = new AbortController()
    call('bot-runtime', { botId, sessionId }, request.signal).then(value => {
      if (request.signal.aborted) return
      setView(value)
      setError(null)
    }).catch(failure => {
      if (request.signal.aborted) return
      setView(null)
      setError(failure.message)
    })
    return () => request.abort()
  }, [botId, sessionId, running, refresh])
  // The per-request series, read once per part and again after a turn ends.
  useEffect(() => {
    const request = new AbortController()
    call('run-history', { botId, sessionId }, request.signal)
      .then(value => { if (!request.signal.aborted) setHistory(value ?? null) })
      .catch(() => { if (!request.signal.aborted) setHistory(null) })
    return () => request.abort()
  }, [botId, sessionId, running, refresh])

  const cli = view?.cli
  const capabilities = view?.capabilities
  const items = [...(capabilities?.skills ?? []), ...(capabilities?.mcp ?? [])]
  const resume = async () => {
    setResuming(true)
    setError(null)
    try {
      await call('resume', { botId })
      setRefresh(value => value + 1)
    } catch (failure) { setError(failure.message) }
    finally { setResuming(false) }
  }
  const capabilitiesReady = view?.status === 'observed'
  const route = view?.lastRoute ?? view?.route
  const skillsReady = items.filter(item => item.status === 'ready').length
  return h('section', { 'aria-label': t('Session capabilities') },
    h('div', { className: 'bt-section-title' }, t('Session capabilities')),
    error ? h('p', { className: 'bt-error', role: 'alert' }, error) : null,
    view?.recovery ? h('div', null,
      h('p', { className: 'bt-note', role: 'status' }, view.recovery === 'worktree-held'
        ? t('Recovery paused while the worktree was held.') : t('Automatic recovery reached its limit.')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: readOnly || resuming || running,
        onClick: () => void resume() }, t('Resume interrupted work'))) : null,
    view?.status === 'unavailable' ? h('p', { className: 'bt-note' }, t('Open the current Session to inspect its capabilities.')) : null,

    capabilitiesReady ? h('div', { className: 'bt-xr-facts' },
      route ? h('span', { className: 'bt-xr-fact' }, h('i', { 'data-kind': 'route', 'aria-hidden': true }), h('code', null, route)) : null,
      view.preset?.id ? h('span', { className: 'bt-xr-fact' }, h('i', { 'aria-hidden': true }), t('Agent preset'), h('b', null, view.preset.id)) : null,
      view.sandbox ? h('span', { className: 'bt-xr-fact', 'data-warn': presetName(view.sandbox) === t('Full access') ? '' : undefined },
        h('i', { 'aria-hidden': true }), t('Permissions'), h('b', null, presetName(view.sandbox))) : null,
      cli ? h('span', { className: 'bt-xr-fact' }, h('i', { 'aria-hidden': true }), cli.name,
        h('b', null, t(!cli.installed ? 'Command not found' : cli.signedIn === true ? 'Signed in' : cli.signedIn === false ? 'Not signed in' : 'Sign-in unknown'))) : null) : null,

    view?.context ? h('div', { className: 'bt-xr-block' },
      h(ContextReadout, { budget: view.context }),
      compositionOf(view.contextBreakdown) ? h(CompositionBar, { parts: compositionOf(view.contextBreakdown) }) : null) : null,

    history?.rows?.length > 1 ? h(GrowthStrip, { rows: history.rows }) : null,

    items.length > 0 ? h('div', { className: 'bt-xr-block' },
      h('div', { className: 'bt-xr-block-head' }, t('Skills and MCP'), h('span', null, `${skillsReady}/${items.length}`)),
      h('div', { className: 'bt-xr-rows' },
        items.map(item => h(EvidenceRow, {
          key: item.name,
          mark: item.status === 'ready' ? 'check' : 'dot',
          label: item.reason ? `${item.name} · ${t(STATUS[item.status])} · ${item.reason}` : `${item.name} · ${t(STATUS[item.status])}`,
          value: '',
        })))) : null,

    capabilities?.reason ? h('p', { className: 'bt-note' }, capabilities.reason) : null,
    view?.preset?.modules.length > 0 ? h('details', null,
      h('summary', { className: 'bt-note' }, t('Loaded preset plugins')),
      h('ul', null, view.preset.modules.map(name => h('li', { key: name, className: 'bt-note', style: { overflowWrap: 'anywhere' } }, name)))) : null,
    h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setRefresh(value => value + 1) }, t('Refresh')))
}

// Context growth across the Session's billed requests: one bar per request, tall
// enough for its prompt. The ledger's own rows, so it is history, not an estimate.
function GrowthStrip({ rows }) {
  const top = Math.max(...rows.map(row => row.input + row.cacheRead + row.cacheWrite + row.output), 1)
  const last = rows.at(-1)
  const peak = Math.max(...rows.map(row => row.input + row.cacheRead + row.cacheWrite), 0)
  return h('div', { className: 'bt-xr-block' },
    h('div', { className: 'bt-xr-block-head' }, t('Context growth'), h('span', null, t('Peak {peak}', { peak: compactTokens(peak) }))),
    h('div', { className: 'bt-xr-growth', role: 'img', 'aria-label': t('Context growth over {count} requests', { count: rows.length }) },
      rows.map((row, at) => h('i', {
        key: `${row.at}:${at}`,
        'data-last': at === rows.length - 1 ? '' : undefined,
        style: { height: `${Math.max(3, ((row.input + row.cacheRead + row.cacheWrite + row.output) / top) * 100)}%` },
      }))),
    h('div', { className: 'bt-xr-growth-foot' },
      h('span', null, t('{count} requests', { count: rows.length })),
      h('b', { className: 'tabular' }, `+${compactTokens(last.output)}`)))
}

export const XRAY_PANEL_CSS = `
.bt-xr-facts{display:flex;flex-wrap:wrap;gap:6px}
.bt-xr-fact{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:4px 9px;border-radius:999px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);font-size:11.5px;line-height:1.35}
.bt-xr-fact i{width:5px;height:5px;border-radius:50%;corner-shape:round;background:var(--bt-green);flex:none}
.bt-xr-fact[data-warn] i{background:var(--bt-warn)}
.bt-xr-fact b{color:var(--bt-ink);font-weight:500}
.bt-xr-fact code{font-family:var(--bt-mono);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-xr-block{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:var(--bt-card);box-shadow:var(--bt-card-shadow)}
.bt-xr-block-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--bt-ink-2)}
.bt-xr-block-head span{color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-xr-rows{display:flex;flex-direction:column;gap:2px}
.bt-xr-context>summary{list-style:none;cursor:pointer;display:flex}
.bt-xr-context>summary::-webkit-details-marker{display:none}
.bt-xr-context>summary .bt-xr-gauge{flex:1}
.bt-xr-growth{display:flex;align-items:flex-end;gap:2px;height:44px}
.bt-xr-growth i{flex:1;min-width:1px;border-radius:4px 4px 0 0;background:var(--bt-accent-soft)}
.bt-xr-growth i[data-last]{background:var(--bt-accent)}
.bt-xr-growth-foot{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11px;color:var(--bt-ink-3)}
.bt-xr-growth-foot b{color:var(--bt-ink-2);font-weight:500}
`
