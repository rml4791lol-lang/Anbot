// The ticket a task works on, in the existing task page: its six-state report and the
// evidence rows its attempt left. The host's `taskPage` carries both; a task with no
// ticket has neither and this draws nothing.
import { createElement as h } from 'react'
import { CheckIcon } from '../../../client/icons.js'
import { relativeShort } from '../../../client/text.js'
import { t } from '../../../client/i18n.js'
import { reportStateLabel } from './report-state.js'

export function TicketReport({ report, evidence }) {
  if (report === undefined || report === null) return null
  const rows = Array.isArray(evidence) ? evidence : []
  const text = report.summary ?? report.reason
  return h('div', { className: 'bt-tread-ticket' },
    h('div', { className: 'bt-tread-ticket-head' },
      h('span', { className: 'bt-task-dot', 'data-status': report.state, 'aria-hidden': true }),
      h('span', { className: 'bt-btask-status', 'data-status': report.state }, reportStateLabel(report.state)),
      typeof report.at === 'number' ? h('span', { className: 'bt-tread-ticket-time' }, relativeShort(report.at)) : null,
      report.verified === true ? h(CheckIcon) : null),
    text !== undefined ? h('div', { className: 'bt-tread-ticket-text' }, text) : null,
    rows.length > 0
      ? h('div', { className: 'bt-tread-evidence' },
          h('div', { className: 'bt-tread-evidence-head' }, t('Evidence log'), h('span', null, rows.length)),
          h('ol', null, rows.map(row => h('li', { key: row.id },
            typeof row.at === 'number' ? h('time', null, relativeShort(row.at)) : null,
            h('span', { title: row.summary ?? '' }, row.summary ?? '')))))
      : null)
}
