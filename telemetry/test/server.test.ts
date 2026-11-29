import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { ERROR_CODES, PAYLOAD_MAX_BYTES, parsePing } from '../shared/payload.ts'
import { RETENTION_DAYS, type Summary } from '../server/store.ts'
import { startTelemetryServer } from '../server/server.ts'

const TOKEN = 'test-admin-token-not-a-real-one'

async function serve() {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-telemetry-'))
  const server = await startTelemetryServer({ dataDir: dir, adminToken: TOKEN })
  after(async () => {
    await server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  return server
}

const today = () => new Date().toISOString().slice(0, 10)

function body(over: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    app: '0.0.4',
    dsBot: '0.0.4',
    dsh: '1.2.3',
    os: 'darwin',
    arch: 'arm64',
    locale: 'zh',
    day: today(),
    counts: { SESSION_QUERY_CORRUPT_SESSION: 3 },
    usage: { bots: '1-5', groups: '0', turns: '6-20' },
    update: 'idle',
    ...over,
  }
}

const post = (base: string, payload: unknown) => fetch(`${base}/v1/ping`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof payload === 'string' ? payload : JSON.stringify(payload),
})

test('a valid ping is stored once per id and day, and the summary counts it', async () => {
  const server = await serve()
  const payload = body()
  const first = await post(server.url, payload)
  assert.equal(first.status, 204)
  assert.equal(await first.text(), '')
  // A restart the same day replaces the row instead of adding a second one.
  const second = await post(server.url, body({ id: payload.id, usage: { bots: '6-20', groups: '1-5', turns: '20+' } }))
  assert.equal(second.status, 204)
  const answer = await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })
  assert.equal(answer.status, 200)
  const summary = await answer.json() as Summary
  assert.equal(summary.activeIds, 1)
  assert.equal(summary.pings, 1)
  assert.deepEqual(summary.dsBot, [{ value: '0.0.4', count: 1 }])
  assert.deepEqual(summary.os, [{ value: 'darwin', count: 1 }])
  assert.deepEqual(summary.usage.bots, { '6-20': 1 })
  assert.deepEqual(summary.errors, [{ code: 'SESSION_QUERY_CORRUPT_SESSION', count: 3 }])
})

test('the token bucket answers 429 once a minute of requests is spent, and refills', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-telemetry-'))
  let clock = 0
  const server = await startTelemetryServer({ dataDir: dir, adminToken: TOKEN, ratePerMinute: 3, now: () => clock })
  try {
    for (let index = 0; index < 3; index += 1) assert.equal((await post(server.url, body())).status, 204)
    assert.equal((await post(server.url, body())).status, 429)
    // A minute later the bucket holds three requests again.
    clock += 60_000
    for (let index = 0; index < 3; index += 1) assert.equal((await post(server.url, body())).status, 204)
    assert.equal((await post(server.url, body())).status, 429)
  } finally {
    await server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('a day takes at most the configured number of new ids, while a known id still updates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-telemetry-'))
  const server = await startTelemetryServer({ dataDir: dir, adminToken: TOKEN, newIdsPerDay: 2 })
  try {
    const first = body()
    assert.equal((await post(server.url, first)).status, 204)
    assert.equal((await post(server.url, body())).status, 204)
    assert.equal((await post(server.url, body())).status, 429, 'a third new id is refused')
    // The two already counted may still update the same day.
    assert.equal((await post(server.url, body({ id: first.id, usage: { bots: '6-20', groups: '0', turns: '0' } }))).status, 204)
    const summary = await (await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Summary
    assert.equal(summary.pings, 2)
    assert.equal(summary.activeIds, 2)
  } finally {
    await server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('a day takes at most the configured number of new rows, while a known row still updates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-telemetry-'))
  const server = await startTelemetryServer({ dataDir: dir, adminToken: TOKEN, newRowsPerDay: 2 })
  try {
    const at = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
    const id = randomUUID()
    assert.equal((await post(server.url, body({ id, day: at(-1) }))).status, 204)
    assert.equal((await post(server.url, body({ id, day: at(0) }))).status, 204)
    // The third distinct (id, day) of the day is past the cap, even for a known id.
    assert.equal((await post(server.url, body({ id, day: at(1) }))).status, 429)
    // Updating a row that already exists costs nothing.
    assert.equal((await post(server.url, body({ id, day: at(-1), usage: { bots: '6-20', groups: '0', turns: '0' } }))).status, 204)
    const summary = await (await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Summary
    assert.equal(summary.pings, 2)
  } finally {
    await server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('a malformed request target is refused with 400 and never reaches the 500 path', async () => {
  const server = await serve()
  const logged: unknown[] = []
  const realError = console.error
  console.error = (...args: unknown[]) => { logged.push(args) }
  try {
    // A target Node's own client would refuse to send: an unparseable absolute form.
    const raw = `POST http://[::1 HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`
    const status = await new Promise<number>((resolve, reject) => {
      const url = new URL(server.url)
      const socket = createConnection({ host: url.hostname, port: Number(url.port) })
      let head = ''
      socket.setEncoding('utf8')
      socket.on('connect', () => socket.write(raw))
      socket.on('data', (chunk: string) => { head += chunk })
      socket.on('end', () => {
        const match = /^HTTP\/1\.[01] (\d{3})/.exec(head)
        if (match === null) reject(new Error(`no status line in ${JSON.stringify(head.slice(0, 80))}`))
        else resolve(Number(match[1]))
      })
      socket.on('error', reject)
    })
    assert.equal(status, 400)
    assert.deepEqual(logged, [])
  } finally {
    console.error = realError
  }
})

test('the summary aggregates in SQL and matches a row-by-row count of the same rows', async () => {
  const server = await serve()
  const rows = [
    body({ app: '0.0.4', os: 'darwin', arch: 'arm64', locale: 'zh', update: 'idle', counts: { AUTH: 2, QUOTA: 1 }, usage: { bots: '1-5', groups: '0', turns: '6-20' } }),
    body({ app: '0.0.4', os: 'win32', arch: 'x64', locale: 'en', update: 'failed', counts: { AUTH: 3 }, usage: { bots: '6-20', groups: '1-5', turns: '20+' } }),
    body({ app: '0.0.3', os: 'linux', arch: 'x64', locale: 'de', update: 'none', counts: {}, usage: { bots: '0', groups: '0', turns: '0' } }),
    body({ app: '0.0.3', os: 'darwin', arch: 'arm64', locale: 'zh', update: 'idle', counts: { QUOTA: 4 }, usage: { bots: '20+', groups: '1-5', turns: '1-5' } }),
  ]
  for (const row of rows) assert.equal((await post(server.url, row)).status, 204)
  const summary = await (await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Summary

  // The reference: the same tally the old in-memory summary did, over the same rows.
  const count = (values: string[]) => {
    const seen = new Map<string, number>()
    for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1)
    return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, n]) => ({ value, count: n }))
  }
  assert.equal(summary.pings, 4)
  assert.equal(summary.activeIds, 4)
  assert.deepEqual(summary.app, count(rows.map(row => row.app)))
  assert.deepEqual(summary.os, count(rows.map(row => row.os)))
  assert.deepEqual(summary.arch, count(rows.map(row => row.arch)))
  assert.deepEqual(summary.locale, count(rows.map(row => row.locale)))
  assert.deepEqual(summary.update, count(rows.map(row => row.update)))
  assert.deepEqual(summary.usage, {
    bots: { '0': 1, '1-5': 1, '6-20': 1, '20+': 1 },
    groups: { '0': 2, '1-5': 2 },
    turns: { '0': 1, '1-5': 1, '6-20': 1, '20+': 1 },
  })
  assert.deepEqual(summary.errors, [{ code: 'AUTH', count: 5 }, { code: 'QUOTA', count: 5 }])
})

test('a Windows host is accepted: win32 carries a digit the platform check must allow', async () => {
  const server = await serve()
  const answer = await post(server.url, body({ os: 'win32', arch: 'x64' }))
  assert.equal(answer.status, 204)
  const summary = await (await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Summary
  assert.deepEqual(summary.os, [{ value: 'win32', count: 1 }])
})

test('a day far in the future is refused, and the sweep drops one already stored', async () => {
  const server = await serve()
  const far = new Date(Date.parse(`${today()}T00:00:00.000Z`) + 5 * 86_400_000).toISOString().slice(0, 10)
  assert.equal((await post(server.url, body({ day: far }))).status, 400)
  assert.equal((await post(server.url, body({ day: '2999-01-01' }))).status, 400)
  // Yesterday and tomorrow are accepted: a clock a little off still counts.
  const yesterday = new Date(Date.parse(`${today()}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10)
  const tomorrow = new Date(Date.parse(`${today()}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10)
  assert.equal((await post(server.url, body({ day: yesterday }))).status, 204)
  assert.equal((await post(server.url, body({ day: tomorrow }))).status, 204)
})

test('a field outside the whitelist is refused with 400 and nothing is stored', async () => {
  const server = await serve()
  for (const over of [
    { chat: 'hello there' },
    { counts: { SESSION_QUERY_CORRUPT_SESSION: 1, 'EACCES on /home/<user>/secret': 1 } },
    { counts: { SESSION_QUERY_CORRUPT_SESSION: 0 } },
    { usage: { bots: '7', groups: '0', turns: '0' } },
    { os: 'darwin /Users/someone' },
    { id: 'not-a-uuid' },
    { day: '2026-13-45' },
    { update: 'anything' },
  ]) {
    const refused = await post(server.url, { ...body(), ...over })
    assert.equal(refused.status, 400, JSON.stringify(over))
  }
  const summary = await (await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Summary
  assert.equal(summary.pings, 0)
})

test('a dropped key is refused, and so is a body over the limit or not JSON', async () => {
  const server = await serve()
  const partial = body()
  delete (partial as Record<string, unknown>).app
  assert.equal((await post(server.url, partial)).status, 400)
  assert.equal((await post(server.url, 'not json')).status, 400)
  const huge = JSON.stringify({ ...body(), pad: 'x'.repeat(PAYLOAD_MAX_BYTES) })
  assert.equal((await post(server.url, huge)).status, 413)
})

test('summary needs the bearer token, and pings never carry an address', async () => {
  const server = await serve()
  assert.equal((await fetch(`${server.url}/v1/summary`)).status, 401)
  assert.equal((await fetch(`${server.url}/v1/summary`, { headers: { authorization: 'Bearer wrong' } })).status, 401)
  await post(server.url, body())
  const summary = await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}`, 'CF-Connecting-IP': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' } })
  const text = await summary.text()
  assert.equal(summary.status, 200)
  assert.equal(text.includes('203.0.113'), false)
})

test('the summary is closed when no admin token is configured', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-telemetry-'))
  const server = await startTelemetryServer({ dataDir: dir })
  try {
    assert.equal((await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 503)
  } finally {
    await server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('the retention sweep also drops a future day', async () => {
  const server = await serve()
  const now = Date.parse(`${today()}T12:00:00.000Z`)
  const ahead = new Date(now + 10 * 86_400_000).toISOString().slice(0, 10)
  // Stored straight through the store, as a row written before the check existed would be.
  server.store.record({ ...parsePing(body()), day: ahead })
  assert.equal(server.prune(), 1)
})

test('the retention sweep drops only rows past the window', async () => {
  const server = await serve()
  const now = Date.parse(`${today()}T12:00:00.000Z`)
  const old = new Date(now - (RETENTION_DAYS + 1) * 86_400_000).toISOString().slice(0, 10)
  const recent = new Date(now - 10 * 86_400_000).toISOString().slice(0, 10)
  // Older rows predate the intake's day bound, so both go straight to the store, as a
  // row received by an earlier build would.
  server.store.record({ ...parsePing(body()), day: old })
  server.store.record({ ...parsePing(body()), day: recent })
  await post(server.url, body({ day: today() }))
  assert.equal(server.prune(), 1)
  const summary = await (await fetch(`${server.url}/v1/summary`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Summary
  assert.equal(summary.pings, 2)
})

test('the payload parser keeps only whitelisted values and every code it accepts is known', () => {
  const parsed = parsePing(body())
  assert.deepEqual(Object.keys(parsed).sort(), ['app', 'arch', 'counts', 'day', 'dsBot', 'dsh', 'id', 'locale', 'os', 'update', 'usage'])
  assert.equal(ERROR_CODES.includes('SESSION_QUERY_CORRUPT_SESSION'), true)
  assert.throws(() => parsePing({ ...body(), counts: { BAD_CODE: 1 } }), /counts/)
  assert.throws(() => parsePing({ ...body(), usage: { bots: '0', groups: '0' } }), /usage/)
})
