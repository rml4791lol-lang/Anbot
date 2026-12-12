import { createElement as h, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isMuted, toggleMuted } from '../../notify/client.notifications.js'
import { isMainOf } from '../../reply-view/client.sources.js'
import { currentPart } from '../../../client/text.js'
import { GearIcon, PinIcon, UnreadIcon, PencilIcon, StarLineIcon, CopyIcon, HideIcon, TrashIcon, DuplicateIcon, SignOutIcon, GaugeIcon, StackIcon } from '../../../client/icons.js'
import { useEscape } from '../../../client/overlay-hooks.js'
import { stepMenuFocus, useViewport, viewBottom } from '../../../client/motion.js'
import { t } from '../../../client/i18n.js'

const useNullWork = () => 'null'

export function ContextMenu({ menu, roster, actions, useWork, leaving = false }) {
  useEscape(() => actions.closeMenu(), !leaving)
  const ref = useRef(null)
  const trigger = useRef(typeof document === 'undefined' ? null : document.activeElement)
  const [armedDelete, setArmedDelete] = useState(false)
  useEffect(() => {
    const onDown = (event) => { if (!(event.target instanceof Element) || !event.target.closest('.bt-menu')) actions.closeMenu() }
    const onKey = (event) => { stepMenuFocus(ref.current, event, trigger.current) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true) }
  }, [])
  const [place, setPlace] = useState({ left: menu.x, top: menu.y })
  const tick = useViewport()
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setPlace({ left: Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8)), top: Math.max(8, Math.min(menu.y, viewBottom() - box.height - 8)) })
  }, [menu.x, menu.y, tick])
  const isSpecial = menu.kind === 'agent' || menu.kind === 'agent-session'
  const bot = isSpecial ? undefined : roster.byId[menu.id]
  const room = isSpecial ? undefined : roster.roomsById[menu.id]
  // Only a Bot that is waiting on a hand-off offers to give one up. Keep hook order unconditional.
  const useReadWork = useWork ?? useNullWork
  const waitsRaw = useReadWork(work => JSON.stringify(bot ? (work.waiting?.[bot.id] ?? null) : null))
  const waits = useMemo(() => JSON.parse(waitsRaw), [waitsRaw])
  if (menu.kind === 'agent' || menu.kind === 'agent-session') return h(AgentMenu, { menu, roster, actions, leaving })
  const entry = bot ?? room
  if (entry === undefined) return null
  const isMainBot = isMainOf(roster, menu.id)
  const isTile = roster.mainBotId === menu.id
  const mainCount = (roster.mainBotIds ?? []).length
  const deleteLabel = armedDelete
    ? t('Click again to delete')
    : (room ? t('Delete group') : t('Delete'))
  const groups = [
    [
      isTile ? null : [entry.pinned ? t('Unpin') : t('Pin'), PinIcon, () => actions.setFlags(menu.id, { pinned: !entry.pinned })],
      [t('Mark as Unread'), UnreadIcon, () => actions.markUnread(menu.id)],
      [isMuted(entry.id) ? t('Unmute notifications') : t('Mute notifications'), UnreadIcon, () => toggleMuted(entry.id)],
    ],
    [
      bot ? [t('Rename Bot'), PencilIcon, () => actions.renameBot(bot.id)] : null,
      bot ? [t('Edit Bot'), GearIcon, () => actions.openSettings('bots', bot.id)] : null,
      room ? [t('Group settings'), GearIcon, () => actions.openSettings('groups', room.id)] : null,
      room ? [t('Rename group'), PencilIcon, () => actions.renameBot(room.id)] : null,
      // The primary Main Bot has no page: the host registers `lead:<id>` for mainBotIds[1..] only,
      // so offering it here would close the panel and open nothing.
      bot && isMainBot && !isTile && typeof actions.openLead === 'function' ? [t('Open its page'), GaugeIcon, () => actions.openLead(bot.id)] : null,
      // A professional Bot's card is its own page, and its row opens the conversation
      // now (the owner, 2026-12-12): the card is reached from here.
      bot && !isMainBot && typeof actions.openBot === 'function' ? [t('Open its card'), StackIcon, () => actions.openBot(bot.id)] : null,
      bot ? [t('Duplicate'), DuplicateIcon, async () => { const copy = await actions.duplicateBot(bot.id); actions.openSession(copy.id) }] : null,
      // An archived Bot is restored first: a Main Bot is never archived.
      bot && !isMainBot && !bot.archived ? [t('Make Main Bot'), StarLineIcon, () => actions.setMain(bot.id, true)] : null,
      bot && isMainBot && mainCount > 1 ? [t('Remove Main Bot role'), StarLineIcon, () => actions.setMain(bot.id, false)] : null,
    ],
    [[t('Copy conversation ID'), CopyIcon, () => navigator.clipboard?.writeText(bot ? currentPart(bot) : menu.id)]],
    bot ? (waits?.waits ?? []).map(item => [t('Give up waiting for {name}', { name: item.name ?? t('a Bot') }), SignOutIcon, () => actions.abandonWork(item.id)]) : [],
    [
      isMainBot ? null : [t('Hide from sidebar'), HideIcon, () => actions.setFlags(menu.id, { hidden: true })],
      isMainBot ? null : [deleteLabel, TrashIcon, () => (bot ? actions.deleteBot(bot.id) : actions.deleteRoom(menu.id)), true, true],
    ],
  ].map(group => group.filter(Boolean)).filter(group => group.length > 0)
  const rows = groups.map((group, index) => h(Fragment, { key: index },
    index > 0 ? h('div', { className: 'bt-menu-sep', role: 'separator' }) : null,
    group.map(([label, Icon, run, danger, confirm]) => h('button', {
      key: confirm ? 'delete' : label, type: 'button', role: 'menuitem', className: danger ? 'bt-danger' : undefined,
      'data-confirm': confirm && armedDelete ? '' : undefined,
      onClick: () => {
        if (confirm && !armedDelete) { setArmedDelete(true); return }
        actions.closeMenu()
        void Promise.resolve(run()).catch(error => actions.reportError(error, 'menu'))
      },
    }, h(Icon), h('span', { className: 'bt-menu-label' }, label)),
    )))
  return h('div', { ref, className: 'bt-menu', role: 'menu', 'aria-label': t('{name} actions', { name: bot?.name ?? room.name }), style: place, 'data-leaving': leaving || undefined }, rows)
}

// Menus for the DSH Agent row and its Sessions; none of the Bot entries apply.
function AgentMenu({ menu, roster, actions, leaving }) {
  const ref = useRef(null)
  const trigger = useRef(typeof document === 'undefined' ? null : document.activeElement)
  useEffect(() => {
    const onKey = (event) => { stepMenuFocus(ref.current, event, trigger.current) }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const [place, setPlace] = useState({ left: menu.x, top: menu.y })
  const tick = useViewport()
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setPlace({ left: Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8)), top: Math.max(8, Math.min(menu.y, viewBottom() - box.height - 8)) })
  }, [menu.x, menu.y, tick])
  const agent = roster.agentsById[menu.kind === 'agent' ? menu.id : menu.agentId]
  if (agent === undefined) return null
  const groups = menu.kind === 'agent'
    ? [
        [
          [agent.pinned ? t('Unpin') : t('Pin'), PinIcon, () => actions.setFlags(agent.id, { pinned: !agent.pinned })],
        ],
        [
          [t('Remove DSH Agent'), TrashIcon, () => actions.removeAgent(agent.id), true],
        ],
      ].filter(group => group.length > 0)
    : [
        [
          [t('Rename'), PencilIcon, () => actions.beginAgentRename(menu.id)],
        ],
        [
          [t('Archive'), TrashIcon, () => actions.archiveAgentSession(agent.id, menu.id), true],
        ],
      ]
  const rows = groups.map((group, index) => h(Fragment, { key: index },
    index > 0 ? h('div', { className: 'bt-menu-sep', role: 'separator' }) : null,
    group.map(([label, Icon, run, danger]) => h('button', {
      key: label, type: 'button', role: 'menuitem', className: danger ? 'bt-danger' : undefined,
      onClick: () => { actions.closeMenu(); void Promise.resolve(run()).catch(error => console.warn('[anbot]', error)) },
    }, h(Icon), h('span', { className: 'bt-menu-label' }, label)),
    )))
  return h('div', { ref, className: 'bt-menu', role: 'menu', 'aria-label': menu.kind === 'agent' ? 'DSH Agent' : t('Session actions'), style: place, 'data-leaving': leaving || undefined }, rows)
}
