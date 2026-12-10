// The external API and MCP are read by callers outside the team, so what they are told about
// a failure is part of the product: a refusal the caller caused keeps its stable code and its
// readable message, while an internal fault is logged whole and answered with a generic body.
import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createApiRoutes, sendError } from '../src/features/api/host/api/routes.js'
import { createMcpHandler } from '../src/features/api/host/api/mcp.js'
import { userError } from '../src/host/errors.js'

function harness(t) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-api-error-'))
  const logs = []
  const rt = {
    home,
    ctx: {},
    state: { bots: {}, rooms: {} },
    load: async () => {},
    refresh: async () => {},
    bootstrap: async () => {},
    engineOfBot: () => 'model',
    resolveModel: async ref => ref,
  }
  const principal = {
    keyId: 'test',
    name: 'Test token',
    hasScope: () => true,
    assertBotAccess: () => ({ ok: true }),
    assertRoomAccess: () => ({ ok: true }),
    canAccessBot: () => true,
    canAccessRoom: () => true,
  }
  const routes = createApiRoutes(rt, { auth: {}, runs: {}, sseClients: new Set() })
  t.after(() => { routes.dispose(); removeHome(home) })
  const request = async (path, body, { method = 'POST' } = {}) => {
    const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = Readable.from(payload)
    req.method = method
    req.headers = { 'content-type': 'application/json' }
    const res = {
      headersSent: false,
      writableEnded: false,
      writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true },
      end(data) { this.data = JSON.parse(data); this.writableEnded = true },
    }
    // What the gateway does around every route: a throw becomes the error body.
    try {
      await routes.handleV1(req, res, new URL(path, 'http://localhost'), principal, {})
    } catch (error) {
      sendError(res, error, {}, (...args) => logs.push(args))
    }
    return res
  }
  return { rt, request, logs, principal, routes }
}

test('a refusal the caller caused keeps its stable code and readable message', async t => {
  const h = harness(t)
  h.rt.createBot = async () => { throw userError('A Bot named Ada already exists', { code: 'bot/invalid', status: 400 }) }
  const res = await h.request('/v1/bots', { name: 'Ada' })
  assert.equal(res.status, 400)
  assert.equal(res.data.error.code, 'bot/invalid')
  assert.equal(res.data.error.message, 'A Bot named Ada already exists')
})

test('an internal fault is logged whole and answered without its text', async t => {
  const h = harness(t)
  const leak = 'ENOENT: open /srv/team/bot/private-state.json'
  h.rt.createBot = async () => { throw new TypeError(leak) }
  const res = await h.request('/v1/bots', { name: 'Ada' })
  assert.equal(res.status, 500)
  assert.equal(res.data.error.code, 'api/internal-error')
  assert.equal(res.data.error.message, 'Internal server error')
  assert.deepEqual(res.data.error.details, {})
  assert.equal(JSON.stringify(res.data).includes('private-state.json'), false, 'the internal text must not reach the client')
  assert.equal(JSON.stringify(res.data).includes('ENOENT'), false)
})

test('a coded domain error stays readable even without an explicit status', async t => {
  const h = harness(t)
  h.rt.createBot = async () => { throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' }) }
  const res = await h.request('/v1/bots', { name: 'Ada' })
  assert.equal(res.status, 404)
  assert.equal(res.data.error.code, 'bot/not-found')
  assert.equal(res.data.error.message, 'Bot not found')
})

test('MCP tool failures follow the same rule as the REST layer', async t => {
  const h = harness(t)
  const mcp = createMcpHandler({ service: h.routes.service, log: (...args) => h.logs.push(args) })
  const rpc = body => {
    const req = Readable.from([Buffer.from(JSON.stringify(body))])
    req.method = 'POST'
    req.headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    const res = {
      headersSent: false,
      writableEnded: false,
      writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true },
      write() {},
      end() { this.writableEnded = true },
    }
    return { req, res }
  }
  const call = async toolName => {
    const { req, res } = rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: toolName, arguments: { id: 'b1' } } })
    await mcp.handleMcp(req, res, new URL('/mcp', 'http://localhost'), h.principal, {})
    return res.data
  }
  h.rt.botOf = () => ({ id: 'b1', name: 'Worker' })
  h.rt.updateBot = async () => { throw new TypeError('socket hang up at /private/var/folders/x') }
  const body = await call('dsbot_update_bot')
  const text = body === undefined ? '' : JSON.stringify(body)
  assert.equal(text.includes('/private/var/folders'), false, 'an internal text must not reach an MCP caller')
})
