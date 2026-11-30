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

export const utcDay = (time: number): string => new Date(time).toISOString().slice(0, 10)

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

  /** Whether this id has ever reported; a known id may update past the day's id cap. */
  hasId(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM pings WHERE id = ? LIMIT 1').get(id) !== undefined
  }

  /** Whether this (id, day) row exists already; updating it costs nothing against the
   *  day's new-row cap. */
  hasRow(id: string, day: string): boolean {
    return this.db.prepare('SELECT 1 FROM pings WHERE id = ? AND day = ? LIMIT 1').get(id, day) !== undefined
  }

  record(payload: PingPayload, receivedAt = Date.now()): void {
    this.upsert.run(
      payload.id, payload.day, receivedAt,
      payload.app, payload.dsBot, payload.dsh, payload.os, payload.arch, payload.locale, payload.update,
      payload.usage.bots, payload.usage.groups, payload.usage.turns, JSON.stringify(payload.counts),
    )
  }

  /** Everything received in the last `days` UTC days. Every figure is aggregated by
   *  SQLite, so a busy month never arrives as rows to hold in memory. */
  summary(days = 30, now = Date.now()): Summary {
    const until = utcDay(now)
    const since = utcDay(now - (days - 1) * 86_400_000)
    const one = <T>(sql: string): T => this.db.prepare(sql).get(since) as unknown as T
    const tallyOf = (column: string) => this.db
      .prepare(`SELECT ${column} AS value, COUNT(*) AS count FROM pings WHERE day >= ? GROUP BY ${column} ORDER BY count DESC, value ASC`)
      .all(since) as unknown as Array<{ value: string; count: number }>
    const bucketOf = (column: string): Record<string, number> => {
      const out: Record<string, number> = {}
      for (const row of tallyOf(column)) out[row.value] = row.count
      return out
    }
    const totals = one<{ pings: number; active: number }>('SELECT COUNT(*) AS pings, COUNT(DISTINCT id) AS active FROM pings WHERE day >= ?')
    const errors = this.db
      .prepare(`SELECT je.key AS code, SUM(je.value) AS count FROM pings p, json_each(p.counts) je
                WHERE p.day >= ? AND json_valid(p.counts) GROUP BY je.key ORDER BY count DESC, code ASC`)
      .all(since) as unknown as Array<{ code: string; count: number }>
    return {
      days,
      since,
      until,
      pings: Number(totals.pings),
      activeIds: Number(totals.active),
      app: tallyOf('app'),
      dsBot: tallyOf('ds_bot'),
      dsh: tallyOf('dsh'),
      os: tallyOf('os'),
      arch: tallyOf('arch'),
      locale: tallyOf('locale'),
      update: tallyOf('update_phase'),
      usage: { bots: bucketOf('bots'), groups: bucketOf('groups'), turns: bucketOf('turns') },
      errors: errors.map(row => ({ code: row.code, count: Number(row.count) })),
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
