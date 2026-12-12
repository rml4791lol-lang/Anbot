// The status bar's model: the running turn's session events as the rows the chat shows, one
// a step, and the words for them. It reads the events the star map reads (star-trace.js) and
// names what a call touched the same way (star-model.js), so the two never disagree. Nothing
// here calls a model or touches the DOM. Every wording is an English source key with its
// parts; the caller renders it through `t(key, params)`.
import { outcomeOf, placeOf } from '../../../shared/star-model.js'
import { traceOf } from '../../../shared/star-trace.js'
import { teamActivityOf } from './tool-activity.js'

// Four kinds, as on the prototype: a thought, something looked at, something changed, and
// something run (a command, a helper called in, the plan).
const KIND = { read: 'look', search: 'look', find: 'look', open: 'look', edit: 'change', write: 'change' }

// The rows the card lists. A context injection and a thought are the inside of the turn
// and are never shown, so the header counts what the list shows and never more.
export const listedRows = rows => (Array.isArray(rows) ? rows : []).filter(row => row.kind !== 'context' && row.kind !== 'think')

// Ways to say one fact. A row keeps one of them for as long as it is shown, drawn by the
// row's own id. `target` is the file, command, search or helper the call names.
export const SAY = {
  think: ['Thinking it through', 'Thinking it over', 'Turning it over'],
  reply: ['Writing the reply', 'Putting the reply into words', 'Writing back'],
  read: ['Opening {target}', 'Reading {target}', 'Taking a look at {target}'],
  search: ['Searching for {target}', 'Looking up {target}'],
  find: ['Searching for {target}', 'Looking for {target}'],
  open: ['Opening {target}', 'Reading {target}'],
  edit: ['Editing {target}', 'Changing {target}', 'Making changes in {target}'],
  write: ['Writing {target}', 'Drafting {target}'],
  run: ['Running {target}', 'Kicking off {target}', 'Letting {target} run'],
  dispatch: ['Calling in {target}', 'Handing work to {target}'],
  update: ['Updating the plan', 'Reworking the plan'],
  ask: ['Waiting for your answer'],
  use: ['Using {target}', 'Running {target}'],
}
// Where the target is written as code: a path, a command, a search.
const CODE = new Set(['read', 'edit', 'write', 'run', 'find', 'search'])

// The other lines of the bar.
export const STATUS_TEXT = {
  working: '{name} is working',
  turn: 'This turn',
  stopped: 'Stopped',
  failed: 'Failed',
  collapse: 'Collapse',
  expand: 'Expand the steps of this turn',
  more: '{count} more above',
  stoppedHere: 'Stopped here',
  kept: 'Finished steps are kept',
  stalled: 'Nothing new for 2 minutes',
  oneStep: '1 step',
  steps: '{count} steps',
  background: 'Move to background',
  // The kinds a step row is named by, as the owner's running-turn list names them.
  context: 'Context injection',
  thought: 'Thought',
  command: 'Running a command',
  question: 'Asking you',
  reading: 'Reading',
  searching: 'Searching',
  writing: 'Writing and editing',
  checking: 'Checking',
  workingKind: 'Working',
  // The kind a call with nothing to name gets. It is a kind, never a state: a step that is
  // over does not read as "working" any more.
  tool: 'Tool',
  exitCode: 'Exit code {code}',
  // A turn that ended with its question card still on screen.
  waiting: 'This turn stopped for you to decide.',
}
// The turn's own numbers, the way the shell counts the work of a turn: the calls it made,
// the steps that thought, and the files it touched.
export const ACTIVITY = {
  operations: ['1 operation', '{count} operations'],
  thoughts: ['1 thought', '{count} thoughts'],
  files: ['1 file', '{count} files'],
}
export const SUMMARY = {
  counts: {
    look: ['Looked at 1 place', 'Looked at {count} places'],
    change: ['Changed 1 place', 'Changed {count} places'],
    failedCheck: ['1 check failed', '{count} checks failed'],
    ran: ['1 command ran', '{count} commands ran'],
  },
  passed: 'Checks passed',
  now: 'Checks pass now',
  stopped: 'Stopped at step {n} · {time}',
  stoppedPartial: 'Stopped · {time}',
  failed: 'Failed at step {n} · {time}',
  failedPartial: 'Failed · {time}',
}

// A command that verifies something, by its own words: the summary calls these checks.
const CHECK = /\b(?:test|tests|spec|lint|typecheck|tsc|check|verify|build|eslint|prettier|jest|vitest|mocha|pytest|unittest|audit|validate)\b/i
const BACKGROUND_JOB = /^\[still running after \d+ms; moved to background job ([^\]]+)\]/
const EXIT_CODE = /exit code:\s*(-?\d+)/

// A call that asks the person. The card tool ends the turn with its question on screen; the
// blocking tool holds its call until they answer. The card tool's own answer when the card is
// there (tools.js, ask_user): a refusal answers something else, and then nothing waits.
const CARD = /(^|_)ask_user$/
const CARD_SHOWN = 'The card is on screen'
// The star map's outcomes that quote the tool's own text. The bar has no place for them.
const QUOTED = /^(?:Output: \{text\}|Failed · \{line\})$/
// The question a call puts to the person, in full and on one line: the star map clips its own
// label, a row here must not.
const questionOf = (args) => {
  for (const source of [args, ...(Array.isArray(args.questions) ? args.questions : [])]) {
    for (const key of ['question', 'message', 'query', 'text', 'prompt']) {
      const value = source?.[key]
      if (typeof value === 'string' && value.trim() !== '') return value.replace(/\s+/g, ' ').trim()
    }
  }
  return null
}

const fill = (key, params) => (params ? String(key).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : String(key))
// A wording with the parts its key asks for, and no others.
const said = (key, params = {}) => {
  const used = Object.fromEntries([...String(key).matchAll(/\{(\w+)\}/g)].map(match => [match[1], params[match[1]]]).filter(([, value]) => value !== undefined))
  return { key, params: used }
}
const count = (forms, n) => said(forms[n === 1 ? 0 : 1], n === 1 ? {} : { count: n })

// One wording out of a list, the same one for the same seed.
export const pick = (list, seed = '') => {
  if (list.length === 0) return undefined
  let hash = 7
  for (const char of String(seed)) hash = (hash * 31 + char.codePointAt(0)) >>> 0
  return list[hash % list.length]
}

// `m:ss`, as the prototype's clocks read.
export const mmss = ms => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// A settled row's time: seconds to one decimal under a minute, then `m:ss`.
export const durationOf = ms => {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null
  if (ms < 60_000) return said('{seconds}s', { seconds: (ms / 1000).toFixed(1) })
  return said('{clock}', { clock: mmss(ms) })
}

// Lines added and removed by a call that reports its diffs, so "+31 −4" is counted, not guessed.
function linesOf(diffs) {
  let added = 0
  let removed = 0
  for (const diff of diffs) {
    const before = typeof diff?.oldText === 'string' ? diff.oldText.split('\n') : []
    const after = typeof diff?.newText === 'string' ? diff.newText.split('\n') : []
    if (before.length > 400 || after.length > 400) { added += after.length; removed += before.length; continue }
    // The longest run of lines both share, line by line; the rest is what changed.
    let shared = Array.from({ length: after.length + 1 }, () => 0)
    for (let a = 1; a <= before.length; a += 1) {
      const next = Array.from({ length: after.length + 1 }, () => 0)
      for (let b = 1; b <= after.length; b += 1) next[b] = before[a - 1] === after[b - 1] ? shared[b - 1] + 1 : Math.max(shared[b], next[b - 1])
      shared = next
    }
    added += after.length - shared[after.length]
    removed += before.length - shared[after.length]
  }
  return { added, removed }
}

// A room work entry only keeps the call's target, not its whole argument object; the
// target is what the star map reads anyway, so it is handed to `placeOf` under every key
// a tool family looks in.
const placeArgs = doing => JSON.stringify({
  file_path: doing?.target, path: doing?.target, command: doing?.target,
  query: doing?.target, url: doing?.target,
})

// The kind of star a running call draws, read from the tool's name the same way a step's
// calls are: a group chat's member lines each show the star of what that member is doing.
export function toolKindOf(name, doing = {}) {
  const place = placeOf(name ?? '', placeArgs(doing), fill)
  return KIND[place.did ?? 'use'] ?? 'check'
}

// What a member at work is doing, for a group chat's member lines: the model's own words for
// the step first, then the same wording a step row gives its call from the tool and target.
// A `{ text }` is already-made text; a part is rendered through `t`.
export function doingPhraseOf(doing, seed = '') {
  const own = (doing?.said || doing?.note)?.replace(/[\s.。…]+$/u, '')
  if (own) return { text: own }
  const name = String(doing?.tool ?? '')
  const team = teamActivityOf(name, () => undefined, () => undefined)
  if (team !== undefined && team !== null && team.relay !== true) return said(team.key, team.params)
  const place = placeOf(name, placeArgs(doing), fill)
  const did = place.did ?? 'use'
  // A call with nothing to name is named by its kind; the tool's own name is not shown.
  if (place.kind === 'tool') return said(STATUS_TEXT.tool)
  const target = doing?.target ?? place.label ?? place.title ?? did
  return said(pick(SAY[did] ?? SAY.use, `${seed}:${did}`), { target })
}

// The Bot a team call is addressed to, by name: the roster's name when it knows the id,
// else the name as written in the call's arguments (t200: the opened row says who).
function teamTargetOf(args, findBot) {
  for (const field of ['to', 'target', 'bot']) {
    const value = args[field]
    if (typeof value !== 'string' || value.trim() === '') continue
    const known = findBot(value)
    return typeof known?.name === 'string' && known.name !== '' ? known.name : value.trim()
  }
  return null
}

// What one call is, in words. `findBot` and `self` name the Bot a team call goes to.
function callOf(call, findBot, self) {
  let args = {}
  try { args = JSON.parse(call.args || '{}') } catch { args = {} }
  if (args === null || typeof args !== 'object' || Array.isArray(args)) args = {}
  // The row shows what the model wrote in full; the star map clips its own labels.
  const place = placeOf(call.name, call.args, fill, true)
  // A question to the person is neither a command nor a team call: its row says what was asked.
  if (place.kind === 'user') {
    return { say: said(SAY.ask[0]), kind: 'check', ran: false, verify: false, mono: false, note: null, title: questionOf(args), action: 'ask', call: call.callId, card: CARD.test(call.name) }
  }
  const team = teamActivityOf(call.name, field => args[field], findBot, self)
  if (team !== undefined && team !== null) {
    return { say: said(team.key, team.params), kind: team.state === 'searching' ? 'look' : 'check', ran: false, verify: false, mono: false, note: null, title: null, action: 'team', tool: call.name, target: teamTargetOf(args, findBot) }
  }
  const did = place.did ?? 'use'
  const command = place.title ?? ''
  // A call with nothing to name says what kind of step it is. It never falls back to the
  // tool's own name: that name is the inside of the product, not something to show.
  const nameless = place.kind === 'tool'
  return {
    // A command is named in full; a file or a search by its short name.
    say: nameless ? said(STATUS_TEXT.tool) : said(pick(SAY[did] ?? SAY.use, `${call.callId}:${did}`), { target: did === 'run' ? command : place.label ?? place.title ?? did }),
    kind: KIND[did] ?? 'check',
    ran: did === 'run',
    verify: did === 'run' && CHECK.test(command),
    mono: CODE.has(did),
    note: nameless ? null : place.note ?? null,
    title: nameless ? null : place.title ?? null,
    action: did,
    blank: nameless,
  }
}

// How one call went, from its own result: the star map's reading, plus the two things it
// does not say (the size of a diff, a command that went on as a background job).
function endOf(call, meta, settled) {
  const place = placeOf(call.name, call.args, fill, true)
  // A question says only whether it still waits for the person, never the tool's own words.
  if (place.kind === 'user') {
    const waits = !call.done || (CARD.test(call.name) && String(call.result ?? '').startsWith(CARD_SHOWN))
    return { outcome: waits ? said(SAY.ask[0]) : null, running: !call.done, failed: !waits && call.isError === true, exit: null }
  }
  // A call still going says nothing about how it went.
  if (!call.done) return { outcome: null, running: true, failed: false, exit: null }
  // A command's own exit code, for the row that names a failure the way the owner's list does.
  const exitOf = text => {
    const code = EXIT_CODE.exec(String(text ?? ''))?.[1]
    return code === undefined ? null : Number(code)
  }
  const job = BACKGROUND_JOB.exec(String(call.result ?? ''))
  if (job !== null) {
    const end = settled.get(call.callId)
    if (end === undefined) return { outcome: said('Still running in the background'), running: true, failed: false, exit: null }
    const code = EXIT_CODE.exec(String(end.detail ?? ''))?.[1]
    if (code === undefined) return { outcome: null, running: false, failed: end.status !== 'completed', exit: null }
    return { outcome: said('Finished (exit code {code})', { code: Number(code) }), running: false, failed: Number(code) !== 0, exit: Number(code) }
  }
  if (call.done && !call.isError && Array.isArray(meta?.diffs)) {
    return { outcome: said('+{added} −{removed}', linesOf(meta.diffs)), running: false, failed: false, exit: null }
  }
  let outcome = null
  outcomeOf(call, (key, params) => { outcome = said(key, params); return fill(key, params) })
  // The bar never quotes a tool's own words: a result it cannot count is left out, and a file is named in full.
  if (outcome !== null && QUOTED.test(outcome.key)) outcome = null
  else if (outcome !== null && 'file' in outcome.params) outcome = { ...outcome, params: { ...outcome.params, file: place.label } }
  return { outcome, running: false, failed: call.isError === true, exit: exitOf(call.result) }
}

// The turn's own numbers: the calls it made, the steps that thought, and the files it
// touched. The shell counts a turn the same way — one call is one operation. A file
// opened three times is one file, so the number says how many files, not how many reads.
function activityOf(turn) {
  let operations = 0
  let thoughts = 0
  const files = new Set()
  for (const step of turn.steps) {
    operations += step.calls.length
    if (step.thinking !== '') thoughts += 1
    for (const call of step.calls) {
      const place = placeOf(call.name, call.args, fill, true)
      if (place.kind === 'file') files.add(place.key)
    }
  }
  return { operations, thoughts, files: files.size }
}

// The turn's numbers in words, or nothing when the turn did nothing to count.
export function activityLine(activity) {
  const parts = []
  if ((activity?.operations ?? 0) > 0) parts.push(count(ACTIVITY.operations, activity.operations))
  if ((activity?.thoughts ?? 0) > 0) parts.push(count(ACTIVITY.thoughts, activity.thoughts))
  if ((activity?.files ?? 0) > 0) parts.push(count(ACTIVITY.files, activity.files))
  return parts.length === 0 ? null : parts
}

// A question card's own state, read from the roster: the card is settled once the roster
// records it closed. The bar reads this, so it never says it waits for an answer that has
// already come, and the card in the chat stays the one that says what happened.
export function cardStateOf(status, roster, sessionId) {
  const asks = status?.asks ?? []
  const closed = {}
  for (const ask of asks) {
    const outcome = roster?.closedCards?.[sessionId]?.[ask.callId]
    if (outcome !== undefined) closed[ask.callId] = outcome
  }
  return { waiting: status?.waiting === true && Object.keys(closed).length === 0, closed }
}

// The turn's steps as rows. `events` are the session events of the running turn, in order,
// from its `turn/start`; a window that begins inside the turn is read as far as it reaches
// and marked `partial`, so nothing counts what it cannot see. `streaming` is what the model
// is sending for the step it is on now: `text`, `thinking` or `call`.
export function turnStatusOf(events, { findBot = () => undefined, self, streaming } = {}) {
  const list = (Array.isArray(events) ? events : []).filter(Boolean)
  const opened = list.findLastIndex(event => event.type === 'turn/start')
  const partial = list.length > 0 && opened === -1
  const own = opened === -1 ? list : list.slice(opened)
  const empty = { state: 'empty', waiting: false, turn: null, partial: false, startAt: null, endAt: null, rows: [], count: 0, worked: false, current: null, asks: [], activity: { operations: 0, thoughts: 0, files: 0 } }
  if (own.length === 0) return empty
  const turnNumber = own.find(event => Number.isInteger(event.data?.turn))?.data.turn ?? 0
  // A step event names its turn, so a window without the start still knows which turn it is.
  const trace = traceOf(partial ? [{ type: 'turn/start', seq: -1, time: own[0].time, data: { turn: turnNumber } }, ...own] : own)
  const turn = trace.turns.at(-1)
  if (turn === undefined) return empty

  const results = new Map()
  const settled = new Map()
  for (const event of own) {
    if (event.type === 'tool/result') results.set(event.data?.message?.toolCallId ?? event.data?.message?.source?.callId, event.data)
    else if (event.type === 'job/settled') {
      const id = event.data?.toolCall?.callId ?? event.data?.toolCall?.rootCallId
      if (id !== undefined) settled.set(id, event.data)
    }
  }
  const state = !turn.done ? 'running' : turn.endReason === 'completed' ? 'done' : turn.endReason === 'aborted' ? 'stopped' : 'failed'
  // A row still going when the turn was cut short ends where the turn did.
  const stateOf = going => (going ? (state === 'running' ? 'run' : state === 'done' ? 'done' : state === 'stopped' ? 'stop' : 'fail') : 'done')
  const cut = going => (going && state === 'stopped' ? said('Stopped here') : null)

  // Where each step begins among the turn's events, so a context injection that arrives
  // between two steps sits between their rows.
  const stepOrder = new Map()
  for (const event of own) {
    if (event.type === 'step/start' && Number.isInteger(event.data?.step) && !stepOrder.has(event.data.step)) stepOrder.set(event.data.step, event.seq ?? event.time ?? 0)
  }

  const stepRows = turn.steps.flatMap((step) => {
    const seed = `${turn.n}.${step.n}`
    const order = stepOrder.get(step.n) ?? 0
    if (step.calls.length === 0) {
      // A step that speaks and does not act: while its text streams in, it is the reply.
      const going = !step.done
      const writing = step.text !== '' || (going && streaming === 'text')
      return [{
        id: seed, step: step.n, kind: 'think', ran: false, verify: false, mono: false, note: null, title: null,
        thought: step.thinking, action: writing ? 'reply' : 'think', order, exit: null,
        state: stateOf(going), at: step.start ?? null, end: going ? null : step.end ?? null,
        say: said(pick(writing ? SAY.reply : SAY.think, seed)), outcome: cut(going),
      }]
    }
    const calls = step.calls.map(call => callOf(call, findBot, self))
    const ends = step.calls.map(call => endOf(call, results.get(call.callId)?.meta, settled))
    const going = ends.some(end => end.running) || step.calls.some(call => !call.done)
    const failed = ends.some(end => end.failed)
    const [first, second] = calls
    const say = calls.length === 1 ? first.say
      : calls.length === 2 ? said('{first}, {second}', { first: first.say, second: second.say })
        : said('{first}, {second}, and {count} more', { first: first.say, second: second.say, count: calls.length - 2 })
    const starts = step.calls.map(call => call.start).filter(time => Number.isFinite(time))
    const finishes = step.calls.map(call => call.end).filter(time => Number.isFinite(time))
    // A step that does several things is named by the strongest of them.
    const kind = calls.some(call => call.kind === 'change') ? 'change' : calls.some(call => call.kind === 'check') ? 'check' : 'look'
    const one = calls.length === 1 ? first : null
    let outcome = null
    if (ends.length === 1) outcome = ends[0].outcome
    else if (!going) outcome = said(failed ? '{count} things, {failed} failed' : '{count} things all done', failed ? { count: calls.length, failed: ends.filter(end => end.failed).length } : { count: calls.length })
    if (outcome === null) outcome = cut(going)
    const action = {
      id: seed, step: step.n, kind, say, outcome,
      ran: one?.ran === true, verify: one?.verify === true, mono: one?.mono === true,
      note: one?.note ?? null, title: one?.title ?? null,
      thought: step.thinking, action: one?.action ?? null, tool: one?.tool ?? null, target: one?.target ?? null, order,
      // The call this row is about, so a question card can be matched with the roster, and
      // a call with nothing to name stays nameless.
      call: one?.call ?? null, card: one?.card === true, blank: one?.blank === true,
      exit: ends.find(end => end.exit !== null && end.exit !== undefined)?.exit ?? null,
      state: going ? stateOf(true) : failed ? 'fail' : 'done',
      at: starts.length > 0 ? Math.min(...starts) : step.start ?? null,
      end: going ? null : finishes.length > 0 ? Math.max(...finishes) : step.end ?? null,
    }
    // A thought that led to the call is its own row above it, as the owner's list shows it.
    if (step.thinking === '') return [action]
    return [{
      id: `${seed}.thought`, step: step.n, kind: 'think', action: 'think', thought: step.thinking,
      ran: false, verify: false, mono: false, note: null, title: null, exit: null,
      order: order - 0.1, state: 'done', at: step.start ?? null, end: action.end,
      say: said(pick(SAY.think, `${seed}.thought`)), outcome: null,
    }, action]
  })

  // Context the turn had injected between steps is one row each, named by its own source
  // kind: the owner's running-turn list shows these beside the steps they arrived with.
  const contextRows = own
    .filter(event => event.type === 'user/message' && typeof event.data?.source?.kind === 'string')
    .filter(event => event.data.source.kind !== 'user')
    .map((event) => {
      const kind = event.data.source.kind
      return {
        id: `context:${event.seq ?? event.time}`, step: 0, kind: 'context', action: 'context', context: kind,
        ran: false, verify: false, mono: false, note: null, title: null, thought: '', exit: null,
        order: event.seq ?? event.time ?? 0,
        state: 'done', at: event.time ?? null, end: null,
        say: said(STATUS_TEXT.context), outcome: null,
      }
    })
  const rows = [...contextRows, ...stepRows].sort((a, b) => a.order - b.order)

  return {
    state,
    // A question card ends the turn: while it is on screen, the turn waits for the person's answer.
    waiting: state === 'done' && turn.steps.some(step => step.calls.some(call => call.done && CARD.test(call.name) && String(call.result ?? '').startsWith(CARD_SHOWN))),
    turn: turn.n,
    partial,
    startAt: turn.start ?? own[0].time ?? null,
    endAt: turn.done ? turn.end ?? null : null,
    rows,
    // The header counts the rows the card lists, so the number it says is the number of
    // rows under it: a step that only spoke leaves no row and is not counted.
    count: listedRows(rows).length,
    // Work that can be summed up: at least one step acted. A turn that only talked leaves no line.
    worked: turn.steps.some(step => step.calls.length > 0),
    current: rows.findLast(row => row.state === 'run') ?? null,
    // The question cards this turn put on screen, with the call each one came from.
    asks: rows.filter(row => row.card === true && row.call !== undefined).map(row => ({ callId: row.call, question: row.title })),
    // The turn's own numbers: the calls it made, the steps that thought, the files it touched.
    activity: activityOf(turn),
  }
}

// What the folded line says once the turn is over: what was looked at and changed, and how
// the checks went, counted from the rows so it never claims more than they show.
export function summaryOf(status) {
  const { rows, state, partial } = status
  const time = mmss((status.endAt ?? 0) - (status.startAt ?? 0))
  // The step the turn stopped or failed at, not the number of rows: a step can have a thought
  // row and an action row.
  const n = rows.reduce((last, row) => Math.max(last, row.step ?? 0), 0)
  if (state === 'stopped') return partial ? said(SUMMARY.stoppedPartial, { time }) : said(SUMMARY.stopped, { n, time })
  if (state === 'failed') return partial ? said(SUMMARY.failedPartial, { time }) : said(SUMMARY.failed, { n, time })
  if (state !== 'done') return null
  const parts = []
  for (const [kind, forms] of [['look', SUMMARY.counts.look], ['change', SUMMARY.counts.change]]) {
    const places = new Set(rows.filter(row => row.kind === kind).map(row => row.title ?? row.id)).size
    if (places > 0) parts.push(count(forms, places))
  }
  const checks = rows.filter(row => row.verify)
  const failed = checks.filter(row => row.state === 'fail').length
  if (failed > 0) parts.push(said(checks.at(-1)?.state === 'done' ? SUMMARY.now : SUMMARY.counts.failedCheck[failed === 1 ? 0 : 1], failed === 1 ? {} : { count: failed }))
  else if (checks.length > 0) parts.push(said(SUMMARY.passed))
  else if (rows.some(row => row.ran)) parts.push(count(SUMMARY.counts.ran, rows.filter(row => row.ran).length))
  return parts.length === 0 ? null : { key: 'summary', parts }
}
