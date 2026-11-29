import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { PingPayload } from '../shared/payload.ts'

export const RETENTION_DAYS = 180

// One row per id and day: a second ping the same day replaces the first, so a computer
// that restarts often still counts once a day. Nothing here names a machine: the id is
// random, and the receiver never stores an address.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS pings (
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  app TEXT NOT NULL,
  ds_bot TEXT NOT NULL,
  dsh TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  locale TEXT NOT NULL,
  update_phase TEXT NOT NULL,
  bots TEXT NOT NULL,
  groups TEXT NOT NULL,
  turns TEXT NOT NULL,
  counts TEXT NOT NULL,
  PRIMARY KEY (id, day)
);
CREATE INDEX IF NOT EXISTS pings_day ON pings (day);
`

const UPSERT = `
INSERT INTO pings (id, day, received_at, app, ds_bot, dsh, os, arch, locale, update_phase, bots, groups, turns, counts)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id, day) DO UPDATE SET
  received_at = excluded.received_at, app = excluded.app, ds_bot = excluded.ds_bot, dsh = excluded.dsh,
  os = excluded.os, arch = excluded.arch, locale = excluded.locale, update_phase = excluded.update_phase,
  bots = excluded.bots, groups = excluded.groups, turns = excluded.turns, counts = excluded.counts
`

interface Row {
  id: string
  day: string
  app: string
  ds_bot: string
  dsh: string
  os: string
  arch: string
  locale: string
  update_phase: string
  bots: string
  groups: string
  turns: string
  counts: string
}

export interface Summary {
  days: number
  since: string
  until: string
  pings: number
  activeIds: number
  app: Array<{ value: string; count: number }>
  dsBot: Array<{ value: string; count: number }>
  dsh: Array<{ value: string; count: number }>
  os: Array<{ value: string; count: number }>
  arch: Array<{ value: string; count: number }>
  locale: Array<{ value: string; count: number }>
  update: Array<{ value: string; count: number }>
  usage: { bots: Record<string, number>; groups: Record<string, number>; turns: Record<string, number> }
  errors: Array<{ code: string; count: number }>
}

const utcDay = (time: number): string => new Date(time).toISOString().slice(0, 10)

const tally = (values: string[]): Array<{ value: string; count: number }> => {
  const seen = new Map<string, number>()
  for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1)
  return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count }))
}

const bucketTally = (values: string[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const { value, count } of tally(values)) out[value] = count
  return out
}

export class TelemetryStore {
  private readonly db: DatabaseSync
  private readonly upsert

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true })
    this.db = new DatabaseSync(join(dataDir, 'telemetry.sqlite'))
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(SCHEMA)
    this.upsert = this.db.prepare(UPSERT)
  }

  record(payload: PingPayload, receivedAt = Date.now()): void {
    this.upsert.run(
      payload.id, payload.day, receivedAt,
      payload.app, payload.dsBot, payload.dsh, payload.os, payload.arch, payload.locale, payload.update,
      payload.usage.bots, payload.usage.groups, payload.usage.turns, JSON.stringify(payload.counts),
    )
  }

  /** Everything received in the last `days` UTC days, oldest first included. */
  summary(days = 30, now = Date.now()): Summary {
    const until = utcDay(now)
    const since = utcDay(now - (days - 1) * 86_400_000)
    const rows = this.db.prepare('SELECT * FROM pings WHERE day >= ? ORDER BY day').all(since) as unknown as Row[]
    const errors = new Map<string, number>()
    for (const row of rows) {
      let counts: Record<string, unknown> = {}
      try { counts = JSON.parse(row.counts) as Record<string, unknown> } catch { /* a row already checked at intake */ }
      for (const [code, count] of Object.entries(counts)) {
        if (typeof count !== 'number') continue
        errors.set(code, (errors.get(code) ?? 0) + count)
      }
    }
    return {
      days,
      since,
      until,
      pings: rows.length,
      activeIds: new Set(rows.map(row => row.id)).size,
      app: tally(rows.map(row => row.app)),
      dsBot: tally(rows.map(row => row.ds_bot)),
      dsh: tally(rows.map(row => row.dsh)),
      os: tally(rows.map(row => row.os)),
      arch: tally(rows.map(row => row.arch)),
      locale: tally(rows.map(row => row.locale)),
      update: tally(rows.map(row => row.update_phase)),
      usage: {
        bots: bucketTally(rows.map(row => row.bots)),
        groups: bucketTally(rows.map(row => row.groups)),
        turns: bucketTally(rows.map(row => row.turns)),
      },
      errors: [...errors].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code, count]) => ({ code, count })),
    }
  }

  /** Drops rows older than the retention window, and any future day a forged ping got
   *  in before it was refused; returns how many went. */
  prune(now = Date.now()): number {
    const cutoff = utcDay(now - RETENTION_DAYS * 86_400_000)
    const ahead = utcDay(now + 86_400_000)
    const result = this.db.prepare('DELETE FROM pings WHERE day < ? OR day > ?').run(cutoff, ahead)
    return Number(result.changes)
  }

  close(): void {
    this.db.close()
  }
}
