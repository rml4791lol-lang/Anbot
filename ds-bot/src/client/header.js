import { createElement as h, Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { currentPart, latestMemoryChange } from './text.js'
import { ArrowUpIcon, CloseIcon, ArrowDownIcon, GoalIcon, MemoryIcon, SearchIcon, StarLineIcon, WorkflowIcon } from './icons.js'
import { botState, BotAvatar, RoomAvatar } from './mark.js'
import { AgentBadge } from '../features/local-agents/client.agent-badge.js'
import { ActivityIndicator } from '../features/team-board/client.activity-row.js'
import { clockLabel, newDividerIn, openingTurn, unseenSince } from './cells.js'
import { GoalIsland, goalView } from '../features/goals/client.goal.js'
import { ApprovalIslandPod, roomApprovals } from '../features/team-board/client.member-status.js'
import { TaskIslandPod, isActiveTask, tasksForChat } from '../features/tasks/client.bot-tasks.js'
import { viewBottom } from './motion.js'
import { runLabel } from '../features/workflow/client.workflow-run.js'
import { BotIdentityChip } from '../features/team/client.bot-panels.js'
import { BotDetailsButton } from '../features/ownership/client.bot-chat.js'
import { featureOn } from './features.js'
import { t } from './i18n.js'

// -------------------------------------------------------------------------
// Conversation header

// The pill's tail: a → that springs in on hover, flipping to ← while details are open.
const GoArrow = () => h('svg', { width: 14, height: 14, viewBox: '-12 -12 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M-7 0H7M2 -5L7 0L2 5' }))

// How long the pill says "Memory updated" after the change reaches this window.
const MEMORY_NOTICE_MS = 3_200
const noNews = select => select({})

// True while the latest memory change of the Bots in this conversation is news.
function useMemoryNotice(ids, useMemoryNews) {
  const seen = useMemoryNews(map => Math.max(0, ...ids.map(id => map?.[id]?.seen ?? 0)))
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const left = seen + MEMORY_NOTICE_MS - Date.now()
    setShown(seen > 0 && left > 0)
    if (seen === 0 || left <= 0) return undefined
    const timer = setTimeout(() => setShown(false), left)
    return () => clearTimeout(timer)
  }, [seen])
  return shown
}

// The notice the pill stretches to show. Its width is measured, so the pill's spring
// runs between two real widths.
function MemoryNotice({ shown }) {
  const inner = useRef(null)
  const [width, setWidth] = useState(0)
  const label = t('Memory updated')
  useLayoutEffect(() => { if (shown) setWidth(inner.current?.scrollWidth ?? 0) }, [label, shown])
  return h('span', { className: 'bt-pill-mem', 'aria-hidden': true, style: { '--bt-mem-w': `${width}px` } },
    h('span', { className: 'bt-pill-mem-in', ref: inner }, h('span', { className: 'bt-pill-mem-ico' }, h(MemoryIcon)), label))
}

export function HeaderPill({ sessionId, useRoster, useSessions, useSessionStatus, useSession, useActivity, useMemoryNews, useTurnClock, useUi, useLive, useWork, useComputer, useStore, useConversationViews, useWorkflow, selectView, actions, PendingLearning }) {
  const roster = useRoster(value => value)
  const selectedView = useStore?.(state => state.view)
  const away = useConversationViews?.(views => views.some(view => view.id === selectedView && view.id !== 'chat')) === true
    && typeof selectView === 'function'
  const title = useSessions(list => list.byId[sessionId]?.displayTitle ?? list.byId[sessionId]?.title ?? '')
  // The Bot a Session carries when it is not the Bot's own chat: one marked since the
  // Bot could be recorded on a Session, or a group member's Session its room lists. The
  // mark outlives the Bot on purpose, so it counts only while the Bot is in the roster.
  const markedBotId = useSessions(list => list.byId?.[sessionId]?.projectionValues?.anbotBot?.botId)
  const carriedBot = roster.byId[sessionId] === undefined ? roster.byId[markedBotId ?? roster.memberBotOf?.[sessionId] ?? ''] : undefined
  const firstTurns = useSessions((list) => {
    const outline = list.projectionsBySession?.[sessionId]?.values?.turnOutline ?? list.byId[sessionId]?.projectionValues?.turnOutline
    return Array.isArray(outline) ? outline.slice(0, 8).map(entry => entry.turn).join(',') : ''
  })
  const hiddenTurns = roster.exchangeTurns?.[sessionId]
  const visit = useUi(state => state.visits?.[sessionId])
  // The opening separator has no turn before it, so the transcript column draws it,
  // unless the opening is unread: then the first trigger draws it under the divider.
  const opening = useTurnClock((state) => {
    const first = openingTurn(state[sessionId], firstTurns, hiddenTurns)
    return first && !unseenSince(visit, first.start) ? clockLabel(first.start) : ''
  })
  useEffect(() => {
    if (opening) document.body.style.setProperty('--bt-first-sep', JSON.stringify(opening))
    else document.body.style.removeProperty('--bt-first-sep')
    return () => document.body.style.removeProperty('--bt-first-sep')
  }, [opening])
  const running = useSessionStatus(map => map.get(sessionId)?.running === true)
  const owner = roster.byId[sessionId]?.id ?? sessionId
  const doing = useActivity(map => map[owner])
  const bot = roster.byId[sessionId]
  // The run of this Bot's that is going or waits for a look: one more way into the run.
  const liveRun = useWorkflow?.(list => (list ?? []).find(item => item.botId === bot?.id))
  const run = away ? undefined : liveRun
  const room = roster.roomsById[sessionId]
  // A conversation that is no Bot's and no group's has no details panel (D-232): the
  // pill is its title, not a button that would do nothing. Until the roster has arrived
  // the Bot's record may still be on its way.
  const noDetails = roster.ready === true && bot === undefined && room === undefined && carriedBot === undefined
  const goal = room?.goal
  // Goal panels are keyed by the group, never by its current Session: `composeGoal` and
  // `toggleGoal` store `room.id`, and a group's Session moves to a fresh part when its
  // folder changes, so the two differ for every group whose folder was changed.
  const goalCompose = useUi(state => room !== undefined && state.goalCompose === room.id)
  const goalOpen = useUi(state => room !== undefined && state.goalOpen === room.id)
  const approvalTargetId = room?.id ?? bot?.id
  const approvalOpen = useUi(state => approvalTargetId !== undefined && state.approvalOpen === approvalTargetId)
  const taskDeckState = useUi(state => (approvalTargetId !== undefined && state.taskDeck?.targetId === approvalTargetId ? state.taskDeck : null))
  const taskDeckOpen = taskDeckState !== null
  const chatTasks = !away ? tasksForChat({ bot, room, roster }) : []
  const activeTasks = chatTasks.filter(isActiveTask)
  // The island's live faces and pending approvals: non-group chats subscribe only
  // to their own Bot's background-task approvals so unrelated group work does not redraw them.
  const roomWorkKey = useWork?.(work => (room ? JSON.stringify(work.rooms?.[room.id] ?? []) : '')) ?? '[]'
  const roomWork = room ? JSON.parse(roomWorkKey || '[]') : []
  const workApprovalsKey = useWork?.(work => (room
    ? JSON.stringify((work.approvals ?? []).filter(entry => entry.roomId === room.id))
    : bot
      ? JSON.stringify((work.approvals ?? []).filter(entry => entry.botId === bot.id && entry.roomId === undefined && entry.answerable === true))
      : '')) ?? '[]'
  const computerAsksKey = useComputer?.(comp => (room ? JSON.stringify(Object.values(comp?.asks ?? {}).filter(ask => ask.roomId === room.id)) : '')) ?? '[]'
  const approvals = room
    ? roomApprovals(room, { approvals: JSON.parse(workApprovalsKey || '[]') }, { asks: JSON.parse(computerAsksKey || '[]') }, roster)
    : bot
      ? JSON.parse(workApprovalsKey || '[]').map(entry => ({ kind: 'tool', id: entry.id, bot, approval: entry, at: entry.at ?? 0 }))
      : []
  const view = goal ? goalView(goal, { roster, roomWork }) : null
  const goalShown = room !== undefined && !away && goal !== undefined
  const subjectId = bot?.id ?? room?.id ?? carriedBot?.id ?? sessionId
  const detailsOpen = useUi(state => Boolean(state.details) && (state.details === sessionId || (roster.byId[state.details]?.id ?? roster.roomsById[state.details]?.id ?? state.details) === subjectId))
  const name = bot?.name ?? room?.name ?? ''
  const useNews = useMemoryNews ?? noNews
  const memoryIds = bot ? [bot.id] : room ? [room.id, ...room.members] : []
  const notice = useMemoryNotice(memoryIds, useNews)
  // While the notice shows, the pill opens the memory that changed: a Bot's, or the group's.
  const changed = useNews(map => latestMemoryChange(map, memoryIds))
  // The composer placeholder is not localizable per Session, so CSS reads it from here.
  useEffect(() => {
    document.body.style.setProperty('--bt-placeholder', JSON.stringify(name ? t('Message {name}', { name }) : t('Message')))
  }, [name, t('Message')])
  // The unread label under a pending steering bubble reads its text from here.
  useEffect(() => {
    document.body.style.setProperty('--bt-steer-unread', JSON.stringify(t('Not read yet')))
  }, [t('Not read yet')])
  useEffect(() => {
    actions.beginVisit(sessionId)
    return () => actions.endVisit(sessionId)
  }, [sessionId])
  // Stands in for DSH's header: a terminal this Session's Agent starts gets its tab.
  useEffect(() => actions.watchAgentTerminals?.(sessionId), [sessionId])
  // Group chats have no voice mode, so the composer CSS needs to know the Session kind.
  useEffect(() => {
    if (room) document.body.dataset.btRoom = ''
    else delete document.body.dataset.btRoom
    return () => { delete document.body.dataset.btRoom }
  }, [Boolean(room)])
  const memoryNotice = !away && notice && changed !== null && roster.memory !== false
  const showGoal = room !== undefined && !away && (goal !== undefined || goalCompose)
  const showTasks = approvalTargetId !== undefined && !away && activeTasks.length > 0
  const foregroundApprovals = bot && !room
    ? approvals.filter(entry => entry.kind === 'tool' && entry.approval?.taskId === undefined)
    : []
  // A foreground request belongs to this chat, not to its background-task deck.
  // Keep it actionable even while that deck also has active work to show.
  const standaloneApprovals = foregroundApprovals.length > 0 ? foregroundApprovals : approvals
  const taskApprovals = foregroundApprovals.length > 0
    ? approvals.filter(entry => entry.kind !== 'tool' || entry.approval?.taskId !== undefined)
    : approvals
  // Background approvals live in the task deck when it is present, avoiding double bars.
  const showApprovals = approvalTargetId !== undefined && !away && standaloneApprovals.length > 0 && (foregroundApprovals.length > 0 || !showTasks)
  const showIsland = showGoal || showApprovals || showTasks
  // Once the last approval is answered, reset approvalOpen so future approvals
  // appear as a compact bar rather than popping straight into a 560px panel.
  useEffect(() => {
    if (approvalOpen && !showApprovals) actions.closeApproval?.()
  }, [approvalOpen, showApprovals])
  useEffect(() => {
    if (taskDeckOpen && !showTasks) actions.closeTaskDeck?.()
  }, [taskDeckOpen, showTasks])
  const taskHoverReveal = showTasks && !showGoal && !showApprovals
  const podRows = (showGoal ? 1 : 0) + (showApprovals ? 1 : 0) + (showTasks && !taskHoverReveal ? 1 : 0)
  // The island pads the transcript so its pod does not cover the first message.
  useEffect(() => {
    if (podRows > 0) document.body.dataset.btGoal = podRows > 1 ? '2' : ''
    else delete document.body.dataset.btGoal
    return () => { delete document.body.dataset.btGoal }
  }, [podRows])
  // A conversation that is no Bot's and no group's has only its title here: a plain
  // pill, not a button that would do nothing.
  const pill = !away && noDetails
    ? h('span', { className: 'bt-pill bt-pill-static' }, h('span', { className: 'bt-pill-name' }, title || t('New chat')))
    : h('button', {
      type: 'button', className: 'bt-pill', 'aria-expanded': away ? undefined : detailsOpen, 'data-memory': memoryNotice ? 'updated' : undefined,
      'aria-label': away ? t('Back to chat') : memoryNotice ? t('Memory updated. Open {name}\'s memory', { name: roster.byId[changed]?.name ?? name }) : t('View conversation details'),
      title: away ? name : bot?.role ? `${name} · ${bot.role}` : undefined,
      onClick: () => (away ? selectView('chat') : memoryNotice ? actions.openMemory(changed) : actions.toggleDetails(sessionId)),
    },
      bot ? h(BotAvatar, { bot, size: 24, state: botState(running, doing, roster.questions?.[currentPart(bot)] !== undefined), badge: false })
        : room ? h(RoomAvatar, { room, roster, size: 24 }) : null,
      goalShown
        ? h('span', { className: 'bt-pill-swap' },
          h('span', { className: 'bt-pill-goal' }, h('span', { className: 'bt-pill-ico', 'aria-hidden': true }, h(GoalIcon)), h('span', { className: 'bt-pill-title' }, view.title)),
          h('span', { className: 'bt-pill-name' }, name))
        : h('span', { className: 'bt-pill-name' }, away ? t('Back to chat') : bot?.name ?? room?.name ?? (title || t('New chat')), !away && bot?.engine ? h(AgentBadge, { engine: bot.engine }) : null),
      !away && bot?.role ? h('span', { className: 'bt-pill-role' }, bot.role) : null,
      goalShown && view?.number !== undefined ? h('span', { className: 'bt-pill-count' }, `${view.number}/${view.count}`) : null,
      h(MemoryNotice, { shown: memoryNotice }),
      h('span', { className: 'bt-pill-go', 'aria-hidden': true }, h(GoArrow)))
  const approvalPod = showApprovals ? h(ApprovalIslandPod, { approvals: standaloneApprovals, open: approvalOpen, room, targetId: approvalTargetId, actions }) : null
  const taskPod = showTasks ? h(TaskIslandPod, { bot, room, roster, tasks: chatTasks, approvals: taskApprovals, open: taskDeckOpen, focusTaskId: taskDeckState?.taskId ?? null, targetId: approvalTargetId, actions }) : null
  const taskWaiting = Math.max(activeTasks.filter(item => item.status === 'waiting_approval').length, taskApprovals.length)
  const taskBadge = taskHoverReveal
    ? h('button', {
        type: 'button',
        className: 'bt-island-chip',
        'data-approval': taskWaiting > 0 || undefined,
        'aria-label': taskWaiting > 0
          ? t('{count} background tasks · {waiting} needs approval', { count: activeTasks.length, waiting: taskWaiting })
          : t('{count} background tasks running', { count: activeTasks.length }),
        onClick: () => (actions.toggleTaskDeck ? actions.toggleTaskDeck(approvalTargetId) : actions.openTaskDeck?.(approvalTargetId)),
      },
      h('span', { className: 'bt-island-chip-dot', 'aria-hidden': true }),
      h('span', null, activeTasks.length))
    : null
  // The chip says how far the run is while it goes, and asks for a look once it ended badly.
  const runChip = run === undefined ? null : h('button', {
    type: 'button', className: 'bt-island-chip bt-run-chip', 'data-attention': run.status !== 'running' || undefined,
    'aria-label': runLabel(run), title: runLabel(run),
    onClick: () => actions.openRun?.(run.id, run.sessionId, run.botId),
  }, h(WorkflowIcon), run.status !== 'running' ? '!' : run.number === undefined || run.count === 0 ? '' : `${run.number}/${run.count}`)
  const head = showIsland ? h(GoalIsland, { room, goal, view, open: goalOpen, composing: goalCompose, approvalPod, approvalOpen, approvalsCount: standaloneApprovals.length, taskPod, taskOpen: taskDeckOpen, taskCount: activeTasks.length, taskHoverReveal, taskBadge, roomWork, roster, actions, pill }) : pill
  return h('div', { className: 'bt-head' },
    runChip ? h('div', { className: 'bt-head-runs' }, head, runChip) : head,
    // The pill shadows DSH's header, so the chip slot never renders here: the same
    // component is drawn beside the pill until the shadow retires.
    featureOn('anbot:native-sidebar') ? h(BotIdentityChip, { key: `bot-chip:${sessionId}`, sessionId, useSessions, useRoster, t }) : null,
    featureOn('anbot:native-sidebar') && bot !== undefined
      ? h(BotDetailsButton, { key: `bot-details:${sessionId}`, botId: bot.id, actions })
      : null,
    !away && PendingLearning ? h(PendingLearning, { key: sessionId, sessionId, useRoster, actions }) : null,
    h('span', { className: 'bt-sr', role: 'status' }, memoryNotice ? t('Memory updated') : ''),
    room !== undefined && !away
      ? h('button', {
        type: 'button', className: 'bt-icon-btn bt-head-search', 'aria-label': t('Search this group'), title: t('Search this group'),
        onClick: () => actions.openGroupSearch(room.id),
      }, h(SearchIcon))
      : null,
    !away && actions.openStarMap
      ? h('button', {
        type: 'button', className: 'bt-icon-btn bt-head-star', 'aria-label': t('Open the star map'), title: t('Open the star map'),
        onClick: () => actions.openStarMap(sessionId),
      }, h(StarLineIcon))
      : null,
    h(NewMessagePills, { key: sessionId, sessionId, useSessions, useUi, useTurnClock }),
    h(ActivityIndicator, { key: `activity:${sessionId}`, sessionId, useRoster, useSessionStatus, useSession, useLive, useWork, actions }))
}

// The shell's Back to bottom slot comes after the transcript, so a query for it walks
// the whole transcript, every frame, while it is absent (the user is pinned). DSH marks
// the chat root with data-chat-following-tail exactly when it leaves the slot out, and
// that root comes before the transcript; keeping both elements answers without a walk.
export function pinWatch() {
  let slot = null
  let tail = null
  return (scroller) => {
    if (slot?.isConnected && scroller.contains(slot)) return [...slot.children].some(child => child.tagName === 'BUTTON')
    if (tail?.isConnected && scroller.contains(tail) && tail.hasAttribute('data-chat-following-tail')) return false
    tail = scroller.querySelector('[data-chat-following-tail]')
    if (tail) return false
    slot = scroller.querySelector('[class*="_toBottomSlot"]')
    return slot?.querySelector(':scope>button') != null
  }
}

// New-message pills. "N new messages ↓" takes Back to bottom's place when
// replies land while the user is scrolled up; "N new messages ↑" points at an unread
// divider above the viewport until it has been seen. The shell shows Back to bottom
// only while unpinned, so its presence is the pinned signal.
export function useTranscriptView() {
  const [view, setView] = useState(null)
  useEffect(() => {
    let frame = 0
    let watched = null
    let headerEl = null
    const unpinned = pinWatch()
    const inComposer = (record) => {
      const target = record.target
      const el = target?.nodeType === 1 ? target : target?.parentElement
      return typeof el?.closest === 'function' && el.closest('[data-composer-card]') !== null
    }
    const observer = new MutationObserver((records) => {
      if (records.length > 0 && records.every(inComposer)) return
      schedule()
    })
    const measure = () => {
      frame = 0
      const scroller = watched?.isConnected ? watched : document.querySelector('[data-conversation-scroll]')
      if (scroller !== watched) {
        observer.disconnect()
        watched = scroller
        if (scroller) observer.observe(scroller, { childList: true, subtree: true })
      }
      if (!scroller) { setView(null); return }
      const box = scroller.getBoundingClientRect()
      const header = headerEl?.isConnected ? headerEl : (headerEl = document.querySelector('header[class*="_header"]'))
      const headerBottom = header?.getBoundingClientRect().bottom ?? box.top + 50
      const sep = newDividerIn(scroller)
      let divider = null
      if (sep) {
        const at = sep.getBoundingClientRect()
        divider = at.bottom <= headerBottom ? 'above' : at.top >= box.bottom ? 'below' : 'in-view'
      }
      const composer = parseFloat(getComputedStyle(scroller).getPropertyValue('--dsh-composer-height')) || 152
      const next = {
        unpinned: unpinned(scroller),
        divider,
        center: Math.round(box.left + box.width / 2),
        top: Math.round(headerBottom + 8),
        bottom: Math.round(viewBottom() - box.bottom + composer + 8),
      }
      setView(prev => (prev && Object.keys(next).every(key => prev[key] === next[key]) ? prev : next))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    const onScroll = (event) => {
      if (watched?.isConnected && event.target !== watched) return
      schedule()
    }
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [])
  return view
}

function NewMessagePills({ sessionId, useSessions, useUi, useTurnClock }) {
  const replies = useSessions((list) => {
    const outline = list.projectionsBySession?.[sessionId]?.values?.turnOutline ?? list.byId[sessionId]?.projectionValues?.turnOutline
    return Array.isArray(outline) ? outline.reduce((count, entry) => count + (entry.response ? 1 : 0), 0) : 0
  })
  const visit = useUi(state => state.visits?.[sessionId])
  const unread = useTurnClock((state) => {
    if (typeof visit?.seen !== 'number') return 0
    let count = 0
    for (const entry of Object.values(state[sessionId] ?? {})) {
      if (entry.first !== undefined && entry.first > visit.seen && entry.first <= visit.entered) count += 1
    }
    return count
  })
  const view = useTranscriptView()
  const unpinned = view?.unpinned === true
  const [release, setRelease] = useState({ base: null, dismissed: false })
  const [above, setAbove] = useState({ seen: false, dismissed: false })
  useEffect(() => { setRelease({ base: unpinned ? replies : null, dismissed: false }) }, [unpinned])
  useEffect(() => { if (view?.divider === 'in-view') setAbove(state => (state.seen ? state : { ...state, seen: true })) }, [view?.divider])
  const fresh = release.base === null ? 0 : replies - release.base
  const showDown = unpinned && fresh > 0 && !release.dismissed
  const showUp = view?.divider === 'above' && !above.seen && !above.dismissed
  useEffect(() => {
    const scroller = document.querySelector('[data-conversation-scroll]')
    if (!scroller) return undefined
    scroller.toggleAttribute('data-bt-news', showDown)
    return () => scroller.removeAttribute('data-bt-news')
  }, [showDown])
  if (!view || (!showDown && !showUp)) return null
  const label = count => (count === 1 ? t('1 new message') : count > 0 ? t('{count} new messages', { count }) : t('New messages'))
  const pill = (direction, count, style, onJump, onDismiss) => h('div', { className: 'bt-news', 'data-direction': direction, style },
    h('button', { type: 'button', className: 'bt-news-jump', onClick: onJump },
      h('span', { className: 'bt-news-ico' }, h(direction === 'up' ? ArrowUpIcon : ArrowDownIcon)), label(count)),
    h('button', {
      type: 'button', className: 'bt-news-x', 'aria-label': t('Dismiss new messages'),
      onClick: (event) => { event.stopPropagation(); onDismiss() },
    }, h(CloseIcon)))
  const toLatest = () => {
    const scroller = document.querySelector('[data-conversation-scroll]')
    const back = scroller?.querySelector('[class*="_toBottomSlot"]>button')
    if (back) back.click()
    else scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  }
  const toDivider = () => {
    const scroller = document.querySelector('[data-conversation-scroll]')
    if (scroller) newDividerIn(scroller)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  return createPortal(h(Fragment, null,
    showUp ? pill('up', unread, { left: view.center, top: view.top }, toDivider, () => setAbove(state => ({ ...state, dismissed: true }))) : null,
    showDown ? pill('down', fresh, { left: view.center, bottom: view.bottom }, toLatest, () => setRelease(state => ({ ...state, dismissed: true }))) : null),
  document.body)
}
