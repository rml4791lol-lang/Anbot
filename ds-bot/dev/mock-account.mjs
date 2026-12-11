#!/usr/bin/env node
// A local stand-in for the account service and for the model service it opens, for tests
// and the test bench. It serves the endpoints account.js uses with fixed test accounts and
// no real address or key. It also serves the username-and-password endpoints a
// password account uses (sign-up, sign-in, a renewal cookie), which answer a refusal
// as a success with `success: false`, list credentials as a page and keep keys unprefixed. `--legacy` makes token creation return the key in the create
// answer, as older builds do; without it the key comes from the separate key endpoint.
//
//   node dev/mock-account.mjs <port> [--legacy]
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

export const MOCK_CODE = '246810'
export const MOCK_TOKEN_NAME = 'Anbot'
export const MOCK_MODELS = Object.freeze(['account-model-1', 'account-model-2'])
const QUOTA = 750_000
const USED_QUOTA = 250_000
const CODE_WINDOW_MS = 60_000
const CODE_LIMIT = 5

const json = (response, status, body, headers = {}) => {
  const text = JSON.stringify(body)
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers })
  response.end(text)
}
const fail = (response, status, message) => json(response, status, { success: false, message })

function readBody(request) {
  return new Promise((resolve) => {
    let text = ''
    request.on('data', (chunk) => { text += chunk })
    request.on('end', () => {
      try { resolve(JSON.parse(text || '{}')) } catch { resolve({}) }
    })
    request.on('error', () => resolve({}))
  })
}

const bearerOf = (request) => {
  const header = request.headers.authorization ?? ''
  return header.startsWith('Bearer ') ? header.slice(7) : undefined
}

export function createMockAccount({ legacyCreate = false, accessOnBody = false } = {}) {
  const users = new Map()
  const accessTokens = new Map()
  const refreshTokens = new Map()
  const tokens = new Map()
  const codes = new Map()
  const failures = new Map()
  // A test holds the next request to an endpoint until it releases it: the answer is made
  // then, as the service would make it at that time.
  const holds = new Map()
  const held = new Map()
  const calls = []
  const bodies = []
  let nextUser = 1
  let nextToken = 1
  let displayInCurrency = true
  const passwords = new Map()
  const renewals = new Map()
  // The groups that serve the models; a credential outside them lists none.
  let serving = ['default']
  const issuePassword = (key) => {
    const access = `mock-access-${randomUUID()}`
    const renewal = `mock-renewal-${randomUUID()}`
    accessTokens.set(access, { email: key, until: Date.now() + 15 * 60_000 })
    renewals.set(renewal, key)
    return { access, renewal }
  }

  const issue = (email, now = Date.now()) => {
    const access = `mock-access-${randomUUID()}`
    const refresh = `mock-refresh-${randomUUID()}`
    accessTokens.set(access, { email, until: now + 15 * 60_000 })
    refreshTokens.set(refresh, { email, until: now + 30 * 24 * 60_000 })
    return { access, refresh }
  }
  const emailOfAccess = (request) => {
    const token = bearerOf(request)
    const entry = token === undefined ? undefined : accessTokens.get(token)
    return entry !== undefined && entry.until > Date.now() ? entry.email : undefined
  }
  const userOfRequest = (request) => {
    const email = emailOfAccess(request)
    const user = email === undefined ? undefined : users.get(email)
    // A password account's requests carry its number, as the service asks.
    if (user?.username !== undefined && request.headers['new-api-user'] !== String(user.id)) return undefined
    return user
  }
  const keyOfRequest = (request) => {
    const key = bearerOf(request)
    if (key === undefined) return undefined
    for (const token of tokens.values()) if (token.key === key) return token
    return undefined
  }
  const publicUser = user => ({ id: user.id, email: user.email, username: user.username ?? user.email.split('@')[0], quota: user.quota, used_quota: user.usedQuota, group: 'default' })

  async function handle(request, response) {
    const path = new URL(request.url, 'http://127.0.0.1').pathname
    calls.push({ method: request.method, path })
    const hold = holds.get(path)
    if (hold !== undefined) {
      holds.delete(path)
      held.set(path, hold)
      await new Promise((resolve) => { hold.push(resolve) })
    }
    // A test makes one endpoint answer with a status of its choosing (a service that fails
    // there) until the failure is lifted.
    const failing = failures.get(path)
    if (failing !== undefined) return fail(response, failing, 'The service failed here')
    if (request.method === 'POST' && path === '/api/account/session/code') {
      const body = await readBody(request)
      bodies.push({ path, body })
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      if (email === '' || !email.includes('@')) return fail(response, 400, 'Enter an email address')
      const now = Date.now()
      const recent = (codes.get(email) ?? []).filter(time => now - time < CODE_WINDOW_MS)
      if (recent.length >= CODE_LIMIT) return fail(response, 429, 'Too many codes were sent')
      codes.set(email, [...recent, now])
      response.writeHead(204)
      return response.end()
    }
    if (request.method === 'POST' && path === '/api/account/session') {
      const body = await readBody(request)
      bodies.push({ path, body })
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      if (email === '' || !email.includes('@')) return fail(response, 400, 'Enter an email address')
      // The code is one fixed test code; a first-time email makes its account here.
      if (body.code !== MOCK_CODE) return fail(response, 401, 'The code is wrong')
      if (!users.has(email)) users.set(email, { id: nextUser++, email, quota: QUOTA, usedQuota: USED_QUOTA })
      const session = issue(email)
      return json(response, 200, { success: true, data: { access_token: session.access, refresh_token: session.refresh, user: publicUser(users.get(email)) } })
    }
    if (request.method === 'POST' && path === '/api/account/session/refresh') {
      const body = await readBody(request)
      const entry = typeof body.refresh_token === 'string' ? refreshTokens.get(body.refresh_token) : undefined
      if (entry === undefined || entry.until <= Date.now()) return fail(response, 401, 'The sign-in expired')
      accessTokens.delete(bearerOf(request) ?? '')
      return json(response, 200, { success: true, data: { access_token: issue(entry.email).access } })
    }
    if (request.method === 'POST' && path === '/api/user/register') {
      const body = await readBody(request)
      bodies.push({ path, body: { username: body.username } })
      if (typeof body.username !== 'string' || body.username === '' || typeof body.password !== 'string' || body.password.length < 8) return json(response, 200, { success: false, message: 'Invalid parameters' })
      if (passwords.has(body.username)) return json(response, 200, { success: false, message: 'Username already exists' })
      passwords.set(body.username, body.password)
      users.set(`user:${body.username}`, { id: nextUser++, email: '', username: body.username, quota: QUOTA, usedQuota: USED_QUOTA })
      return json(response, 200, { success: true, message: '' })
    }
    if (request.method === 'POST' && path === '/api/user/login') {
      const body = await readBody(request)
      if (typeof body.password !== 'string' || passwords.get(body.username) !== body.password) return json(response, 200, { success: false, message: 'Username or password is incorrect' })
      const key = `user:${body.username}`
      const user = users.get(key)
      const { access, renewal } = issuePassword(key)
      const userBody = { id: user.id, username: user.username }
      // rc.49 puts access_token on data, next to user.id. `accessOnBody` is the shape where
      // the access sits on the body and the id stays at data.user.id.
      const payload = accessOnBody
        ? { success: true, access_token: access, data: { user: userBody } }
        : { success: true, data: { access_token: access, token_type: 'Bearer', user: userBody } }
      return json(response, 200, payload, { 'set-cookie': `new_api_refresh=${renewal}; Path=/api/user/auth; HttpOnly` })
    }
    if (request.method === 'POST' && path === '/api/user/auth/refresh') {
      const renewal = /(?:^|;\s*)new_api_refresh=([^;]+)/u.exec(request.headers.cookie ?? '')?.[1]
      const key = renewal === undefined ? undefined : renewals.get(renewal)
      if (key === undefined) return fail(response, 401, 'The sign-in expired')
      renewals.delete(renewal)
      const next = issuePassword(key)
      return json(response, 200, { success: true, data: { access_token: next.access, token_type: 'Bearer' } }, { 'set-cookie': `new_api_refresh=${next.renewal}; Path=/api/user/auth; HttpOnly` })
    }
    if (request.method === 'GET' && path === '/api/pricing') {
      return json(response, 200, { success: true, data: MOCK_MODELS.map(model_name => ({ model_name, enable_groups: serving })) })
    }
    if (request.method === 'GET' && path === '/api/user/self/groups') {
      if (userOfRequest(request) === undefined) return fail(response, 401, 'Sign in first')
      return json(response, 200, { success: true, data: { default: { ratio: 1 }, stable: { ratio: 1 } } })
    }
    if (request.method === 'GET' && path === '/api/status') {
      return json(response, 200, { success: true, data: { display_in_currency: displayInCurrency, quota_per_unit: 500_000, usd_exchange_rate: 7.3 } })
    }
    const user = userOfRequest(request)
    if (request.method === 'GET' && path === '/api/user/self') {
      if (user === undefined) return fail(response, 401, 'Sign in first')
      return json(response, 200, { success: true, data: publicUser(user) })
    }
    // Removed on rc.49. A sign-in must not depend on it: it answers 401.
    if (request.method === 'GET' && (path === '/api/user/token' || path.startsWith('/api/user/token/'))) return fail(response, 401, 'This route is gone')
    if (path.startsWith('/api/token')) {
      if (user === undefined) return fail(response, 401, 'Sign in first')
      const paged = user.username !== undefined
      if (request.method === 'GET' && path === '/api/token/') {
        if (paged) return json(response, 200, { success: true, data: { items: [...tokens.values()].filter(token => token.owner === user.id).map(token => ({ id: token.id, name: token.name, group: token.group, expired_time: -1, unlimited_quota: true, key: 'mock********hidden' })), total: tokens.size } })
        return json(response, 200, { success: true, data: [...tokens.values()].map(token => ({ id: token.id, name: token.name, key: 'sk-mock-hidden' })) })
      }
      if (request.method === 'POST' && path === '/api/token/') {
        const body = await readBody(request)
        bodies.push({ path, body })
        // As the real service treats an app's credential: one that would expire or has a
        // quota of its own is refused here, so a wrong request never passes unnoticed.
        if (body.expired_time !== -1 || body.unlimited_quota !== true) return fail(response, 400, 'An app credential neither expires nor carries its own quota')
        const name = typeof body.name === 'string' && body.name.trim() !== '' ? body.name.trim() : 'token'
        const token = { id: nextToken++, name, key: `sk-mock-${randomUUID().replace(/-/g, '').slice(0, 32)}` }
        tokens.set(token.id, { ...token, owner: user.id, group: typeof body.group === 'string' ? body.group : '' })
        if (paged) return json(response, 200, { success: true, message: '' })
        return json(response, 200, { success: true, data: legacyCreate ? { ...token } : { id: token.id, name: token.name } })
      }
      if (request.method === 'PUT' && path === '/api/token/') {
        const body = await readBody(request)
        const token = tokens.get(body.id)
        if (token === undefined || token.owner !== user.id) return fail(response, 404, 'No such token')
        token.group = typeof body.group === 'string' ? body.group : token.group
        return json(response, 200, { success: true, message: '' })
      }
      const keyMatch = path.match(/^\/api\/token\/(\d+)\/key$/)
      if (request.method === 'POST' && keyMatch !== null) {
        const token = tokens.get(Number(keyMatch[1]))
        if (token === undefined) return fail(response, 404, 'No such token')
        return json(response, 200, { success: true, data: { key: paged ? token.key.slice(3) : token.key } })
      }
      const tokenMatch = path.match(/^\/api\/token\/(\d+)$/)
      if (request.method === 'DELETE' && tokenMatch !== null) {
        if (!tokens.delete(Number(tokenMatch[1]))) return fail(response, 404, 'No such token')
        return json(response, 200, { success: true, data: true })
      }
    }
    if (request.method === 'GET' && path === '/v1/models') {
      const credential = keyOfRequest(request)
      if (credential === undefined) return fail(response, 401, 'A valid credential is needed')
      const group = credential.group === undefined || credential.group === '' ? 'default' : credential.group
      if (!serving.includes(group)) return json(response, 200, { object: 'list', data: [] })
      return json(response, 200, { object: 'list', data: MOCK_MODELS.map(id => ({ id, object: 'model', owned_by: 'mock-account' })) })
    }
    return fail(response, 404, 'No such endpoint')
  }

  const server = createServer((request, response) => { void handle(request, response) })
  const release = (path) => {
    const waiting = held.get(path)
    held.delete(path)
    for (const resolve of waiting ?? []) resolve()
  }
  return {
    server,
    calls,
    bodies,
    get held() { return [...held.keys()] },
    hold: (path) => { holds.set(path, []) },
    release,
    get tokens() { return [...tokens.values()].map(token => ({ id: token.id, name: token.name })) },
    expireAccessTokens: () => accessTokens.clear(),
    expireRefreshTokens: () => { refreshTokens.clear(); renewals.clear() },
    fail: (path, status) => { failures.set(path, status) },
    heal: (path) => { if (path === undefined) failures.clear(); else failures.delete(path) },
    setQuota: (remaining, used) => { for (const user of users.values()) { user.quota = remaining; user.usedQuota = used } },
    setDisplay: (currency) => { displayInCurrency = currency },
    setServing: (groups) => { serving = groups },
    get tokenGroups() { return [...tokens.values()].map(token => token.group) },
    // A request still held would keep the server from closing.
    close: () => {
      for (const path of Array.from(held.keys())) release(path)
      return new Promise((resolve, reject) => server.close(error => (error === undefined ? resolve() : reject(error))))
    },
  }
}

export async function startMockAccount({ port = 0, legacyCreate = false, accessOnBody = false } = {}) {
  const account = createMockAccount({ legacyCreate, accessOnBody })
  await new Promise((resolve, reject) => {
    account.server.once('error', reject)
    account.server.listen(port, '127.0.0.1', resolve)
  })
  const address = account.server.address()
  account.url = `http://127.0.0.1:${address.port}`
  return account
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('mock-account.mjs')) {
  const port = Number(process.argv[2] ?? 8871)
  const legacyCreate = process.argv.includes('--legacy')
  const account = await startMockAccount({ port, legacyCreate })
  console.log(`mock account service listening on ${account.url}${legacyCreate ? ' (legacy token answers)' : ''}`)
  const stop = () => void account.close().finally(() => process.exit(0))
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
