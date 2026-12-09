import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, test } from 'node:test'
import { BUCKETS, ERROR_CODES, TELEMETRY_BASE, TELEMETRY_KEYS, UPDATE_PHASES, USAGE_KEYS, anonymousId, forgetAnonymousId, install, telemetryEnabled, telemetryUrl, utcDay } from '../src/features/telemetry/host/telemetry.js'

const realFetch = globalThis.fetch
// What the suite's preload set (reporting off, a refused local address); every test puts
// it back, so no test can leave the run pointed at the live receiver.
const SUITE_ENV = { ANBOT_TELEMETRY: process.env.ANBOT_TELEMETRY, ANBOT_TELEMETRY_URL: process.env.ANBOT_TELEMETRY_URL }
// This file measures the reporting itself, so it runs with the switch free; the refused
// address stays, so a test that forgets can still only reach this machine.
delete process.env.ANBOT_TELEMETRY
afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.ANBOT_TELEMETRY
  if (SUITE_ENV.ANBOT_TELEMETRY_URL === undefined) delete process.env.ANBOT_TELEMETRY_URL
  else process.env.ANBOT_TELEMETRY_URL = SUITE_ENV.ANBOT_TELEMETRY_URL
})

// A host with a saved team and a diagnostics log that holds one known code, one code
// outside the whitelist, and text that must never leave.
function host({ home, prefs = {}, entries = defaultEntries, config = {} } = {}) {
  const listeners = new Map()
  const cleanups = []
  const rt = {
    ctx: {
      effect: (execute) => { const stop = execute(); if (typeof stop === 'function') cleanups.push(stop) },
      on: (type, fn) => { listeners.set(type, fn) },
    },
    home,
    config,
    state: { bots: { a: {}, b: {} }, rooms: { r: {} }, prefs },
    isBotSession: () => true,
    diagnostics: { entries: async () => entries() },
    updateView: () => ({ phase: 'idle' }),
  }
  install(rt)
  return { rt, emit: (session, event) => listeners.get('session/event')?.(session, event), stop: async () => { for (const fn of cleanups) await fn() } }
}

const defaultEntries = () => [
  { time: Date.now(), level: 'error', source: 'turn', code: 'AUTH', text: 'the API key was rejected: sk-secret-value at /Users/<user>/private' },
  { time: Date.now(), level: 'error', source: 'host', code: 'EACCES', text: 'EACCES: permission denied, open /Users/<user>/.env' },
  { time: Date.now(), level: 'warn', source: 'turn', code: 'SESSION_QUERY_CORRUPT_SESSION', text: 'SessionFormatError near turn 9' },
  { time: Date.now() - 40 * 86_400_000, level: 'error', source: 'turn', code: 'AUTH', text: 'from another day' },
  { time: Date.now(), level: 'error', source: 'host', text: 'no code at all: /Users/<user>/passwords.txt' },
]

function dir(t) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-telemetry-'))
  t.after(() => removeHome(home))
  return home
}

function capture() {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options, body: JSON.parse(options.body) })
    return { ok: true, status: 204, json: async () => ({}) }
  }
  return calls
}

test('a payload holds exactly the whitelisted fields and only whitelisted error codes', async (t) => {
  const home = dir(t)
  capture()
  const { rt } = host({ home })
  const payload = await rt.telemetry.payload()
  assert.deepEqual(Object.keys(payload).sort(), [...TELEMETRY_KEYS].sort())
  assert.deepEqual(Object.keys(payload.usage).sort(), [...USAGE_KEYS].sort())
  assert.match(payload.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(payload.day, utcDay())
  assert.deepEqual(payload.counts, { AUTH: 1, SESSION_QUERY_CORRUPT_SESSION: 1 })
  assert.deepEqual(Object.keys(payload.counts).every(code => ERROR_CODES.includes(code)), true)
  assert.deepEqual(payload.usage, { bots: '1-5', groups: '1-5', turns: '0' })
  // Nothing but counts: no message text, no path, no key, no error name.
  const text = JSON.stringify(payload)
  for (const secret of ['sk-secret', '/Users/', 'permission denied', 'SessionFormatError', 'another day', 'EACCES', 'passwords.txt']) {
    assert.equal(text.includes(secret), false, `${secret} must not leave this computer`)
  }
})

test('anonymousId gives null while the switch is off, even when the file still holds one', async (t) => {
  const home = dir(t)
  capture()
  const { rt } = host({ home })
  const id = await anonymousId(home)
  assert.match(id, /^[0-9a-f]{8}-/)
  // The switch off before anything deletes the file: the id on disk must not be handed out.
  rt.state.prefs.telemetry = false
  assert.equal(await anonymousId(home), null)
  assert.equal(await rt.telemetry.anonymousId(), null)
  rt.state.prefs.telemetry = true
  assert.equal(await anonymousId(home), id)
})

test('turning the switch off sends nothing and deletes the id; turning it on makes a new one', async (t) => {
  const home = dir(t)
  const calls = capture()
  const { rt } = host({ home })
  const before = (await rt.telemetry.payload()).id
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'telemetry.json'), 'utf8')).id, before)

  rt.state.prefs.telemetry = false
  await rt.telemetry.prefsChanged()
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'telemetry.json'), 'utf8')).id, undefined)
  assert.deepEqual(await rt.telemetry.send(), { sent: false, reason: 'disabled' })
  assert.equal(calls.length, 0)

  rt.state.prefs.telemetry = true
  const after = (await rt.telemetry.payload()).id
  assert.notEqual(after, before)
})

test('turning the switch off while a payload is being built sends nothing and keeps no id', async (t) => {
  const home = dir(t)
  const calls = capture()
  let turnedOff = false
  const { rt } = host({
    home,
    entries: () => {
      // The user flips the switch while the payload reads the diagnostics.
      if (!turnedOff) { turnedOff = true; rt.state.prefs.telemetry = false }
      return defaultEntries()
    },
  })
  assert.deepEqual(await rt.telemetry.send(), { sent: false, reason: 'disabled' })
  assert.equal(calls.length, 0, 'nothing may be posted once the switch is off')
  assert.equal(existsSync(join(home, 'telemetry.json')) ? JSON.parse(readFileSync(join(home, 'telemetry.json'), 'utf8')).id : undefined, undefined)
})

test('an off-then-on switch the same day still sends once that day', async (t) => {
  const home = dir(t)
  const calls = capture()
  const { rt } = host({ home })
  assert.equal((await rt.telemetry.send()).sent, true)
  assert.equal(calls.length, 1)

  rt.state.prefs.telemetry = false
  await rt.telemetry.prefsChanged()
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'telemetry.json'), 'utf8')).sentDay, utcDay())
  rt.state.prefs.telemetry = true
  assert.deepEqual(await rt.telemetry.send(), { sent: false, reason: 'sent' })
  assert.equal(calls.length, 1, 'a restart of the switch must not send again the same day')
})

test('a request in flight is aborted when the switch goes off', async (t) => {
  const home = dir(t)
  let aborted = false
  let reached
  const onWire = new Promise(resolve => { reached = resolve })
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    reached()
    options.signal?.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })) })
  })
  const { rt } = host({ home })
  const pending = rt.telemetry.send()
  await onWire
  rt.state.prefs.telemetry = false
  await rt.telemetry.prefsChanged()
  const answer = await pending
  assert.equal(answer.sent, false)
  assert.equal(aborted, true)
  assert.equal(JSON.parse(readFileSync(join(home, 'telemetry.json'), 'utf8')).id, undefined)
})

test('a day sends at most once, and a second send is refused', async (t) => {
  const home = dir(t)
  const calls = capture()
  const { rt } = host({ home })
  const first = await rt.telemetry.send()
  assert.equal(first.sent, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, telemetryUrl())
  assert.deepEqual(Object.keys(calls[0].body).sort(), [...TELEMETRY_KEYS].sort())
  assert.deepEqual(await rt.telemetry.send(), { sent: false, reason: 'sent' })
  assert.equal(calls.length, 1)
})

test('a network failure is dropped silently and keeps the day unsent', async (t) => {
  const home = dir(t)
  globalThis.fetch = async () => { throw new Error('ENOTFOUND relay.an520.fun') }
  const { rt } = host({ home })
  assert.deepEqual(await rt.telemetry.send(), { sent: false, reason: 'failed' })
  // A refused answer is a failure too, not a sent day.
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) })
  assert.deepEqual(await rt.telemetry.send(), { sent: false, reason: 'failed' })
  // A network that never answers must time out on its own, not hang the host. The send's
  // own timer is unref'd (a report must never keep the process alive), so the event loop
  // could empty before it fires: this test holds one ref'd handle for as long as it waits.
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
  })
  const slow = host({ home })
  const keep = setInterval(() => {}, 60_000)
  try {
    assert.deepEqual(await slow.rt.telemetry.send(), { sent: false, reason: 'failed' })
  } finally {
    clearInterval(keep)
  }
})

test('ANBOT_TELEMETRY=0 turns it off, and ANBOT_TELEMETRY_URL replaces the base address', async (t) => {
  const home = dir(t)
  const calls = capture()
  process.env.ANBOT_TELEMETRY = '0'
  const off = host({ home })
  assert.equal(off.rt.telemetry.view().available, false)
  assert.equal(telemetryEnabled(), false)
  assert.deepEqual(await off.rt.telemetry.send(), { sent: false, reason: 'disabled' })
  assert.equal(calls.length, 0)

  delete process.env.ANBOT_TELEMETRY
  const ambient = process.env.ANBOT_TELEMETRY_URL
  delete process.env.ANBOT_TELEMETRY_URL
  assert.equal(telemetryUrl(), `${TELEMETRY_BASE}/v1/ping`)
  process.env.ANBOT_TELEMETRY_URL = 'http://127.0.0.1:8788/'
  const on = host({ home })
  assert.equal((await on.rt.telemetry.send()).sent, true)
  assert.equal(calls[0].url, 'http://127.0.0.1:8788/v1/ping')
  if (ambient === undefined) delete process.env.ANBOT_TELEMETRY_URL
  else process.env.ANBOT_TELEMETRY_URL = ambient
})

test('anonymousId is the one install id: random, stable, and forgotten when the switch goes off', async (t) => {
  const home = dir(t)
  capture()
  const { rt } = host({ home })
  const first = await anonymousId(home)
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(await anonymousId(home), first)
  assert.equal(await rt.telemetry.anonymousId(), first)
  assert.equal((await rt.telemetry.payload()).id, first)
  // The switch off forgets it; the module export and the host agree.
  rt.state.prefs.telemetry = false
  await rt.telemetry.prefsChanged()
  assert.equal(telemetryEnabled(), false)
  assert.equal(JSON.parse(readFileSync(join(home, 'telemetry.json'), 'utf8')).id, undefined)
  rt.state.prefs.telemetry = true
  const second = await anonymousId(home)
  assert.notEqual(second, first)
  await forgetAnonymousId(home)
  assert.notEqual(await anonymousId(home), second)
})

test('the day counts Bot turns from Session events and saves them in coarse buckets', async (t) => {
  const home = dir(t)
  capture()
  const { rt, emit } = host({ home })
  for (let index = 0; index < 7; index += 1) {
    emit({ id: 'session-a' }, { type: 'turn/start', time: Date.now() })
  }
  // Another team's Session does not count.
  emit({ id: 'session-b' }, { type: 'turn/start', time: Date.now() })
  await new Promise(resolve => setTimeout(resolve, 10))
  const payload = await rt.telemetry.payload()
  assert.equal(payload.usage.turns, '6-20')
  // A restart the same day keeps the count: the file holds it.
  const again = host({ home })
  assert.equal((await again.rt.telemetry.payload()).usage.turns, '6-20')
})

// The receiver in `telemetry/` repeats these lists in TypeScript; a code added on one
// side without the other would make every ping carrying it answer 400.
test('the receiver keeps exactly the same lists as this host', () => {
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'telemetry', 'shared', 'payload.ts')
  // Both live in the one checkout, so a missing receiver is a broken checkout, not a reason to pass.
  assert.ok(existsSync(file), `telemetry/shared/payload.ts is missing at ${file}`)
  const source = readFileSync(file, 'utf8')
  const array = (name) => {
    const block = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`).exec(source)
    assert.ok(block, `${name} not found in telemetry/shared/payload.ts`)
    return [...block[1].matchAll(/'([^']+)'/g)].map(match => match[1]).sort()
  }
  for (const [name, own] of [['ERROR_CODES', ERROR_CODES], ['TELEMETRY_KEYS', TELEMETRY_KEYS], ['USAGE_KEYS', USAGE_KEYS], ['BUCKETS', BUCKETS], ['UPDATE_PHASES', UPDATE_PHASES]]) {
    assert.deepEqual(array(name), [...own].sort(), `${name} differs between the host and the receiver`)
  }
})
