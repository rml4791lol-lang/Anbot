// What the column's fixed entries open in the main area when the page is the plugin's own
// (自动化, 插件, 手机): the real page, in the real settings page's layout. And what the prototype
// adds around the real pages: the search palette and the person's own page.
import { createElement as h, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PluginsPage } from '@client/plugins-page.js'
import { SchedulesPage } from '@client/schedules.js'
import { PhonePage } from '@client/phone-page.js'
import { Switch } from '@client/bot-settings.js'
import { ChevronRightIcon } from '@client/icons.js'
import { BotAvatar, RoomAvatar } from '@client/mark.js'
import { t } from '@client/i18n.js'

// The settings pages take their section and row from the settings dialog; these are the same two.
export function Section({ title, action = null, className = '', tour = null, children }) {
  return h('section', { className: `bt-set-section ${className}`.trim(), 'data-tour': tour || undefined },
    action ? h('div', { className: 'bt-la-sec-head' }, h('h3', null, title), action) : title ? h('h3', null, title) : null,
    h('div', { className: 'bt-set-card' }, children))
}
export function Row({ label, hint, children, className = '', tour = null }) {
  return h('div', { className: `bt-set-row ${className}`.trim(), 'data-tour': tour || undefined },
    h('div', { className: 'bt-set-copy' }, h('span', null, label), hint ? h('span', { className: 'bt-set-hint' }, hint) : null),
    children ? h('div', { className: 'bt-set-control' }, children) : null)
}

const PAGES = { workbench: 'Workbench', schedules: 'Automation', dex: 'Dex', plugins: 'Plugins', phone: 'Phone' }

export function RealPage({ id, roster, actions }) {
  const page = {
    schedules: () => h(SchedulesPage, { roster, actions }),
    plugins: () => h(PluginsPage, { roster, actions, Section, Row }),
    phone: () => h(PhonePage, { roster, actions, Section, Row }),
  }[id]
  return h('div', { className: 'bt-real' },
    h('header', { className: 'bt-page-head' },
      h('h1', null, t(PAGES[id])),
      id === 'schedules' ? h('span', { className: 'bt-page-sum' }, t('Anbot and the leads keep these, and they run on time. You can pause one, drop it, or ask its lead.')) : null),
    h('div', { className: 'bt-settings-page bt-real-body' }, page ? page() : null))
}

// Search: Bots, group chats, modules and the fixed pages, by name; the keyboard reaches each.
export function Palette({ roster, modules, onPick, onClose }) {
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const input = useRef(null)
  const items = useMemo(() => [
    ...Object.entries(PAGES).map(([id, name]) => ({ key: `page:${id}`, kind: 'page', name: t(name), hint: '', pick: () => onPick(id, 'page') })),
    ...modules.filter(module => module.on).map(module => ({ key: `module:${module.id}`, kind: 'module', name: module.name, hint: t('Workbench'), pick: () => onPick(`module:${module.id}`) })),
    ...roster.bots.map(bot => ({ key: `bot:${bot.id}`, kind: bot.archived === true ? 'archived' : 'bot', bot, name: bot.name, hint: bot.role, pick: () => onPick(bot.id, 'bot') })),
    ...roster.rooms.map(room => ({ key: `room:${room.id}`, kind: 'room', room, name: room.name, hint: '', pick: () => onPick(room.id, 'room') })),
  ], [roster, modules, onPick])
  const needle = query.trim().toLowerCase()
  const rows = items.filter(item => needle === '' || `${item.name} ${item.hint} ${item.kind}`.toLowerCase().includes(needle)).slice(0, 12)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { setCursor(0) }, [query])
  const onKey = event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setCursor(index => Math.min(rows.length - 1, index + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setCursor(index => Math.max(0, index - 1)) }
    else if (event.key === 'Enter') { event.preventDefault(); rows[cursor]?.pick(); onClose() }
    else if (event.key === 'Escape') { event.preventDefault(); onClose() }
  }
  const KIND = { page: t('Page'), module: t('Module'), bot: t('Bot'), room: t('Group chat'), archived: t('Archived') }
  return createPortal(h('div', { className: 'bt-pal-layer', onKeyDown: onKey },
    h('div', { className: 'bt-pal-scrim', onClick: onClose }),
    h('div', { className: 'bt-pal', role: 'dialog', 'aria-label': t('Search') },
      h('input', { ref: input, type: 'search', className: 'bt-input bt-pal-input', value: query, placeholder: t('Search Bots, modules and pages'), 'aria-label': t('Search'), onChange: event => setQuery(event.target.value) }),
      h('ul', { className: 'bt-pal-list', role: 'listbox' }, rows.length === 0
        ? h('li', { className: 'bt-pal-none' }, t('Nothing matches.'))
        : rows.map((item, index) => h('li', { key: item.key, role: 'option', 'aria-selected': index === cursor },
          h('button', { type: 'button', className: 'bt-pal-row', 'data-on': index === cursor ? '' : undefined, onClick: () => { item.pick(); onClose() } },
            item.bot ? h(BotAvatar, { bot: item.bot, size: 24, badge: false, live: false }) : item.room ? h(RoomAvatar, { room: item.room, roster, size: 24 }) : h('span', { className: 'bt-pal-glyph', 'aria-hidden': true }),
            h('span', { className: 'bt-pal-name' }, item.name),
            item.hint ? h('span', { className: 'bt-pal-hint' }, item.hint) : null,
            h('span', { className: 'bt-pal-kind' }, KIND[item.kind]))))))), document.body)
}

// The person's own page: how Anbot addresses them, the rules they set, and what only they can do.
const RULES = [
  ['Show me a few of what is scheduled before it goes out', 'New pieces wait for a look until you let them go.'],
  ['Ask before spending money', 'Anything that costs, or signs up somewhere, waits for you.'],
  ['A new Bot is proposed, never made on the spot', 'Anbot sorts it out and you agree.'],
]
const YOURS = ['Signing in by a code only you can scan', 'The windows only a person can click on a platform', 'A new working folder, a new lead, an outside account']

export function MePage({ name, onSettings }) {
  const [rules, setRules] = useState(RULES.map(() => true))
  return h('div', { className: 'bt-me' },
    h('header', { className: 'bt-page-head' }, h('h1', null, name), h('span', { className: 'bt-page-sum' }, t('This is you. Anbot reads these rules before it acts.'))),
    h('div', { className: 'bt-me-body' },
      h('section', { className: 'bt-me-card' },
        h('h2', null, t('Your rules')),
        h('ul', null, RULES.map(([title, why], index) => h('li', { key: title },
          h('div', { className: 'bt-set-copy' }, h('span', null, t(title)), h('span', { className: 'bt-set-hint' }, t(why))),
          h(Switch, { on: rules[index], label: t(title), onChange: on => setRules(current => current.map((value, i) => (i === index ? on : value))) }))))),
      h('section', { className: 'bt-me-card' },
        h('h2', null, t('Only you can')),
        h('ul', { className: 'bt-me-yours' }, YOURS.map(text => h('li', { key: text }, t(text))))),
      h('section', { className: 'bt-me-card' },
        h('h2', null, t('The rest')),
        h('button', { type: 'button', className: 'bt-set-row bt-me-more', onClick: onSettings }, h('span', { className: 'bt-set-copy' }, h('span', null, t('Settings')), h('span', { className: 'bt-set-hint' }, t('Language, look, models, connections and updates.'))), h(ChevronRightIcon)))))
}

export const PAGES_CSS = `
.bt-real{flex:1;min-height:0;display:flex;flex-direction:column;padding:22px 46px 0 28px}
.bt-real-body{flex:1;min-height:0;margin-top:14px;overflow-y:auto;scrollbar-width:thin}
.bt-pal-layer{position:fixed;inset:0;z-index:60;display:flex;justify-content:center;align-items:flex-start;padding:12vh 20px 20px}
.bt-pal-scrim{position:absolute;inset:0;background:rgba(0,0,0,.45)}
.bt-pal{position:relative;width:min(600px,100%);max-height:min(520px,70vh);overflow-y:auto;border-radius:14px;background:var(--bt-card);box-shadow:0 0 0 .5px var(--bt-line-2),0 24px 64px rgba(0,0,0,.45);animation:bt-pal-in .2s cubic-bezier(.2,0,0,1)}
@keyframes bt-pal-in{from{transform:translateY(-6px);opacity:0}}
.bt-pal-input{width:100%;height:50px;padding:0 18px;border:0;border-radius:14px 14px 0 0;background:transparent;box-shadow:inset 0 -1px 0 var(--bt-line);color:var(--bt-ink);font:inherit;font-size:15px;outline:none}
.bt-pal-list{margin:0;padding:6px;list-style:none}
.bt-pal-row{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:4px 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-pal-row:hover,.bt-pal-row[data-on]{background:var(--bt-hover)}
.bt-pal-glyph{flex:none;width:24px;height:24px;border-radius:7px;background:var(--bt-hover);box-shadow:inset 0 0 0 1px var(--bt-line-2)}
.bt-pal-row[data-on] .bt-pal-glyph{background:var(--bt-active)}
.bt-pal-name{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-pal-hint{min-width:0;color:var(--bt-ink-3);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-pal-kind{margin-left:auto;flex:none;color:var(--bt-ink-3);font-size:12px}
.bt-pal-none{padding:14px 12px;color:var(--bt-ink-2);font-size:13px}
.bt-me{flex:1;min-height:0;overflow-y:auto;padding:22px 46px 28px 28px;scrollbar-width:thin}
.bt-me-body{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));align-items:start;gap:14px;margin-top:14px}
.bt-me-card{min-width:0;padding:14px 16px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-me-card h2{margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-me-card ul{margin:0;padding:0;list-style:none}
.bt-me-card li{display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid var(--bt-line)}
.bt-me-card li:first-child{border-top:0}
.bt-me-card li .bt-set-copy{flex:1;min-width:0}
.bt-me-yours li{color:var(--bt-ink);font-size:13px;line-height:19px}
.bt-me-more{display:flex;align-items:center;gap:10px;width:100%;padding:8px 0;border:0;border-radius:0;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-me-more:hover{color:var(--bt-ink-2)}
.bt-me-more .bt-set-copy{flex:1;min-width:0}
.bt-me-more svg{flex:none;color:var(--bt-ink-3)}
@media (prefers-reduced-motion:reduce){.bt-pal{animation:none}}
`
