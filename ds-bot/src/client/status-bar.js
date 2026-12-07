// The status bar: while a Bot works, a card in the chat that says what it is really doing, one
// row a step, with a star trail that grows as the turn goes. Folded, and after the turn, it is
// one line: the latest stars, what is going on now or how the turn went, and the time. It follows
// the approved prototype (星轨等待). The words come from status-model.js, which reads the turn's
// own session events: nothing here calls a model, and no row says more than an event does.
import { createElement as h, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BotMark, RoomAvatar, toolState } from './mark.js'
import { CheckIcon, CloseIcon } from './icons.js'
import { t } from './i18n.js'
import { SPRING_POP, SPRING_SHAPE, reducedMotion } from './motion.js'
import { isHiddenTurn } from './text.js'
import { SAY, STATUS_TEXT, doingPhraseOf, durationOf, lineOf, mmss, pick, summaryOf, toolKindOf, turnStatusOf } from './status-model.js'
import { durableEventOf } from './star-trace.js'
import { STAR_CLUSTER_CSS, SparkIcon, StarCluster } from './star-cluster.js'
import { useRunningHost } from './chat-flow.js'

// The rows gather for this long before the card closes (the prototype's 250ms). A finished turn
// is held open first so its last result can be read. A line that leaves waits: the host can say
// "not running" a moment before the turn's last event is in.
const GATHER_MS = 250
const HOLD_MS = { done: 700, stopped: 500, failed: 500 }
const LEAVE_MS = 400
// "Move to background" is offered once a turn has taken this long, as on the prototype.
const BACKGROUND_AFTER_MS = 9000
const EMPTY = turnStatusOf([])

// What a step was, as the color of its star: the star map's own four kinds.
const INK = { think: 'var(--bt-k-plan)', look: 'var(--bt-k-web)', change: 'var(--bt-k-agent)', check: 'var(--bt-k-command)' }
const inkOf = row => (row.state === 'fail' ? 'var(--bt-k-red)' : row.state === 'stop' ? 'var(--bt-ink-3)' : INK[row.kind] ?? INK.think)
// The same step as the Bot's own mark: thinking, looking something up, or working on it.
const MARK = { think: 'thinking', look: 'searching', change: 'working', check: 'working' }
const markStateOf = row => (row === null || row.state === 'done' || row.state === 'stop' ? 'idle' : row.state === 'fail' ? 'alert' : MARK[row.kind] ?? 'working')

export const STATUS_BAR_CSS = `.bt-members{display:flex;flex-direction:column;gap:6px;min-width:0;transition:opacity .16s ease}
.bt-members[data-leaving]{opacity:0;pointer-events:none}
.bt-status-seat{display:block;width:100%;min-width:0}
.bt-status{position:relative;container:bt-status/inline-size;min-width:0;padding:8px 10px 8px 8px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);animation:bt-status-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing} backwards,bt-veil-in .22s ease-out backwards;transition:padding-top ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},padding-bottom ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},opacity .16s ease}
.bt-status[data-leaving]{opacity:0;pointer-events:none}
.bt-status-head{position:relative;height:34px;transition:height ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-status:is([data-fold="1"],[data-line]){padding-top:0;padding-bottom:0}
.bt-status:is([data-fold="1"],[data-line]) .bt-status-head{height:48px}
.bt-status-open,.bt-status-bar{position:absolute;inset:0;display:flex;align-items:center;gap:8px;min-width:0;padding:0 4px 0 2px}
.bt-status-open{transition:opacity .16s ease}
.bt-status-bar{gap:10px;padding:0 10px 0 8px;border-radius:16px;opacity:0;pointer-events:none;transition:opacity .16s ease,background-color .12s ease}
.bt-status-bar[data-opens]{cursor:pointer}
.bt-status-bar[data-opens]:hover{background:var(--bt-hover)}
.bt-status-bar:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-status:is([data-fold="1"],[data-line]) .bt-status-open{opacity:0;pointer-events:none}
.bt-status:is([data-fold="1"],[data-line]) .bt-status-bar{opacity:1;pointer-events:auto}
.bt-status-open>.bt-mark,.bt-status-bar>.bt-mark,.bt-status-bar>.bt-stars{flex:none}
.bt-status-title{flex:0 1 auto;min-width:0;font-size:13px;line-height:18px;font-weight:500;color:var(--bt-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-status-count,.bt-status-clock,.bt-status-dur{flex:none;font-size:12px;line-height:18px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-status-open>.bt-status-clock{margin-left:auto}
.bt-status-now{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:13px;line-height:18px;color:var(--bt-ink-2)}
.bt-status-act{flex:none;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;line-height:16px;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-status-act:hover:not(:disabled){background:var(--bt-hover);color:var(--bt-ink)}
.bt-status-act:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}
.bt-status-act:disabled{opacity:.55;cursor:default}
.bt-status-body{display:grid;grid-template-rows:1fr;transition:grid-template-rows ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},opacity .16s ease}
.bt-status[data-fold="1"] .bt-status-body{grid-template-rows:0fr;opacity:0;pointer-events:none}
.bt-status-clip{position:relative;min-height:0;overflow:hidden;border-radius:16px}
.bt-status-more{position:absolute;top:4px;right:6px;z-index:2;padding:1px 8px;border-radius:999px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink-3);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums;pointer-events:none}
.bt-status-list{position:relative;max-height:224px;overflow:hidden;scroll-behavior:smooth;scrollbar-width:none}
.bt-status-list::-webkit-scrollbar{display:none}
.bt-status-list[data-scrolled]{mask-image:linear-gradient(to bottom,transparent 0,#000 18px)}
.bt-status-track{position:relative;margin:0;padding:0 6px 4px 0;list-style:none}
.bt-status-thread{position:absolute;left:14.25px;top:16px;width:1.5px;height:0;border-radius:999px;background:linear-gradient(to bottom,color-mix(in srgb,var(--bt-ink) 15%,transparent),color-mix(in srgb,var(--k) 22%,color-mix(in srgb,var(--bt-ink) 15%,transparent)) calc(100% - 36px),color-mix(in srgb,var(--k) 70%,transparent));transition:height ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},background-color .22s ease}
.bt-status-row{position:relative;display:grid;grid-template-columns:32px minmax(0,1fr) auto;column-gap:6px;align-items:start;min-height:32px;padding:5px 6px 5px 0;animation:bt-status-row-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing} backwards,bt-veil-in .22s ease-out backwards;transition:opacity .16s ease,translate ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},scale ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-status[data-gather] .bt-status-row{opacity:0;translate:0 -7px;scale:.96;transition-delay:calc(var(--i) * 12ms)}
.bt-status-star{position:relative;z-index:1;justify-self:center;display:grid;place-items:center;width:18px;height:18px;margin-top:2px;color:var(--k)}
.bt-status-halo{position:absolute;inset:-8px;border-radius:50%;background:radial-gradient(circle,var(--k) 0%,transparent 68%);opacity:0;filter:blur(3px)}
.bt-status-star>.bt-spark{position:relative;z-index:1;transform-origin:50% 50%;transition:transform ${SPRING_POP.duration}ms ${SPRING_POP.easing},opacity .22s ease}
.bt-status-row[data-state="run"] .bt-spark{animation:bt-status-ignite ${SPRING_POP.duration}ms ${SPRING_POP.easing} backwards}
.bt-status-row[data-state="run"] .bt-status-halo{animation:bt-status-twinkle 2400ms ease-in-out ${SPRING_POP.duration}ms infinite}
.bt-status-row:is([data-state="done"],[data-state="fail"]) .bt-spark{transform:scale(.72);opacity:.85}
.bt-status-row[data-state="stop"] .bt-spark{transform:scale(.82)}
.bt-status-tx{min-width:0;padding-top:4px}
.bt-status-say{display:block;font-size:14px;line-height:22px;color:var(--bt-ink);transition:color .22s ease}
.bt-status-row:not([data-state="run"]) .bt-status-say{color:var(--bt-ink-2)}
.bt-status-say code{display:inline-block;max-width:100%;padding:0 5px;border-radius:4px;font:12.5px/18px var(--bt-mono);color:var(--bt-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:top;transition:color .22s ease,background-color .22s ease}
.bt-status-row[data-state="run"] .bt-status-say code{color:var(--k);background:color-mix(in srgb,var(--k) 12%,transparent)}
.bt-status-res{--k:var(--bt-k-command);display:flex;align-items:center;gap:5px;font-size:12px;line-height:18px;color:var(--bt-ink-3);animation:bt-status-row-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing} backwards,bt-veil-in .22s ease-out backwards}
.bt-status-res>svg{flex:none;width:13px;height:13px;color:var(--k)}
.bt-status-res[data-no]{--k:var(--bt-k-red);color:var(--bt-ink-2)}
.bt-status-res[data-warn]{color:var(--bt-warn)}
.bt-status-dur{padding-top:6px}
@container bt-status (max-width:380px){.bt-status-bg{display:none}}
@container bt-status (max-width:320px){.bt-status-count{display:none}}
@container bt-status (max-width:240px){.bt-status-act{display:none}.bt-status-clock,.bt-status-dur{display:none}}
@keyframes bt-status-in{from{translate:0 6px;scale:.98}}
@keyframes bt-status-row-in{from{translate:0 6px}}
@keyframes bt-status-ignite{0%{transform:scale(0) rotate(-50deg);opacity:0}60%{transform:scale(1.5) rotate(10deg);opacity:1}100%{transform:none;opacity:1}}
@keyframes bt-status-twinkle{0%,100%{opacity:.32;transform:scale(.9)}50%{opacity:.8;transform:scale(1.18)}}
body[data-bt-motion=quiet] .bt-status-halo,body[data-bt-effects=reduced] :is(.bt-status-row .bt-spark,.bt-status-halo){animation:none}
body[data-bt-effects=off] :is(.bt-status,.bt-status *){animation:none!important;transition:none!important}
@media (prefers-reduced-motion:reduce){
.bt-status{animation-name:bt-veil-in;transition:opacity .16s ease}
.bt-status-head,.bt-status-thread{transition:height .16s ease}
.bt-status-row,.bt-status-res{animation-name:bt-veil-in;transition:opacity .16s ease}
.bt-status-body{transition:opacity .16s ease}
.bt-status-row .bt-spark,.bt-status-halo{animation:none}
}` + STAR_CLUSTER_CSS

// A wording and its parts as plain text, in the interface language.
export function plainOf(part) {
  if (part === null || part === undefined) return ''
  if (typeof part !== 'object') return String(part)
  const params = Object.fromEntries(Object.entries(part.params ?? {}).map(([name, value]) => [name, plainOf(value)]))
  return t(part.key, params)
}
// The key a row's wording was made from, so the page can report what it says and mean.
const keyOf = part => (typeof part === 'object' ? (part.params?.first !== undefined ? `${keyOf(part.params.first)} | ${keyOf(part.params.second)}` : part.key) : String(part))
// The wording as it is drawn. Where it is written as code (a path, a command, a search), the
// target sits in a `code` chip.
function nodesOf(part, mono) {
  if (typeof part !== 'object' || !mono) return [plainOf(part)]
  const out = []
  const template = t(part.key)
  let last = 0
  for (const match of template.matchAll(/\{(\w+)\}/g)) {
    if (match.index > last) out.push(template.slice(last, match.index))
    const value = part.params?.[match[1]]
    if (value === undefined) out.push(match[0])
    else if (typeof value === 'object') out.push(...nodesOf(value, mono))
    else out.push(h('code', { key: `code-${match.index}` }, String(value)))
    last = match.index + match[0].length
  }
  if (last < template.length) out.push(template.slice(last))
  return out
}

// What a row says under its wording: how the step went, from its own result. A step that is
// still going shows the note the model wrote for its command, or that nothing has come for two
// minutes; one the stop cut off keeps what it finished.
function resultOf(row, stalled) {
  if (row.state === 'stop') return { part: { key: STATUS_TEXT.kept, params: {} }, ok: true }
  if (row.state === 'run') {
    if (stalled) return { part: { key: STATUS_TEXT.stalled, params: {} }, warn: true }
    return row.note ? { text: row.note } : null
  }
  if (row.outcome) {
    // A command that went on as a background job has not gone any way yet.
    const job = row.outcome.key === 'Still running in the background'
    return { part: row.outcome, ok: !job && row.state !== 'fail', no: row.state === 'fail' }
  }
  if (row.state === 'fail') return { part: { key: STATUS_TEXT.failed, params: {} }, no: true }
  return null
}

function StepRow({ row, index, now, stalled }) {
  const stopped = row.state === 'stop'
  const say = stopped ? { key: STATUS_TEXT.stoppedHere, params: {} } : row.say
  const result = resultOf(row, stalled)
  // A step that is going counts up; one that is over says how long it took.
  const took = row.state === 'run' || row.end === null || row.at === null ? null : row.end - row.at
  return h('li', { className: 'bt-status-row', 'data-kind': row.kind, 'data-state': row.state, 'data-step': row.step, style: { '--i': index, '--k': inkOf(row) } },
    h('span', { className: 'bt-status-star' }, h('i', { className: 'bt-status-halo', 'aria-hidden': true }), h(SparkIcon, { outline: stopped })),
    h('span', { className: 'bt-status-tx' },
      h('span', { className: 'bt-status-say', 'data-key': keyOf(say), 'data-say': plainOf(say) }, ...nodesOf(say, row.mono)),
      result ? h('span', { className: 'bt-status-res', 'data-outcome': result.part ? keyOf(result.part) : undefined, 'data-ok': result.ok ? '' : undefined, 'data-no': result.no ? '' : undefined, 'data-warn': result.warn ? 'true' : undefined },
        result.ok ? h(CheckIcon) : result.no ? h(CloseIcon) : null,
        h('span', null, result.text ?? plainOf(result.part))) : null),
    h('span', { className: 'bt-status-dur' }, row.state === 'run' ? mmss(now - (row.at ?? now)) : plainOf(durationOf(took))))
}

// One line: the Bot's mark, the latest stars, what is going on, and the time. `opens` is set
// when the line can be opened into the card.
function LineHead({ mark, stars, text, clock, opens, hidden, onOpen }) {
  return h('div', {
    className: 'bt-status-bar',
    'data-opens': opens ? '' : undefined,
    role: opens ? 'button' : undefined,
    tabIndex: opens ? 0 : undefined,
    'aria-label': opens ? t(STATUS_TEXT.expand) : undefined,
    'aria-expanded': opens ? 'false' : undefined,
    'aria-hidden': hidden || undefined,
    onClick: opens ? onOpen : undefined,
    onKeyDown: opens ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() } } : undefined,
  },
  mark,
  h('span', { className: 'bt-status-stars' }, h(StarCluster, { stars })),
  h('span', { className: 'bt-status-now', 'data-text': text }, text),
  h('span', { className: 'bt-status-clock' }, clock))
}

// The one-line form on its own: a group chat shows one for each member that is speaking.
export function StatusLine({ mark, text, at, stars = [] }) {
  const now = useClock(true)
  return h('div', { className: 'bt-status', 'data-fold': '1', 'data-line': '', 'data-state': 'running' },
    h('div', { className: 'bt-status-head' }, h(LineHead, { mark, stars, text, clock: mmss(now - (at ?? now)) })))
}

// The time now, read four times a second while a clock counts it.
function useClock(active) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [active])
  return now
}

const NOTHING = { events: [], streaming: null }
// What the model is sending for the step it is on, by the chunk's own name.
const CHUNK = { 'text-delta': 'text', 'reasoning-delta': 'thinking' }

// The running turn's session events, from the session's own source (the one the star map reads).
// Only the turn's own events are kept, so a long Session costs the bar nothing as it grows.
// `streaming` is `text`, `thinking` or `call` while a chunk is on its way, else null.
export function useTurnEvents(sessionId, actions) {
  const [state, setState] = useState(NOTHING)
  useEffect(() => {
    if (!sessionId) { setState(NOTHING); return undefined }
    let closed = false
    let frame = 0
    let events = NOTHING.events
    let streaming = null
    let source = null
    let off = null
    let retry = 0
    const publish = () => {
      frame = 0
      if (closed) return
      setState(prev => (prev.events === events && prev.streaming === streaming ? prev : { events, streaming }))
    }
    const read = () => {
      if (closed || !source) return
      const entries = source.getSnapshot()?.entries ?? []
      const last = entries[entries.length - 1]
      const chunk = last?.type === 'transient' && last.event?.type === 'assistant/live-chunk' ? last.event.data?.chunk?.type : undefined
      streaming = chunk === undefined ? null : CHUNK[chunk] ?? 'call'
      const all = []
      for (const entry of entries) {
        const event = durableEventOf(entry)
        if (event) all.push(event)
      }
      const opened = all.findLastIndex(event => event.type === 'turn/start')
      events = opened > 0 ? all.slice(opened) : all
      if (!frame) frame = requestAnimationFrame(publish)
    }
    // The source exists once the shell has bound the Session, which can be a moment after the
    // chat opens; until then it is asked for again.
    const attach = () => {
      source = actions?.starSessionSource?.(sessionId) ?? null
      if (typeof source?.getSnapshot !== 'function') { source = null; return false }
      off = source.subscribe?.(() => read()) ?? null
      read()
      return true
    }
    if (!attach()) retry = setInterval(() => { if (attach()) { clearInterval(retry); retry = 0 } }, 500)
    return () => { closed = true; clearInterval(retry); cancelAnimationFrame(frame); off?.() }
  }, [sessionId, actions])
  return state
}

// The row of the transcript the bar's seat goes after. The shell draws a turn as
// [message][process row][step rows][reply]; the bar belongs right after the process row, so it
// reads above the reply. A turn that has not drawn its row yet goes before the running status;
// a line that belongs to no turn goes at the end of the column.
export function anchorOf(flow, turn) {
  if (!flow) return null
  const owns = turn !== undefined && turn !== null
  if (owns) {
    const own = [...flow.querySelectorAll('[data-chat-flow-kind="turn-process"]')].findLast(node => node.dataset.chatTurn === String(turn))
    if (own) return own
  }
  const running = flow.querySelector(':scope > [data-chat-running]')
  if (owns && running) return running.previousElementSibling
  return flow.lastElementChild
}

// Puts `seat` after its anchor. It moves nothing when it is already there, so it can run on
// every change of the column.
export function placeSeat(seat, flow, turn) {
  const anchor = anchorOf(flow, turn)
  if (!anchor) return false
  // A seat that is itself the anchor is already where it belongs; moving it would be
  // a mutation with no change, and the observer would keep asking.
  if (anchor === seat || anchor.nextElementSibling === seat) return true
  anchor.after(seat)
  return true
}

const starsOf = rows => rows.map(row => ({ id: row.id, kind: row.kind, state: row.state }))
const stepsText = status => t(status.count === 1 ? STATUS_TEXT.oneStep : STATUS_TEXT.steps, { count: status.count })
const summaryText = summary => (summary === null ? null : summary.parts ? summary.parts.map(plainOf).join(t(', ')) : plainOf(summary))

export function StatusBar({ sessionId, useRoster, useSessionStatus, useLive, useSession, useWork, actions }) {
  const roster = useRoster(value => value)
  const running = useSessionStatus(map => map.get(sessionId)?.running === true)
  const bot = roster.byId[sessionId]
  const room = roster.roomsById[sessionId]
  const turnAt = useWork?.(work => work.turns?.[sessionId])
  const stalled = useWork?.(work => bot !== undefined && work.bots?.[bot.id]?.possiblyStalled === true) ?? false
  const bgInfo = useWork?.(work => work.canBackground?.[sessionId])
  // The one switch the line names: a working-folder move jumps the chat to a fresh part while
  // a turn is not running, so without it the conversation just empties.
  const moveAt = useWork?.((work) => {
    const entry = bot !== undefined ? work.bots?.[bot.id]
      : room !== undefined ? work.rooms?.[room.id]?.find(item => item.self === true) : undefined
    return entry?.switching === true && entry.folder === true && entry.roomId === undefined ? entry.since : 0
  }) ?? 0
  const liveKey = useLive(state => JSON.stringify(state[sessionId] ?? {}))
  const liveEntries = useMemo(() => Object.entries(JSON.parse(liveKey)), [liveKey])
  // In a group chat each member at work speaks for itself: one line each, as the prototype's
  // group case, with the star of the call it is on and the clock of that member's own turn.
  const roomWorkKey = useWork?.(value => (room ? JSON.stringify(value?.rooms?.[room.id] ?? []) : '')) ?? '[]'
  const memberLines = useMemo(() => {
    if (room === undefined) return []
    return JSON.parse(roomWorkKey || '[]')
      .filter(entry => entry.botId !== undefined && entry.self !== true && roster.byId[entry.botId] !== undefined)
      .sort((a, b) => (a.since ?? 0) - (b.since ?? 0))
      .map((entry) => {
        const state = entry.switching ? 'thinking' : toolState(entry.tool ?? '')
        const phrase = entry.switching
          ? { text: t(entry.folder === true ? 'Switching working folder' : 'Moving to a fresh conversation') }
          : doingPhraseOf(entry, entry.botId)
        const text = entry.possiblyStalled ? `${phrase.text ?? plainOf(phrase)} · ${t(STATUS_TEXT.stalled)}` : phrase.text ?? plainOf(phrase)
        return { bot: roster.byId[entry.botId], text, at: entry.since, kind: entry.switching ? 'think' : toolKindOf(entry.tool, entry), state }
      })
  }, [room, roomWorkKey, roster])
  // The last member lines stay while the block fades once their work ends.
  const keptLines = useRef([])
  if (memberLines.length > 0) keptLines.current = memberLines
  // Group chats show who is typing on their own while members speak.
  const tools = liveEntries.filter(([, entry]) => !entry.text).map(([id, entry]) => ({ ...entry, id })).sort((a, b) => a.at - b.at)
  const relaying = tools.some(entry => entry.relay)
  const tool = tools.at(-1)
  const { events, streaming } = useTurnEvents(sessionId, actions)
  const byId = roster.byId
  const findBot = useMemo(() => id => byId[id], [byId])
  const selfId = bot?.id
  const read = useMemo(() => turnStatusOf(events, { findBot, self: byId[selfId], streaming }), [events, findBot, selfId, byId, streaming])

  // A line stays after a turn only for a turn this bar saw running: one that ended before the
  // chat opened is history, and the transcript already says how it went. Until the new turn's
  // first event is in, the last one's rows are not shown as if they were the new turn's.
  const saw = useRef(null)
  if (read.state === 'running') saw.current = read.turn
  const status = read.state === 'running' || saw.current === read.turn ? read : EMPTY
  const hiddenTurn = isHiddenTurn(roster, sessionId, read.turn)
  const own = bot !== undefined && room === undefined
  const keeps = own && !hiddenTurn && moveAt === 0 && status.state !== 'running' && status.worked && status.rows.length > 0
  // The card with the steps is for a Bot's own chat and a turn the transcript shows. A room, a
  // hidden turn and a working-folder move take the one-line form. Before the turn's first step
  // is known there is nothing to list, so the bar starts as one line, as on the prototype.
  const trail = own && !hiddenTurn && moveAt === 0 && (keeps || (running && status.rows.length > 0))
  // A turn that only talks is its reply: the card steps aside while the words stream, as the
  // row did, and leaves no line.
  const acted = status.rows.some(row => row.kind !== 'think')
  const replying = !acted && (streaming === 'text' || status.rows.some(row => SAY.reply.includes(row.say?.key)))
  const working = memberLines.length > 0
    || (running && !relaying && (bot !== undefined || room !== undefined)
      && (trail ? acted || !replying : liveEntries.every(([, entry]) => !entry.text) || tools.length > 0))
  const visible = memberLines.length > 0 || moveAt !== 0 || working || keeps
  // The turn is on from its first event; while its start is still on the way it counts all the same.
  const live = status.state === 'running' || (running && status.state !== 'done' && status.state !== 'stopped' && status.state !== 'failed')

  // From the start of a turn there is one thought, before any step is known.
  const rows = status.state === 'running' && status.rows.length > 0 ? status.rows
    : status.state === 'running' || status.state === 'empty'
      ? [{ id: `${read.turn}.0`, step: 0, kind: 'think', state: 'run', at: null, end: null, say: { key: pick(SAY.think, `${sessionId}:${read.turn}`), params: {} }, mono: false }]
      : status.rows
  const current = rows.findLast(row => row.state === 'run') ?? null
  const summary = trail && !live ? summaryOf(status) : null
  const steps = !status.partial && status.state !== 'empty' ? stepsText(status) : null
  const count = live ? (status.rows.length > 0 ? steps : null)
    : status.state === 'done' && steps !== null ? `${steps} · ${mmss((status.endAt ?? 0) - (status.startAt ?? 0))}`
      : summaryText(summary)
  const title = live ? t(STATUS_TEXT.working, { name: bot?.name ?? '' })
    : status.state === 'stopped' ? t(STATUS_TEXT.stopped) : status.state === 'failed' ? t(STATUS_TEXT.failed) : t(STATUS_TEXT.turn)
  const opening = own && !hiddenTurn && (status.state === 'empty' || (status.state === 'running' && status.rows.length === 0))
  const line = opening ? t(STATUS_TEXT.working, { name: bot?.name ?? '' })
    : trail ? (summary === null ? plainOf(lineOf({ ...status, rows })) : summaryText(summary))
      : moveAt !== 0 ? t('Switching working folder') : tool?.label ?? t(pick(SAY.think, sessionId))

  // The time: from the turn's start, which the host knows first, until the turn ended.
  const runAt = useRef(0)
  if (!running) runAt.current = 0
  else if (runAt.current === 0) runAt.current = Date.now()
  const startAt = moveAt !== 0 ? moveAt : turnAt ?? status.startAt ?? runAt.current
  const counting = live || (running && !trail)
  const now = useClock(counting)
  const clock = counting ? mmss(Math.max(0, now - startAt)) : mmss((status.endAt ?? now) - startAt)

  // A new turn opens the card again; what the person did with the last one does not carry over.
  const turnKey = read.turn === null ? '' : String(read.turn)
  const [lastTurn, setLastTurn] = useState(turnKey)
  const [folded, setFolded] = useState(false)
  const [gather, setGather] = useState(false)
  const intent = useRef('auto')
  if (lastTurn !== turnKey) {
    setLastTurn(turnKey)
    setFolded(false)
    setGather(false)
    intent.current = 'auto'
  }
  const run = useRef(0)
  const timers = useRef([])
  const later = (ms, fn) => { const timer = setTimeout(fn, ms); timers.current.push(timer); return timer }
  useEffect(() => () => { for (const timer of timers.current) clearTimeout(timer) }, [])
  const fold = () => {
    const ticket = ++run.current
    // Reduced motion fades in place: the rows do not gather, the card only closes.
    if (reducedMotion()) { setGather(false); setFolded(true); return }
    setGather(true)
    later(GATHER_MS, () => { if (ticket === run.current) { setGather(false); setFolded(true) } })
  }
  const unfold = () => {
    run.current += 1
    setGather(false)
    setFolded(false)
    // A line the person opened after its turn stays open until they close it.
    if (keeps) intent.current = 'user'
  }
  // When the turn is over and the line stays, it folds by itself, after a moment with the last result.
  useEffect(() => {
    if (!keeps || folded || gather || intent.current === 'user') return undefined
    const ticket = ++run.current
    const timer = setTimeout(() => { if (ticket === run.current) fold() }, reducedMotion() ? 120 : HOLD_MS[status.state] ?? 500)
    return () => clearTimeout(timer)
  }, [keeps, folded, gather, status.state, status.turn])

  // A line that leaves fades first.
  const [mounted, setMounted] = useState(visible)
  useEffect(() => {
    if (visible) { setMounted(true); return undefined }
    const timer = setTimeout(() => setMounted(false), reducedMotion() ? 0 : LEAVE_MS)
    return () => clearTimeout(timer)
  }, [visible])

  const [movingBg, setMovingBg] = useState(false)
  useEffect(() => { setMovingBg(false) }, [sessionId, bgInfo?.turn])
  const offerBackground = trail && live && !folded && counting && now - startAt >= BACKGROUND_AFTER_MS
    && bgInfo !== undefined && typeof actions?.moveToBackground === 'function'
  const moveToBackground = () => {
    if (movingBg || !bgInfo) return
    setMovingBg(true)
    void Promise.resolve(actions.moveToBackground(bgInfo.botId, sessionId, bgInfo.turn))
      .catch(error => {
        setMovingBg(false)
        actions.reportError?.(new Error(error?.message ?? String(error)), 'move-to-background')
      })
  }
  // Cancelled tools never report a result, so their notes end with the run.
  useEffect(() => { if (!running) actions.clearLive(sessionId) }, [running, sessionId])

  // The seat: right after this turn's process row, put back whenever the shell redraws its rows.
  const host = useRunningHost(visible || mounted)
  const seat = useMemo(() => { const node = document.createElement('div'); node.className = 'bt-status-seat'; return node }, [])
  const seatTurn = trail && status.state !== 'empty' ? status.turn : undefined
  useLayoutEffect(() => {
    if (!host || !mounted) { seat.remove(); return undefined }
    const settle = () => { placeSeat(seat, host, seatTurn) }
    settle()
    const observer = new MutationObserver(settle)
    observer.observe(host, { childList: true })
    return () => observer.disconnect()
  }, [host, seat, seatTurn, mounted])
  useEffect(() => () => seat.remove(), [seat])

  // The thread joins the first star to the latest; a list longer than its height follows the
  // newest step and says how many are scrolled away.
  const listRef = useRef(null)
  const trackRef = useRef(null)
  const threadRef = useRef(null)
  const [away, setAway] = useState(0)
  const [scrolled, setScrolled] = useState(false)
  const rowsKey = `${turnKey}:${rows.map(row => `${row.id}${row.state}`).join(',')}:${folded}`
  useLayoutEffect(() => {
    const list = listRef.current
    const track = trackRef.current
    const thread = threadRef.current
    if (!list || !track || !thread) return
    const items = track.querySelectorAll('.bt-status-row')
    if (items.length > 0) {
      const top = items[0].offsetTop + 16
      thread.style.top = `${top}px`
      thread.style.height = `${Math.max(0, items[items.length - 1].offsetTop + 16 - top)}px`
    } else thread.style.height = '0px'
    // With no height to scroll (not laid out) nothing is hidden.
    const hidden = list.clientHeight === 0 ? 0 : [...items].filter(node => node.offsetTop + node.offsetHeight < list.scrollTop + 12).length
    setAway(prev => (prev === hidden ? prev : hidden))
    setScrolled(list.scrollTop > 4)
    if (!folded && list.scrollHeight > list.clientHeight) list.scrollTo?.({ top: list.scrollHeight, behavior: 'smooth' })
  }, [rowsKey])

  if (!host || !mounted) return null
  // A room with members at work shows one line per member, nothing to open. The lines keep
  // their places while the block fades after the work ends.
  const drawnLines = memberLines.length > 0 ? memberLines : keptLines.current
  if (drawnLines.length > 0 && (memberLines.length > 0 || !visible)) {
    return createPortal(h('div', {
      className: 'bt-members',
      'data-leaving': memberLines.length === 0 ? '' : undefined,
    },
    drawnLines.map(line => h(StatusLine, {
      key: line.bot.id,
      mark: h(BotMark, { bot: line.bot, size: 22, state: line.state }),
      text: line.text,
      at: line.at,
      stars: [{ id: line.bot.id, kind: line.kind, state: 'run' }],
    }))), seat)
  }
  const foldedAway = folded || !trail
  const markState = markStateOf(current)
  const mark = size => (room !== undefined && bot === undefined ? h(RoomAvatar, { room, roster, size }) : h(BotMark, { bot, size, state: markState }))
  const openHead = h('div', { className: 'bt-status-open', 'aria-hidden': foldedAway || undefined },
    mark(22),
    h('span', { className: 'bt-status-title' }, title),
    count === null ? null : h('span', { className: 'bt-status-count' }, count),
    counting ? h('span', { className: 'bt-status-clock' }, clock) : null,
    offerBackground ? h('button', { type: 'button', className: 'bt-status-act bt-status-bg', disabled: movingBg, onClick: moveToBackground }, movingBg ? t('Moving…') : t(STATUS_TEXT.background)) : null,
    folded ? null : h('button', { type: 'button', className: 'bt-status-act bt-status-fold', onClick: fold }, t(STATUS_TEXT.collapse)))
  const lineHead = h(LineHead, {
    mark: mark(22),
    stars: trail ? starsOf(rows) : [{ id: 'now', kind: 'think', state: 'run' }],
    text: line,
    clock,
    opens: trail,
    hidden: !foldedAway,
    onOpen: () => { if (folded) unfold() },
  })
  return createPortal(h('div', {
    className: 'bt-status',
    'data-state': live ? 'running' : status.state,
    'data-fold': foldedAway ? '1' : '0',
    'data-line': trail ? undefined : '',
    'data-turn': read.turn === null ? undefined : read.turn,
    'data-partial': trail ? (status.partial ? '1' : '0') : undefined,
    'data-gather': gather ? '' : undefined,
    'data-leaving': !visible ? '' : undefined,
  },
  h('div', { className: 'bt-status-head' }, openHead, lineHead),
  trail ? h('div', { className: 'bt-status-body', inert: folded, 'aria-hidden': folded },
    h('div', { className: 'bt-status-clip' },
      away > 0 ? h('div', { className: 'bt-status-more' }, t(STATUS_TEXT.more, { count: away })) : null,
      h('div', { className: 'bt-status-list', ref: listRef, 'data-scrolled': scrolled ? '' : undefined },
        h('ol', { className: 'bt-status-track', ref: trackRef },
          h('li', { className: 'bt-status-thread', ref: threadRef, 'aria-hidden': true, style: { '--k': inkOf(rows.at(-1) ?? { kind: 'think', state: 'run' }) } }),
          rows.map((row, index) => h(StepRow, { key: row.id, row, index, now, stalled: stalled && row === current })))))) : null), seat)
}
