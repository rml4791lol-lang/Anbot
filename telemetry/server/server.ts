import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { InvalidPayload, PAYLOAD_MAX_BYTES, parsePing } from '../shared/payload.ts'
import { RETENTION_DAYS, TelemetryStore, utcDay as utcDayOf } from './store.ts'

// Caddy's `handle_path /anbot-tel/*` strips that prefix before the request arrives.
export const PING_PATH = '/v1/ping'
export const SUMMARY_PATH = '/v1/summary'
// The Relay Server and Caddy sit in front; this deliberately reads no address at all,
// not `CF-Connecting-IP`, `X-Forwarded-For` or the socket's peer.
const PRUNE_EVERY_MS = 6 * 60 * 60_000
// A public endpoint with no account behind it: a process-wide token bucket stops a
// flood without ever looking at who sent it, and a day's cap on distinct ids keeps a
// flood of random ones from growing the database.
export const DEFAULT_RATE_PER_MINUTE = 600
export const DEFAULT_NEW_IDS_PER_DAY = 50_000
// An id may also write yesterday's and tomorrow's row; without a cap on those, every
// known id could add a row a day forever. One new (id, day) pair counts; an update does not.
export const DEFAULT_NEW_ROWS_PER_DAY = 50_000

export interface TelemetryServerOptions {
  port?: number
  host?: string
  dataDir?: string
  /** The summary's `Authorization: Bearer` token. Without one, summary is closed. */
  adminToken?: string
  /** How many days the summary aggregates; 30 by default, and at most the retention. */
  summaryDays?: number
  /** Requests the whole process accepts a minute, burst included. */
  ratePerMinute?: number
  /** Distinct pinging ids a UTC day takes; a known id may still update past it. */
  newIdsPerDay?: number
  /** New (id, day) rows a UTC day takes; an existing row may still update past it. */
  newRowsPerDay?: number
  /** The clock, so a test can advance a minute or a day. */
  now?: () => number
}

/** A bucket that holds `capacity` requests, refilled at `capacity` a minute. */
class TokenBucket {
  private tokens: number
  private last: number
  private readonly capacity: number
  readonly now: () => number

  constructor(capacity: number, now: () => number) {
    this.capacity = capacity
    this.tokens = capacity
    this.last = now()
    this.now = now
  }

  take(): boolean {
    const at = this.now()
    const elapsed = Math.max(0, at - this.last)
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed * this.capacity) / 60_000)
    this.last = at
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}

/** Counts distinct ids seen for one UTC day, and says whether one more still fits. */
class DailyIds {
  private day: string
  private count: number
  private readonly cap: number

  constructor(cap: number, day: string) {
    this.cap = cap
    this.day = day
    this.count = 0
  }

  /** True when the day has room for another id; a new day starts empty. */
  admit(day: string): boolean {
    if (day !== this.day) {
      this.day = day
      this.count = 0
    }
    if (this.count >= this.cap) return false
    this.count += 1
    return true
  }
}

export interface TelemetryServer {
  url: string
  store: TelemetryStore
  /** Runs the retention sweep now, as the timer does every few hours. */
  prune(): number
  close(): Promise<void>
}

class Refused extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) })
  res.end(text)
}

const tokenMatches = (header: string | undefined, expected: string): boolean => {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? '')
  if (!match) return false
  const given = Buffer.from(match[1])
  const wanted = Buffer.from(expected)
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}

/** Reads at most `limit` bytes; a longer body is refused rather than buffered whole. */
function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Refused(413, 'body too large'))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function startTelemetryServer(options: TelemetryServerOptions = {}): Promise<TelemetryServer> {
  const store = new TelemetryStore(options.dataDir ?? './data')
  const adminToken = options.adminToken?.trim() || undefined
  const summaryDays = Math.min(Math.max(options.summaryDays ?? 30, 1), RETENTION_DAYS)
  const now = options.now ?? Date.now
  const bucket = new TokenBucket(Math.max(1, options.ratePerMinute ?? DEFAULT_RATE_PER_MINUTE), now)
  const ids = new DailyIds(Math.max(1, options.newIdsPerDay ?? DEFAULT_NEW_IDS_PER_DAY), utcDayOf(now()))
  const rows = new DailyIds(Math.max(1, options.newRowsPerDay ?? DEFAULT_NEW_ROWS_PER_DAY), utcDayOf(now()))

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let path: string
    try {
      path = new URL(req.url ?? '/', 'http://telemetry').pathname
    } catch {
      // A target Node could not parse is the sender's mistake, not this server's fault.
      throw new Refused(400, 'bad request target')
    }
    if (req.method === 'GET' && path === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('ok\n')
      return
    }
    if (req.method === 'POST' && path === PING_PATH) {
      // The budget is spent before anything is read, so a flood costs no body parse.
      if (!bucket.take()) throw new Refused(429, 'too many requests')
      const type = String(req.headers['content-type'] ?? '')
      if (!type.toLowerCase().startsWith('application/json')) throw new Refused(415, 'application/json only')
      const text = await readBody(req, PAYLOAD_MAX_BYTES)
      let body: unknown
      try { body = JSON.parse(text) } catch { throw new Refused(400, 'not JSON') }
      let ping
      try {
        ping = parsePing(body)
      } catch (error) {
        if (error instanceof InvalidPayload) throw new Refused(400, error.message)
        throw error
      }
      // Both caps follow the server's own day, never the day in the body. A known id
      // updates for free; an existing (id, day) row is updated without counting again.
      const today = utcDayOf(now())
      if (!store.hasId(ping.id) && !ids.admit(today)) throw new Refused(429, 'too many new ids today')
      if (!store.hasRow(ping.id, ping.day) && !rows.admit(today)) throw new Refused(429, 'too many new rows today')
      store.record(ping)
      // Nothing back: a sender learns only that the count arrived.
      res.writeHead(204).end()
      return
    }
    if (req.method === 'GET' && path === SUMMARY_PATH) {
      // A server started without a token has no administrator, so nobody reads totals.
      if (adminToken === undefined) throw new Refused(503, 'summary is not configured')
      if (!tokenMatches(req.headers.authorization, adminToken)) throw new Refused(401, 'unauthorized')
      json(res, 200, store.summary(summaryDays))
      return
    }
    throw new Refused(404, 'not found')
  }

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      const status = error instanceof Refused ? error.status : 500
      if (status === 500) console.error('telemetry: request failed:', error instanceof Error ? error.message : error)
      if (res.headersSent) { res.end(); return }
      json(res, status, { error: status === 500 ? 'internal error' : (error as Error).message })
    })
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 15_000

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const { address, port } = server.address() as AddressInfo
  const shown = address.includes(':') ? `[${address}]` : address

  const prune = (): number => {
    try { return store.prune() } catch (error) {
      console.error('telemetry: retention sweep failed:', error instanceof Error ? error.message : error)
      return 0
    }
  }
  prune()
  const timer = setInterval(prune, PRUNE_EVERY_MS)
  timer.unref()

  return {
    url: `http://${shown}:${port}`,
    store,
    prune,
    async close() {
      clearInterval(timer)
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      store.close()
    },
  }
}
