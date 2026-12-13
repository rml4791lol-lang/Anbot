// A Bot's row in the sidebar opens the chat with that Bot, the way the owner expects a
// Bot to be talked to, not the Bot's card. The row selects the main-panel key `bot:<id>`;
// this page hands the pick to the Bot's Session as it mounts, and DSH draws the
// conversation in its place. The card keeps a key of its own, `botcard:<id>`, reached
// from the chat header and from the row's menu.
import { createElement as h, useEffect, useRef } from 'react'
import { t } from '../../../client/i18n.js'
import { BotCard } from './bot-card.js'

export const BOT_CHAT_CSS = `
.bt-head-details{flex:none;pointer-events:auto;height:20px;padding:0 8px;border:.5px solid var(--bt-line-2);border-radius:999px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);font-family:var(--bt-font);font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer}
.bt-head-details:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-head-details:focus-visible{outline:2px solid var(--bt-accent);outline-offset:1px}
`

// The page only turns a row pick into the Bot's conversation. Opening a Session clears
// the panel, so the page is unmounted at once and draws nothing.
export function BotChatOpener({ botId, actions }) {
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || typeof botId !== 'string' || botId === '') return
    if (typeof actions?.openSession !== 'function') return
    opened.current = true
    actions.openSession(botId)
  }, [actions, botId])
  return null
}

// The way from a Bot's chat to its card: with the native sidebar on, the Bot's row
// opens the chat, so the card needs a control of its own in the chat header.
export function BotDetailsButton({ botId, actions }) {
  return h('button', {
    type: 'button',
    className: 'bt-head-details',
    'aria-label': t('Bot details'),
    title: t('Bot details'),
    onClick: () => actions?.openBot?.(botId),
  }, t('Bot details'))
}

// A Bot's chat and its card are two pages of the main area. Both belong to the Bot, so a
// Bot that leaves the roster takes both keys with it.
export function installBotPages(slots, roster, face) {
  const held = new Map()
  const sync = () => {
    const snapshot = roster.getSnapshot()
    const ids = (Array.isArray(snapshot?.bots) ? snapshot.bots : [])
      .map(bot => bot?.id)
      .filter(id => typeof id === 'string' && id !== '')
    for (const [id, dispose] of held) if (!ids.includes(id)) { dispose(); held.delete(id) }
    for (const id of ids) if (!held.has(id)) {
      const pages = [
        slots.inject('main', () => slots.register({
          name: 'main', key: `bot:${id}`, inject: () => ({ ...face(), botId: id }),
        }, BotChatOpener)),
        slots.inject('main', () => slots.register({
          name: 'main', key: `botcard:${id}`, inject: () => ({ ...face(), botId: id }),
        }, BotCard)),
      ]
      held.set(id, () => { for (const stop of pages) stop() })
    }
  }
  const off = roster.subscribe(sync)
  sync()
  return () => { off(); for (const dispose of held.values()) dispose(); held.clear() }
}
