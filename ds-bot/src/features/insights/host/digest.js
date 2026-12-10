// The daily digest: what today looks like, in one small object.
//
//   <home>/insights/digest-<YYYY-MM-DD>.json
//
// It is a read model, not a source. Every call rebuilds it from the turn ledger, and the
// diagnostics ring only adds counts, so a digest that disagrees with the ledger is replaced
// rather than trusted: the ledger wins. The file is a cache the page may read without a
// scan, and nothing else reads it.
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskDay } from '../../tasks/host.js'
import { INSIGHTS_DIR, readTurnDay } from './recorder.js'

export const DIGEST_FILE_RE = /^digest-(\d{4}-\d{2}-\d{2})\.json$/
export const DIGEST_KEEP_DAYS = 30
const TOP_CODES = 5

// Quota is not collected anywhere locally, and a zero would read like "plenty left", so the
// digest says what is true: the host does not know.
export const QUOTA = Object.freeze({ known: false })

const ranked = (counts) => [...counts.entries()]
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  .slice(0, TOP_CODES)
  .map(([code, n]) => ({ code, n }))
const peak = (rows, key) => rows
  .filter(row => Number.isFinite(row[key]))
  .reduce((best, row) => (best === undefined || row[key] > best[key] ? row : best), undefined)

/** The day's numbers. Pure: the same rows always give the same digest. */
export function digestOf(rows, { day, now = Date.now(), diagnostics = [], timeZone } = {}) {
  // Two kinds of row share the file: a turn (it has an outcome) and a correction (it has a
  // kind). Neither count may see the other's rows.
  const turns = rows.filter(row => typeof row.out === 'string')
  const fixes = rows.filter(row => typeof row.corr === 'string')
  const failed = turns.filter(row => row.out === 'failed').length
  const cancelled = turns.filter(row => row.out === 'cancelled').length
  const codes = new Map()
  for (const row of turns) {
    if (row.out !== 'failed' || typeof row.code !== 'string') continue
    codes.set(row.code, (codes.get(row.code) ?? 0) + 1)
  }
  const today = (Array.isArray(diagnostics) ? diagnostics : []).filter(entry => Number.isFinite(entry?.time)
    && taskDay(entry.time, timeZone) === day)
  const slow = peak(turns, 'ms')
  const full = peak(turns, 'ctx')
  return {
    day,
    at: now,
    turns: turns.length,
    ok: turns.length - failed - cancelled,
    failed,
    cancelled,
    stuck: turns.filter(row => row.code === 'STUCK_TURN').length,
    corrections: {
      explicit: fixes.filter(row => row.corr === 'explicit').length,
      resend: fixes.filter(row => row.corr === 'resend').length,
      abandon: fixes.filter(row => row.corr === 'abandon').length,
    },
    slowest: slow === undefined ? null : { bot: slow.bot ?? null, sid: slow.sid ?? null, ms: slow.ms, out: slow.out },
    contextTop: full === undefined ? null : { bot: full.bot ?? null, sid: full.sid ?? null, ctx: full.ctx, out: full.out },
    failedByCode: ranked(codes),
    diagnostics: {
      warn: today.filter(entry => entry?.level === 'warn').length,
      error: today.filter(entry => entry?.level === 'error').length,
      total: today.length,
    },
    quota: QUOTA,
  }
}

/** The digest files with their sizes, for the export and open-folder reads. */
export function digestFiles(rt) {
  const dir = join(rt.home, INSIGHTS_DIR)
  let names
  try { names = readdirSync(dir) } catch { return [] }
  return names.flatMap((name) => {
    const match = DIGEST_FILE_RE.exec(name)
    if (match === null) return []
    try { return [{ day: match[1], name, path: join(dir, name), bytes: statSync(join(dir, name)).size }] } catch { return [] }
  }).sort((a, b) => a.day.localeCompare(b.day))
}

export function installDigest(rt) {
  const dir = join(rt.home, INSIGHTS_DIR)
  const timeZone = () => rt.config?.timeZone
  const fileOf = (day) => join(dir, `digest-${day}.json`)

  const trim = () => {
    const days = digestFiles(rt).map(file => file.day)
    for (const gone of days.slice(0, Math.max(0, days.length - DIGEST_KEEP_DAYS))) {
      try { rmSync(join(dir, `digest-${gone}.json`)) } catch (error) {
        rt.warn?.('anbot: the digest for %s was not removed: %s', gone, error?.message ?? error)
      }
    }
  }
  const write = (value) => {
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(fileOf(value.day), `${JSON.stringify(value)}\n`, 'utf8')
    } catch (error) {
      rt.warn?.('anbot: the digest for %s was not written: %s', value.day, error?.message ?? error)
    }
  }

  // Rebuilt on every call so it can never drift from the ledger it describes.
  rt.insightDigest = async (now = Date.now()) => {
    const day = taskDay(now, timeZone())
    const rows = readTurnDay(rt, day)
    const entries = typeof rt.diagnostics?.entries === 'function'
      ? await rt.diagnostics.entries().catch(() => [])
      : []
    const value = digestOf(rows, { day, now, diagnostics: entries, timeZone: timeZone() })
    write(value)
    trim()
    return value
  }
  rt.digestFiles = () => digestFiles(rt)
}
