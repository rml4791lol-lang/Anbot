// The status bar: while a Bot works, a line in the chat that says what it is really doing, as
// wide as its words need and no wider. Opened, it is the card with one row a step and a star
// trail that grows as the turn goes. It starts folded and is folded again when the turn is over,
// as the approved prototype (星轨等待) has it: one line by default, nothing cut off, the steps
// one click away. The words come from status-model.js, which reads the turn's own session
// events: nothing here calls a model, and no row says more than an event does.
import { createElement as h, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { createPortal } from 'react-dom'
import { BotMark, RoomAvatar, toolState } from '../../../client/mark.js'
import { ChatsIcon, DownloadIcon, PencilIcon, PersonIcon, PlugIcon, SearchIcon, TerminalIcon, TextIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { SPRING_SHAPE, reducedMotion } from '../../../client/motion.js'
import { isHiddenTurn } from '../../../client/text.js'
import { SAY, STATUS_TEXT, activityLine, cardStateOf, doingPhraseOf, listedRows, mmss, pick, summaryOf, toolKindOf, turnStatusOf } from './status-model.js'
import { durableEventOf } from '../../../shared/star-trace.js'
import { STAR_CLUSTER_CSS, SparkIcon, StarCluster } from '../../star-map/client.star-cluster.js'
import { useRunningHost } from './chat-flow.js'

// The rows gather for this long before the card closes (the prototype's 250ms). A line that
// leaves waits: the host can say "not running" a moment before the turn's last event is in.
const GATHER_MS = 250
const LEAVE_MS = 400
// A window that is covered or minimised draws no frame, so the bar's own timer publishes there.
const PUBLISH_MS = 100
// "Move to background" is offered once a turn has taken this long, as on the prototype.
const BACKGROUND_AFTER_MS = 9000
// The open list shows the latest few steps, as the owner's running-turn list does; the header
// still counts the whole turn and the chip says how many rows sit above.
const OPEN_ROWS = 6
const EMPTY = turnStatusOf([])

// The same step as the Bot's own mark: thinking, looking something up, or working on it.
const MARK = { think: 'thinking', context: 'thinking', look: 'searching', change: 'working', check: 'working' }
const markStateOf = row => (row === null || row.state === 'done' || row.state === 'stop' ? 'idle' : row.state === 'fail' ? 'alert' : MARK[row.kind] ?? 'working')

// A row's kind icon, as the owner's running-turn list draws it: a context injection goes in,
// a thought is a star, a command is a terminal; reading, searching and writing keep their
// own marks. Every icon comes from icons.js or star-cluster.js.
const ICON = {
  context: DownloadIcon, think: SparkIcon, reply: SparkIcon,
  read: TextIcon, open: TextIcon, search: SearchIcon, find: SearchIcon,
  edit: PencilIcon, write: PencilIcon, run: TerminalIcon,
  team: PersonIcon, use: PlugIcon,
}
function StepIcon({ row }) {
  if (row.action === 'ask') return h(ChatsIcon)
  if (row.kind === 'check' && row.action !== 'team') return h(TerminalIcon)
  const Icon = ICON[row.action] ?? (row.kind === 'look' ? SearchIcon : row.kind === 'change' ? PencilIcon : PlugIcon)
  return h(Icon)
}

// The kind name at the start of a row: the owner's list says what kind of step it is, then
// the step's own short label.
function categoryOf(row) {
  if (row.kind === 'context') return { key: STATUS_TEXT.context }
  if (row.kind === 'think') return { key: STATUS_TEXT.thought }
  // The kind of the step, never its state: a step that is over does not read as "working".
  const own = { read: STATUS_TEXT.reading, open: STATUS_TEXT.reading, search: STATUS_TEXT.searching, find: STATUS_TEXT.searching, edit: STATUS_TEXT.writing, write: STATUS_TEXT.writing, run: STATUS_TEXT.command, ask: STATUS_TEXT.question, team: STATUS_TEXT.tool, use: STATUS_TEXT.tool }
  if (own[row.action] !== undefined) return { key: own[row.action] }
  if (row.kind === 'look') return { key: STATUS_TEXT.reading }
  if (row.kind === 'change') return { key: STATUS_TEXT.writing }
  if (row.kind === 'check') return { key: STATUS_TEXT.command }
  return { key: STATUS_TEXT.tool }
}

// The short label a row shows after its kind. A command is named by what the model said it
// was for; a file, search or page by what it touched; a thought by its own first line.
function detailOf(row) {
  if (row.kind === 'context') return row.context ?? ''
  // A closed question card says only that it is closed: the card in the chat below already
  // carries the question and how it ended.
  if (row.closed !== undefined) return closedWord(row.closed)
  // A call with nothing to name has no detail; the kind of step is all it says.
  if (row.blank === true) return ''
  if (row.kind === 'think') {
    const line = String(row.thought ?? '').split('\n').map(text => text.replace(/^[\s*_`#>-]+/, '').trim()).find(Boolean)
    if (line) return line
  }
  if (row.note) return row.note
  if (row.title) return row.title
  return plainOf(row.say)
}

// A folded line is one line: it says a step in its own words only when they are short enough to
// fit, and otherwise names the kind of step alone. A wide letter or a CJK one takes two units,
// so the same limit holds in every language. Nothing is ever cut: a line that cannot say it in
// one line says less, and the whole of it is in the card.
const BRIEF_UNITS = 40
const unitsOf = text => [...String(text)].reduce((units, char) => units + (char.codePointAt(0) > 0x2e7f ? 2 : 1), 0)
function brief(text, fallback) {
  return typeof text === 'string' && unitsOf(text) <= BRIEF_UNITS ? text : fallback()
}
// A closed question card has nothing left to wait for, so the folded line says it is closed
// rather than repeating "Waiting for your answer" over a card the chat already settled.
// A closed question card has nothing left to wait for, so the folded line says it is closed
// rather than repeating "Waiting for your answer" over a card the chat already settled.
const briefOf = row => row.closed !== undefined
  ? t(closedWord(row.closed))
  : brief(plainOf(row.say), () => plainOf(categoryOf(row)))

export const STATUS_BAR_CSS = `.bt-members{display:flex;flex-direction:column;gap:6px;min-width:0;transition:opacity .16s ease}
.bt-members[data-leaving]{opacity:0;pointer-events:none}
.bt-status-seat{display:block;width:100%;min-width:0;container:bt-status/inline-size}
.bt-status{position:relative;box-sizing:border-box;width:fit-content;max-width:min(100%,480px);min-width:0;padding:8px 10px 8px 8px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);animation:bt-status-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing} backwards,bt-veil-in .22s ease-out backwards;transition:padding-top ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},padding-bottom ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},opacity .16s ease}
.bt-status[data-fold="0"]{width:min(100%,480px)}
.bt-status[data-leaving]{opacity:0;pointer-events:none}
.bt-status-head{display:grid;grid-template-rows:1fr 0fr;transition:grid-template-rows ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-status-slot{min-width:0;min-height:0;overflow:hidden}
.bt-status-slot[data-slot="open"]{grid-row:1}
.bt-status-slot[data-slot="bar"]{grid-row:2}
.bt-status:is([data-fold="1"],[data-line]){padding-top:0;padding-bottom:0}
.bt-status:is([data-fold="1"],[data-line]) .bt-status-head{grid-template-rows:0fr 1fr}
.bt-status-open,.bt-status-bar{box-sizing:border-box;display:flex;align-items:center;gap:8px;min-width:0}
.bt-status-open{flex-wrap:wrap;row-gap:2px;min-height:34px;padding:4px 4px 4px 2px;transition:opacity .16s ease}
.bt-status-bar{gap:10px;min-height:48px;padding:7px 10px 7px 8px;border-radius:16px;opacity:0;pointer-events:none;transition:opacity .16s ease,background-color .12s ease}
.bt-status-bar[data-opens]{cursor:pointer}
.bt-status-bar[data-opens]:hover{background:var(--bt-hover)}
.bt-status-bar:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-status[data-fold="1"] .bt-status-open{opacity:0;pointer-events:none}
.bt-status[data-fold="1"] .bt-status-bar{opacity:1;pointer-events:auto}
.bt-status-open>.bt-mark,.bt-status-bar>.bt-mark,.bt-status-bar>.bt-stars,.bt-status-stars{flex:none;line-height:0}
.bt-status-stars{display:block}
.bt-status-title{flex:0 1 auto;min-width:0;font-size:13px;line-height:18px;font-weight:500;color:var(--bt-ink-2);overflow-wrap:anywhere}
.bt-status-count,.bt-status-clock,.bt-status-dur{flex:none;font-size:12px;line-height:18px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-status-open>.bt-status-clock{margin-left:auto}
.bt-status-now{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;font-size:13px;line-height:18px;color:var(--bt-ink-2)}
.bt-status-act{flex:none;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;line-height:16px;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-status-act:hover:not(:disabled){background:var(--bt-hover);color:var(--bt-ink)}
.bt-status-act:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}
.bt-status-act:disabled{opacity:.55;cursor:default}
.bt-status-body{display:grid;grid-template-rows:1fr;transition:grid-template-rows ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},opacity .16s ease}
.bt-status[data-fold="1"] .bt-status-body{grid-template-rows:0fr;opacity:0;pointer-events:none}
.bt-status-clip{position:relative;min-height:0;overflow:hidden;border-radius:16px}
.bt-status-more{width:fit-content;margin:0 6px 2px auto;padding:1px 8px;border-radius:999px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink-3);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
/* The turn's own numbers, on a line of their own: they wrap inside the card, never cut. */
.bt-status-activity{padding:2px 8px 4px;font-size:12px;line-height:18px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;overflow-wrap:break-word}
.bt-status-list{position:relative;max-height:192px;overflow-x:hidden;overflow-y:auto;scroll-behavior:smooth;scrollbar-width:none}
.bt-status-list::-webkit-scrollbar{display:none}
.bt-status-list[data-scrolled]{mask-image:linear-gradient(to bottom,transparent 0,#000 18px)}
.bt-status-track{position:relative;margin:0;padding:0 2px 2px 0;list-style:none}
.bt-status-row{position:relative;display:grid;grid-template-columns:16px minmax(0,1fr);column-gap:8px;align-items:start;min-height:30px;padding:4px 6px 4px 2px;animation:bt-status-row-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing} backwards,bt-veil-in .22s ease-out backwards;transition:opacity .16s ease,translate ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-status[data-gather] .bt-status-row{opacity:0;translate:0 -6px;transition-delay:calc(var(--i) * 12ms)}
.bt-status-icon{display:grid;place-items:center;width:16px;height:16px;margin-top:2px;color:var(--bt-ink-3)}
.bt-status-icon svg{width:14px;height:14px}
.bt-status-row[data-state="run"] .bt-status-icon{color:var(--bt-ink-2)}
.bt-status-row[data-state="fail"] .bt-status-icon{color:var(--bt-k-red)}
.bt-status-say{display:block;min-width:0;font-size:13px;line-height:20px;color:var(--bt-ink)}
.bt-status-cat{color:var(--bt-ink-3)}
.bt-status-sep{margin:0 6px;color:var(--bt-ink-3)}
.bt-status-detail{overflow-wrap:anywhere;color:var(--bt-ink-2)}
.bt-status-row[data-state="run"] .bt-status-detail{color:var(--bt-ink)}
.bt-status-res{margin-left:6px;font-size:12px;line-height:18px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;animation:bt-status-row-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing} backwards,bt-veil-in .22s ease-out backwards}
.bt-status-res[data-no]{color:var(--bt-k-red)}
.bt-status-res[data-warn]{color:var(--bt-warn)}
/* A question waits on the person: the list grows to fit all of its words. */
.bt-status[data-ask] .bt-status-list{max-height:none}
@container bt-status (max-width:380px){.bt-status-bg{display:none}}
@container bt-status (max-width:320px){.bt-status-count{display:none}}
/* Too narrow for a kind's name: the icon still says what kind it is. */
@container bt-status (max-width:280px){.bt-status-cat,.bt-status-sep{display:none}}
@container bt-status (max-width:240px){.bt-status-act{display:none}.bt-status-clock{display:none}}
@keyframes bt-status-in{from{translate:0 6px;scale:.98}}
@keyframes bt-status-row-in{from{translate:0 6px}}
body[data-bt-motion=quiet] .bt-status-icon,body[data-bt-effects=reduced] .bt-status-icon{animation:none}
body[data-bt-effects=off] :is(.bt-status,.bt-status *){animation:none!important;transition:none!important}
@media (prefers-reduced-motion:reduce){
.bt-status{animation-name:bt-veil-in;transition:opacity .16s ease}
.bt-status-head{transition:none}
.bt-status-row,.bt-status-res{animation-name:bt-veil-in;transition:opacity .16s ease}
.bt-status-body{transition:opacity .16s ease}
}` + STAR_CLUSTER_CSS

// A wording and its parts as plain text, in the interface language.
export function plainOf(part) {
  if (part === null || part === undefined) return ''
  if (typeof part !== 'object') return String(part)
  const params = Object.fromEntries(Object.entries(part.params ?? {}).map(([name, value]) => [name, plainOf(value)]))
  return t(part.key, params)
}
// What came of a row, after its label: a failed command's exit code, a command's output count,
// a changed file's lines. A thought or an injection says nothing here, and a running step is
// still named by its label alone.
function resultOf(row) {
  // A closed question card has nothing left to report.
  if (row.closed !== undefined) return null
  // A question says only whether it waits for the person; the tool's own words are never shown.
  if (row.action === 'ask' && row.outcome) return { text: plainOf(row.outcome), warn: true }
  if (row.kind === 'context' || row.kind === 'think' || row.state === 'run') return null
  if (row.state === 'stop') return { text: t(STATUS_TEXT.kept) }
  if (row.state === 'fail') {
    if (typeof row.exit === 'number') return { text: t(STATUS_TEXT.exitCode, { code: row.exit }), no: true }
    return { text: row.outcome ? plainOf(row.outcome) : t(STATUS_TEXT.failed), no: true }
  }
  return row.outcome ? { text: plainOf(row.outcome) } : null
}

// The opened list speaks plain Chinese about team hand-offs (t200): a delegation row says
// 「派出一单给负责人」, not the tool's English result text ("Delegated work #W19 to …").
const TEAM_ROW = {
  delegate_work: { done: 'Handed a task to {name}', going: 'Handing a task to {name}', other: 'another Bot' },
  message_bot: { done: 'Sent a message to {name}', going: 'Sending a message to {name}', other: 'another Bot' },
  note_bot: { done: 'Left a note for {name}', going: 'Leaving a note for {name}', other: 'another Bot' },
}
// How a question card that is over reads: answered on the card, answered by a message,
// or dismissed. The card in the chat below says the same thing in more words.
const closedWord = outcome => (outcome === 'answered' || outcome === 'replied' ? t('Answered') : t('Closed'))

function teamRowText(row) {
  const rule = TEAM_ROW[row.tool]
  // A team call the table does not name still says what it is, in the plugin's own words.
  if (rule === undefined) return row.action === 'team' ? plainOf(row.say) : null
  let name = row.target ?? row.say?.params?.name
  if (typeof name !== 'string' || name === '') {
    // The call named the Bot by a session the roster did not resolve; the tool's own
    // result text still says who it went to ("Delegated work #W19 to 负责人.").
    const said = plainOf(row.outcome)
    name = /\b(?:to|for) (.+?)(?:\. Its result| in a background| while it| it was|\. |。|$)/i.exec(said)?.[1]?.trim()
  }
  const key = row.state === 'run' ? rule.going : rule.done
  return t(key, { name: typeof name === 'string' && name !== '' ? name : t(rule.other) })
}
// A result that is the tool's own output line ("输出：Delegated work …") is internal text.
const rawOutput = result => result !== null && /^(输出：|Output: )/.test(result.text ?? '') && /[A-Za-z]{3,}/.test(result.text ?? '')

function StepRow({ row, index, stalled }) {
  const stopped = row.state === 'stop'
  const team = stopped ? null : teamRowText(row)
  const category = team ?? plainOf(stopped ? { key: STATUS_TEXT.stoppedHere } : categoryOf(row))
  const detail = team === null ? detailOf(row) : ''
  let result = row.state === 'run' && stalled ? { text: t(STATUS_TEXT.stalled), warn: true } : resultOf(row)
  if (team !== null || rawOutput(result)) result = null
  return h('li', {
    className: 'bt-status-row', 'data-kind': row.kind, 'data-action': row.action ?? undefined,
    'data-state': row.state, 'data-step': row.step, 'data-say': [category, detail, result === null ? '' : result.text].filter(part => part !== '').join(' · '),
    style: { '--i': index },
  },
  h('span', { className: 'bt-status-icon', 'aria-hidden': true }, h(StepIcon, { row })),
  h('span', { className: 'bt-status-say' },
    h('span', { className: 'bt-status-cat' }, category),
    detail === '' ? null : h('span', { className: 'bt-status-sep', 'aria-hidden': true }, '·'),
    detail === '' ? null : h('span', { className: 'bt-status-detail', 'data-detail': detail }, detail),
    result ? h('span', { className: 'bt-status-res', 'data-no': result.no ? '' : undefined, 'data-warn': result.warn ? 'true' : undefined }, result.text) : null))
}

// One line: the Bot's mark, the latest stars, what is going on, and the time. `opens` is set
// when the line can be opened into the card; a line that is not on screen is no button.
function LineHead({ mark, stars, text, clock, opens, hidden, onOpen }) {
  const live = opens && !hidden
  return h('div', {
    className: 'bt-status-bar',
    'data-opens': opens ? '' : undefined,
    role: live ? 'button' : undefined,
    tabIndex: live ? 0 : undefined,
    'aria-label': live ? t(STATUS_TEXT.expand) : undefined,
    'aria-expanded': live ? 'false' : undefined,
    'aria-hidden': hidden || undefined,
    onClick: live ? onOpen : undefined,
    onKeyDown: live ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() } } : undefined,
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
    h('div', { className: 'bt-status-head' },
      h('div', { className: 'bt-status-slot', 'data-slot': 'bar' }, h(LineHead, { mark, stars, text, clock: mmss(now - (at ?? now)) }))))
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
const NO_TURN = { events: [], durable: 0, last: null }
// What the model is sending for the step it is on, by the chunk's own name.
const CHUNK = { 'text-delta': 'text', 'reasoning-delta': 'thinking' }

// The turn's own events from the source's entries. `kept` comes back untouched when the
// entries add no durable event, so a stream of chunks does not make the bar read the whole
// turn again for each one.
export function turnEventsOf(entries, kept) {
  let all = null
  let durable = 0
  let last = null
  for (const entry of entries ?? []) {
    const event = durableEventOf(entry)
    if (!event) continue
    durable += 1
    last = event
    if (all === null) all = []
    all.push(event)
  }
  if (kept !== undefined && durable === kept.durable && last === kept.last) return kept
  all ??= []
  const opened = all.findLastIndex(event => event.type === 'turn/start')
  return { events: opened > 0 ? all.slice(opened) : all, durable, last }
}

// The running turn's session events, from the session's own source (the one the star map reads).
// Only the turn's own events are kept, and only a durable event makes a new list, so a long
// Session costs the bar nothing as it grows and a stream of chunks does not read the turn again.
// `streaming` is `text`, `thinking` or `call` while a chunk is on its way, else null.
export function useTurnEvents(sessionId, actions) {
  const [state, setState] = useState(NOTHING)
  useEffect(() => {
    if (!sessionId) { setState(NOTHING); return undefined }
    let closed = false
    let frame = 0
    let wake = 0
    let turn = NO_TURN
    let streaming = null
    let source = null
    let off = null
    let retry = 0
    const publish = () => {
      frame = 0
      wake = 0
      if (closed) return
      setState(prev => (prev.events === turn.events && prev.streaming === streaming ? prev : { events: turn.events, streaming }))
    }
    // A frame keeps a burst of events to one draw. A window that draws no frame never calls it
    // back, so a timer publishes there as well; whichever comes first cancels the other.
    const schedule = () => {
      if (frame || wake) return
      frame = requestAnimationFrame(() => { clearTimeout(wake); publish() })
      wake = setTimeout(() => { cancelAnimationFrame(frame); publish() }, PUBLISH_MS)
    }
    const read = () => {
      if (closed || !source) return
      const entries = source.getSnapshot()?.entries ?? []
      const last = entries[entries.length - 1]
      const chunk = last?.type === 'transient' && last.event?.type === 'assistant/live-chunk' ? last.event.data?.chunk?.type : undefined
      streaming = chunk === undefined ? null : CHUNK[chunk] ?? 'call'
      turn = turnEventsOf(entries, turn)
      schedule()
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
    return () => { closed = true; clearInterval(retry); clearTimeout(wake); cancelAnimationFrame(frame); off?.() }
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

// One star a step: a thought and the call it led to share a step, so the call's row is drawn
// when there is one. Context injections are not work and leave no star.
const starsOf = (rows) => {
  const steps = new Map()
  for (const row of rows) {
    if (row.kind === 'context') continue
    const kept = steps.get(row.step)
    // A thought shares its step with the call it led to: keep the call's star, not the thought's.
    if (kept === undefined || (kept.kind === 'think' && row.kind !== 'think')) steps.set(row.step, row)
  }
  return [...steps.values()].map(row => ({ id: row.id, kind: row.kind, state: row.state }))
}
const stepsText = status => t(status.count === 1 ? STATUS_TEXT.oneStep : STATUS_TEXT.steps, { count: status.count })
// The turn's numbers, one line, joined the way the bar joins its own parts.
const activityText = activity => (activity === null ? null : activity.map(plainOf).join(' · '))
const summaryText = summary => (summary === null ? null : summary.parts ? summary.parts.map(plainOf).join(t(', ')) : plainOf(summary))

function StatusBarInner({ sessionId, useRoster, useSessionStatus, useLive, useWork, actions }) {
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
        const kind = entry.switching ? 'think' : toolKindOf(entry.tool, entry)
        // One line: the member's own words when they fit, the kind of step when they do not.
        const text = brief(phrase.text ?? plainOf(phrase), () => plainOf(categoryOf({ kind })))
        return { bot: roster.byId[entry.botId], text: entry.possiblyStalled ? `${text} · ${t(STATUS_TEXT.stalled)}` : text, at: entry.since, kind, state }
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
  const [pinned, setPinned] = useState(null)
  const hiddenTurn = isHiddenTurn(roster, sessionId, read.turn)
  const own = bot !== undefined && room === undefined
  const keeps = own && !hiddenTurn && moveAt === 0 && status.state !== 'running' && status.worked && status.rows.length > 0
  // A turn moved to the background keeps one folded line, pinned to the end of the column,
  // until the person moves on to another turn, as on the prototype. The foreground Session
  // may go quiet (or lose its turn) while the task runs, so the line does not need the turn.
  const pinnedLine = pinned
  // A turn that only talks is its reply: the card steps aside while the words stream, as the
  // row did, and leaves no line. Model thoughts alone are not "work" either — D-133 keeps them
  // off the card entirely, so a think-only moment stays the one-line form with nothing to open.
  const acted = status.rows.some(row => row.kind !== 'think' && row.kind !== 'context')
  // The card with the steps is for a Bot's own chat and a turn the transcript shows. A room, a
  // hidden turn and a working-folder move take the one-line form. Before the first real step
  // there is nothing to list, so the bar stays one line.
  const trail = own && !hiddenTurn && moveAt === 0 && (pinnedLine !== null || keeps || (running && acted))
  const replying = !acted && (streaming === 'text' || status.rows.some(row => SAY.reply.includes(row.say?.key)))
  // A think-only moment that starts streaming a reply steps the card aside too (trail is
  // already false without real work; replying must still hide the one-line form).
  const working = memberLines.length > 0
    || (running && !relaying && (bot !== undefined || room !== undefined) && !replying
      && (trail ? acted : (liveEntries.every(([, entry]) => !entry.text) || tools.length > 0)))
  const visible = pinnedLine !== null || memberLines.length > 0 || moveAt !== 0 || working || keeps
  // The turn is on from its first event; while its start is still on the way it counts all the same.
  const live = status.state === 'running' || (running && status.state !== 'done' && status.state !== 'stopped' && status.state !== 'failed')

  // The question card's own state, from the roster: a card that has been answered or
  // dismissed is over, and the bar stops waiting for an answer that has already come.
  const card = cardStateOf(status, roster, sessionId)
  const waiting = card.waiting
  // From the start of a turn there is one thought, before any step is known.
  const base = status.state === 'running' && status.rows.length > 0 ? status.rows
    : status.state === 'running' || status.state === 'empty'
      ? [{ id: `${read.turn}.0`, step: 0, kind: 'think', state: 'run', at: null, end: null, say: { key: pick(SAY.think, `${sessionId}:${read.turn}`), params: {} }, mono: false }]
      : status.rows
  // A card the roster says is closed has its row marked, so the row says it is over.
  const rows = Object.keys(card.closed).length === 0 ? base : base.map(row => (row.call !== undefined && card.closed[row.call] !== undefined ? { ...row, closed: card.closed[row.call] } : row))
  const current = rows.findLast(row => row.state === 'run') ?? null
  const summary = trail && !live ? summaryOf(status) : null
  // The turn's own numbers, in words: the calls it made, the steps that thought, the files
  // it touched. They read on a line of their own, so the header keeps its room.
  const activity = activityText(activityLine(status.activity))
  // The step count is the number of rows the card lists. A turn with no rows of its own
  // says no count at all, rather than a count of nothing.
  const steps = !status.partial && status.state !== 'empty' && status.count > 0 ? stepsText(status) : null
  const count = live ? steps
    : status.state === 'done' && steps !== null ? `${steps} · ${mmss((status.endAt ?? 0) - (status.startAt ?? 0))}`
      : summaryText(summary)
  const title = live ? t(STATUS_TEXT.working, { name: bot?.name ?? '' })
    : waiting ? t(STATUS_TEXT.waiting)
      : status.state === 'stopped' ? t(STATUS_TEXT.stopped) : status.state === 'failed' ? t(STATUS_TEXT.failed) : t(STATUS_TEXT.turn)
  const opening = own && !hiddenTurn && (status.state === 'empty' || (status.state === 'running' && status.rows.length === 0))
  // The folded line names the step the turn is on, or how the turn went once it is over. A
  // context injection is not work and never names it; a step that has not begun yet says so.
  const lastRow = rows.filter(row => row.kind !== 'context').at(-1)
  const line = pinnedLine !== null ? pinnedLine.text
    : opening || (trail && summary === null && lastRow === undefined) ? t(STATUS_TEXT.working, { name: bot?.name ?? '' })
      : waiting ? t(SAY.ask[0])
        : trail ? (summary === null ? briefOf(lastRow) : summaryText(summary))
        : moveAt !== 0 ? t('Switching working folder') : brief(tool?.label ?? t(pick(SAY.think, sessionId)), () => t(STATUS_TEXT.workingKind))

  // The time: from the turn's start, which the host knows first, until the turn ended.
  const runAt = useRef(0)
  if (!running) runAt.current = 0
  else if (runAt.current === 0) runAt.current = Date.now()
  const startAt = pinnedLine !== null ? pinnedLine.since : moveAt !== 0 ? moveAt : turnAt ?? status.startAt ?? runAt.current
  const counting = pinnedLine !== null || live || (running && !trail)
  const now = useClock(counting)
  const clock = counting ? mmss(Math.max(0, now - startAt)) : mmss((status.endAt ?? now) - startAt)

  // The bar is one line until the person opens it. A new turn starts as one line again; what
  // the person did with the last one does not carry over.
  const turnKey = read.turn === null ? '' : String(read.turn)
  const [lastTurn, setLastTurn] = useState(turnKey)
  // D-133: the working card starts folded, one line; the person opens it.
  const [folded, setFolded] = useState(true)
  const [gather, setGather] = useState(false)
  // An empty key is the foreground going quiet after a background move, not a new turn.
  if (lastTurn !== turnKey && !(pinned !== null && turnKey === '')) {
    setLastTurn(turnKey)
    setFolded(true)
    setGather(false)
    setPinned(null)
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
  // A card the person opened stays open until they close it, or a new turn begins.
  const unfold = () => {
    run.current += 1
    setGather(false)
    setFolded(false)
  }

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
      .then(() => {
        setPinned({ text: line, since: startAt })
        if (!folded) fold()
      })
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
  const seatTurn = pinnedLine === null && trail && status.state !== 'empty' ? status.turn : undefined
  useLayoutEffect(() => {
    if (!host || !mounted) { seat.remove(); return undefined }
    const settle = () => { placeSeat(seat, host, seatTurn) }
    settle()
    const observer = new MutationObserver(settle)
    observer.observe(host, { childList: true })
    return () => observer.disconnect()
  }, [host, seat, seatTurn, mounted])
  useEffect(() => () => seat.remove(), [seat])

  // The open list shows the latest rows; the rest wait behind the chip above it.
  // Context injections and model thoughts are internal and never shown, even when expanded.
  const listed = listedRows(rows)
  const shownRows = listed.slice(-OPEN_ROWS)
  const listRef = useRef(null)
  const trackRef = useRef(null)
  const [away, setAway] = useState(0)
  const [scrolled, setScrolled] = useState(false)
  const rowsKey = `${turnKey}:${rows.length}:${shownRows.map(row => `${row.id}${row.state}`).join(',')}:${folded}`
  useLayoutEffect(() => {
    const list = listRef.current
    const track = trackRef.current
    if (!list || !track) return
    const items = track.querySelectorAll('.bt-status-row')
    // With no height to scroll (not laid out) nothing is hidden.
    const hidden = list.clientHeight === 0 ? 0 : [...items].filter(node => node.offsetTop + node.offsetHeight < list.scrollTop + 12).length
    const count = Math.max(listed.length - shownRows.length, 0) + hidden
    setAway(prev => (prev === count ? prev : count))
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
    'data-ask': rows.some(row => row.action === 'ask') ? '' : undefined,
    'data-gather': gather ? '' : undefined,
    'data-leaving': !visible ? '' : undefined,
  },
  h('div', { className: 'bt-status-head' },
    h('div', { className: 'bt-status-slot', 'data-slot': 'open' }, openHead),
    h('div', { className: 'bt-status-slot', 'data-slot': 'bar' }, lineHead)),
  trail ? h('div', { className: 'bt-status-body', inert: folded, 'aria-hidden': folded },
    h('div', { className: 'bt-status-clip' },
      activity === null ? null : h('div', { className: 'bt-status-activity' }, activity),
      away > 0 ? h('div', { className: 'bt-status-more' }, t(STATUS_TEXT.more, { count: away })) : null,
      h('div', { className: 'bt-status-list', ref: listRef, 'data-scrolled': scrolled ? '' : undefined },
        h('ol', { className: 'bt-status-track', ref: trackRef },
          shownRows.map((row, index) => h(StepRow, { key: row.id, row, index, stalled: stalled && row === current })))))) : null), seat)
}

// Feature plugin anbot:reply-view (t232): switched off, it shows a short note instead.
export function StatusBar(props) {
  return useFeature('anbot:reply-view') ? h(StatusBarInner, props) : h(FeatureOff, { name: '回复展示/思考栏' })
}
