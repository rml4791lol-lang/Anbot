import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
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
