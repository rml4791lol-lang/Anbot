// The team in DSH's own sidebar: one row per Bot in the panel list, the Bot's mark
// on its Session rows, and a standing identity chip in the chat header.
//
// A row addresses the main-panel key the Bot's card already has, `bot:<id>`, so a
// click opens the card DSH mounts for that key; the roster store, injected as a
// hook, keeps the row in step with a rename or a tier change.
import { createElement as h } from 'react'
import { BotAvatar } from '../../../client/mark.js'
import { DexIcon, GridIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { NAMESPACE } from '../../../client/i18n.js'
import { reportReady } from '../../../client/ready.js'

export const BOT_PANELS_CSS = `
.bt-bot-face{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;pointer-events:none}
.bt-bot-face .bt-mark{border-radius:50%}
.bt-bot-face-panel{width:18px;height:18px}
.bt-bot-face-panel .bt-mark{border-radius:50%}
.bt-bot-chip{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border:.5px solid var(--bt-line-2);border-radius:999px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);font-family:var(--bt-font);font-size:11px;font-weight:500;line-height:1;white-space:nowrap;pointer-events:none;user-select:none}
.bt-bot-chip::before{content:'';width:5px;height:5px;border-radius:50%;background:var(--bt-accent)}
.bt-bot-chip[data-main]::before{background:var(--bt-star)}
/* #334: a professional Bot's row sits in from the left, under the row of the Main Bot it belongs to (D-080): as far in as the team column sets it, on top of the shell's own row padding, read from the shell's variables where the row is drawn. An archived Bot is dimmed like one and not set in. The shell owns the row and asks for the glyph alone, so the row is found through the glyph in its first span; the second span is the title, which the collapsed rail does not draw. */
.bt-bot-face-panel:is([data-tier=professional],[data-tier=archived]){width:16px;height:16px}
nav button:has(>span:first-child .bt-bot-face-panel[data-tier=professional]):has(>span:nth-child(2)){padding-left:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + 32px)}
nav button:has(>span:first-child .bt-bot-face-panel:is([data-tier=professional],[data-tier=archived]))>span:nth-child(2){color:var(--bt-ink-2)}
`

const BOT_PREFIX = 'bot:'
// The left column's pyramid (D-080) in the shell's flat list (#334). Each Main
// Bot's professional Bots follow its row: under the first of the Bot's managers
// that is a lead, the lead its card names, or under the first Main Bot for a Bot
// that no lead manages. The list has no room for a group title, so that Bot sits
// under the Main Bot it belongs to instead of after the last lead, where it would
// read as that lead's. A row addresses one panel, so a Bot that two leads share
// has one row. An archived Bot leaves the pyramid, as in Anbot's own column, and
// keeps the place its row had: after the shell's own rows. 「新建会话」 is the
// shell's fixed row above the list and stays there, and every other Bot row stays
// above the shell's own rows (its 「插件」 launcher sits at 0).
const BLOCK = 1000
const TOP = -1000000
const ARCHIVED_ORDER = 50
const orderOf = { main: rank => TOP + rank * BLOCK, under: (block, index) => TOP + block * BLOCK + index + 1 }

function botIdOf(id) {
  return typeof id === 'string' && id.startsWith(BOT_PREFIX) ? id.slice(BOT_PREFIX.length) : ''
}

// The projection value, in the shape BotAvatar reads from a roster record.
function faceOf(identity) {
  return {
    id: identity.botId,
    name: identity.name,
    ...(identity.role === undefined || identity.role === '' ? {} : { role: identity.role }),
    ...(identity.avatar === undefined ? {} : { avatar: { ...identity.avatar } }),
  }
}

function botOf(sessionId, useSessions, useRoster) {
  const identity = useSessions(list => list.byId?.[sessionId]?.projectionValues?.anbotBot)
  const record = useRoster(value => value?.byId?.[sessionId])
  const main = useRoster(value => (Array.isArray(value?.mainBotIds) ? value.mainBotIds.includes(identity?.botId ?? record?.id ?? '') : false))
  return { identity, record, main }
}

// The row glyph in the panel list: the Bot's own character, the same one its chat shows.
// The tier is written on it; the row's own style keys on that (#334).
export function BotPanelIcon({ id, size = 18, useRoster }) {
  const botId = botIdOf(id)
  const record = useRoster(value => (botId === '' ? undefined : value?.byId?.[botId]))
  const main = useRoster(value => (botId === '' ? false : Array.isArray(value?.mainBotIds) && value.mainBotIds.includes(botId)))
  if (botId === '') return null
  const tier = main ? 'main' : record?.archived === true ? 'archived' : 'professional'
  return h('span', { className: 'bt-bot-face bt-bot-face-panel', 'data-bot-id': botId, 'data-tier': tier }, h(BotAvatar, { bot: record, size: main ? size : size - 2, badge: false, live: false }))
}

// The standing identity of the Session in the chat header. It reads the Session's
// own record first and the roster second, so a Session made before the record
// existed still says whose chat this is. Decoration beside the title, never a control.
export function BotIdentityChip({ sessionId, useSessions, useRoster, t }) {
  const { identity, record, main } = botOf(sessionId, useSessions, useRoster)
  const botId = identity?.botId ?? record?.id ?? ''
  if (botId === '') return null
  const name = identity?.name ?? record?.name ?? botId
  const role = identity?.role ?? record?.role ?? ''
  const tier = identity?.main ?? main
  return h('span', {
    className: 'bt-bot-chip',
    'data-bot': botId,
    'data-main': tier ? 'true' : undefined,
    title: role === '' ? name : `${name} · ${role}`,
  }, tier ? t('Main Bot') : t('Pro Bot'))
}

// The mark in the Session row's leading seat. The seat belongs to status (unread,
// activity), so this is decoration only: no label, no click, and it steps back the
// moment the host draws a state there.
export function BotRowMark({ sessionId, useSessions, useRoster }) {
  const { identity, record } = botOf(sessionId, useSessions, useRoster)
  const bot = record ?? (identity === undefined || identity === null ? undefined : faceOf(identity))
  if (bot === undefined) return null
  return h('span', { className: 'bt-bot-face', 'data-bot-id': bot.id, 'aria-hidden': 'true' }, h(BotAvatar, { bot, size: 16, badge: false, live: false }))
}

function registerRow(slots, roster, row) {
  // The sidebar draws one row per panel and asks the row's entry only for its
  // glyph, with { size, active } and no id; each row's glyph therefore closes
  // over its own id instead of reading one from props.
  const { id } = row
  const icon = props => BotPanelIcon({ ...props, id })
  return slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id,
    order: row.order,
    locale: NAMESPACE,
    label: () => row.name,
    inject: () => ({ hooks: { roster } }),
  }, icon))
}

// One panel row per Bot, in the pyramid's order (see BLOCK). A Bot that leaves takes its
// row; a rename or a tier change re-registers the row rather than leave a stale label
// or seat.
export function installBotPanelRows(slots, roster) {
  const held = new Map()
  const sync = () => {
    const snapshot = roster.getSnapshot() ?? {}
    const mains = Array.isArray(snapshot.mainBotIds) ? snapshot.mainBotIds : []
    const bots = Array.isArray(snapshot.bots) ? snapshot.bots : []
    const rows = new Map()
    const leads = mains.slice(1)
    // Which Main Bot's block each professional Bot lands in.
    const placed = new Map()
    let archived = 0
    for (const bot of bots) {
      if (typeof bot?.id !== 'string' || bot.id === '') continue
      const rank = mains.indexOf(bot.id)
      let order
      if (rank >= 0) order = orderOf.main(rank)
      else if (bot.archived === true) order = ARCHIVED_ORDER + archived++
      else {
        // The Bot's own first manager that is a lead; without one it is the first Main Bot's.
        const managers = Array.isArray(bot.managers) ? bot.managers : []
        const lead = managers.find(id => leads.includes(id))
        const block = lead === undefined ? 0 : mains.indexOf(lead)
        const index = placed.get(block) ?? 0
        placed.set(block, index + 1)
        order = orderOf.under(block, index)
      }
      rows.set(`${BOT_PREFIX}${bot.id}`, {
        id: `${BOT_PREFIX}${bot.id}`,
        name: typeof bot.name === 'string' && bot.name !== '' ? bot.name : bot.id,
        order,
      })
    }
    for (const [key, row] of held) {
      const next = rows.get(key)
      if (next === undefined || next.name !== row.name || next.order !== row.order) { row.dispose(); held.delete(key) }
    }
    for (const [key, row] of rows) {
      if (held.has(key)) continue
      held.set(key, { name: row.name, order: row.order, dispose: registerRow(slots, roster, row) })
    }
  }
  const off = roster.subscribe(sync)
  sync()
  return () => { off(); for (const row of held.values()) row.dispose(); held.clear() }
}

// The chip in the chat header and the mark on the Session rows.
export function installBotSessionMarks(slots, roster) {
  const inject = () => ({ hooks: { roster } })
  const chip = slots.inject('conversation.session.header.actions', () => slots.register({
    name: 'conversation.session.header.actions',
    id: 'bot-identity',
    order: -10,
    locale: NAMESPACE,
    inject,
  }, BotIdentityChip))
  const mark = slots.inject('sidebar.session.row.leading', () => slots.register({
    name: 'sidebar.session.row.leading',
    id: 'bot-mark',
    order: 5,
    locale: NAMESPACE,
    inject,
  }, BotRowMark))
  return () => { chip(); mark() }
}

// The Main Bot's glyph in DSH's own sidebar. The panel row draws above the Session rows and
// stays when a status mark takes a Session row's leading seat, so it is asked first.
export function nativeMainMarkOf(roster) {
  const id = roster?.getSnapshot?.()?.mainBotId
  if (typeof id !== 'string' || id === '' || typeof document === 'undefined') return null
  const key = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id
  return document.querySelector(`.bt-bot-face-panel[data-bot-id="${key}"] .bt-mark`)
    ?? document.querySelector(`.bt-bot-face[data-bot-id="${key}"] .bt-mark`)
}

// With the Bots on DSH's own sidebar there is no team column to report the first state, so
// the first roster that has a team reports here. ready.js keeps it to one report per page.
export function installNativeReady(roster) {
  const report = () => {
    if (roster.getSnapshot?.()?.ready === true) reportReady(() => nativeMainMarkOf(roster))
  }
  const off = roster.subscribe(report)
  report()
  return off
}

// The pages Anbot's own column used to carry, as rows of the shell's panel list, so
// the switch that puts the Bots there does not take the way to them away.
const ANBOT_PAGE_ROWS = [
  { id: 'workbench', label: 'Workbench', order: 20, icon: GridIcon },
  { id: 'dex', label: 'Dex', order: 21, icon: DexIcon },
]

export function installAnbotPageRows(slots) {
  const offs = ANBOT_PAGE_ROWS.map(page => slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id: page.id,
    order: page.order,
    locale: NAMESPACE,
    label: () => t(page.label),
  }, () => h('span', { className: 'bt-bot-face bt-bot-face-panel' }, h(page.icon, { size: 18 })))))
  return () => { for (const off of offs) off() }
}

// The shell pins its own 「插件」 launcher in the panel list: it always shows and
// never folds into 「更多」, whose menu keeps `plugins` out of its customizable
// entries. The owner wants plugins under 「更多」 (D-232), whose menu already opens
// the plugin page, so the launcher row is not drawn. The row carries no id in the
// page, so it is found by the label the shell writes into its aria-label, and
// followed through a rename or a language change. While the plugin page is the main
// panel, 「更多」 takes the row's selected look, so the column still says where you are.
const PLUGINS_PANEL_ID = 'plugins'
const PLUGINS_MORE_ATTR = 'data-anbot-plugins-more'

export function installPluginsUnderMore(ctx, doc = globalThis.document) {
  const slots = ctx.slots
  if (!doc || typeof slots?.entriesOfSlot !== 'function') return () => {}
  const root = doc.documentElement
  const sheet = doc.createElement('style')
  sheet.setAttribute(PLUGINS_MORE_ATTR, '')
  const sync = () => {
    const entry = slots.entriesOfSlot('sidebar.panellist').find(item => item.options?.id === PLUGINS_PANEL_ID)
    const label = entry === undefined ? '' : typeof entry.options.label === 'function' ? entry.options.label() : entry.options.label
    if (typeof label !== 'string' || label === '') {
      sheet.remove()
      root.removeAttribute(PLUGINS_MORE_ATTR)
      return
    }
    const scoped = selector => `[${PLUGINS_MORE_ATTR}] ${selector}`
    const launcher = `nav button[aria-label=${JSON.stringify(label)}]`
    const selected = `button[aria-label=${JSON.stringify(label)}][aria-current="page"]`
    const text = `${scoped(launcher)}{display:none!important}`
      + scoped(`nav:has(${selected}) button[aria-haspopup="menu"]{background-color:var(--dsw-alias-interactive-bg-hover)}`)
    if (sheet.textContent !== text) sheet.textContent = text
    if (!sheet.isConnected) (doc.head ?? root).append(sheet)
    root.setAttribute(PLUGINS_MORE_ATTR, '')
  }
  // The language service is read with `get`: the plugin does not inject it, and a plain
  // `ctx.locale` would refuse to load the whole plugin.
  const locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined
  const offs = [slots.subscribe('sidebar.panellist', sync), locale?.subscribe?.(sync)]
  sync()
  return () => {
    for (const off of offs) off?.()
    sheet.remove()
    root.removeAttribute(PLUGINS_MORE_ATTR)
  }
}
