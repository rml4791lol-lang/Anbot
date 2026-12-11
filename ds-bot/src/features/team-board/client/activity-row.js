import { createElement as h, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BotMark, RoomAvatar } from '../../../client/mark.js'
import { Elapsed, Shimmer, PHRASES } from '../../ui-kit/client.work.js'
import { MoveIcon } from '../../../client/icons.js'
import { reducedEffects, reducedMotion } from '../../../client/motion.js'
import { hostText, t } from '../../../client/i18n.js'
import { OrbMark, WorkStatus, statsOf, workMetricsOf, workOrbOf, workStatusOf } from '../../dispatch/client.work-status.js'
import { useRunningHost } from '../../reply-view/client.chat-flow.js'
import { StatusBar } from '../../reply-view/client.status-bar.js'

// -------------------------------------------------------------------------
// The activity row: the Bot's mark and a shimmering phrase at the transcript
// tail while it works. It lives in the shell's running status, steps aside while a
// reply streams, and holds each phrase long enough to read. It is the "Detailed"
// and "Compact" looks; the default look is the status bar (status-bar.js).

const PHRASE_HOLD_MS = 800
const drawPhrase = pool => t(pool[Math.min(pool.length - 1, Math.floor(Math.random() * pool.length))])
export { reducedMotion }

// Which look a chat shows while a Bot works: the status bar unless the person chose one of
// the older rows.
export function ActivityIndicator(props) {
  const prefs = props.useRoster(value => value?.prefs) ?? {}
  const star = workStatusOf(prefs) === 'star'
  const replacing = useRef(() => false)
  // Only rows that take the activity row's place grow out of it; the status bar is never
  // replaced, it stays above the reply.
  useRowEntrances(star ? () => false : () => replacing.current())
  return star ? h(StatusBar, props) : h(ActivityRow, { ...props, replacing })
}

// A turn that streams text first and runs a tool after keeps its row once the
// tool starts: streaming alone hides it, but running work must not.
export const rowVisible = ({ running, streaming, tools, relaying, bot, room }) =>
  running && (!streaming || tools.length > 0) && !relaying && (bot !== undefined || room !== undefined)

// A queued message waits for the next turn, so only a transcript or steering
// send counts as fresh input; a steer the host saw counts from when it landed.
export const freshInputAt = (submissions, steeredAt) => Math.max(0, steeredAt ?? 0,
  ...(submissions ?? []).filter(sub => sub.placement !== 'queued').map(sub => sub.time))

// chat-flow.js finds the shell's chat column, for this row and for the status bar alike.
export { findHost, releaseHost } from '../../reply-view/client.chat-flow.js'

function useRowEntrances(replacing) {
  const check = useRef(replacing)
  check.current = replacing
  useEffect(() => {
    const seen = new WeakSet()
    const started = Date.now()
    let column = null
    let frame = 0
    let waiting = false
    const settle = (event) => {
      if (event.target !== event.currentTarget || !event.animationName.startsWith('bt-row')) return
      delete event.currentTarget.dataset.btEnter
      event.currentTarget.removeEventListener('animationend', settle)
    }
    const scan = () => {
      frame = 0
      const next = column?.isConnected ? column : document.querySelector('[data-chat-flow]')
      if (next !== column) {
        observer.disconnect()
        column = next
        if (column) {
          waiting = false
          observer.observe(column, { childList: true })
        }
      }
      if (!column) {
        if (!waiting) {
          waiting = true
          observer.observe(document.querySelector('[data-conversation-scroll]') ?? document.body, { childList: true, subtree: true })
        }
        return
      }
      const items = []
      for (const child of column.children) {
        if (child.hasAttribute('data-chat-flow-key')) items.push(child)
      }
      let last = -1
      for (let index = 0; index < items.length; index += 1) {
        if (seen.has(items[index])) last = index
      }
      if (reducedEffects()) return
      if (last < 0 || Date.now() - started < 800) {
        for (const item of items) {
          if (!seen.has(item) && item.offsetHeight > 0) seen.add(item)
        }
        return
      }
      const fresh = []
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index]
        if (seen.has(item)) continue
        if (item.offsetHeight > 0) fresh.push({ item, index })
      }
      for (const entry of fresh) seen.add(entry.item)
      if (fresh.length > 3) return
      for (const { item, index } of fresh) {
        if (index < last) continue
        const reply = [undefined, 'assistant-step', 'tool-call'].includes(item.dataset.chatFlowKind)
        item.dataset.btEnter = reply && check.current() ? 'after-collapse' : 'new'
        item.addEventListener('animationend', settle)
      }
    }
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(scan) })
    scan()
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [])
}

function ActivityRow({ sessionId, useRoster, useSessionStatus, useLive, useSession, useWork, actions, replacing }) {
  const roster = useRoster(value => value)
  const prefs = useRoster(value => value?.prefs) ?? {}
  const running = useSessionStatus(map => map.get(sessionId)?.running === true)
  const turnAt = useWork?.(work => work.turns?.[sessionId])
  // Until the host reports the turn's start, the clock counts from when this window
  // saw the run begin.
  const runAt = useRef(0)
  if (!running) runAt.current = 0
  else if (runAt.current === 0) runAt.current = Date.now()
  const liveKey = useLive(state => JSON.stringify(state[sessionId] ?? {}))
  const steeredAt = useWork?.(work => work.steered?.[sessionId])
  const bgInfo = useWork?.(work => work.canBackground?.[sessionId])
  const [movingBg, setMovingBg] = useState(false)
  useEffect(() => { setMovingBg(false) }, [sessionId, bgInfo?.turn])
  const pendingInput = useSession(snapshot => freshInputAt(snapshot?.pendingSubmissions, steeredAt))
  const bot = roster.byId[sessionId]
  const room = roster.roomsById[sessionId]
  // The one switch the row names: a working-folder move jumps the chat to a fresh
  // part while a turn is not running, so without it the conversation just empties.
  const moveAt = useWork?.((work) => {
    const entry = bot !== undefined ? work.bots?.[bot.id]
      : room !== undefined ? work.rooms?.[room.id]?.find(item => item.self === true) : undefined
    return entry?.switching === true && entry.folder === true && entry.roomId === undefined ? entry.since : 0
  }) ?? 0
  const liveEntries = useMemo(() => Object.entries(JSON.parse(liveKey)), [liveKey])
  const streaming = liveEntries.some(([, entry]) => entry.text)
  const toolEntries = liveEntries.filter(([, entry]) => !entry.text)
  const tools = toolEntries
    .map(([id, entry]) => ({ ...entry, id }))
    .sort((a, b) => a.at - b.at)
  // Group chats show who is typing on their own while members speak.
  const relaying = tools.some(entry => entry.relay)
  const visible = moveAt !== 0 || rowVisible({ running, streaming, tools, relaying, bot, room })
  const tool = tools.at(-1)
  const statusMode = workStatusOf(prefs)
  const fullStatus = statusMode === 'full' && bot !== undefined && room === undefined
  const [toolCount, setToolCount] = useState(0)
  const seenTools = useRef(new Set())
  const firstToolAt = useRef(0)
  useEffect(() => {
    seenTools.current = new Set()
    firstToolAt.current = 0
    setToolCount(0)
  }, [running, turnAt, pendingInput])
  useEffect(() => {
    if (!running) return
    let added = false
    for (const entry of tools) {
      if (seenTools.current.has(entry.id)) continue
      seenTools.current.add(entry.id)
      added = true
    }
    if (!added) return
    setToolCount(seenTools.current.size)
    if (firstToolAt.current === 0) firstToolAt.current = Date.now()
  }, [liveKey, running])
  const [stats, setStats] = useState(null)
  useEffect(() => {
    if (!running || !fullStatus || bot === undefined || typeof actions.runStats !== 'function') {
      setStats(null)
      return undefined
    }
    let live = true
    const read = () => {
      Promise.resolve(actions.runStats(bot.id, sessionId)).then(
        values => { if (live) setStats(statsOf(values)) },
        () => {},
      )
    }
    read()
    const timer = setInterval(read, 6000)
    return () => { live = false; clearInterval(timer) }
  }, [running, fullStatus, bot?.id, sessionId])

  const inputRef = useRef(0)
  // A steer keeps the run going, so nothing else resets the row: fresh input is
  // the newest activity, and the phrase and the clock restart from the send.
  const inputAt = Math.max(inputRef.current, pendingInput)
  inputRef.current = inputAt
  const clockAt = moveAt !== 0 ? moveAt : Math.max(turnAt ?? runAt.current, inputAt)
  const want = !visible ? null
    : moveAt !== 0 ? { key: 'move', label: t('Switching working folder'), state: 'thinking' }
      : inputAt > (tool?.at ?? 0)
        ? { key: `input:${inputAt}`, pool: PHRASES.thinking, state: 'thinking' }
        : tool ? { key: tool.label ? `tool:${tool.label}` : 'working', label: tool.label, pool: PHRASES.working, state: tool.state ?? 'working' }
          : { key: 'thinking', pool: PHRASES.thinking, state: 'thinking' }
  const [shown, setShown] = useState(null)
  const wantKey = want?.key ?? null
  const markState = useRef('thinking')
  if (want) markState.current = want.state
  useEffect(() => {
    if (wantKey === null || shown?.key === wantKey) return undefined
    const make = () => setShown({ key: wantKey, text: want.label ?? drawPhrase(want.pool), at: Date.now() })
    const wait = shown ? shown.at + PHRASE_HOLD_MS - Date.now() : 0
    if (wait <= 0) { make(); return undefined }
    const timer = setTimeout(make, wait)
    return () => clearTimeout(timer)
  }, [wantKey, shown])
  const [phase, setPhase] = useState(null)
  const endedAt = useRef(0)
  const shift = useRef(null)
  const leaving = useRef(false)
  leaving.current = phase !== null && !visible
  useEffect(() => {
    if (visible) { setPhase('in'); return undefined }
    setPhase(current => (current === 'in' ? 'out' : current))
    const timer = setTimeout(() => {
      shift.current = document.querySelector('[data-conversation-scroll]')?.scrollTop ?? null
      setPhase(current => (current === 'out' ? null : current))
    }, reducedMotion() ? 0 : 140)
    return () => clearTimeout(timer)
  }, [visible])
  // Removing the row at a pinned tail moves the transcript down; a tail
  // shift eases that collapse instead of jumping.
  useLayoutEffect(() => {
    if (phase !== null) return
    endedAt.current = Date.now()
    setShown(null)
    const before = shift.current
    shift.current = null
    const scroller = document.querySelector('[data-conversation-scroll]')
    if (before === null || !scroller || reducedMotion()) return
    const delta = before - scroller.scrollTop
    if (delta > 0) scroller.querySelector('[data-chat-flow]')?.animate([{ transform: `translateY(${-delta}px)` }, { transform: 'none' }], { duration: 140, easing: 'cubic-bezier(.23,1,.32,1)' })
  }, [phase])
  // Cancelled tools never report a result, so their notes end with the run.
  useEffect(() => { if (!running) actions.clearLive(sessionId) }, [running, sessionId])
  // Only rows that take the activity row's place grow out of it. The wrapper reads this when
  // the transcript changes, so it stays a function of the row's state at that moment.
  replacing.current = () => leaving.current || Date.now() - endedAt.current < 300
  const host = useRunningHost(running || moveAt !== 0)
  if (!host || phase === null || !shown) return null
  const showBgAction = bot !== undefined && moveAt === 0 && bgInfo !== undefined && typeof actions?.moveToBackground === 'function'
  const moveToBg = () => {
    if (movingBg || !bgInfo) return
    setMovingBg(true)
    void Promise.resolve(actions.moveToBackground(bgInfo.botId, sessionId, bgInfo.turn))
      .catch(error => {
        setMovingBg(false)
        actions.reportError?.(new Error(hostText(error?.message ?? String(error))), 'move-to-background')
      })
  }
  return createPortal(h('div', { className: 'bt-typing', 'data-work': fullStatus ? 'full' : undefined, 'data-exiting': phase === 'out' ? '' : undefined },
    h('span', { className: 'bt-typing-mark', 'aria-hidden': true },
      bot
        ? (fullStatus && workOrbOf(prefs)
            ? h(OrbMark, { tool: tool?.tool, state: markState.current, prefs })
            : h(BotMark, { bot, size: 28, state: markState.current, live: true, pokeable: true }))
        : h(RoomAvatar, { room, roster, size: 28 })),
    fullStatus
      ? h(WorkStatus, {
          tool: tool?.tool,
          state: markState.current,
          prefs,
          phrase: { key: `${shown.key}:${shown.at}`, text: shown.text },
          startAt: clockAt,
          toolCount,
          firstToolAt: firstToolAt.current,
          stats,
          metrics: workMetricsOf(prefs),
        })
      : h('span', { className: 'bt-typing-text', 'aria-hidden': true },
          h('span', { key: `${shown.key}:${shown.at}`, className: 'bt-typing-label' }, h(Shimmer, null, `${shown.text}…`)),
          h(Elapsed, { at: clockAt, className: 'bt-typing-time' })),
    showBgAction
      ? h('button', {
          type: 'button',
          className: 'bt-typing-bg',
          disabled: movingBg,
          'aria-label': t('Move current work to background'),
          title: t('Move current work to background'),
          onClick: moveToBg,
        },
        h('span', { className: 'bt-typing-bg-ico', 'aria-hidden': true }, h(MoveIcon)),
        h('span', null, movingBg ? t('Moving…') : t('Move to background')))
      : null), host)
}
