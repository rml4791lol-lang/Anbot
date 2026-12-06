import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { install as installModels } from '../src/host/models.js'
import { install as installProviders } from '../src/host/providers.js'
import { ACCOUNT_PROVIDER, ACCOUNT_REFS, accountConfig, accountConfigFromEnv, install as installAccount } from '../src/host/account.js'
import { MOCK_CODE, startMockAccount } from '../dev/mock-account.mjs'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const CONFIG = { name: 'Test account', defaultModel: 'account-model-1' }
const EMAIL = 'smoke@example.test'
const SIGN_IN = { email: EMAIL, code: MOCK_CODE }
const TEAM = {
  version: 1,
  revision: 1,
  mainBotIds: ['m1'],
  prefs: {},
  bots: { m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 } },
  rooms: {},
}

// A DSH enough for providers.js and account.js: settings the route is written into,
// credentials that can be read back as well as described, and the pi-ai directory. One set
// of services serves several runtimes, the way one DSH serves a Host that restarts.
function makeServices({ keylessListsNothing = false } = {}) {
  const store = new Map()
  const writes = []
  let revision = 0
  let pi = { user: {}, base: {} }
  const piValue = () => ({ providers: { ...pi.base.providers, ...pi.user.providers } })
  const routes = () => Object.keys(piValue().providers)
  const services = {
    settings: {
      describe: () => [
        { ns: 'llm-deepseek', revision: 0, value: {}, user: {}, base: {} },
        { ns: 'llm-pi-ai', revision, value: piValue(), user: structuredClone(pi.user), base: structuredClone(pi.base) },
      ],
      mutate: async (ns, ops, expected) => {
        if (expected !== revision) throw new Error(`settings namespace "${ns}" changed since it was read`)
        const next = structuredClone(pi.user)
        for (const op of ops) {
          const parent = op.path.slice(0, -1).reduce((value, key) => (value[key] ??= {}), next)
          if (op.op === 'set') parent[op.path.at(-1)] = op.value
          else delete parent[op.path.at(-1)]
        }
        writes.push([ns, ops])
        pi = { ...pi, user: next }
        revision += 1
      },
    },
    credentials: {
      describe: async ref => ({ configured: store.has(ref), writable: true }),
      resolve: async ref => (store.has(ref) ? { value: store.get(ref), source: 'file' } : undefined),
      set: async (ref, value) => { store.set(ref, value); writes.push(['set', ref]) },
      unset: async (ref) => { store.delete(ref); writes.push(['unset', ref]) },
    },
    llm: {
      listProviders: () => [{ id: 'deepseek-official', name: 'DeepSeek' }, ...routes().map(id => ({ id, name: piValue().providers[id].displayName ?? id }))],
      // The real pi-ai adapter lists no models for a route whose named key does not
      // resolve; `keylessListsNothing` makes this stand-in do the same.
      listModels: async (id) => {
        if (id === 'deepseek-official') return [{ id: 'deepseek-flash' }]
        const profile = piValue().providers[id]
        if (profile !== undefined && keylessListsNothing && profile.apiKeyEnv !== undefined && !store.has(profile.apiKeyEnv)) return []
        return profile?.models ?? []
      },
      listConfigurableProviders: () => [
        { provider: 'deepseek-official', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
        ...routes().map(id => ({ provider: id, displayName: piValue().providers[id].displayName ?? id, settingsNs: 'llm-pi-ai', settingsPath: ['providers', id], declared: true })),
      ],
      discoverModels: async () => [],
    },
  }
  return { services, store, writes }
}

function makeRt(services) {
  const listeners = new Map()
  const ctx = {
    on(name, listener) { listeners.set(name, listener); return () => listeners.delete(name) },
    get: name => services[name],
    llm: services.llm,
  }
  const rt = {
    ctx,
    state: structuredClone(TEAM),
    warned: [],
    updates: [],
    warn: (...args) => rt.warned.push(args),
    save: async () => { rt.saves = (rt.saves ?? 0) + 1 },
    botOf: id => rt.state.bots[id],
    updateBot: async (id, patch) => {
      if (patch.model !== undefined) { rt.state.bots[id].model = patch.model; rt.updates.push([id, patch.model]) }
      return rt.state.bots[id]
    },
  }
  installModels(rt)
  installProviders(rt)
  return rt
}

async function accountSetup(t, { config = {}, legacyCreate = false, keylessListsNothing = false } = {}) {
  const account = await startMockAccount({ legacyCreate })
  t.after(() => account.close())
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url, ...config })
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  const dsh = makeServices({ keylessListsNothing })
  const rt = makeRt(dsh.services)
  installAccount(rt)
  return { account, rt, ...dsh }
}

const providerOf = async rt => (await rt.providersView()).providers.find(provider => provider.id === ACCOUNT_PROVIDER)

test('without ANBOT_ACCOUNT the account leaves the host as it was', () => {
  delete process.env.ANBOT_ACCOUNT
  const dsh = makeServices()
  const rt = makeRt(dsh.services)
  installAccount(rt)
  assert.equal(rt.accountStatus, undefined)
  assert.equal(rt.accountSignIn, undefined)
  assert.deepEqual(dsh.writes, [])
})

test('a refused configuration is named and leaves the host as it was', () => {
  process.env.ANBOT_ACCOUNT = '{bad json'
  const dsh = makeServices()
  const rt = makeRt(dsh.services)
  installAccount(rt)
  delete process.env.ANBOT_ACCOUNT
  assert.equal(rt.accountStatus, undefined)
  assert.match(String(rt.warned[0]?.[1]), /not JSON/)
  assert.deepEqual(dsh.writes, [])
})

test('the address allows https, and http only on this machine', () => {
  assert.deepEqual(accountConfig({ name: 'Anbot', baseUrl: 'https://account.example/', defaultModel: 'm1' }), { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' })
  assert.equal(accountConfig({ name: 'Anbot', baseUrl: 'http://127.0.0.1:8871', defaultModel: 'm1' }).baseUrl, 'http://127.0.0.1:8871')
  assert.throws(() => accountConfig({ name: 'Anbot', baseUrl: 'http://account.example', defaultModel: 'm1' }), /https/)
  assert.throws(() => accountConfig({ name: 'Anbot', baseUrl: 'ftp://account.example', defaultModel: 'm1' }), /https/)
  assert.throws(() => accountConfig({ name: '', baseUrl: 'https://account.example', defaultModel: 'm1' }), /name/)
  assert.throws(() => accountConfig({ name: 'Anbot', baseUrl: 'https://account.example', defaultModel: '' }), /default model/)
  assert.equal(accountConfigFromEnv({}), undefined)
})

test('the models a configuration lists are trimmed, de-duplicated and kept to 500', () => {
  const base = { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' }
  assert.deepEqual(accountConfig({ ...base, models: [' m1 ', 'm2', 'm1'] }), { ...base, models: ['m1', 'm2'] })
  assert.equal('models' in accountConfig(base), false)
  const many = Array.from({ length: 501 }, (_, index) => `m${index}`)
  assert.equal(accountConfig({ ...base, defaultModel: 'm0', models: many }).models.length, 500)
  assert.throws(() => accountConfig({ ...base, models: 'm1' }), /lists its models as an array of ids/)
  assert.throws(() => accountConfig({ ...base, models: ['m1', ''] }), /lists its models as an array of ids/)
  assert.throws(() => accountConfig({ ...base, models: ['m1', 7] }), /lists its models as an array of ids/)
  assert.throws(() => accountConfig({ ...base, models: ['m2'] }), /The default model must be one of the listed models/)
})

test('before a sign-in nothing is set up and the status says so', async (t) => {
  const { rt, store, writes } = await accountSetup(t)
  // A configuration without models has no route before a sign-in.
  await rt.ensureBuiltinRoute()
  assert.equal(await providerOf(rt), undefined)
  const status = await rt.accountStatus()
  assert.equal(status.configured, true)
  assert.equal(status.name, 'Test account')
  assert.equal(status.signedIn, false)
  assert.equal(status.email, null)
  assert.equal(status.quota, null)
  assert.equal(status.keyConfigured, false)
  assert.equal(status.ready, false)
  assert.equal(status.step, null)
  assert.equal(status.reason, 'Sign in to your account')
  assert.deepEqual(status.model, { id: 'account-model-1', ref: 'anbot-account/account-model-1' })
  // No route is made and nothing is kept until the user signs in.
  assert.equal(await providerOf(rt), undefined)
  assert.equal(store.size, 0)
  assert.deepEqual(writes, [])
})

test('a configuration that lists models brings the route before a sign-in, without a key', async (t) => {
  const models = ['account-model-1', 'account-model-2']
  // A stand-in like the real adapter: the keyless route lists no models itself.
  const { rt, store } = await accountSetup(t, { config: { models }, keylessListsNothing: true })
  await rt.ensureBuiltinRoute()
  const provider = await providerOf(rt)
  assert.equal(provider.custom, true)
  assert.equal(provider.name, 'Test account')
  assert.deepEqual(provider.declaredModels.map(model => model.id), models)
  assert.deepEqual(provider.key, { configured: false, writable: true })
  // Nothing of a session is kept: only the route's address, as for a route a sign-in makes.
  assert.equal(store.size, 1)
  assert.equal(store.has(ACCOUNT_REFS.route), true)
  // The declared models stand in for the listing DSH cannot make without a key.
  const catalog = await rt.catalog({ fresh: true })
  assert.deepEqual(catalog.filter(entry => entry.needsKey).map(entry => entry.ref), models.map(id => `${ACCOUNT_PROVIDER}/${id}`))
  const status = await rt.accountStatus()
  assert.equal(status.signedIn, false)
  assert.equal(status.modelCount, 2)
  assert.equal(status.keyConfigured, false)
  // With the key, DSH lists them itself and they are usable.
  await rt.setProviderKey(ACCOUNT_PROVIDER, 'sk-test-ok')
  const listed = await rt.catalog({ fresh: true })
  assert.deepEqual(listed.filter(entry => entry.provider === ACCOUNT_PROVIDER).map(entry => [entry.ref, entry.needsKey !== true]), models.map(id => [`${ACCOUNT_PROVIDER}/${id}`, true]))
})

test('the built-in route is added once', async (t) => {
  const { rt, writes } = await accountSetup(t, { config: { models: ['account-model-1', 'account-model-2'] } })
  await rt.ensureBuiltinRoute()
  const adds = () => writes.filter(([ns, ops]) => ns === 'llm-pi-ai' && ops.some(op => op.op === 'set' && op.path.join('.') === `providers.${ACCOUNT_PROVIDER}`))
  assert.equal(adds().length, 1)
  await Promise.all([rt.ensureBuiltinRoute(), rt.ensureBuiltinRoute()])
  assert.equal(adds().length, 1)
  assert.equal((await rt.providersView()).providers.filter(provider => provider.id === ACCOUNT_PROVIDER).length, 1)
})

test('a sign-in keys the route the configuration brought instead of adding another', async (t) => {
  const { rt, store, writes, account } = await accountSetup(t, { config: { models: ['account-model-1', 'account-model-2'] } })
  await rt.ensureBuiltinRoute()
  // The route is recorded as made for this address, as a sign-in's own route is.
  assert.equal(store.get(ACCOUNT_REFS.route), account.url)
  const before = writes.length
  const status = await rt.accountSignIn(SIGN_IN)
  assert.equal(status.ready, true)
  assert.equal(status.keyConfigured, true)
  assert.equal(store.get('ANBOT_ACCOUNT_API_KEY') !== undefined, true)
  const provider = await providerOf(rt)
  assert.deepEqual(provider.key, { configured: true, writable: true })
  assert.deepEqual(provider.declaredModels.map(model => model.id), ['account-model-1', 'account-model-2'])
  const added = writes.slice(before).filter(([ns, ops]) => ns === 'llm-pi-ai' && ops.some(op => op.op === 'set' && op.path.join('.') === `providers.${ACCOUNT_PROVIDER}`))
  assert.equal(added.length, 0)
  assert.equal((await rt.providersView()).providers.filter(provider => provider.id === ACCOUNT_PROVIDER).length, 1)
})

test('with no team default, the built-in route\'s default model is the team default; one already set wins', async (t) => {
  const { rt } = await accountSetup(t, { config: { models: ['account-model-1', 'account-model-2'] } })
  await rt.ensureBuiltinRoute()
  // While the route has no key it cannot run, and the default stays where it was.
  assert.equal(await rt.defaultBotModel(), 'deepseek-official/deepseek-flash')
  await rt.setProviderKey(ACCOUNT_PROVIDER, 'sk-test-ok')
  // No status was read in this host yet: the default does not wait for one. The DeepSeek
  // route of this DSH is usable too; the packaged default comes first.
  assert.equal(await rt.defaultBotModel(), 'anbot-account/account-model-1')
  rt.state.prefs.defaultBotModel = 'deepseek-official/deepseek-flash'
  assert.equal(await rt.defaultBotModel(), 'deepseek-official/deepseek-flash')
})

test('a configuration whose models do not include the default model is refused, and the host is left as it was', () => {
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: 'https://account.example', models: ['account-model-2'] })
  const dsh = makeServices()
  const rt = makeRt(dsh.services)
  installAccount(rt)
  delete process.env.ANBOT_ACCOUNT
  assert.equal(rt.accountStatus, undefined)
  assert.match(String(rt.warned[0]?.[1]), /The default model must be one of the listed models/)
  assert.deepEqual(dsh.writes, [])
})

test('a code is sent to the email as it was typed, trimmed and in lower case', async (t) => {
  const { account, rt } = await accountSetup(t)
  assert.deepEqual(await rt.accountSendCode({ email: '  Smoke@Example.Test ' }), { sent: true })
  const sent = account.bodies.find(entry => entry.path === '/api/account/session/code')
  assert.deepEqual(sent?.body, { email: EMAIL })
  await assert.rejects(rt.accountSendCode({ email: 'not-an-email' }), /email/)
  await assert.rejects(rt.accountSendCode({}), /email/)
})

test('a code asked for too often is refused, and nothing is sent then', async (t) => {
  const { account, rt } = await accountSetup(t)
  for (let ask = 0; ask < 5; ask += 1) await rt.accountSendCode({ email: EMAIL })
  await assert.rejects(rt.accountSendCode({ email: EMAIL }), /Too many codes/)
  assert.equal(account.calls.filter(call => call.path === '/api/account/session/code').length, 6)
})

test('sign-in makes one credential, keys the route, lists the models and reads the real quota', async (t) => {
  const { account, rt, store, writes } = await accountSetup(t)
  const status = await rt.accountSignIn(SIGN_IN)
  assert.equal(status.signedIn, true)
  assert.equal(status.email, EMAIL)
  assert.deepEqual(status.quota, { remaining: 750000, used: 250000, unit: 'USD', perUnit: 500000 })
  assert.equal(status.modelCount, 2)
  assert.equal(status.keyConfigured, true)
  assert.equal(status.ready, true)
  assert.equal(status.reason, undefined)
  assert.equal(status.step, null)
  // One credential in Anbot's name, one that neither expires nor has a quota of its own.
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  const made = account.bodies.find(entry => entry.path === '/api/token/')
  assert.deepEqual(made?.body, { name: 'Anbot', expired_time: -1, unlimited_quota: true })
  // The route carries every model the service lists, the default first.
  const provider = await providerOf(rt)
  assert.equal(provider.name, 'Test account')
  assert.equal(provider.custom, true)
  assert.deepEqual(provider.declaredModels.map(model => model.id), ['account-model-1', 'account-model-2'])
  assert.deepEqual(provider.key, { configured: true, writable: true })
  assert.ok(writes.some(([ns, ops]) => ns === 'llm-pi-ai' && ops[0]?.value?.apiKeyEnv === 'ANBOT_ACCOUNT_API_KEY'))
  // The user did not pick a model: the first Main Bot opens on the default, and so does the team.
  assert.deepEqual(rt.updates, [['m1', 'anbot-account/account-model-1']])
  assert.equal(rt.state.prefs.defaultBotModel, 'anbot-account/account-model-1')
  // The session, the email and the credential's record are in DSH's credential store,
  // never in the team's state.
  assert.ok(store.has(ACCOUNT_REFS.access))
  assert.ok(store.has(ACCOUNT_REFS.refresh))
  assert.equal(store.get(ACCOUNT_REFS.email), EMAIL)
  assert.deepEqual(JSON.parse(store.get(ACCOUNT_REFS.token)), { id: 1, created: true })
  assert.equal(JSON.stringify(rt.state).includes('mock-'), false)
  assert.equal(JSON.stringify(status).includes('mock-'), false)
  assert.equal(JSON.stringify(status).includes('sk-'), false)
})

test('a Bot that already runs on a model is left alone', async (t) => {
  const { rt } = await accountSetup(t)
  rt.state.bots.m1.model = 'deepseek-official/deepseek-flash'
  await rt.accountSignIn(SIGN_IN)
  assert.deepEqual(rt.updates, [])
  assert.equal(rt.state.bots.m1.model, 'deepseek-official/deepseek-flash')
  assert.equal(rt.state.prefs.defaultBotModel, 'anbot-account/account-model-1')
})

test('while it runs, the status names the step that is on', async (t) => {
  const { rt } = await accountSetup(t)
  const seen = []
  let done = false
  const pending = rt.accountSignIn(SIGN_IN).finally(() => { done = true })
  for (let round = 0; round < 2000 && !done; round += 1) {
    const { step } = await rt.accountStatus()
    if (step !== null && seen.at(-1) !== step) seen.push(step)
    await new Promise(resolve => setImmediate(resolve))
  }
  await pending
  // The steps come in order; a fast one may be over between two looks.
  assert.deepEqual(['code', 'models', 'quota'].filter(step => seen.includes(step)), seen)
  assert.deepEqual(seen.slice(0, 2), ['code', 'models'])
  assert.equal((await rt.accountStatus()).step, null)
})

test('a wrong code stores nothing, makes no route and says why', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await assert.rejects(rt.accountSignIn({ email: EMAIL, code: '000000' }), /code is wrong/)
  assert.equal(store.size, 0)
  assert.deepEqual(account.tokens, [])
  assert.equal(await providerOf(rt), undefined)
  assert.equal(rt.state.prefs.defaultBotModel, undefined)
  assert.deepEqual(rt.updates, [])
  assert.equal((await rt.accountStatus()).signedIn, false)
})

test('an older service that returns the credential in the create answer is used too', async (t) => {
  const { account, rt } = await accountSetup(t, { legacyCreate: true })
  const status = await rt.accountSignIn(SIGN_IN)
  assert.equal(status.ready, true)
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  assert.equal(account.calls.filter(call => /\/api\/token\/\d+\/key$/.test(call.path)).length, 0)
})

test('signing out removes the credential Anbot made, clears the key and forgets the sign-in', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  const status = await rt.accountSignOut()
  assert.equal(status.signedIn, false)
  assert.equal(status.keyConfigured, false)
  assert.equal(status.email, null)
  assert.equal(status.quota, null)
  assert.equal(status.reason, 'Sign in to your account')
  assert.deepEqual(account.tokens, [])
  for (const ref of Object.values(ACCOUNT_REFS)) assert.equal(store.has(ref), false, ref)
  // The route itself stays, so the Bots find their models again on the next sign-in.
  assert.equal((await providerOf(rt)).key.configured, false)
  const again = await rt.accountSignIn(SIGN_IN)
  assert.equal(again.ready, true)
  assert.deepEqual(account.tokens, [{ id: 2, name: 'Anbot' }])
})

test('a credential made elsewhere is used but left alone on signing out', async (t) => {
  const { account, rt } = await accountSetup(t)
  // Anbot on another computer made it: the record of that is not here.
  await rt.accountSignIn(SIGN_IN)
  await rt.accountSignOut()
  // The first sign-in removed its own; make one as another computer would, then sign in here.
  const made = await fetch(`${account.url}/api/account/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(SIGN_IN) })
  const access = (await made.json()).data.access_token
  await fetch(`${account.url}/api/token/`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${String(access)}` }, body: JSON.stringify({ name: 'Anbot', expired_time: -1, unlimited_quota: true }) })
  const status = await rt.accountSignIn(SIGN_IN)
  assert.equal(status.ready, true)
  assert.deepEqual(account.tokens, [{ id: 2, name: 'Anbot' }])
  await rt.accountSignOut()
  assert.deepEqual(account.tokens, [{ id: 2, name: 'Anbot' }])
  assert.equal((await providerOf(rt)).key.configured, false)
})

test('an expired session is renewed; an expired renewal signs out', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  const renewed = await rt.accountStatus({ fresh: true })
  assert.equal(renewed.signedIn, true)
  assert.deepEqual(renewed.quota, { remaining: 750000, used: 250000, unit: 'USD', perUnit: 500000 })
  assert.ok(account.calls.some(call => call.path === '/api/account/session/refresh'))
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const ended = await rt.accountStatus({ fresh: true })
  assert.equal(ended.signedIn, false)
  assert.equal(ended.quota, null)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  assert.equal(store.has(ACCOUNT_REFS.refresh), false)
})

// A stand-in for the service that answers the renewal with one status and every other path with 401.
async function renewingWith(t, status) {
  const failing = createServer((request, response) => {
    response.writeHead(request.url === '/api/account/session/refresh' ? status : 401)
    response.end()
  })
  await new Promise(resolve => failing.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => failing.close(resolve)))
  return `http://127.0.0.1:${failing.address().port}`
}

test('a renewal that fails for any reason but the service\'s refusal keeps the sign-in', async (t) => {
  for (const status of [500, 502, 429]) {
    const { account, rt, store, services } = await accountSetup(t)
    await rt.accountSignIn(SIGN_IN)
    account.expireAccessTokens()
    const kept = await restarted(services, await renewingWith(t, status)).accountStatus({ fresh: true })
    assert.equal(kept.signedIn, true, `the renewal answered ${status}`)
    assert.equal(kept.unreachable, true)
    assert.equal(kept.quota, null)
    assert.equal(store.has(ACCOUNT_REFS.access), true)
    assert.equal(store.has(ACCOUNT_REFS.refresh), true)
  }
})

test('a renewal the service refuses ends the sign-in and keeps the route; a window that cannot write leaves the stored sign-in', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  const writable = restarted(services, await renewingWith(t, 403))
  const ended = await writable.accountStatus({ fresh: true })
  assert.equal(ended.signedIn, false)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  assert.equal(store.has(ACCOUNT_REFS.refresh), false)
  // The credential Anbot made for the route neither expires nor has a quota of its own:
  // the Bots go on working until the user signs out.
  assert.equal((await providerOf(writable)).key.configured, true)

  const other = await accountSetup(t)
  await other.rt.accountSignIn(SIGN_IN)
  other.account.expireAccessTokens()
  other.account.expireRefreshTokens()
  const reader = restarted(other.services, other.account.url)
  reader.readOnly = () => 'Another dsh has this Bot team open'
  const seen = await reader.accountStatus({ fresh: true })
  assert.equal(seen.signedIn, false)
  assert.equal(seen.quota, null)
  assert.equal(other.store.has(ACCOUNT_REFS.access), true)
  assert.equal(other.store.has(ACCOUNT_REFS.refresh), true)
})

test('a window that could not write asks the service again once it can', async (t) => {
  const { account, rt, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  // A service that refuses everything until it is told to answer again.
  let answering = false
  const asked = []
  const standIn = createServer((request, response) => {
    asked.push(request.url)
    const ok = answering && request.method === 'GET' && request.url === '/api/user/self'
    response.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
    response.end(ok ? JSON.stringify({ success: true, data: { email: EMAIL } }) : '')
  })
  await new Promise(resolve => standIn.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => standIn.close(resolve)))
  const reader = restarted(services, `http://127.0.0.1:${standIn.address().port}`)
  reader.readOnly = () => 'Another dsh has this Bot team open'
  assert.equal((await reader.accountStatus({ fresh: true })).signedIn, false)
  // The window can write again and the service answers: the sign-in that stayed stored stands.
  answering = true
  reader.readOnly = () => undefined
  const before = asked.length
  const back = await reader.accountStatus({ fresh: true })
  assert.ok(asked.length > before, 'the service was not asked again')
  assert.equal(back.signedIn, true)
  assert.equal(back.ready, true)
})

test('a lapsed window reads the stored sign-in again before it asks, so a sign-in made meanwhile is kept', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const reader = restarted(services, account.url)
  reader.readOnly = () => 'Another dsh has this Bot team open'
  assert.equal((await reader.accountStatus({ fresh: true })).signedIn, false)
  // The window that holds the team signed in again meanwhile; what it stored is in the shared store.
  assert.equal((await rt.accountSignIn(SIGN_IN)).signedIn, true)
  reader.readOnly = () => undefined
  const back = await reader.accountStatus({ fresh: true })
  assert.equal(back.signedIn, true)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
  assert.equal(store.has(ACCOUNT_REFS.refresh), true)
  assert.equal(store.has(ACCOUNT_REFS.email), true)
})

test('a window that signs in before any status read keeps the record that says Anbot made the credential', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  assert.equal((await rt.accountStatus({ fresh: true })).signedIn, false)
  // A restart, and the user signs in before anything reads the status.
  const fresh = restarted(services, account.url)
  assert.equal((await fresh.accountSignIn(SIGN_IN)).ready, true)
  assert.equal(JSON.parse(store.get(ACCOUNT_REFS.token)).created, true)
  await fresh.accountSignOut()
  assert.deepEqual(account.tokens, [])
})

test('what a window that could not write left stored is dropped once it can write and the service still refuses', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const reader = restarted(services, account.url)
  reader.readOnly = () => 'Another dsh has this Bot team open'
  assert.equal((await reader.accountStatus({ fresh: true })).signedIn, false)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
  reader.readOnly = () => undefined
  assert.equal((await reader.accountStatus({ fresh: true })).signedIn, false)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  assert.equal(store.has(ACCOUNT_REFS.refresh), false)
})

test('a sign-in that expired keeps the record of the credential Anbot made, so the next sign-out removes it', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  assert.equal((await rt.accountStatus({ fresh: true })).signedIn, false)
  // The route keeps its credential; the record that says Anbot made it stays with it.
  assert.equal(store.has(ACCOUNT_REFS.token), true)
  assert.equal((await providerOf(rt)).key.configured, true)
  await rt.accountSignIn(SIGN_IN)
  await rt.accountSignOut()
  assert.deepEqual(account.tokens, [])
  for (const ref of Object.values(ACCOUNT_REFS)) assert.equal(store.has(ref), false, ref)
})

// An address on this machine that nothing listens on.
const deadAddress = async () => {
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return `http://127.0.0.1:${port}`
}

// The same DSH started again: the sign-in is stored, the route is keyed.
const restarted = (services, baseUrl) => {
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl })
  const rt = makeRt(services)
  installAccount(rt)
  return rt
}

test('an account service that cannot be reached does not sign the user out', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  // An app that starts before its network is up asks the status once, and the service is not there.
  const offline = restarted(services, await deadAddress())
  const kept = await offline.accountStatus({ fresh: true })
  assert.equal(kept.signedIn, true)
  assert.equal(kept.email, EMAIL)
  assert.equal(kept.unreachable, true)
  assert.equal(kept.quota, null)
  assert.equal(kept.ready, true)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
  assert.equal(store.has(ACCOUNT_REFS.refresh), true)
  // The network up: the next start reads the account again, and nothing is made anew.
  const online = restarted(services, account.url)
  const back = await online.accountStatus()
  assert.equal(back.signedIn, true)
  assert.equal(back.unreachable, undefined)
  assert.deepEqual(back.quota, { remaining: 750000, used: 250000, unit: 'USD', perUnit: 500000 })
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
})

test('a service that fails without refusing the sign-in keeps it', async (t) => {
  const { rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  const broken = createServer((_request, response) => { response.writeHead(500); response.end() })
  await new Promise(resolve => broken.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => broken.close(resolve)))
  const status = await restarted(services, `http://127.0.0.1:${broken.address().port}`).accountStatus({ fresh: true })
  assert.equal(status.signedIn, true)
  assert.equal(status.unreachable, true)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
})

test('a service that could not be asked is left alone for a while', async (t) => {
  const { rt, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  const offline = restarted(services, await deadAddress())
  const realFetch = globalThis.fetch
  let asked = 0
  globalThis.fetch = (...args) => { asked += 1; return realFetch(...args) }
  t.after(() => { globalThis.fetch = realFetch })
  await offline.accountStatus()
  await offline.accountStatus()
  await offline.accountStatus()
  assert.equal(asked, 1)
  // A reader that insists, such as the account menu, is answered from the service each time.
  await offline.accountStatus({ fresh: true })
  assert.equal(asked, 2)
})

test('after a restart the account is still signed in and nothing is made again', async (t) => {
  const account = await startMockAccount()
  t.after(() => account.close())
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url })
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  const dsh = makeServices()
  const first = makeRt(dsh.services)
  installAccount(first)
  await first.accountSignIn(SIGN_IN)
  const second = makeRt(dsh.services)
  installAccount(second)
  const status = await second.accountStatus()
  assert.equal(status.signedIn, true)
  assert.equal(status.email, EMAIL)
  assert.equal(status.ready, true)
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  assert.equal(account.calls.filter(call => call.path === '/api/account/session').length, 1)
})

test('a quota is shown the way the service shows it, or as plain units', async (t) => {
  const { account, rt } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.setQuota(1_250_000, 0)
  account.setDisplay(false)
  const status = await rt.accountStatus({ fresh: true })
  assert.deepEqual(status.quota, { remaining: 1250000, used: 0, unit: 'tokens', perUnit: null })
})

test('a default model the service does not list changes no Bot and gives a reason', async (t) => {
  const { rt } = await accountSetup(t, { config: { defaultModel: 'absent-model' } })
  const status = await rt.accountSignIn(SIGN_IN)
  assert.equal(status.signedIn, true)
  assert.equal(status.ready, false)
  assert.equal(status.reason, 'The default model is not on this account')
  assert.equal(rt.state.prefs.defaultBotModel, undefined)
  assert.deepEqual(rt.updates, [])
  assert.equal(rt.state.bots.m1.model, undefined)
  // The route is there with the models the service does list, ready for the user to pick.
  assert.deepEqual((await providerOf(rt)).declaredModels.map(model => model.id), ['account-model-1', 'account-model-2'])
})

test('signing in again brings the key back and sets the default model on the Bot', async (t) => {
  const { rt } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  await rt.accountSignOut()
  const status = await rt.accountPrepare().catch(error => error.message)
  // Without a sign-in there is nothing to set up again.
  assert.equal(typeof status, 'string')
  assert.match(status, /Sign in first/)
  await rt.accountSignIn(SIGN_IN)
  assert.equal((await rt.accountPrepare()).ready, true)
  assert.equal((await providerOf(rt)).key.configured, true)
})

// The channel is where "user only" and "not on a reading host" are enforced.
function runtimeSetup(t, env) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-account-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  t.after(() => removeHome(home))
  process.env.DSH_HOME = home
  if (env === undefined) delete process.env.ANBOT_ACCOUNT
  else process.env.ANBOT_ACCOUNT = env
  t.after(() => { delete process.env.ANBOT_ACCOUNT; delete process.env.DSH_HOME })
  const dsh = makeServices()
  const ctx = fakeContext({ services: { settings: dsh.services.settings, credentials: dsh.services.credentials, llm: dsh.services.llm } })
  // providers.js reads `ctx.llm` directly as well as through the service.
  ctx.llm = dsh.services.llm
  const rt = createRuntime(ctx, { home })
  return { ctx, home, rt }
}

test('the channel refuses account writes from a remote device and from a reading host', async (t) => {
  const account = await startMockAccount()
  t.after(() => account.close())
  const { ctx, rt } = runtimeSetup(t, JSON.stringify({ ...CONFIG, baseUrl: account.url }))
  t.after(() => ctx.dispose())
  const remote = await rt.channelCall('account-sign-in', SIGN_IN, undefined, true)
  assert.equal(remote.ok, false)
  assert.equal(remote.error.message, 'The account is set up on the computer')
  // A reading host may read the status but not touch the account.
  rt.readOnly = () => 'Another dsh has this Bot team open'
  const read = await rt.channelCall('account-status', {})
  assert.equal(read.ok, true)
  assert.equal(read.value.configured, true)
  const refused = await rt.channelCall('account-send-code', { email: EMAIL })
  assert.equal(refused.ok, false)
  assert.equal(refused.error.message, 'Another dsh has this Bot team open')
})

test('the channel answers a status without an account service, and refuses its writes', async (t) => {
  const { ctx, rt } = runtimeSetup(t, undefined)
  t.after(() => ctx.dispose())
  const status = await rt.channelCall('account-status', {})
  assert.equal(status.ok, true)
  assert.equal(status.value.configured, false)
  assert.equal(status.value.signedIn, false)
  for (const [endpoint, body] of [['account-send-code', { email: EMAIL }], ['account-sign-in', SIGN_IN], ['account-sign-out', {}]]) {
    const answer = await rt.channelCall(endpoint, body)
    assert.equal(answer.ok, false, endpoint)
    assert.match(answer.error.message, /account service is not set up/)
  }
})
