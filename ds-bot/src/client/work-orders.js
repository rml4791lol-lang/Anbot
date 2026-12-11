// The finished work orders of a Bot: the tickets it was handed and the ones it
// handed on. A row opens the detail: what was asked, what came back, who asked and
// how it ended. A work order that ran in a background task also has its tool steps,
// in the task reader this opens.
import { createElement as h, Fragment } from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from './icons.js'
import { relativeShort } from './text.js'
import { t } from './i18n.js'

// What a work order ended in, in the words the six-state report uses.
const OUTCOMES = {
  progress: 'Running',
  waiting: 'Waiting',
  ready: 'Done',
  blocked: 'Blocked',
  failed: 'Failed',
  dropped: 'Dropped',
}

const outcomeOf = report => (report?.state === undefined ? '' : t(OUTCOMES[report.state] ?? 'Done'))

// The other side of the work order: the Bot that asked, or the one that took it.
const peerLabel = order => (order.role === 'given'
  ? t('Given to {name}', { name: order.to?.name ?? '' })
  : t('Asked by {name}', { name: order.from?.name ?? '' }))

const titleOf = order => order.title || t('Work order')

// The finished work orders of a Bot, as rows in the Tasks tab.
export function WorkOrderList({ orders, onOpen }) {
  if (!orders || orders.length === 0) return null
  return h('div', { className: 'bt-tlist-group' },
    h('div', { className: 'bt-tlist-head' },
      h('span', { className: 'bt-section-title' }, t('Work orders')),
      h('span', { className: 'bt-tlist-count' }, orders.length)),
    h('div', { className: 'bt-tlist' },
      orders.map(order => h('div', {
        key: order.id,
        className: 'bt-tlist-row',
        role: 'button',
        tabIndex: 0,
        onClick: () => onOpen(order),
        onKeyDown: event => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onOpen(order)
          }
        },
      },
      h('div', { className: 'bt-tlist-main' },
        h('div', { className: 'bt-tlist-title-row' },
          h('span', { className: 'bt-tlist-title' }, titleOf(order))),
        h('div', { className: 'bt-tlist-sub' },
          h('span', null, peerLabel(order)),
          order.at === undefined
            ? null
            : h(Fragment, null, h('span', { 'aria-hidden': true }, '·'), h('span', { className: 'bt-task-row-time' }, relativeShort(order.at))),
          outcomeOf(order.report) === ''
            ? null
            : h(Fragment, null, h('span', { 'aria-hidden': true }, '·'), h('span', null, outcomeOf(order.report))))),
      h('span', { className: 'bt-tlist-go', 'aria-hidden': true }, h(ChevronRightIcon))))))
}

// One finished work order: what was asked, what came back, and how it ended.
export function WorkOrderDetail({ order, onBack, onOpenTask, backLabel }) {
  if (order === undefined) return null
  const outcome = outcomeOf(order.report)
  return h('div', { className: 'bt-worder' },
    h('button', { type: 'button', className: 'bt-worder-back', onClick: onBack },
      h(ChevronLeftIcon), h('span', null, backLabel ?? t('Back to work orders'))),
    h('div', { className: 'bt-worder-title' }, titleOf(order)),
    h('div', { className: 'bt-worder-meta' },
      h('span', null, peerLabel(order)),
      order.at === undefined ? null : h('span', null, relativeShort(order.at)),
      outcome === '' ? null : h('span', null, outcome)),
    order.report?.reason ? h('div', { className: 'bt-worder-reason' }, order.report.reason) : null,
    // The ask and the result come from the host; until they are here, the detail
    // shows what the list already knows.
    order.loading === true
      ? null
      : h(Fragment, null,
        h('div', { className: 'bt-section-title' }, t('Request')),
        h('div', { className: 'bt-worder-text' }, order.ask || t('The request was not kept.')),
        // The host kept only the start of a text it could not read back whole.
        order.askWhole === false ? h('div', { className: 'bt-worder-cut' }, t('Only the start of the request is shown.')) : null,
        h('div', { className: 'bt-section-title' }, t('Result')),
        h('div', { className: 'bt-worder-text' }, order.result || t('No result was kept for this work order.')),
        order.resultWhole === false ? h('div', { className: 'bt-worder-cut' }, t('Only the start of the result is shown.')) : null),
    order.taskId === undefined
      ? null
      : h('button', { type: 'button', className: 'bt-worder-task', onClick: () => onOpenTask?.(order) }, t('Open the task log')))
}

export const WORK_ORDERS_CSS = `
.bt-worder{display:flex;flex-direction:column;gap:12px}
.bt-worder-back{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border:.5px solid var(--bt-line-2);border-radius:999px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-worder-back:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-worder-back svg{width:14px;height:14px}
.bt-worder-title{font-size:15px;line-height:20px;font-weight:600;color:var(--bt-ink);overflow-wrap:anywhere}
.bt-worder-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-worder-reason{font-size:12px;line-height:18px;color:var(--bt-ink-2)}
.bt-worder-text{font-size:13px;line-height:20px;color:var(--bt-ink);white-space:pre-wrap;overflow-wrap:anywhere}
.bt-worder-cut{font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-worder-task{align-self:flex-start;height:28px;padding:0 12px;border:.5px solid var(--bt-line-2);border-radius:999px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-worder-task:hover{background:var(--bt-hover);color:var(--bt-ink)}
`
