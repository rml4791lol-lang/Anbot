// The reads the page uses. Three layers, each bounded:
//
//   summary  the day in one object (the digest)
//   expand   one target's turns for the day, at level 1 or 2
//   raw      where the records are, for export or "open folder" — never their content
//
// A read follows anbot:insights: switched off, the page and the Bot-side reads are gone and
// an empty answer says so. The recorder does not follow it, so the history is still there
// when it comes back.
//
// A private Bot is visible to the user, whose Bot it is, and hidden from other Bots: the
// reader argument tells the two apart, and the judgement is privacy.js's own, not a second
// rule invented here.
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { INSIGHTS_FEATURE_ID } from './recorder.js'

export const EXPAND_LEVELS = Object.freeze({ 1: 20, 2: 50 })
export const RAW_DAYS_MAX = 30
const RAW_DAYS_DEFAULT = 7
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

// The fields a row may show. Everything the ledger holds is already a count or an id, and
// this list is what keeps a later field from being shown without being thought about.
const rowOf = (row) => ({
  at: row.at,
  bot: row.bot,
  sid: row.sid,
  ms: row.ms,
  out: row.out,
  code: row.code,
  model: row.model,
  tin: row.tin,
  tout: row.tout,
  ctx: row.ctx,
  tools: row.tools,
})

const sizeOf = (path) => {
  try {
    const info = statSync(path)
    return info.isFile() ? info.size : undefined
  } catch { return undefined }
}

const rankedCodes = (rows) => {
  const counts = new Map()
  for (const row of rows) {
    if (row.out !== 'failed' || typeof row.code !== 'string') continue
    counts.set(row.code, (counts.get(row.code) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5)
    .map(([code, n]) => ({ code, n }))
}

export function installInsightsRead(rt) {
  const enabled = () => rt.featureEnabled?.(INSIGHTS_FEATURE_ID) !== false
  // A Bot may not see a private Bot's rows. The user may: it is their own Bot.
  const keepFor = (reader) => (reader === 'bot'
    ? (botId) => rt.isPrivate?.(botId) !== true && rt.isProtectedBot?.(botId) !== true
    : () => true)

  const summary = async () => {
    if (!enabled()) return { enabled: false }
    return { enabled: true, digest: await rt.insightDigest() }
  }

  const expand = ({ target, id, level, limit, reader } = {}) => {
    const wanted = level === 2 ? 2 : 1
    const max = EXPAND_LEVELS[wanted]
    const take = Number.isInteger(limit) && limit > 0 ? Math.min(limit, max) : max
    if (!enabled()) return { enabled: false, target: target ?? null, rows: [] }
    if ((target !== 'bot' && target !== 'session') || typeof id !== 'string' || id === '') {
      return { enabled: true, target: target ?? null, rows: [], unsupported: true }
    }
    const keep = keepFor(reader)
    const matched = (rt.turnsToday?.() ?? [])
      .filter(row => typeof row.out === 'string')
      .filter(row => (target === 'bot' ? row.bot === id : row.sid === id))
      .filter(row => keep(row.bot))
    const rows = matched.slice(-take).reverse().map(rowOf)
    return {
      enabled: true,
      target,
      id,
      level: wanted,
      rows,
      truncated: matched.length > rows.length,
      ...(wanted === 2 ? { failedByCode: rankedCodes(matched) } : {}),
    }
  }

  const raw = ({ kind, from, limit } = {}) => {
    if (!enabled()) return { enabled: false, files: [] }
    if (kind !== 'turns' && kind !== 'digest' && kind !== 'diagnostics') {
      return { enabled: true, kind: kind ?? null, files: [], unsupported: true }
    }
    if (kind === 'diagnostics') {
      const path = join(rt.home, 'logs', 'diagnostics.jsonl')
      const files = [path, `${path}.1`].flatMap((at) => {
        const bytes = sizeOf(at)
        return bytes === undefined ? [] : [{ name: at.split('/').pop(), path: at, bytes }]
      })
      return { enabled: true, kind, files }
    }
    const days = Number.isInteger(limit) && limit > 0 ? Math.min(limit, RAW_DAYS_MAX) : RAW_DAYS_DEFAULT
    const all = kind === 'turns' ? (rt.turnFiles?.() ?? []) : (rt.digestFiles?.() ?? [])
    const fromDay = typeof from === 'string' && DAY_RE.test(from) ? from : undefined
    const between = fromDay === undefined ? all : all.filter(file => file.day >= fromDay)
    const kept = between.slice(-days)
    return {
      enabled: true,
      kind,
      ...(fromDay === undefined ? {} : { from: fromDay }),
      files: kept.map(({ day, name, path, bytes }) => ({ day, name, path, bytes })),
      truncated: between.length > kept.length,
    }
  }

  rt.insightsView = { summary, expand, raw }
}
