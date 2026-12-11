// The one payload the receiver accepts. This is the whitelist: a body with any other
// key, an unknown error code, a precise count or a longer string is refused whole. It
// mirrors `ds-bot/src/features/telemetry/host/telemetry.js`; the two are checked against each other by the
// tests on both sides.
export const TELEMETRY_KEYS = ['app', 'arch', 'counts', 'day', 'dsh', 'dsBot', 'id', 'locale', 'os', 'update', 'usage'] as const
export const USAGE_KEYS = ['bots', 'groups', 'turns'] as const
export const BUCKETS = ['0', '1-5', '6-20', '20+'] as const
export const UPDATE_PHASES = ['idle', 'installing', 'installed', 'updated', 'failed', 'none'] as const

export const ERROR_CODES = [
  'ABORTED', 'ACCOUNT_QUOTA', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_SIGNED_OUT', 'ACCOUNT_TOKEN_INVALID',
  'AUTH', 'CONTENT_POLICY', 'CONTENT_REFUSED', 'CONTEXT_WINDOW_EXCEEDED', 'EMPTY_RESPONSE',
  'HOSTED_ENGINE_ROUTE', 'IMAGE_OFFLOAD_REQUIRED', 'INVALID_CREDENTIAL', 'INVALID_REQUEST',
  'LOCAL_AGENT_BUSY', 'LOCAL_AGENT_ERROR', 'LOCAL_AGENT_EXIT', 'LOCAL_AGENT_MISSING', 'LOCAL_AGENT_QUOTA',
  'LOCAL_AGENT_SIGNIN', 'MALFORMED_RESPONSE', 'MAX_TOKENS', 'MISSING_CREDENTIAL',
  'MODEL_SWITCH_COMPACTION_FAILED', 'NO_ADAPTER', 'PI_AI_ERROR', 'QUOTA', 'RATE_LIMIT',
  'SERVER', 'SESSION', 'SESSION_QUERY_CORRUPT_SESSION', 'SESSION_QUERY_SESSION_NOT_FOUND', 'SESSION_RESET',
  'TASK', 'TIMEOUT', 'TRANSPORT', 'UNKNOWN',
  'bot/internal', 'gateway/internal',
] as const

export const PAYLOAD_MAX_BYTES = 4 * 1024
export const MAX_COUNT = 1_000_000

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
// A day is accepted one day either side of UTC today, never further: a clock a little
// off still counts, but a forged far date could never be swept by the retention rule.
const DAY_SLACK_MS = 86_400_000
const LOCALE = /^[a-z]{2,3}$/
// process.platform names: darwin, linux, win32 (a digit), freebsd, android, sunos.
const OS = /^[a-z0-9_]{3,16}$/
const ARCH = /^[a-z0-9_]{2,16}$/

const CODES = new Set<string>(ERROR_CODES)
const BUCKET_SET = new Set<string>(BUCKETS)
const PHASES = new Set<string>(UPDATE_PHASES)

export interface Usage {
  bots: string
  groups: string
  turns: string
}

export interface PingPayload {
  id: string
  app: string
  dsBot: string
  dsh: string
  os: string
  arch: string
  locale: string
  day: string
  counts: Record<string, number>
  usage: Usage
  update: string
}

export class InvalidPayload extends Error {
  readonly field: string
  constructor(field: string) {
    super(`invalid field: ${field}`)
    this.name = 'InvalidPayload'
    this.field = field
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const sameKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value)
  return own.length === keys.length && own.every(key => keys.includes(key))
}

const version = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !VERSION.test(value)) throw new InvalidPayload(field)
  return value
}

/**
 * Reads one ping body, throwing `InvalidPayload` for anything outside the whitelist.
 * The returned object holds exactly the accepted fields, so nothing extra can be kept.
 */
export function parsePing(input: unknown): PingPayload {
  if (!isObject(input) || !sameKeys(input, TELEMETRY_KEYS)) throw new InvalidPayload('body')
  const id = input.id
  if (typeof id !== 'string' || !UUID.test(id)) throw new InvalidPayload('id')
  const day = input.day
  if (typeof day !== 'string' || !DAY.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00.000Z`))) throw new InvalidPayload('day')
  if (new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) !== day) throw new InvalidPayload('day')
  const at = Date.parse(`${day}T00:00:00.000Z`)
  const todayUtc = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)
  if (at < todayUtc - DAY_SLACK_MS || at > todayUtc + DAY_SLACK_MS) throw new InvalidPayload('day')
  const os = input.os
  if (typeof os !== 'string' || !OS.test(os)) throw new InvalidPayload('os')
  const arch = input.arch
  if (typeof arch !== 'string' || !ARCH.test(arch)) throw new InvalidPayload('arch')
  const locale = input.locale
  if (typeof locale !== 'string' || !LOCALE.test(locale)) throw new InvalidPayload('locale')
  const update = input.update
  if (typeof update !== 'string' || !PHASES.has(update)) throw new InvalidPayload('update')
  const countsIn = input.counts
  if (!isObject(countsIn) || Object.keys(countsIn).length > ERROR_CODES.length) throw new InvalidPayload('counts')
  const counts: Record<string, number> = {}
  for (const [code, count] of Object.entries(countsIn)) {
    if (!CODES.has(code)) throw new InvalidPayload('counts')
    if (!Number.isSafeInteger(count) || (count as number) < 1 || (count as number) > MAX_COUNT) throw new InvalidPayload('counts')
    counts[code] = count as number
  }
  const usageIn = input.usage
  if (!isObject(usageIn) || !sameKeys(usageIn, USAGE_KEYS)) throw new InvalidPayload('usage')
  const usage: Usage = { bots: '', groups: '', turns: '' }
  for (const key of USAGE_KEYS) {
    const value = usageIn[key]
    if (typeof value !== 'string' || !BUCKET_SET.has(value)) throw new InvalidPayload('usage')
    usage[key] = value
  }
  return {
    id,
    app: version(input.app, 'app'),
    dsBot: version(input.dsBot, 'dsBot'),
    dsh: version(input.dsh, 'dsh'),
    os,
    arch,
    locale,
    day,
    counts,
    usage,
    update,
  }
}
