import { createElement as h, useEffect, useState } from 'react'
import { t } from '../../../client/i18n.js'

// The plans page as a page of the main area. One card per tier: the current tier shows
// the three real counts and the line that marks it; the others show "Not decided yet"
// and an Upgrade button that says upgrades are not connected yet.
export function PlanPanel({ actions }) {
  const [view, setView] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    let live = true
    Promise.resolve(actions.plan(controller.signal)).then(
      value => { if (live) setView(value) },
      () => {},
    )
    return () => { live = false; controller.abort() }
  }, [actions])
  const currentId = view?.current?.id
  const cards = (view?.plans ?? []).map(plan => {
    const current = plan.id === currentId
    const value = key => current ? view.counts?.[key] ?? 0 : t('Not decided yet')
    const rows = [
      ['Professional Bots · {value}', 'professionalBots'],
      ['Scheduled tasks · {value}', 'scheduledTasks'],
      ['Working folders · {value}', 'workFolders'],
    ].map(([key, count]) => h('li', { key }, t(key, { value: value(count) })))
    return h('section', { key: plan.id, className: 'bt-plan-card' },
      h('h2', null, t(plan.name)),
      h('div', { className: 'bt-plan-price' },
        plan.id === 'free' ? h('strong', null, '¥0') : h('strong', { className: 'bt-plan-price-off' }, t('Not connected yet'))),
      h('ul', null, rows),
      current
        ? h('span', { className: 'bt-plan-now' }, t('Your plan now'))
        : h('button', {
          type: 'button', className: 'bt-soft bt-plan-upgrade',
          onClick: () => actions.notice(t('Upgrades are not connected yet.')),
        }, t('Upgrade')))
  })
  return h('div', { className: 'bt-mainpage' },
    h('header', { className: 'bt-page-head' },
      h('h1', null, t('Plans')),
      view ? h('span', { className: 'bt-page-sum' }, t('Your plan now: {name}', { name: t(view.plans.find(plan => plan.id === currentId)?.name ?? 'Free') })) : null),
    h('div', { className: 'bt-mainpage-body' }, h('div', { className: 'bt-plan-body' }, cards)))
}

export const PLAN_PANEL_CSS = `
.bt-page-sum{color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-plan-body{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));align-items:start;gap:14px}
.bt-plan-card{display:flex;flex-direction:column;min-width:0;min-height:238px;padding:16px 18px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-plan-card h2{margin:0;color:var(--bt-ink);font-size:15px;line-height:20px;font-weight:600}
.bt-plan-price{display:flex;align-items:baseline;gap:6px;margin:8px 0 6px}
.bt-plan-price strong{font-size:30px;line-height:34px;font-weight:600;letter-spacing:-.01em}
.bt-plan-price strong.bt-plan-price-off{font-size:15px;line-height:20px}
.bt-plan-card ul{flex:1;margin:4px 0 12px;padding:0;list-style:none}
.bt-plan-card li{padding:8px 0;border-top:1px solid var(--bt-line);color:var(--bt-ink-2);font-size:13px;line-height:19px}
.bt-plan-card li:first-child{border-top:0}
.bt-plan-now{display:block;margin-top:auto;padding:7px 0;color:var(--bt-ink-3);font-size:12px;line-height:18px}
.bt-plan-upgrade{width:100%;margin-top:auto}
`
