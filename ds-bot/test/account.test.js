import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { boot, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { prepareProfile } from '@deepseek-ai/dsh/profile-boot'
import { createRuntime } from '../index.js'
import { install as installModels } from '../src/features/models/host/models.js'
import { install as installProviders } from '../src/features/models/host/providers.js'
import { ACCOUNT_PROVIDER, ACCOUNT_REFS, accountConfig, accountConfigFromEnv, install as installAccount } from '../src/features/account/host/account.js'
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

function runtimeWith(ctx) {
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

function makeRt(services) {
  const listeners = new Map()
  const ctx = {
    on(name, listener) { listeners.set(name, listener); return () => listeners.delete(name) },
    get: name => services[name],
    llm: services.llm,
  }
  return runtimeWith(ctx)
}

// `beforeInstall` may change the stand-in DSH; `afterInstall` runs before anything else gets a
// turn, so a test can join a call the install itself makes.
async function accountSetup(t, { config = {}, legacyCreate = false, accessOnBody = false, keylessListsNothing = false, beforeInstall, afterInstall } = {}) {
  const account = await startMockAccount({ legacyCreate, accessOnBody })
  // A test may close the service itself to see a host that cannot reach it.
  t.after(() => account.close().catch(() => {}))
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url, ...config })
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  const dsh = makeServices({ keylessListsNothing })
  beforeInstall?.(dsh)
  const rt = makeRt(dsh.services)
  installAccount(rt)
  afterInstall?.(rt)
  return { account, rt, ...dsh }
}

// A real DSH profile: its own settings service, config editor, credentials store and
// pi-ai routes, booted in this process. The packaged-route mark is read through DSH's
// own form projection, not the stand-in above.
async function realDsh(t, config = {}) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-account-real-'))
  const previousHome = process.env.DSH_HOME
  const previousAccount = process.env.ANBOT_ACCOUNT
  process.env.DSH_HOME = home
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: 'https://account.example', ...config })
  let host
  t.after(async () => {
    try { await host?.fiber.dispose() } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      if (previousAccount === undefined) delete process.env.ANBOT_ACCOUNT
      else process.env.ANBOT_ACCOUNT = previousAccount
      removeHome(home)
    }
  })
  const name = 'account-test'
  const profileDir = join(home, 'profiles', name)
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
    name: `dsh-profile-${name}`,
    private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
  }))
  // No HMR: the profile is booted without an app-ready owner. The spill store writes
  // under the home, so removing it removes every file the run made.
  writeFileSync(join(profileDir, 'cordis.patch.yml'), `- id: hmr\n  disabled: true\n- id: spill-local\n  config:\n    root: ${JSON.stringify(join(home, 'spill'))}\n`)
  const anchor = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/package.json'))
  const profile = prepareProfile(name)
  const profileContext = {
    name,
    dir: profile.dir,
    patchPath: profile.patchPath,
    installAnchor: anchor,
    startedBundles: profile.layers.map(layer => layer.packageName),
    cwd: home,
    home,
    overlays: [],
  }
  host = await boot('anbot-test', join(profile.dir, 'cordis.yml'), readProfilePatches('dsh', profileContext, profile), (ctx) => {
    ctx.provide('profileContext', profileContext)
  }, pathToFileURL(anchor).href)
  const rt = runtimeWith(host)
  installAccount(rt)
  return rt
}

const providerOf = async rt => (await rt.providersView()).providers.find(provider => provider.id === ACCOUNT_PROVIDER)
const routeAdds = writes => writes.filter(([ns, ops]) => ns === 'llm-pi-ai' && ops.some(op => op.op === 'set' && op.path.join('.') === `providers.${ACCOUNT_PROVIDER}`))
const routeWarnings = rt => rt.warned.filter(args => /account route/.test(String(args[0])))
// Waits for the mock to hold a request, which is a moment the test cannot time itself.
const until = async (condition) => {
  for (let i = 0; i < 400 && !condition(); i += 1) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(condition(), 'not reached in time')
}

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
  // The default is kept wherever it stands in the list, and comes first.
  const late = accountConfig({ ...base, defaultModel: 'm500', models: many })
  assert.deepEqual([late.models[0], late.models.length, late.models.includes('m0')], ['m500', 500, true])
  assert.throws(() => accountConfig({ ...base, models: [] }), /lists no models/)
  assert.throws(() => accountConfig({ ...base, models: 'm1' }), /lists its models as an array of ids/)
  assert.throws(() => accountConfig({ ...base, models: ['m1', ''] }), /lists its models as an array of ids/)
  assert.throws(() => accountConfig({ ...base, models: ['m1', 7] }), /lists its models as an array of ids/)
  assert.throws(() => accountConfig({ ...base, models: ['m2'] }), /The default model must be one of the listed models/)
})

test('a model id is one plain word of at most 200 characters, and so is the default model', () => {
  const base = { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' }
  const word = 'm'.repeat(200)
  assert.deepEqual(accountConfig({ ...base, models: [word, 'm1'] }), { ...base, models: ['m1', word] })
  for (const id of ['m 1', 'm\t1', 'm\n1', 'm\u00001', 'm\u200b1', 'm'.repeat(201)]) {
    assert.throws(() => accountConfig({ ...base, models: ['m1', id] }), /lists its models as an array of ids/, JSON.stringify(id))
    assert.throws(() => accountConfig({ ...base, defaultModel: id, models: [id] }), /single model id/, JSON.stringify(id))
  }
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
  // The providers page tells the user this route comes with the package.
  assert.equal(provider.packaged, true)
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

const MODELS = ['account-model-1', 'account-model-2']

test('a route that only a sign-in makes is not marked as the package\'s', async (t) => {
  const { rt } = await accountSetup(t)
  // Without a model list the install brings no route: the sign-in makes one, and a
  // removal before the next start is not undone by it.
  assert.equal((await rt.accountSignIn(SIGN_IN)).ready, true)
  const provider = await providerOf(rt)
  assert.equal(provider.packaged, undefined)
})

test('a route the user adds under the package\'s id is not marked as the package\'s', async (t) => {
  const { rt } = await accountSetup(t, { config: { models: MODELS } })
  await rt.ensureBuiltinRoute()
  await rt.removeProvider(ACCOUNT_PROVIDER)
  // The install would bring its own route back at the next start, but the route on the
  // page now is the user's, at their address, and is not the package's.
  await rt.addProvider({
    custom: true,
    provider: ACCOUNT_PROVIDER,
    name: 'My route',
    baseURL: 'https://mine.example/v1',
    api: 'openai-completions',
    models: [{ id: 'mine-1' }],
    askKey: true,
  })
  assert.equal((await providerOf(rt)).packaged, undefined)
})

test('a packaged route whose protocol was changed is not marked as the package\'s', async (t) => {
  const { rt } = await accountSetup(t, { config: { models: MODELS } })
  await rt.ensureBuiltinRoute()
  const settings = rt.ctx.get('settings')
  const section = settings.describe().find(item => item.ns === 'llm-pi-ai')
  await settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers', ACCOUNT_PROVIDER, 'api'], value: 'anthropic-messages' }], section.revision)
  assert.equal((await providerOf(rt)).packaged, undefined)
})

test('the real settings service marks the route the package brings', async (t) => {
  const rt = await realDsh(t, { models: MODELS })
  await rt.ensureBuiltinRoute()
  const provider = await providerOf(rt)
  assert.equal(provider.custom, true)
  // DSH's own settings projection keeps the address and protocol the install wrote.
  assert.equal(provider.packaged, true)
})

test('the built-in route is added once', async (t) => {
  const { rt, writes } = await accountSetup(t, { config: { models: MODELS } })
  await rt.ensureBuiltinRoute()
  assert.equal(routeAdds(writes).length, 1)
  await Promise.all([rt.ensureBuiltinRoute(), rt.ensureBuiltinRoute()])
  assert.equal(routeAdds(writes).length, 1)
  assert.equal((await rt.providersView()).providers.filter(provider => provider.id === ACCOUNT_PROVIDER).length, 1)
})

test('the route comes with the install, with no call made for it', async (t) => {
  const { rt, writes } = await accountSetup(t, { config: { models: MODELS } })
  await until(() => routeAdds(writes).length > 0)
  assert.equal(routeAdds(writes).length, 1)
  assert.equal((await rt.providersView()).providers.filter(provider => provider.id === ACCOUNT_PROVIDER).length, 1)
  assert.deepEqual(routeWarnings(rt), [])
})

test('calls made while the install\'s own is still on join it', async (t) => {
  const joined = []
  const { writes } = await accountSetup(t, { config: { models: MODELS }, afterInstall: rt => joined.push(rt.ensureBuiltinRoute(), rt.ensureBuiltinRoute()) })
  await Promise.all(joined)
  assert.equal(routeAdds(writes).length, 1)
})

test('where the address cannot be recorded the route is still brought, and the lack is warned of', async (t) => {
  // A window that cannot write this record.
  const { rt, store } = await accountSetup(t, {
    config: { models: MODELS },
    beforeInstall: (dsh) => {
      const set = dsh.services.credentials.set
      dsh.services.credentials.set = async (ref, value) => {
        if (ref === ACCOUNT_REFS.route) throw new Error('the store is read-only')
        return set(ref, value)
      }
    },
  })
  await rt.ensureBuiltinRoute()
  assert.deepEqual((await providerOf(rt))?.declaredModels.map(model => model.id), MODELS)
  assert.equal(store.has(ACCOUNT_REFS.route), false)
  assert.deepEqual(routeWarnings(rt).map(args => String(args[1])), ['the store is read-only'])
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

test('a provider read that fails keeps what the last good read knew, so a set-up card does not fall back', async (t) => {
  const { rt } = await accountSetup(t)
  assert.equal((await rt.accountSignIn(SIGN_IN)).ready, true)
  const providersView = rt.providersView
  rt.providersView = async () => { throw new Error('the provider service is busy') }
  const status = await rt.accountStatus()
  assert.equal(status.ready, true)
  assert.equal(status.keyConfigured, true)
  assert.equal(status.modelCount, 2)
  assert.equal(status.reason, undefined)
  // The next good read keeps it too.
  rt.providersView = providersView
  assert.equal((await rt.accountStatus()).ready, true)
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
  // The route itself stays, so the Bots find their models again on the next sign-in, and
  // with it the note of the address it was made for.
  for (const ref of Object.values(ACCOUNT_REFS).filter(ref => ref !== ACCOUNT_REFS.route)) assert.equal(store.has(ref), false, ref)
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
  assert.equal(ended.keyConfigured, false)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  assert.equal(store.has(ACCOUNT_REFS.refresh), false)
  // The credential could not be removed without a session: its record stays, so the next
  // sign-in finds it and a sign-out removes it then.
  assert.deepEqual(JSON.parse(store.get(ACCOUNT_REFS.token)), { id: 1, created: true })
  const back = await rt.accountSignIn(SIGN_IN)
  assert.equal(back.ready, true)
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  await rt.accountSignOut()
  assert.deepEqual(account.tokens, [])
})

test('a service that fails keeps the sign-in and shows no quota of an earlier read', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.fail('/api/user/self', 503)
  const broken = await rt.accountStatus({ fresh: true })
  assert.equal(broken.signedIn, true)
  assert.equal(broken.email, EMAIL)
  assert.equal(broken.quota, null)
  assert.equal(broken.ready, true)
  assert.equal(broken.reason, undefined)
  // Nothing of the sign-in is deleted by a read that failed: a refresh token cannot be made
  // again without a new code. (A finished setup keeps no reason.)
  for (const ref of Object.values(ACCOUNT_REFS).filter(ref => ref !== ACCOUNT_REFS.pending && ref !== ACCOUNT_REFS.user)) assert.equal(typeof store.get(ref), 'string', ref)
  account.heal()
  assert.deepEqual((await rt.accountStatus({ fresh: true })).quota, { remaining: 750000, used: 250000, unit: 'USD', perUnit: 500000 })
})

test('a renewal that fails keeps the sign-in; one the service refuses ends it', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.fail('/api/account/session/refresh', 503)
  const kept = await rt.accountStatus({ fresh: true })
  assert.equal(kept.signedIn, true)
  assert.equal(kept.quota, null)
  assert.equal(store.has(ACCOUNT_REFS.refresh), true)
  account.fail('/api/account/session/refresh', 401)
  const ended = await rt.accountStatus({ fresh: true })
  assert.equal(ended.signedIn, false)
  assert.equal(ended.keyConfigured, false)
  assert.equal(store.has(ACCOUNT_REFS.refresh), false)
})

test('a host that cannot reach the service keeps the sign-in', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  await account.close()
  const offline = await rt.accountStatus({ fresh: true })
  assert.equal(offline.signedIn, true)
  assert.equal(offline.email, EMAIL)
  assert.equal(offline.quota, null)
  assert.equal(offline.ready, true)
  assert.equal(offline.keyConfigured, true)
  for (const ref of Object.values(ACCOUNT_REFS).filter(ref => ref !== ACCOUNT_REFS.pending && ref !== ACCOUNT_REFS.user)) assert.equal(typeof store.get(ref), 'string', ref)
})

test('another address signs the first account out before it signs in', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  const firstKey = store.get('ANBOT_ACCOUNT_API_KEY')
  // A wrong code for another address costs the account that is signed in nothing.
  await assert.rejects(rt.accountSignIn({ email: 'second@example.test', code: '000000' }), /code is wrong/)
  assert.equal((await rt.accountStatus()).email, EMAIL)
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  const second = await rt.accountSignIn({ email: 'second@example.test', code: MOCK_CODE })
  assert.equal(second.signedIn, true)
  assert.equal(second.email, 'second@example.test')
  // The first account's credential went with its sign-in; the second has its own, and the
  // route runs on it.
  assert.deepEqual(account.tokens, [{ id: 2, name: 'Anbot' }])
  assert.deepEqual(JSON.parse(store.get(ACCOUNT_REFS.token)), { id: 2, created: true })
  assert.notEqual(store.get('ANBOT_ACCOUNT_API_KEY'), firstKey)
})

test('two sign-ins at once make one credential', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  const [first, second] = await Promise.all([rt.accountSignIn(SIGN_IN), rt.accountSignIn(SIGN_IN)])
  assert.equal(first.ready, true)
  assert.equal(second.ready, true)
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  assert.deepEqual(JSON.parse(store.get(ACCOUNT_REFS.token)), { id: 1, created: true })
})

test('a setup that did not finish is not called ready after a restart', async (t) => {
  const account = await startMockAccount()
  t.after(() => account.close().catch(() => {}))
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url })
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  const dsh = makeServices()
  const first = makeRt(dsh.services)
  installAccount(first)
  account.fail('/v1/models', 503)
  const status = await first.accountSignIn(SIGN_IN)
  assert.equal(status.signedIn, true)
  assert.equal(status.ready, false)
  assert.equal(status.reason, 'The model list could not be read')
  assert.equal(dsh.store.get(ACCOUNT_REFS.pending), 'The model list could not be read')
  account.heal()
  const second = makeRt(dsh.services)
  installAccount(second)
  const again = await second.accountStatus()
  assert.equal(again.ready, false)
  assert.equal(again.reason, 'The model list could not be read')
  const done = await second.accountPrepare()
  assert.equal(done.ready, true)
  assert.equal(dsh.store.has(ACCOUNT_REFS.pending), false)
  assert.deepEqual(second.updates, [['m1', 'anbot-account/account-model-1']])
})

test('a retry that fails keeps a reason, and a later read does not call the setup ready', async (t) => {
  const account = await startMockAccount()
  t.after(() => account.close().catch(() => {}))
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url })
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  const dsh = makeServices()
  const first = makeRt(dsh.services)
  installAccount(first)
  account.fail('/v1/models', 503)
  await first.accountSignIn(SIGN_IN)
  account.heal()
  const second = makeRt(dsh.services)
  installAccount(second)
  // The retry fails where the credential is found, before the models are read. As after a
  // sign-in, it ends with a status that says why, not with an error.
  account.fail('/api/token/', 503)
  const failed = await second.accountPrepare()
  assert.equal(failed.signedIn, true)
  assert.equal(failed.ready, false)
  assert.equal(failed.reason, 'The account service did not answer')
  account.heal()
  const kept = await second.accountStatus()
  assert.equal(kept.ready, false)
  assert.equal(kept.reason, 'The account service did not answer')
  assert.equal(dsh.store.get(ACCOUNT_REFS.pending), 'The account service did not answer')
  assert.deepEqual(second.updates, [])
  const done = await second.accountPrepare()
  assert.equal(done.ready, true)
  assert.equal(dsh.store.has(ACCOUNT_REFS.pending), false)
  assert.deepEqual(second.updates, [['m1', 'anbot-account/account-model-1']])
})

test('a sign-in the service ends while it is being set up is over, and the caller hears why', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  // The code is accepted, and the first read after it is refused as an ended sign-in is.
  account.hold('/api/user/self')
  const signing = rt.accountSignIn(SIGN_IN)
  await until(() => account.held.includes('/api/user/self'))
  account.expireAccessTokens()
  account.expireRefreshTokens()
  account.release('/api/user/self')
  await assert.rejects(signing, /sign-in expired/)
  const after = await rt.accountStatus()
  assert.equal(after.signedIn, false)
  assert.equal(after.keyConfigured, false)
  for (const ref of [ACCOUNT_REFS.access, ACCOUNT_REFS.refresh, ACCOUNT_REFS.email, ACCOUNT_REFS.pending]) assert.equal(store.has(ref), false, ref)
})

test('a quota that could not be read is asked for again after a rest, and a setup that reads it leaves nothing unread', async (t) => {
  const { account, rt } = await accountSetup(t)
  const reads = () => account.calls.filter(call => call.path === '/api/user/self').length
  const QUOTA = { remaining: 750000, used: 250000, unit: 'USD', perUnit: 500000 }
  // At the sign-in itself: the models are the account's, and only the quota is missing.
  account.fail('/api/user/self', 503)
  const signed = await rt.accountSignIn(SIGN_IN)
  assert.equal(signed.ready, true)
  assert.equal(signed.quota, null)
  assert.equal(signed.reason, undefined)
  // After a failure, a read that is not asked for fresh waits; one that is asks at once.
  account.heal()
  const before = reads()
  assert.equal((await rt.accountStatus()).quota, null)
  assert.equal(reads(), before)
  assert.deepEqual((await rt.accountStatus({ fresh: true })).quota, QUOTA)
  // A read that failed, then a setup that reads the quota again.
  account.fail('/api/user/self', 503)
  assert.equal((await rt.accountStatus({ fresh: true })).quota, null)
  account.heal()
  assert.equal((await rt.accountPrepare()).ready, true)
  assert.deepEqual((await rt.accountStatus()).quota, QUOTA)
})

test('a status read that the service answers after another sign-in changes nothing of it', async (t) => {
  const { account, rt, store } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  // The first account's read is on its way when the user signs in as another address. What
  // comes back is the first account's: it does not stand in for the second's.
  account.hold('/api/user/self')
  const stale = rt.accountStatus({ fresh: true })
  await until(() => account.held.includes('/api/user/self'))
  const second = await rt.accountSignIn({ email: 'second@example.test', code: MOCK_CODE })
  assert.equal(second.email, 'second@example.test')
  account.release('/api/user/self')
  await stale
  const shown = await rt.accountStatus()
  assert.equal(shown.signedIn, true)
  assert.equal(shown.email, 'second@example.test')
  // A read of the second account's that fails the way an ended sign-in does, after the user
  // signed out and in as a third: the third keeps its session and the route keeps its key.
  account.hold('/api/user/self')
  const failing = rt.accountStatus({ fresh: true })
  await until(() => account.held.includes('/api/user/self'))
  await rt.accountSignOut()
  const third = await rt.accountSignIn({ email: 'third@example.test', code: MOCK_CODE })
  assert.equal(third.ready, true)
  account.expireAccessTokens()
  account.fail('/api/account/session/refresh', 403)
  account.release('/api/user/self')
  await failing
  account.heal()
  assert.equal((await providerOf(rt)).key.configured, true)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
  assert.equal(store.has(ACCOUNT_REFS.refresh), true)
  const after = await rt.accountStatus({ fresh: true })
  assert.equal(after.signedIn, true)
  assert.equal(after.email, 'third@example.test')
})

test('a route made for another address of the service is made anew, with or without a record of its address', async (t) => {
  const account = await startMockAccount()
  t.after(() => account.close().catch(() => {}))
  const dsh = makeServices()
  const route = async () => (await dsh.services.settings.describe()).find(ns => ns.ns === 'llm-pi-ai').value.providers[ACCOUNT_PROVIDER]
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url })
  t.after(() => { delete process.env.ANBOT_ACCOUNT })
  const other = account.url.replace('127.0.0.1', 'localhost')
  for (const recorded of [true, false]) {
    process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: account.url })
    dsh.store.delete(ACCOUNT_REFS.route)
    const first = makeRt(dsh.services)
    installAccount(first)
    await first.accountSignIn(SIGN_IN)
    assert.equal((await route()).baseURL, `${account.url}/v1`)
    // A later build names the same service at another address. An older one made the route
    // without recording its address.
    if (!recorded) dsh.store.delete(ACCOUNT_REFS.route)
    process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl: other })
    const later = makeRt(dsh.services)
    installAccount(later)
    const status = await later.accountSignIn(SIGN_IN)
    assert.equal(status.ready, true)
    assert.equal((await route()).baseURL, `${other}/v1`)
    assert.equal(dsh.store.get(ACCOUNT_REFS.route), other)
  }
  // The same credential, found again; none was made.
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
})

test('the account route asks for a two-minute stream idle bound, and an older route gets it back', async (t) => {
  const { rt, services, store } = await accountSetup(t)
  const route = async () => (await services.settings.describe()).find(ns => ns.ns === 'llm-pi-ai').value.providers[ACCOUNT_PROVIDER]
  await rt.accountSignIn(SIGN_IN)
  // DSH's pi-ai adapter waits five minutes for one silent stream read by default, which a
  // user reads as a frozen turn; Anbot's own route asks for two.
  const made = await route()
  assert.equal(made.streamIdleTimeoutMs, 120_000)
  // A route made by an older build has no bound. The next sign-in adds it in place: the key,
  // the address and the models stay exactly as they were.
  const section = (await services.settings.describe()).find(ns => ns.ns === 'llm-pi-ai')
  await services.settings.mutate('llm-pi-ai', [{ op: 'delete', path: ['providers', ACCOUNT_PROVIDER, 'streamIdleTimeoutMs'] }], section.revision)
  assert.equal((await route()).streamIdleTimeoutMs, undefined)
  const later = makeRt(services)
  installAccount(later)
  await later.accountSignIn(SIGN_IN)
  const repaired = await route()
  assert.equal(repaired.streamIdleTimeoutMs, 120_000)
  assert.equal(repaired.baseURL, made.baseURL)
  assert.deepEqual(repaired.models, made.models)
  assert.equal(store.has(repaired.apiKeyEnv), true)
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

test('a remote device and a reading host end no sign-in, and the device asks the service for nothing new', async (t) => {
  const account = await startMockAccount()
  t.after(() => account.close().catch(() => {}))
  const { ctx, rt } = runtimeSetup(t, JSON.stringify({ ...CONFIG, baseUrl: account.url }))
  t.after(() => ctx.dispose())
  await rt.channelCall('account-sign-in', SIGN_IN)
  const reads = () => account.calls.filter(call => call.path === '/api/user/self').length
  const before = reads()
  const remote = await rt.channelCall('account-status', { fresh: true }, undefined, true)
  assert.equal(remote.value.signedIn, true)
  assert.equal(reads(), before)
  // Even a service that has ended the sign-in makes a reading host delete nothing: the host
  // that holds the Bot team does that.
  rt.readOnly = () => 'Another dsh has this Bot team open'
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const kept = await rt.channelCall('account-status', { fresh: true })
  assert.equal(kept.value.signedIn, true)
  assert.equal(kept.value.quota, null)
  assert.equal(typeof (await ctx.get('credentials').resolve(ACCOUNT_REFS.access))?.value, 'string')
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

// A second window on the same team: the same store and the same route, a session of its own.
const secondWindow = (services, baseUrl) => {
  process.env.ANBOT_ACCOUNT = JSON.stringify({ ...CONFIG, baseUrl })
  const rt = makeRt(services)
  installAccount(rt)
  return rt
}

test('a window that could not write reads the stored sign-in again before it asks, so a sign-in made meanwhile is kept', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const other = secondWindow(services, account.url)
  other.readOnly = () => 'Another dsh has this Bot team open'
  assert.equal((await other.accountStatus({ fresh: true })).signedIn, true)
  // The window that holds the team signed in again meanwhile; what it stored is in the shared store.
  assert.equal((await rt.accountSignIn(SIGN_IN)).signedIn, true)
  // The second window comes to hold the team and asks again: it goes by what is stored now, not
  // by the session it remembers, which the service refused.
  other.readOnly = () => undefined
  const back = await other.accountStatus({ fresh: true })
  assert.equal(back.signedIn, true)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
  assert.equal(store.has(ACCOUNT_REFS.refresh), true)
  assert.equal(store.has(ACCOUNT_REFS.email), true)
  assert.equal((await providerOf(other)).key.configured, true)
})

test('a window that could not write ends the sign-in itself once it can, when the service still refuses what is stored', async (t) => {
  const { account, rt, store, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const other = secondWindow(services, account.url)
  other.readOnly = () => 'Another dsh has this Bot team open'
  assert.equal((await other.accountStatus({ fresh: true })).signedIn, true)
  assert.equal(store.has(ACCOUNT_REFS.access), true)
  other.readOnly = () => undefined
  assert.equal((await other.accountStatus({ fresh: true })).signedIn, false)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  assert.equal(store.has(ACCOUNT_REFS.refresh), false)
  assert.equal((await providerOf(other)).key.configured, false)
})

test('a window that reads the stored sign-in again shows the account it names, not the one it remembers', async (t) => {
  const { account, rt, services } = await accountSetup(t)
  await rt.accountSignIn(SIGN_IN)
  const other = secondWindow(services, account.url)
  // It read the first account itself.
  assert.equal((await other.accountStatus({ fresh: true })).email, EMAIL)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  other.readOnly = () => 'Another dsh has this Bot team open'
  await other.accountStatus({ fresh: true })
  // The window that holds the team signs in as another address meanwhile.
  assert.equal((await rt.accountSignIn({ email: 'second@example.test', code: MOCK_CODE })).signedIn, true)
  // Asked again without insisting: the service is left alone for a while, so what is shown is
  // what is stored.
  other.readOnly = () => undefined
  const back = await other.accountStatus()
  assert.equal(back.email, 'second@example.test')
  assert.equal(back.quota, null)
})

test('a window that reads the stored sign-in again makes no use of the credential it remembers', async (t) => {
  const { account, rt, services, store } = await accountSetup(t)
  const other = secondWindow(services, account.url)
  // It made the first account's credential itself, so it remembers that credential's key.
  assert.equal((await other.accountSignIn(SIGN_IN)).ready, true)
  const firstKey = store.get('ANBOT_ACCOUNT_API_KEY')
  account.expireAccessTokens()
  account.expireRefreshTokens()
  other.readOnly = () => 'Another dsh has this Bot team open'
  assert.equal((await other.accountStatus({ fresh: true })).signedIn, true)
  // The window that holds the team signs in again, signs out, which removes the credential,
  // and signs in once more, which makes another: the key this window remembers is of none.
  assert.equal((await rt.accountSignIn(SIGN_IN)).ready, true)
  await rt.accountSignOut()
  assert.deepEqual(account.tokens, [])
  assert.equal((await rt.accountSignIn(SIGN_IN)).ready, true)
  const nowKey = store.get('ANBOT_ACCOUNT_API_KEY')
  assert.notEqual(nowKey, firstKey)
  other.readOnly = () => undefined
  assert.equal((await other.accountStatus({ fresh: true })).signedIn, true)
  // A setup it runs now goes by the credential that is stored, not by the one it remembers.
  const again = await other.accountPrepare()
  assert.equal(again.ready, true)
  assert.equal(store.get('ANBOT_ACCOUNT_API_KEY'), nowKey)
})

// A package that signs in with a username and a password: the account is made in the app,
// the service's short access is renewed with its cookie, and the password is not kept.
const PASSWORD = { signIn: 'password' }
const SECRET = 'correct-horse-1'

test('a configuration signs in with a code or a password, and nothing else', () => {
  assert.equal(accountConfig({ ...CONFIG, baseUrl: 'https://account.example', signIn: 'password' }).signIn, 'password')
  assert.equal(accountConfig({ ...CONFIG, baseUrl: 'https://account.example' }).signIn, undefined)
  assert.throws(() => accountConfig({ ...CONFIG, baseUrl: 'https://account.example', signIn: 'magic' }), /code or a password/)
})

test('a password account is made in the app, signed in, keyed and shows its real quota', async (t) => {
  const { account, rt, store } = await accountSetup(t, { config: PASSWORD })
  const before = await rt.accountStatus()
  assert.equal(before.signIn, 'password')
  assert.equal(before.emailRequired, false)
  assert.equal(before.signedIn, false)
  await assert.rejects(rt.accountRegister({ username: 'anbot-test', password: 'short' }), /8 to 20/)
  await assert.rejects(rt.accountRegister({ username: 'has space', password: SECRET }), /20 characters/)
  const status = await rt.accountRegister({ username: 'anbot-test', password: SECRET })
  assert.equal(status.signedIn, true)
  assert.equal(status.email, 'anbot-test')
  assert.equal(status.ready, true)
  assert.equal(status.keyConfigured, true)
  assert.deepEqual(status.quota, { remaining: 750000, used: 250000, unit: 'USD', perUnit: 500000 })
  assert.deepEqual(account.tokens, [{ id: 1, name: 'Anbot' }])
  assert.equal(rt.state.prefs.defaultBotModel, 'anbot-account/account-model-1')
  // The access, the renewal cookie and the account's number are kept in DSH's credentials;
  // the password nowhere.
  assert.ok(store.has(ACCOUNT_REFS.access))
  assert.ok(store.has(ACCOUNT_REFS.user))
  assert.match(store.get(ACCOUNT_REFS.refresh), /^new_api_refresh=/)
  assert.equal([...store.values()].some(value => String(value).includes(SECRET)), false)
  assert.equal(JSON.stringify(rt.state).includes(SECRET), false)
  assert.equal(JSON.stringify(status).includes('mock-'), false)
  // The key the service keeps without its prefix reaches the model service with one.
  assert.equal(store.get('ANBOT_ACCOUNT_API_KEY')?.startsWith('sk-mock-'), true)
  // A name that is taken is said so.
  await assert.rejects(rt.accountRegister({ username: 'anbot-test', password: SECRET }), /That username is taken/)
})

test('a password sign-in with a wrong password stores nothing; a right one makes the credential again', async (t) => {
  const { account, rt, store } = await accountSetup(t, { config: PASSWORD })
  await rt.accountRegister({ username: 'anbot-test', password: SECRET })
  await rt.accountSignOut()
  assert.deepEqual(account.tokens, [])
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  assert.equal(store.has(ACCOUNT_REFS.user), false)
  await assert.rejects(rt.accountLogin({ username: 'anbot-test', password: 'wrong-password' }), /username or password is wrong/)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
  const status = await rt.accountLogin({ username: ' anbot-test ', password: SECRET })
  assert.equal(status.signedIn, true)
  assert.equal(status.ready, true)
  assert.equal(account.tokens.length, 1)
  // A fresh read asks the service with the kept access and the account's number.
  const fresh = await rt.accountStatus({ fresh: true })
  assert.equal(fresh.signedIn, true)
  assert.equal(fresh.quota.remaining, 750000)
})

test('a code package refuses the password calls', async (t) => {
  const { rt } = await accountSetup(t)
  await assert.rejects(rt.accountLogin({ username: 'x', password: SECRET }), /Sign in with your email/)
  await assert.rejects(rt.accountRegister({ username: 'x', password: SECRET }), /Sign in with your email/)
  assert.equal((await rt.accountStatus()).signIn, undefined)
})

test('a password sign-in renews its access with the kept cookie, and one the service refuses ends', async (t) => {
  const { account, rt, store } = await accountSetup(t, { config: PASSWORD })
  await rt.accountRegister({ username: 'anbot-test', password: SECRET })
  const first = store.get(ACCOUNT_REFS.refresh)
  account.expireAccessTokens()
  const renewed = await rt.accountStatus({ fresh: true })
  assert.equal(renewed.signedIn, true)
  assert.equal(renewed.quota.remaining, 750000)
  // The service changed the cookie at the renewal; the new one is kept.
  assert.notEqual(store.get(ACCOUNT_REFS.refresh), first)
  account.expireAccessTokens()
  account.expireRefreshTokens()
  const ended = await rt.accountStatus({ fresh: true })
  assert.equal(ended.signedIn, false)
  assert.equal(store.has(ACCOUNT_REFS.access), false)
})

test('a password account whose own group serves no model runs its credential in a group that serves the default', async (t) => {
  const { account, rt } = await accountSetup(t, { config: PASSWORD })
  account.setServing(['stable'])
  const status = await rt.accountRegister({ username: 'anbot-test', password: SECRET })
  assert.equal(status.ready, true)
  assert.deepEqual(account.tokenGroups, ['stable'])
})

test('a password sign-in reads access_token from the body and the id at data.user.id, and ignores the removed token route', async (t) => {
  const { account, rt } = await accountSetup(t, { config: PASSWORD, accessOnBody: true })
  const status = await rt.accountRegister({ username: 'anbot-test', password: SECRET })
  assert.equal(status.signedIn, true)
  assert.equal(status.ready, true)
  assert.equal(status.email, 'anbot-test')
  assert.equal(account.calls.some(call => call.path === '/api/user/token' || call.path.startsWith('/api/user/token/')), false)
  assert.ok(account.calls.some(call => call.method === 'GET' && call.path === '/api/token/'))
  assert.ok(account.calls.some(call => call.method === 'POST' && call.path === '/api/user/login'))
})

test('too many password sign-ins are said as that, not as a wrong password', async (t) => {
  const { account, rt } = await accountSetup(t, { config: PASSWORD })
  account.fail('/api/user/login', 429)
  await assert.rejects(rt.accountLogin({ username: 'anbot-test', password: SECRET }), /Too many sign-in attempts/)
})
