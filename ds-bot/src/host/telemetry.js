// Anonymous usage counts, sent at most once a day while the user has left them on
// (Settings → About Anbot; on by default). The payload is a fixed whitelist: three version
// numbers, the platform, coarse counts and counts per error code from a closed set.
// Never chat text, Bot names, instructions, paths, host names or error messages. A send
// that fails is dropped: nothing here may throw into the start or retry in a storm.
//
// This module owns the one anonymous id every reporter shares (F1's counts, F1c's
// traces and F3's feedback all go through `anonymousId()`), and the one base address.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { botVersion, dshVersion } from '../features/feedback/host/diagnostics.js'

// The receiver in `telemetry/`. Its own prefix on the Relay host: `/v1/*` there belongs
// to new-api, so Caddy's `handle_path /anbot-tel/*` strips this prefix and the service
// answers `/v1/ping`.
export const TELEMETRY_BASE = 'https://relay.an520.fun/anbot-tel'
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
// `none` is what goes out when the phase is one this build does not know.
export const UPDATE_PHASES = Object.freeze(['idle', 'installing', 'installed', 'updated', 'failed', 'none'])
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
  return LANGUAGE.exec(String(tag).toLowerCase())?.[0] ?? 'und'
}

/** `<base>/v1/ping`, with `ANBOT_TELEMETRY_URL` replacing the base (tests, a local mock). */
export const telemetryUrl = () => {
  const override = process.env.ANBOT_TELEMETRY_URL?.trim()
  const base = override !== undefined && override !== '' && /^https?:\/\//i.test(override) ? override : TELEMETRY_BASE
  return `${base.replace(/\/+$/, '')}/v1/ping`
}

// The one install record every reporter shares, per Bot home: `{ id?, day, turns,
// sentDay? }`. `ANBOT_TELEMETRY=0` (tests and bench) and the `telemetry: false` config
// force reporting off; the user's switch in About Anbot is prefs.telemetry === false.
const records = new Map()
let installed = null
let enabledProbe = null

const fileFor = (record) => join(record.home, 'telemetry.json')

function recordFor(home) {
  let current = records.get(home)
  if (current === undefined) {
    current = { home, state: null, loading: null, writing: Promise.resolve() }
    records.set(home, current)
  }
  return current
}

const loadInto = (current) => {
  if (current.state !== null) return Promise.resolve(current.state)
  current.loading ??= readFile(fileFor(current), 'utf8').then((text) => {
    let saved = null
    try { saved = JSON.parse(text) } catch { /* an unreadable file starts over */ }
    const day = utcDay()
    current.state = {
      ...(typeof saved?.id === 'string' && UUID.test(saved.id) ? { id: saved.id } : {}),
      day,
      turns: saved?.day === day && Number.isSafeInteger(saved.turns) && saved.turns > 0 ? saved.turns : 0,
      ...(typeof saved?.sentDay === 'string' ? { sentDay: saved.sentDay } : {}),
    }
    return current.state
  }, () => {
    current.state = { day: utcDay(), turns: 0 }
    return current.state
  })
  return current.loading
}

function persistRecord(current) {
  if (current.state === null) return current.writing
  const snapshot = JSON.stringify(current.state)
  current.writing = current.writing.then(async () => {
    await mkdir(dirname(fileFor(current)), { recursive: true })
    await writeFile(fileFor(current), snapshot, 'utf8')
  }).catch(() => {})
  return current.writing
}

const forcedOff = () => process.env.ANBOT_TELEMETRY === '0' || installed?.configOff === true

/** Whether anonymous reporting is on right now: the environment or config may force it
 *  off, and the user's switch in About Anbot turns it off too. */
export function telemetryEnabled() {
  if (forcedOff()) return false
  if (enabledProbe !== null) return enabledProbe()
  return true
}

/**
 * The one random install id, made on this computer the first time anything reports.
 * It is not derived from the machine, an account or an email. Turning the switch off
 * deletes it, so turning it back on starts a new one nothing earlier can be joined to.
 */
export async function anonymousId(home = installed?.home) {
  if (typeof home !== 'string' || home === '') return null
  // With reporting off nothing may be handed an identity, nor quietly start one.
  if (!telemetryEnabled()) return null
  const current = recordFor(home)
  const state = await loadInto(current)
  if (typeof state.id === 'string' && UUID.test(state.id)) return state.id
  state.id = randomUUID()
  await persistRecord(current)
  return state.id
}

/** Drops the install id and the day's turn count, as turning the switch off does. The
 *  day and its `sentDay` stay, so off-then-on the same day does not send twice. */
export async function forgetAnonymousId(home = installed?.home) {
  if (typeof home !== 'string' || home === '') return
  const current = recordFor(home)
  const state = await loadInto(current)
  delete state.id
  state.turns = 0
  await persistRecord(current)
}

export function install(rt) {
  const { ctx, home } = rt
  // A fresh host reads the record again, as a restart does; the exports above share it.
  const current = recordFor(home)
  current.state = null
  current.loading = null
  const startedAt = Date.now()
  let lastTurnWrite = 0
  let failedAt = 0
  let sending = null
  let inFlight = null
  let abortedForOff = false
  let stopped = false

  installed = { home, configOff: rt.config?.telemetry === false }
  enabledProbe = () => rt.state?.prefs?.telemetry !== false

  ctx.effect(() => () => {
    stopped = true
    return current.writing
  }, 'ds-bot: usage counts')

  const rollDay = () => {
    const day = utcDay()
    if (current.state.day !== day) Object.assign(current.state, { day, turns: 0 })
  }

  ctx.on('session/event', (session, event) => {
    const id = session?.id
    if (event?.type !== 'turn/start' || id === undefined || rt.isBotSession?.(id) !== true) return
    void loadInto(current).then(() => {
      if (stopped || !telemetryEnabled()) return
      rollDay()
      current.state.turns += 1
      if (Date.now() - lastTurnWrite >= TURN_WRITE_MS) {
        lastTurnWrite = Date.now()
        return persistRecord(current)
      }
    }).catch(() => {})
  })

  async function payload() {
    const state = await loadInto(current)
    rollDay()
    const id = await anonymousId(home)
    const counts = {}
    const since = Date.parse(`${utcDay()}T00:00:00.000Z`)
    const entries = await Promise.resolve().then(() => rt.diagnostics?.entries?.()).catch(() => [])
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!(entry?.time >= since) || !ALLOWED.has(entry.code)) continue
      counts[entry.code] = (counts[entry.code] ?? 0) + 1
    }
    const phase = rt.updateView?.()?.phase
    return {
      id,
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
    if (!telemetryEnabled()) return { sent: false, reason: 'disabled' }
    const state = await loadInto(current)
    rollDay()
    const day = utcDay()
    if (state.sentDay === day) return { sent: false, reason: 'sent' }
    const body = await payload()
    // Building the body yields; the switch may have gone off meanwhile, and nothing
    // that yielded past the switch may still leave — nor keep the id it made on the way.
    if (!telemetryEnabled()) {
      await forgetAnonymousId(home)
      return { sent: false, reason: 'disabled' }
    }
    const controller = new AbortController()
    inFlight = controller
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS)
    timer.unref?.()
    try {
      const response = await fetch(telemetryUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(`usage counts answered ${response.status}`)
    } catch {
      failedAt = Date.now()
      return { sent: false, reason: controller.signal.aborted && abortedForOff ? 'disabled' : 'failed' }
    } finally {
      clearTimeout(timer)
      if (inFlight === controller) inFlight = null
    }
    state.sentDay = day
    await persistRecord(current)
    return { sent: true, body }
  }

  // One send at a time; a tick that lands during a send waits for that one.
  const send = () => (sending ??= run().finally(() => { sending = null }))

  const tick = () => {
    if (!telemetryEnabled() || stopped) return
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

  async function prefsChanged() {
    await loadInto(current)
    if (telemetryEnabled()) return
    // A request already on the wire is cut first, and the id goes only once it is gone.
    if (inFlight !== null) {
      abortedForOff = true
      inFlight.abort()
    }
    await sending?.catch(() => {})
    abortedForOff = false
    await forgetAnonymousId(home)
  }

  const view = () => ({ enabled: telemetryEnabled(), available: !forcedOff() })

  rt.telemetry = { send, payload, view, prefsChanged, endpoint: telemetryUrl, anonymousId: () => anonymousId(home) }
}
