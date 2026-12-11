// The skill ledger: what each Bot was offered, loaded and judged for, turn by turn.
//
// The ledger proper is a file that takes one line at a time:
//
//   <home>/ledger/skills-<YYYY-MM-DD>.jsonl
//
// One line for each turn a Bot finishes. It says what the turn was offered, what it
// loaded, whether the work needed a skill and how the work was judged. A judgement
// that arrives after the turn (its acceptance, a rework) is a new line for the same
// turn; read back, the last line of a turn is the turn. A line holds names and ids,
// never a tool's arguments or a skill's body. The file is rewritten only to drop its
// oldest lines past SKILL_LEDGER_FILE_LINES, and day files past SKILL_LEDGER_DAYS go.
// The rules are §5 and §6 of docs/plans/2026-12-05-skills-system.md.
//
//   state.skillLedger
//
// keeps one row per work ticket (ADR-037): the shortlist snapshot at dispatch and the
// ticket's live state. A turn reads from it the skills the delegator expected.
//
//   state.skillLedger: rows keyed by ticket id, at most SKILL_LEDGER_MAX per Bot.

import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { own } from '../../../shared/own.js'
import { wilson } from '../../growth/host.js'
import { taskDay } from '../../tasks/host.js'

export const SKILL_LEDGER_MAX = 200
// The turns the page reads back in each of its two lists.
export const SKILL_LEDGER_ROWS = 100
// One day file keeps this many turn lines; the oldest lines go first. Files older
// than SKILL_LEDGER_DAYS days are dropped, so a long-lived team's ledger has a known
// bound instead of folding all of its history on every write and read.
export const SKILL_LEDGER_FILE_LINES = 1000
export const SKILL_LEDGER_DAYS = 30
// Fewer judged samples than this show no proficiency. 5 is the display line of design
// §6, not a grade.
export const SKILL_PROFICIENCY_MIN = 5
// How long a Session's catalog stands as what its next turn was offered.
const CATALOG_MS = 60_000

const FILE_RE = /^skills-\d{4}-\d{2}-\d{2}\.jsonl$/
const OUTCOMES = new Set(['pass', 'fail', 'unjudged'])
const JUDGED = new Set(['pass', 'fail'])
const NEEDED = new Set(['yes', 'no', 'unknown'])
const BASES = new Set(['judge', 'user', 'rule'])

const nameList = value => (Array.isArray(value)
  ? [...new Set(value.map(name => (typeof name === 'string' ? name.trim() : '')).filter(Boolean))]
  : [])

// The expected skills that the work did not load. An empty expectation judges nothing.
export function missedSkills(row) {
  const expected = nameList(row?.expectSkills)
  if (expected.length === 0) return []
  const loaded = new Set(nameList(row?.loaded))
  return expected.filter(name => !loaded.has(name))
}

// A ticket names the Bot that does it: a delegation names the receiver; a task work
// a Bot opens for its own background task is that Bot's. A group wait or a subagent
// run is not a ticket handed to a Bot.
const ticketBotOf = work => work?.to ?? (work?.toTaskId !== undefined ? work?.from : undefined)

const failedResult = (event) => {
  const message = event?.data?.message
  if (message === undefined) return false
  return message.ok === false || message.isError === true
}

const skillNameIn = (argumentsText) => {
  let args = argumentsText
  if (typeof argumentsText === 'string') {
    try {
      args = JSON.parse(argumentsText)
    } catch {
      return ''
    }
  }
  return typeof args?.name === 'string' ? args.name.trim() : ''
}

// Loads of the `skill` tool in these Session events: a call only counts when its
// result came back without an error. The name lives in the call's arguments; the
// result body repeats it, but a failed call must not count as a load.
export function loadedSkillsFromEvents(events) {
  const calls = new Map()
  const loaded = []
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type === 'tool/call') {
      const callId = String(event.data?.callId ?? '')
      if (callId === '') continue
      calls.set(callId, {
        name: String(event.data?.name ?? ''),
        arguments: event.data?.arguments,
      })
    } else if (event?.type === 'tool/result') {
      const callId = String(event.data?.callId ?? event.data?.message?.toolCallId ?? '')
      const call = calls.get(callId)
      if (call?.name !== 'skill' || failedResult(event)) continue
      const name = skillNameIn(call.arguments)
      if (name !== '' && !loaded.includes(name)) loaded.push(name)
    }
  }
  return loaded
}

// ── The turn file: pure reads ──────────────────────────────────────────────────────

const keyOf = turn => `${turn.sessionId}\0${turn.turn}`

// A line of the file as a turn. `offered` is null where the catalog could not be read.
export function cleanTurn(value) {
  if (value === null || typeof value !== 'object') return undefined
  const at = typeof value.at === 'string' ? Date.parse(value.at) : NaN
  if (!Number.isFinite(at) || typeof value.botId !== 'string' || value.botId === '') return undefined
  if (typeof value.sessionId !== 'string' || !Number.isInteger(value.turn)) return undefined
  if (!OUTCOMES.has(value.outcome) || !NEEDED.has(value.needed)) return undefined
  return {
    at: new Date(at).toISOString(),
    botId: value.botId,
    sessionId: value.sessionId,
    turn: value.turn,
    offered: Array.isArray(value.offered) ? [...nameList(value.offered)].sort() : null,
    loaded: nameList(value.loaded),
    outcome: value.outcome,
    needed: value.needed,
    basis: BASES.has(value.basis) ? value.basis : null,
    ticketId: typeof value.ticketId === 'string' && value.ticketId !== '' ? value.ticketId : null,
    expectSkills: nameList(value.expectSkills),
  }
}

// The skills the work needed that this turn did not load: a missed trigger.
export const missesOf = turn => {
  const loaded = new Set(nameList(turn?.loaded))
  return nameList(turn?.expectSkills).filter(name => !loaded.has(name))
}

// Of the misses, the ones the turn was not even offered. A catalog that was not read
// says nothing: absence cannot be claimed from it.
export const notOfferedOf = turn => {
  if (!Array.isArray(turn?.offered)) return []
  const offered = new Set(turn.offered)
  return missesOf(turn).filter(name => !offered.has(name))
}

// Proficiency per Bot and skill: the one-sided 95% Wilson lower bound (the constant
// the grades use) over the judged turns that needed a skill and loaded this one. A
// miss, an unjudged turn and a turn that needed nothing are no sample. Under
// SKILL_PROFICIENCY_MIN the counts are kept and `lower` is null.
export function proficiencyOf(turns) {
  const counts = new Map()
  for (const turn of Array.isArray(turns) ? turns : []) {
    if (turn?.needed !== 'yes' || !JUDGED.has(turn.outcome)) continue
    for (const name of nameList(turn.loaded)) {
      const key = `${turn.botId}\0${name}`
      let count = counts.get(key)
      if (count === undefined) {
        count = { botId: turn.botId, name, samples: 0, successes: 0 }
        counts.set(key, count)
      }
      count.samples += 1
      if (turn.outcome === 'pass') count.successes += 1
    }
  }
  return [...counts.values()].map(count => ({
    ...count,
    lower: count.samples >= SKILL_PROFICIENCY_MIN ? wilson(count.successes, count.samples).lower : null,
  }))
}

// Per skill over the turns given: how often it was offered, loaded and expected, how
// often it was expected and not loaded, and of those how often it was not offered.
export function skillStats(turns) {
  const stats = new Map()
  const statOf = (name) => {
    let stat = stats.get(name)
    if (stat === undefined) {
      stat = { name, offered: 0, used: 0, expected: 0, missed: 0, notOffered: 0 }
      stats.set(name, stat)
    }
    return stat
  }
  for (const turn of Array.isArray(turns) ? turns : []) {
    const offered = Array.isArray(turn?.offered) ? turn.offered : null
    for (const name of nameList(turn?.loaded)) statOf(name).used += 1
    for (const name of offered ?? []) statOf(name).offered += 1
    for (const name of nameList(turn?.expectSkills)) statOf(name).expected += 1
    for (const name of missesOf(turn)) {
      const stat = statOf(name)
      stat.missed += 1
      if (offered !== null && !offered.includes(name)) stat.notOffered += 1
    }
  }
  return [...stats.values()]
}

// ── install ────────────────────────────────────────────────────────────────────────

export function install(rt) {
  const rows = () => {
    if (!Array.isArray(rt.state.skillLedger)) rt.state.skillLedger = []
    return rt.state.skillLedger
  }

  // The bound is per Bot and by open time: a Bot's newest 200 tickets stay readable,
  // though the interface would return at most that many anyway.
  const prune = (botId) => {
    const mine = rows().filter(row => row.botId === botId)
    if (mine.length <= SKILL_LEDGER_MAX) return
    const keep = new Set(mine
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, SKILL_LEDGER_MAX)
      .map(row => row.ticketId))
    rt.state.skillLedger = rows().filter(row => row.botId !== botId || keep.has(row.ticketId))
  }

  const find = ticketId => rows().find(row => row.ticketId === ticketId)

  function open(ticketId, work, expectSkills) {
    if (rt.readOnly?.() !== undefined) return
    const botId = ticketBotOf(work)
    if (botId === undefined || rt.botOf?.(botId) === undefined) return
    const given = (rt.botOf(botId).skillShortlist ?? []).map(skill => skill.name).filter(Boolean)
    const row = {
      ticketId: String(ticketId),
      botId,
      at: typeof work.at === 'number' ? work.at : Date.now(),
      given,
      loaded: [],
      expectSkills: nameList(expectSkills),
      outcome: work.state ?? 'open',
    }
    const list = rows()
    const index = list.findIndex(item => item.ticketId === row.ticketId)
    if (index >= 0) list[index] = row
    else list.push(row)
    prune(botId)
  }

  function note(ticketId, events) {
    if (rt.readOnly?.() !== undefined) return
    const row = find(ticketId)
    if (row === undefined) return
    const loaded = loadedSkillsFromEvents(events)
    if (loaded.length === 0) return
    const known = new Set(nameList(row.loaded))
    for (const name of loaded) known.add(name)
    row.loaded = [...known]
  }

  // The ticket's state moves on, and with it the turns that did the ticket: work whose
  // acceptance was verified passes them, work that was not accepted fails them, and
  // anything else leaves them unjudged.
  function setOutcome(ticketId, outcome, verification) {
    if (rt.readOnly?.() !== undefined) return
    const row = find(ticketId)
    if (row !== undefined) row.outcome = outcome
    const state = verification?.state
    judge(ticketId, state === 'verified' ? 'pass' : state === 'needs-review' ? 'fail' : undefined)
  }

  // A work still open reports its live state; a closed one the state it closed with.
  function view(botId) {
    return rows()
      .filter(row => row.botId === botId)
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, SKILL_LEDGER_MAX)
      .map(row => ({
        ticketId: row.ticketId,
        at: row.at,
        given: nameList(row.given),
        loaded: nameList(row.loaded),
        expectSkills: nameList(row.expectSkills),
        missed: missedSkills(row),
        outcome: own(rt.state.works, row.ticketId)?.state ?? row.outcome,
      }))
  }

  // ── The turn file ──

  const { ctx } = rt
  const dir = join(rt.home, 'ledger')
  const writes = () => rt.readOnly?.() === undefined
  const fileOf = ms => `skills-${taskDay(ms, rt.config?.timeZone)}.jsonl`
  /** @type {Map<string, {key: string, turns: object[]}>} */
  const cache = new Map()
  /** @type {Set<string>} files whose last line was cut off */
  const torn = new Set()
  /** @type {Map<string, object> | null} */
  let known = null
  let signature = null
  let stopped = false

  const warn = (what, error) => rt.warn?.('anbot: the skill ledger %s: %s', what, error?.message ?? error)

  // The day files as they are on disk, oldest first.
  const dayNames = () => {
    try {
      return readdirSync(dir).filter(name => FILE_RE.test(name)).sort()
    } catch (error) {
      if (error?.code !== 'ENOENT') warn('could not be read', error)
      return []
    }
  }

  // The day files inside the retention window, oldest first, each with the mark of
  // what was last read of it. Older files stay for the writer to delete; a read does
  // not write.
  const listing = () => {
    const names = dayNames().slice(-SKILL_LEDGER_DAYS)
    return names.map((name) => {
      try {
        const stat = statSync(join(dir, name))
        return { name, key: `${stat.size}:${stat.mtimeMs}` }
      } catch (error) {
        if (error?.code !== 'ENOENT') warn(`file ${name} could not be read`, error)
        return { name, key: 'gone' }
      }
    })
  }

  // One file's turns, read again only when the file changed. A last line without its
  // newline was cut off by an interruption and is no turn.
  const read = (file) => {
    let text
    try {
      text = readFileSync(join(dir, file.name), 'utf8')
    } catch (error) {
      cache.delete(file.name)
      torn.delete(file.name)
      if (error?.code !== 'ENOENT') warn(`file ${file.name} could not be read`, error)
      return []
    }
    const lines = text.split('\n')
    const window = lines.length > SKILL_LEDGER_FILE_LINES + 1
      ? lines.slice(-(SKILL_LEDGER_FILE_LINES + 1))
      : lines
    const turns = []
    for (const line of window) {
      if (line === '') continue
      let value
      try {
        value = JSON.parse(line)
      } catch {
        continue
      }
      const turn = cleanTurn(value)
      if (turn !== undefined) turns.push(turn)
    }
    if (turns.length > SKILL_LEDGER_FILE_LINES) turns.splice(0, turns.length - SKILL_LEDGER_FILE_LINES)
    if (text === '' || text.endsWith('\n')) torn.delete(file.name)
    else torn.add(file.name)
    const parsed = { key: file.key, turns }
    cache.set(file.name, parsed)
    return turns
  }

  // Every turn the files hold, folded: a turn is the last line written for it. Read
  // again when a file changed, so a window that only reads follows another host.
  const index = () => {
    const files = listing()
    const now = files.map(file => `${file.name}:${file.key}`).join('|')
    if (known !== null && now === signature) return known
    const turns = new Map()
    for (const file of files) {
      let parsed = cache.get(file.name)
      if (parsed?.key !== file.key) parsed = { key: file.key, turns: read(file) }
      for (const turn of parsed.turns) turns.set(keyOf(turn), turn)
    }
    known = turns
    signature = now
    return turns
  }

  // A day file over its line bound is rewritten with its newest lines. Only a writer
  // does this; the read side already folds no more than the bound.
  const trim = (name) => {
    const parsed = cache.get(name)
    if (parsed === undefined || parsed.turns.length <= SKILL_LEDGER_FILE_LINES) return
    const kept = parsed.turns.slice(-SKILL_LEDGER_FILE_LINES)
    const path = join(dir, name)
    try {
      writeFileSync(path, kept.map(turn => `${JSON.stringify(turn)}\n`).join(''))
      const stat = statSync(path)
      parsed.turns = kept
      parsed.key = `${stat.size}:${stat.mtimeMs}`
      signature = null
    } catch (error) {
      warn(`file ${name} could not be trimmed`, error)
    }
  }

  // The writer drops day files that fall out of the retention window. A read-only
  // host deletes nothing.
  const dropOldDays = () => {
    const names = dayNames()
    const excess = names.length - SKILL_LEDGER_DAYS
    if (excess <= 0) return
    for (const name of names.slice(0, excess)) {
      try {
        unlinkSync(join(dir, name))
        cache.delete(name)
        torn.delete(name)
        signature = null
      } catch (error) {
        if (error?.code !== 'ENOENT') warn(`file ${name} could not be dropped`, error)
      }
    }
  }

  // One more line on the file. The line is kept in what was last read of the file, so
  // folding again needs no second read of the day.
  const append = (turn) => {
    const name = fileOf(Date.parse(turn.at))
    const path = join(dir, name)
    try {
      mkdirSync(dir, { recursive: true })
      appendFileSync(path, `${torn.has(name) ? '\n' : ''}${JSON.stringify(turn)}\n`)
    } catch (error) {
      warn(`turn ${keyOf(turn)} was not written`, error)
      return false
    }
    torn.delete(name)
    const parsed = cache.get(name)
    if (parsed === undefined) signature = null
    else {
      parsed.turns.push(turn)
      try {
        const stat = statSync(path)
        parsed.key = `${stat.size}:${stat.mtimeMs}`
      } catch {
        cache.delete(name)
        signature = null
      }
    }
    trim(name)
    dropOldDays()
    known?.set(keyOf(turn), turn)
    return true
  }

  // A finished turn is written once: a line already in a file for this Session and
  // turn is this turn, whatever asks for it again.
  const record = (turn) => (index().has(keyOf(turn)) ? false : append(turn))

  // The turns of a ticket that nobody judged yet take its verdict. A verdict that
  // comes again finds none left to judge, so a replay writes nothing.
  const judge = (ticketId, outcome) => {
    if (!writes() || ticketId === undefined || !JUDGED.has(outcome)) return
    // oxlint-disable-next-line unicorn/no-useless-spread -- a verdict is appended to the same ledger; the snapshot keeps the pass to the turns it began with.
    for (const turn of [...index().values()]) {
      if (turn.ticketId !== ticketId || turn.outcome !== 'unjudged') continue
      append({ ...turn, outcome })
    }
  }

  // The page of one Bot: its newest turns, the missed ones apart, and one line per
  // skill over every turn of it the files hold.
  function turnsView(botId) {
    const mine = [...index().values()]
      .filter(turn => turn.botId === botId)
      .sort((a, b) => b.at.localeCompare(a.at) || b.turn - a.turn)
    const missed = mine.filter(turn => missesOf(turn).length > 0)
    const proficiency = new Map(proficiencyOf(mine).map(skill => [skill.name, skill]))
    // The work's number as the Bots quote it (#W3), for a turn that did one.
    const row = (turn) => {
      const ref = turn.ticketId === null ? undefined : rt.workRefOf?.(turn.ticketId)
      return { ...turn, missed: missesOf(turn), notOffered: notOfferedOf(turn), workRef: typeof ref === 'string' && ref !== '' ? `#${ref}` : null }
    }
    return {
      botId,
      turns: mine.length,
      missed: missed.length,
      // The turns that were marked as needing a skill. The missed count is drawn from
      // them, so a zero of them says nothing was marked yet (#009).
      needed: mine.filter(turn => turn.needed === 'yes').length,
      since: mine.at(-1)?.at ?? null,
      min: SKILL_PROFICIENCY_MIN,
      rows: mine.slice(0, SKILL_LEDGER_ROWS).map(row),
      missedRows: missed.slice(0, SKILL_LEDGER_ROWS).map(row),
      // The most used come first, then the most missed, then by name.
      skills: skillStats(mine)
        .map((stat) => {
          const skill = proficiency.get(stat.name)
          return { ...stat, samples: skill?.samples ?? 0, successes: skill?.successes ?? 0, lower: skill?.lower ?? null }
        })
        .sort((a, b) => b.used - a.used || b.missed - a.missed || a.name.localeCompare(b.name)),
    }
  }

  // ── What a turn is offered and what it loads ──

  /** @type {Map<string, {turn: number, loaded: string[], calls: Map<string, string>, offered: string[] | null}>} */
  const live = new Map()
  /** @type {Map<string, {signature: string, at: number, value: string[] | null}>} */
  const catalogs = new Map()

  const shortlistOf = bot => [...new Set((bot.skillShortlist ?? []).map(skill => skill?.name)
    .filter(name => typeof name === 'string' && name !== ''))].sort()

  // What the model may choose from in this Session. A Bot without a shortlist is
  // offered the catalog its own Session sees. With one, it is offered the names the
  // catalog gives and the shortlist asks for: the mask hides other profile skills but
  // cannot hide a name the profile lacks or a mount that failed. Read in the background
  // while the turn runs; a catalog that did not finish reading leaves `offered: null`.
  async function offer(sessionId, entry, bot) {
    const given = Array.isArray(bot.skillShortlist) ? shortlistOf(bot) : null
    const catalogMark = `${rt.skillCatalogSignature?.() ?? ''}\0${given?.join(',') ?? ''}`
    const kept = catalogs.get(sessionId)
    let value
    if (kept !== undefined && kept.signature === catalogMark && Date.now() - kept.at < CATALOG_MS) {
      value = kept.value
    } else {
      value = null
      try {
        const catalog = await rt.sessionSkillCatalog?.(sessionId)
        if (catalog?.complete === true) value = [...new Set(catalog.names)].sort()
      } catch {
        // Not read: the turn says so with `offered: null`, and absence is not claimed.
      }
      // A catalog that was not read is not kept: the next turn reads again.
      if (value !== null) catalogs.set(sessionId, { signature: catalogMark, at: Date.now(), value })
    }
    const offered = value === null ? null : given === null ? value : value.filter(name => given.includes(name))
    if (!stopped && live.get(sessionId) === entry) entry.offered = offered
  }

  // The work a turn did, as the task evidence reads it: the request it answers, else
  // the work of the background task its Session runs. Only when it is this Bot's ticket.
  const ticketOf = (sessionId, botId) => {
    const direct = rt.workOf?.(rt.liveOf?.(sessionId)?.info)
    const ticketId = direct !== undefined ? direct : rt.taskBySession?.(sessionId)?.task?.workId
    return ticketId !== undefined && ticketBotOf(own(rt.state.works, ticketId)) === botId ? ticketId : null
  }

  // This ledger's own ear on the Sessions. It is registered before the turn handler's,
  // so a turn's line is in the file before the handler hands the answer back and the
  // work is judged in the same event.
  const onEvent = (session, event) => {
    const sessionId = session?.id
    if (sessionId === undefined || stopped) return
    if (event?.type === 'turn/start') {
      live.delete(sessionId)
      const bot = rt.botOf?.(rt.selfOf?.(sessionId))
      if (bot === undefined || !Number.isInteger(event.data?.turn)) return
      const entry = { turn: event.data.turn, loaded: [], calls: new Map(), offered: null }
      live.set(sessionId, entry)
      void offer(sessionId, entry, bot)
      return
    }
    const entry = live.get(sessionId)
    if (entry === undefined) return
    if (event.type === 'tool/call' && event.data?.name === 'skill') {
      const callId = event.data?.callId
      if (callId !== undefined && callId !== null) entry.calls.set(String(callId), skillNameIn(event.data.arguments))
    } else if (event.type === 'tool/result') {
      const name = entry.calls.get(String(event.data?.callId ?? event.data?.message?.toolCallId ?? ''))
      if (name !== undefined && name !== '' && !failedResult(event) && !entry.loaded.includes(name)) entry.loaded.push(name)
    } else if (event.type === 'turn/end') {
      live.delete(sessionId)
      // A turn that was stopped or failed before it finished leaves no line: nothing
      // it did counts as a use.
      if (event.data?.reason?.kind !== 'completed' || !writes()) return
      const botId = rt.selfOf?.(sessionId)
      if (botId === undefined) return
      const ticketId = ticketOf(sessionId, botId)
      // Only the delegator names the skills a work needs, and the host reads the name:
      // that is a rule, not a judge's or the user's verdict.
      const expectSkills = nameList(ticketId === null ? [] : find(ticketId)?.expectSkills)
      record({
        at: new Date(Number.isFinite(event.time) ? event.time : Date.now()).toISOString(),
        botId,
        sessionId,
        turn: entry.turn,
        offered: entry.offered,
        loaded: [...entry.loaded],
        outcome: 'unjudged',
        needed: expectSkills.length > 0 ? 'yes' : 'unknown',
        basis: expectSkills.length > 0 ? 'rule' : null,
        ticketId,
        expectSkills,
      })
    }
  }
  ctx.on?.('session/event', onEvent)
  ctx.effect?.(() => () => { stopped = true }, 'anbot: skill ledger')

  rt.skillLedgerOpen = open
  rt.skillLedgerNote = note
  rt.skillLedgerOutcome = setOutcome
  rt.skillLedgerView = view
  rt.skillLedgerRework = ticketId => judge(ticketId, 'fail')
  rt.skillLedgerTurns = turnsView
}
