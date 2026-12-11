import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { install as installStorage, registerStorageProvider } from '../src/host/storage/index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 },
    p1: { id: 'p1', sessionId: 'p1', name: 'Writer', role: '', instructions: '', createdAt: 2, workDir: '/work/team' },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

// A whole host over a temporary data home, with every route it registers kept.
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsb-storage-rt-'))
  const dshHome = join(root, 'dsh')
  const home = join(dshHome, 'bot')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  mkdirSync(join(dshHome, 'cache', 'host-packages'), { recursive: true })
  writeFileSync(join(dshHome, 'cache', 'host-packages', 'pack.tgz'), Buffer.alloc(64, 1))
  mkdirSync(join(dshHome, 'attachments', 'v1'), { recursive: true })
  writeFileSync(join(dshHome, 'attachments', 'v1', 'a.png'), Buffer.alloc(32, 1))
  process.env.DSH_HOME = dshHome
  const ctx = fakeContext()
  const routes = []
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { routes.push(route); return register(route) }
  const rt = createRuntime(ctx, { home })
  // DSH's bridge allows a path once, so the page's route carries both methods.
  const route = method => routes.find(one => one.path === '/api/bot/storage' && one.methods.includes(method))
  const post = async (body) => (await route('POST').fetch(new Request('http://localhost/api/bot/storage', { method: 'POST', body: JSON.stringify(body) }))).json()
  const get = async () => (await route('GET').fetch(new Request('http://localhost/api/bot/storage'))).json()
  t.after(async () => {
    await ctx.dispose()
    delete process.env.DSH_HOME
    removeHome(root)
  })
  return { root, dshHome, home, ctx, routes, rt, get, post }
}

test('every module puts its own data on the page without the core knowing its folders', async (t) => {
  const { rt } = setup(t)
  const ids = rt.storage.list().map(provider => provider.id)
  assert.ok(ids.includes('core:sessions'), ids.join(','))
  assert.ok(ids.includes('usage:usage-db'), ids.join(','))
  assert.ok(ids.includes('tasks:task-records'), ids.join(','))
  assert.ok(ids.includes('plugins:plugin-data'), ids.join(','))
  assert.ok(ids.includes('files:worktrees'), ids.join(','))
  assert.ok(ids.includes('insights:turn-ledger'), ids.join(','))
  // Every row explains itself: what it costs to clean, or why it cannot be cleaned.
  for (const provider of rt.storage.list()) {
    assert.equal(typeof provider.what, 'string', provider.id)
    if (typeof provider.clean === 'function') assert.equal(typeof provider.loss, 'string', provider.id)
    else assert.equal(typeof provider.noCleanBecause, 'string', provider.id)
  }
})

test('the page reads a summary and the kinds add up to the total', async (t) => {
  const { get, post } = setup(t)
  const read = await get()
  assert.equal(read.ok, true, JSON.stringify(read))
  const summary = read.value
  assert.equal(summary.categories.length, 6)
  assert.equal(Math.round(summary.categories.reduce((sum, category) => sum + category.bytes, 0)), summary.total)
  assert.ok(summary.total >= 96, String(summary.total))
  assert.deepEqual(summary.prefs, { smartClean: false })
  assert.equal(summary.categories.find(category => category.id === 'cache').bytes >= 64, true)
  const recounted = await post({ action: 'recount' })
  assert.equal(recounted.ok, true)
})

test('the clean-up a row offers is run by its own provider, and confirmation is asked first', async (t) => {
  const { post, dshHome } = setup(t)
  // Attachments need a confirmation: refused without it, cleaned with it.
  const refused = await post({ action: 'clean', id: 'core:attachments' })
  assert.equal(refused.ok, false)
  assert.match(refused.error.message, /confirmation/)
  assert.equal(existsSync(join(dshHome, 'attachments', 'v1', 'a.png')), true)
  const cleaned = await post({ action: 'clean', id: 'core:attachments', confirm: true })
  assert.equal(cleaned.ok, true, JSON.stringify(cleaned))
  assert.equal(existsSync(join(dshHome, 'attachments', 'v1', 'a.png')), false)
  // A row nothing can clean refuses with the provider's own reason.
  const sessions = await post({ action: 'clean', id: 'core:sessions', confirm: true })
  assert.equal(sessions.ok, false)
  assert.match(sessions.error.message, /conversation/)
})

test('the smart-clean switch is saved where the next start reads it', async (t) => {
  const { post, home } = setup(t)
  const answer = await post({ action: 'smart', on: true })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.prefs, { smartClean: true })
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'storage.json'), 'utf8')), { smartClean: true })
  const off = await post({ action: 'smart', on: false })
  assert.deepEqual(off.value.prefs, { smartClean: false })
})

test('an unknown row, action or folder is refused instead of guessing', async (t) => {
  const { post } = setup(t)
  const unknownRow = await post({ action: 'reveal', id: 'nothing:here' })
  assert.equal(unknownRow.ok, false)
  const unknownAction = await post({ action: 'delete-everything' })
  assert.equal(unknownAction.ok, false)
  assert.match(unknownAction.error.message, /Unknown storage action/)
  // A folder that is not there yet is refused, not opened.
  const missing = await post({ action: 'reveal', id: 'tasks:task-records' })
  assert.equal(missing.ok, false)
})

// The install order of the plugin is not this page's business: a module may sit before the core,
// so its provider waits in rt.pendingStorageProviders until the core installs and adopts it.
test('a provider registered before the core installs waits for it, then goes on the page', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsb-storage-early-'))
  const dshHome = join(root, 'dsh')
  const home = join(dshHome, 'bot')
  mkdirSync(home, { recursive: true })
  t.after(() => removeHome(root))
  const rt = { dshHome, home, warn() {} }
  registerStorageProvider(rt, {
    id: 'early:one',
    name: 'Early',
    category: 'cache',
    what: 'Data of a module that installed before the core.',
    unit: 'file',
    noCleanBecause: 'Nothing here can be cleaned up.',
    measure: async () => ({ bytes: 7, items: 1 }),
  })
  // Before the core installs there is no registry to hold it.
  assert.equal(rt.storage, undefined)
  assert.deepEqual(rt.pendingStorageProviders.map(provider => provider.id), ['early:one'])
  installStorage(rt)
  assert.notEqual(rt.storage, undefined)
  assert.equal(rt.storage.get('early:one').name, 'Early')
  // Nothing is left waiting once the core has taken it.
  assert.equal(rt.pendingStorageProviders, undefined)
  // A module that installs later registers straight into the registry.
  registerStorageProvider(rt, {
    id: 'late:two',
    name: 'Late',
    category: 'cache',
    what: 'Data of a module that installed after the core.',
    unit: 'file',
    noCleanBecause: 'Nothing here can be cleaned up.',
    measure: async () => ({ bytes: 5 }),
  })
  assert.equal(rt.storage.get('late:two').name, 'Late')
  assert.equal(rt.pendingStorageProviders, undefined)
  // Both sit on the page beside the rows the core owns.
  const summary = await rt.storage.measure()
  const ids = summary.providers.map(row => row.id)
  assert.ok(ids.includes('early:one'), ids.join(','))
  assert.ok(ids.includes('late:two'), ids.join(','))
  assert.ok(ids.includes('core:sessions'), ids.join(','))
  assert.equal(summary.total, 12)
})
