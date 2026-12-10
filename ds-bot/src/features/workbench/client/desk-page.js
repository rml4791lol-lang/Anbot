// The publishing desk: schedule, accounts and data. The prototype draws a full
// calendar from invented posts (docs/design/desktop-prototype/desk-parts). This
// page keeps that shape and shows only what the host has, which today is nothing
// queued and no account connected.
import { createElement as h, useState } from 'react'
import { t } from '../../../client/i18n.js'

const TABS = [
  ['plan', 'Schedule'],
  ['accounts', 'Accounts'],
  ['data', 'Data'],
]

const READ = {
  plan: 'One row per account, one column per day. The same piece can sit on several rows.',
  accounts: 'Which platforms are on, which accounts are signed in, and how each one sends. There is one settings record.',
  data: 'How many went out, how many landed, and why one did not.',
}

const EMPTY = {
  plan: ['Nothing is scheduled.', 'Nothing is queued until a publishing account is connected.'],
  accounts: ['No account is connected.'],
  data: ['Nothing has been published.'],
}

export function DeskView({ start = 'plan' }) {
  const [tab, setTab] = useState(TABS.some(([id]) => id === start) ? start : 'plan')
  return h('div', { className: 'bt-desk-page' },
    h('div', { className: 'bt-desk-tabs', role: 'group', 'aria-label': t('Publishing desk sections') },
      TABS.map(([id, label]) => h('button', {
        key: id, type: 'button', 'aria-pressed': tab === id, onClick: () => setTab(id),
      }, t(label)))),
    h('section', { className: 'bt-desk-empty' },
      EMPTY[tab].map(line => h('p', { key: line }, t(line)))),
    h('section', { className: 'bt-desk-read' },
      h('h2', null, t('How to read this')),
      h('p', null, t(READ[tab]))))
}

export const DESK_CSS = `
.bt-desk-page{display:flex;flex-direction:column;gap:14px;min-width:0;min-height:0;height:100%}
.bt-desk-tabs{display:flex;gap:4px;width:fit-content;padding:3px;border-radius:10px;background:var(--bt-hover)}
.bt-desk-tabs button{min-height:28px;padding:0 12px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:13px;cursor:pointer}
.bt-desk-tabs button[aria-pressed="true"]{background:var(--bt-card);color:var(--bt-ink);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-desk-empty,.bt-desk-read{border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-desk-empty{flex:1;display:flex;flex-direction:column;justify-content:center;gap:6px;min-height:160px;padding:22px}
.bt-desk-empty p{margin:0;color:var(--bt-ink-2);font-size:14px;line-height:20px}
.bt-desk-read{padding:14px 16px}
.bt-desk-read h2{margin:0 0 6px;font-size:13px;line-height:18px;font-weight:600}
.bt-desk-read p{margin:0;color:var(--bt-ink-3);font-size:13px;line-height:18px}
`
