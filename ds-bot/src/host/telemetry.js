// Anonymous usage counts, sent at most once a day while the user has left them on
// (Settings → Privacy; on by default). The payload is a fixed whitelist: three version
// numbers, the platform, coarse counts and counts per error code from a closed set.
// Never chat text, Bot names, instructions, paths, host names or error messages. A send
// that fails is dropped: nothing here may throw into the start or retry in a storm.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { botVersion, dshVersion } from './diagnostics.js'

// The receiver in `telemetry/`, served by the Relay Server's host at this path.
export const TELEMETRY_URL = 'https://relay.an520.fun/v1/telemetry/ping'
// The first send waits for the start to settle; the day's count is read then.
export const START_DELAY_MS = 10 * 60_000
export const TICK_MS = 5 * 60_000
export const SEND_TIMEOUT_MS = 5_000
// A failed send waits this long before another try, so an offline computer costs one
// request every few hours rather than one every tick.
export const RETRY_AFTER_MS = 3 * 60 * 60_000
// The day's turn count is written at most this often; a crash loses at most a minute.
const TURN_WRITE_MS = 60_000

export const BUCKETS = Object.freeze(['0', '1-5', '6-20', '20+'])
export const UPDATE_PHASES = Object.freeze(['idle', 'installing', 'installed', 'updated', 'failed'])
export const TELEMETRY_KEYS = Object.freeze(['app', 'arch', 'counts', 'day', 'dsh', 'dsBot', 'id', 'locale', 'os', 'update', 'usage'])
export const USAGE_KEYS = Object.freeze(['bots', 'groups', 'turns'])

// The only words that may leave this computer besides version numbers and platform
// names: failure codes DS Bot, DSH and the model layer already define. Any other code
// (a file system error, a provider's own code) is left out, and message text never goes.
export const ERROR_CODES = Object.freeze([
  'ABORTED', 'ACCOUNT_QUOTA', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_SIGNED_OUT', 'ACCOUNT_TOKEN_INVALID',
  'AUTH', 'CONTENT_POLICY', 'CONTENT_REFUSED', 'CONTEXT_WINDOW_EXCEEDED', 'EMPTY_RESPONSE',
  'HOSTED_ENGINE_ROUTE', 'IMAGE_OFFLOAD_REQUIRED', 'INVALID_CREDENTIAL', 'INVALID_REQUEST',
  'LOCAL_AGENT_BUSY', 'LOCAL_AGENT_ERROR', 'LOCAL_AGENT_EXIT', 'LOCAL_AGENT_MISSING', 'LOCAL_AGENT_QUOTA',
  'LOCAL_AGENT_SIGNIN', 'MALFORMED_RESPONSE', 'MAX_TOKENS', 'MISSING_CREDENTIAL',
  'MODEL_SWITCH_COMPACTION_FAILED', 'NO_ADAPTER', 'PI_AI_ERROR', 'QUOTA', 'RATE_LIMIT',
  'SERVER', 'SESSION', 'SESSION_QUERY_CORRUPT_SESSION', 'SESSION_QUERY_SESSION_NOT_FOUND', 'SESSION_RESET',
  'TASK', 'TIMEOUT', 'TRANSPORT', 'UNKNOWN',
  // DS-Bot's and DSH's own wrapper codes, as the diagnostics record them.
  'bot/internal', 'gateway/internal',
])
const ALLOWED = new Set(ERROR_CODES)

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const LANGUAGE = /^[a-z]{2,3}/

const versionOf = (value, fallback) => (typeof value === 'string' && VERSION.test(value) ? value : fallback)

export const utcDay = (time = Date.now()) => new Date(time).toISOString().slice(0, 10)

export const bucketOf = (count) => (count <= 0 ? '0' : count <= 5 ? '1-5' : count <= 20 ? '6-20' : '20+')

// Only the language part of the machine's locale: `zh-CN` becomes `zh`.
export function machineLocale() {
  const tag = Intl.DateTimeFormat().resolvedOptions().locale || process.env.LC_ALL || process.env.LANG || ''
  return LANGUAGE.exec(String(tag).toLowerCase())?.[0] ?? 'unknown'
}

const endpoint = () => {
  const override = process.env.ANBOT_TELEMETRY_URL?.trim()
  return override && /^https?:\/\//i.test(override) ? override : TELEMETRY_URL
}

export function install(rt) {
  const { ctx, home } = rt
  const file = join(home, 'telemetry.json')
  const startedAt = Date.now()
  // `{ id?, day, turns, sentDay? }`, kept in the Bot home so a restart neither sends
  // again that day nor loses the day's turns.
  let state = null
  let loading = null
  let writing = Promise.resolve()
  let lastTurnWrite = 0
  let failedAt = 0
  let sending = null
  let stopped = false

  // ANBOT_TELEMETRY=0 (tests and bench) and the `telemetry: false` config force it off
  // and hidden; the user's switch is prefs.telemetry === false.
  const forcedOff = () => rt.config?.telemetry === false || process.env.ANBOT_TELEMETRY === '0'
  const enabled = () => !forcedOff() && rt.state?.prefs?.telemetry !== false

  ctx.effect(() => () => {
    stopped = true
    return writing
  }, 'ds-bot: usage counts')

  const load = () => (loading ??= readFile(file, 'utf8').then((text) => {
    let saved = null
    try { saved = JSON.parse(text) } catch { /* an unreadable file starts over */ }
    const day = utcDay()
    state = {
      ...(typeof saved?.id === 'string' && UUID.test(saved.id) ? { id: saved.id } : {}),
      day,
      turns: saved?.day === day && Number.isSafeInteger(saved.turns) && saved.turns > 0 ? saved.turns : 0,
      ...(typeof saved?.sentDay === 'string' ? { sentDay: saved.sentDay } : {}),
    }
  }, () => { state = { day: utcDay(), turns: 0 } }))

  const persist = () => {
    if (stopped || state === null) return writing
    const snapshot = JSON.stringify(state)
    writing = writing.then(async () => {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, snapshot, 'utf8')
    }).catch(() => {})
    return writing
  }

  const rollDay = () => {
    const day = utcDay()
    if (state.day !== day) Object.assign(state, { day, turns: 0 })
  }

  ctx.on('session/event', (session, event) => {
    const id = session?.id
    if (event?.type !== 'turn/start' || id === undefined || rt.isBotSession?.(id) !== true) return
    void load().then(() => {
      if (stopped || !enabled()) return
      rollDay()
      state.turns += 1
      if (Date.now() - lastTurnWrite >= TURN_WRITE_MS) {
        lastTurnWrite = Date.now()
        return persist()
      }
    }).catch(() => {})
  })

  async function payload() {
    await load()
    rollDay()
    if (state.id === undefined) {
      state.id = randomUUID()
      await persist()
    }
    const counts = {}
    const since = Date.parse(`${utcDay()}T00:00:00.000Z`)
    const entries = await Promise.resolve().then(() => rt.diagnostics?.entries?.()).catch(() => [])
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!(entry?.time >= since) || !ALLOWED.has(entry.code)) continue
      counts[entry.code] = (counts[entry.code] ?? 0) + 1
    }
    const phase = rt.updateView?.()?.phase
    return {
      id: state.id,
      app: versionOf(process.env.DS_BOT_APP_VERSION, 'none'),
      dsBot: versionOf(botVersion(), 'unknown'),
      dsh: versionOf(dshVersion(), 'unknown'),
      os: process.platform,
      arch: process.arch,
      locale: machineLocale(),
      day: utcDay(),
      counts,
      usage: {
        bots: bucketOf(Object.keys(rt.state?.bots ?? {}).length),
        groups: bucketOf(Object.keys(rt.state?.rooms ?? {}).length),
        turns: bucketOf(state.turns),
      },
      update: UPDATE_PHASES.includes(phase) ? phase : 'none',
    }
  }

  async function run() {
    if (!enabled()) return { sent: false, reason: 'disabled' }
    await load()
    rollDay()
    const day = utcDay()
    if (state.sentDay === day) return { sent: false, reason: 'sent' }
    const body = await payload()
    try {
      const response = await fetch(endpoint(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`usage counts answered ${response.status}`)
    } catch {
      failedAt = Date.now()
      return { sent: false, reason: 'failed' }
    }
    state.sentDay = day
    await persist()
    return { sent: true, body }
  }

  // One send at a time; a tick that lands during a send waits for that one.
  const send = () => (sending ??= run().finally(() => { sending = null }))

  const tick = () => {
    if (!enabled() || stopped) return
    if (Date.now() - startedAt < START_DELAY_MS) return
    if (failedAt !== 0 && Date.now() - failedAt < RETRY_AFTER_MS) return
    void send().catch(() => {})
  }

  ctx.effect(() => {
    const timer = setInterval(tick, TICK_MS)
    // A pending send never keeps the process alive.
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'ds-bot: usage counts timer')

  // Turning the switch off drops the id with everything else, so turning it back on
  // starts from a new one and nothing kept before can be joined to it.
  async function prefsChanged() {
    await load()
    if (enabled()) return
    state = { day: utcDay(), turns: 0 }
    await persist()
  }

  const view = () => ({ enabled: enabled(), available: !forcedOff() })

  rt.telemetry = { send, payload, view, prefsChanged, endpoint }
}
