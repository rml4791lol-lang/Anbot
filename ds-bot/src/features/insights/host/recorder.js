// The turn ledger: one line for each turn a Bot Session finished, and one for each time the
// user said the answer missed.
//
//   <home>/insights/turns-<YYYY-MM-DD>.jsonl
//
// A turn line says how the turn went: how long it took, whether it failed and with which
// code, which route it used, the tokens it spent and the context it ended with. A correction
// line says only that a user message read as an explicit correction, as a retry after a bad
// turn, or as giving up on one — never what was said.
//
// Both carry categories, counts and lengths only — never message text, a prompt, a tool
// argument or a file path — because a model reads this ledger. Both are written from events
// the host already saw, so they cost no model call.
//
// Nothing here decides anything. The digest is a read model over this ledger, and when the
// two disagree the ledger wins. A line that cannot be written is warned and the turn goes
// on, the discipline the star-fold ledger already keeps.
//
// The recorder does not follow anbot:insights: a switch that erased the record of what went
// wrong would be a trap, so only the page and the Bot-side reads follow it.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { cleanText } from '../../feedback/host.js'
import { taskDay } from '../../tasks/host.js'

export const INSIGHTS_FEATURE_ID = 'anbot:insights'
export const INSIGHTS_DIR = 'insights'
export const TURN_FILE_RE = /^turns-(\d{4}-\d{2}-\d{2})\.jsonl$/
export const TURN_KEEP_DAYS = 30
// A day that writes past this stops writing and says so once: a ledger may not grow
// without a bound, even inside one day.
export const TURN_DAY_MAX_BYTES = 8 * 1024 * 1024
// The rows one read may take from one day file.
export const TURN_ROWS_MAX = 5000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_MS = 24 * 60 * 60 * 1000

// The three correction signals. 'explicit' is a phrase the user wrote, 'resend' a message
// that came soon after a bad turn, 'abandon' one that never came.
export const CORRECTIONS = Object.freeze(['explicit', 'resend', 'abandon'])

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined)
// Identity, never content: a record carries ids and codes, so a value that is not a plain
// short label is dropped instead of cleaned and kept. What does pass goes through the same
// cleaning the diagnostics do, so a future field cannot quietly carry a key or a path.
const label = (value, max, sanitize) => {
  if (typeof value !== 'string') return undefined
  const clean = sanitize === undefined ? value : sanitize(value)
  if (typeof clean !== 'string') return undefined
  // Control characters have no place in an id or a code, and a record is line-delimited.
  const plain = [...clean].filter((character) => {
    const code = character.codePointAt(0)
    return code >= 0x20 && code !== 0x7f
  }).join('').trim()
  return plain === '' ? undefined : plain.slice(0, max)
}

/** One row for one finished turn. Unknown values are left out rather than guessed. */
export function turnRecordOf(input = {}, { timeZone, sanitize } = {}) {
  const at = Number.isFinite(input.at) ? input.at : Date.now()
  const since = Number.isFinite(input.since) ? input.since : undefined
  const record = {
    at,
    day: taskDay(at, timeZone),
    bot: label(input.botId, 80, sanitize),
    sid: label(input.sessionId, 80, sanitize),
    ms: since === undefined || at < since ? undefined : Math.min(at - since, MAX_MS),
    out: input.outcome === 'failed' ? 'failed' : input.outcome === 'cancelled' ? 'cancelled' : 'ok',
    code: label(input.code, 40, sanitize),
    model: label(input.model, 80, sanitize),
    tin: count(input.tokensIn),
    tout: count(input.tokensOut),
    ctx: count(input.contextTokens),
    tools: count(input.tools),
  }
  for (const key of Object.keys(record)) if (record[key] === undefined) delete record[key]
  return record
}

/** One row for one correction signal: what kind, whose turn, and nothing said. */
export function correctionRecordOf(input = {}, { timeZone, sanitize } = {}) {
  const at = Number.isFinite(input.at) ? input.at : Date.now()
  const corr = CORRECTIONS.includes(input.kind) ? input.kind : undefined
  if (corr === undefined) return undefined
  const record = {
    at,
    day: taskDay(at, timeZone),
    bot: label(input.botId, 80, sanitize),
    sid: label(input.sessionId, 80, sanitize),
    corr,
  }
  for (const key of Object.keys(record)) if (record[key] === undefined) delete record[key]
  return record
}

/** The day files this ledger holds, oldest first, as day names. */
export function turnDayNames(rt) {
  try {
    return readdirSync(join(rt.home, INSIGHTS_DIR))
      .flatMap((name) => {
        const match = TURN_FILE_RE.exec(name)
        return match === null ? [] : [match[1]]
      })
      .sort()
  } catch (error) {
    if (error?.code !== 'ENOENT') rt.warn?.('anbot: the turn ledger folder could not be read: %s', error?.message ?? error)
    return []
  }
}

/** Every row of one day, oldest first. A line that cannot be read is skipped. */
export function readTurnDay(rt, day) {
  if (!DAY_RE.test(String(day ?? ''))) return []
  let text
  try {
    text = readFileSync(join(rt.home, INSIGHTS_DIR, `turns-${day}.jsonl`), 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') rt.warn?.('anbot: the turn ledger for %s could not be read: %s', day, error?.message ?? error)
    return []
  }
  const rows = []
  for (const line of text.split('\n')) {
    if (line === '') continue
    try {
      const row = JSON.parse(line)
      if (!Number.isFinite(row?.at)) continue
      if (typeof row?.out !== 'string' && typeof row?.corr !== 'string') continue
      rows.push(row)
    } catch { /* one bad line must not hide the others */ }
  }
  return rows.slice(-TURN_ROWS_MAX)
}

/** The day files with their sizes, for the export and open-folder reads. */
export function turnFiles(rt) {
  const dir = join(rt.home, INSIGHTS_DIR)
  return turnDayNames(rt).flatMap((day) => {
    const name = `turns-${day}.jsonl`
    try {
      return [{ day, name, path: join(dir, name), bytes: statSync(join(dir, name)).size }]
    } catch { return [] }
  })
}

export function installTurnRecorder(rt) {
  const dir = join(rt.home, INSIGHTS_DIR)
  const timeZone = () => rt.config?.timeZone
  const fileOf = (day) => join(dir, `turns-${day}.jsonl`)
  const sanitize = (value) => cleanText(value, { redact: rt.redactSecrets })
  let ready = false
  let day
  let bytes = 0
  let stoppedDay
  let trimmedDay
  // The last turn each Session recorded, for the correction signals self-repair reads.
  const last = new Map()

  const trim = () => {
    const days = turnDayNames(rt)
    for (const gone of days.slice(0, Math.max(0, days.length - TURN_KEEP_DAYS))) {
      try { rmSync(join(dir, `turns-${gone}.jsonl`)) } catch (error) {
        rt.warn?.('anbot: the turn ledger file for %s was not removed: %s', gone, error?.message ?? error)
      }
    }
  }
  const open = (next) => {
    if (!ready) {
      try { mkdirSync(dir, { recursive: true }) } catch (error) {
        rt.warn?.('anbot: the turn ledger folder could not be made: %s', error?.message ?? error)
      }
      ready = true
    }
    day = next
    try { bytes = statSync(fileOf(next)).size } catch { bytes = 0 }
  }
  const append = (record) => {
    if (record === undefined) return
    if (record.day !== day) open(record.day)
    if (stoppedDay === record.day) return
    if (bytes >= TURN_DAY_MAX_BYTES) {
      stoppedDay = record.day
      rt.warn?.('anbot: the turn ledger for %s passed its size bound; no more rows are recorded today', record.day)
      return
    }
    const line = `${JSON.stringify(record)}\n`
    try {
      appendFileSync(fileOf(record.day), line, 'utf8')
      bytes += Buffer.byteLength(line)
    } catch (error) {
      rt.warn?.('anbot: a turn ledger row was not written: %s', error?.message ?? error)
      return
    }
    // After the write, so the file just made counts toward the bound it is trimmed to.
    if (trimmedDay !== record.day) {
      trimmedDay = record.day
      trim()
    }
  }

  // The host calls this from the turn it already watched; a host without it keeps working.
  // A record that cannot be built or written is a warning and nothing more: this is the
  // record of the work, never a step in it.
  rt.noteTurnRecord = (input = {}) => {
    try {
      const record = turnRecordOf(input, { timeZone: timeZone(), sanitize })
      if (record.sid !== undefined) last.set(record.sid, { at: record.at, out: record.out })
      append(record)
    } catch (error) {
      rt.warn?.('anbot: a turn record was not built: %s', error?.message ?? error)
    }
  }
  // What self-repair saw a user message mean. No text is passed in, and none is kept.
  rt.noteCorrection = (input = {}) => {
    try {
      append(correctionRecordOf(input, { timeZone: timeZone(), sanitize }))
    } catch (error) {
      rt.warn?.('anbot: a correction record was not built: %s', error?.message ?? error)
    }
  }
  rt.lastTurnOf = sessionId => (typeof sessionId === 'string' ? last.get(sessionId) : undefined)
  rt.turnsOnDay = dayName => readTurnDay(rt, dayName)
  rt.turnsToday = (now = Date.now()) => readTurnDay(rt, taskDay(now, timeZone()))
  rt.turnDayNames = () => turnDayNames(rt)
  rt.turnFiles = () => turnFiles(rt)
}
