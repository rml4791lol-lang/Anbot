import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCoreProviders } from '../src/host/storage/providers.js'
import { createStorageRegistry } from '../src/host/storage/registry.js'
import { removeHome } from './tmp-home.mjs'

// A data home laid out the way DSH leaves one, small enough to walk in a test.
function fakeHome(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsb-storage-'))
  const dshHome = join(root, 'dsh')
  const home = join(dshHome, 'bot')
  mkdirSync(join(dshHome, 'sessions', 'proj', 'session-1'), { recursive: true })
  writeFileSync(join(dshHome, 'sessions', 'proj', 'session-1', 'events.jsonl'), 'x'.repeat(100))
  mkdirSync(join(dshHome, 'sessions', 'proj', 'session-2'), { recursive: true })
  writeFileSync(join(dshHome, 'sessions', 'proj', 'session-2', 'events.jsonl'), 'x'.repeat(50))
  mkdirSync(join(dshHome, 'attachments', 'v1'), { recursive: true })
  writeFileSync(join(dshHome, 'attachments', 'v1', 'a.png'), Buffer.alloc(200, 1))
  mkdirSync(join(dshHome, 'cache', 'host-packages'), { recursive: true })
  writeFileSync(join(dshHome, 'cache', 'host-packages', 'pack.tgz'), Buffer.alloc(70, 1))
  mkdirSync(join(dshHome, 'backups', 'rc5-upgrade'), { recursive: true })
  writeFileSync(join(dshHome, 'backups', 'rc5-upgrade', 'keep.txt'), Buffer.alloc(30, 1))
  mkdirSync(join(home, 'logs'), { recursive: true })
  t.after(() => removeHome(root))
  return { root, dshHome, home }
}

const byId = (list, id) => list.find(provider => provider.id === id)

test('the core providers measure the folders they own, and count what is in them', async (t) => {
  const { dshHome, home } = fakeHome(t)
  const providers = createCoreProviders({ dshHome, home })
  const sessions = await byId(providers, 'core:sessions').measure()
  assert.equal(sessions.bytes, 150)
  // Two sessions in one project folder.
  assert.equal(sessions.items, 2)
  assert.equal(sessions.detail, '1 project folder')
  assert.equal((await byId(providers, 'core:attachments').measure()).bytes, 200)
  assert.equal((await byId(providers, 'core:cache').measure()).bytes, 70)
  assert.equal((await byId(providers, 'core:backups').measure()).bytes, 30)
})

test('a folder that is not there yet measures as nothing instead of failing', async (t) => {
  const { root, dshHome } = fakeHome(t)
  const providers = createCoreProviders({ dshHome: join(root, 'nowhere'), home: join(root, 'nowhere', 'bot') })
  for (const provider of providers) {
    const measurement = await provider.measure()
    assert.equal(measurement.bytes, 0, provider.id)
  }
  assert.ok(existsSync(join(dshHome, 'sessions')))
})

test('cleaning a core provider empties its folder and keeps the folder itself', async (t) => {
  const { dshHome, home } = fakeHome(t)
  const providers = createCoreProviders({ dshHome, home })
  const attachments = byId(providers, 'core:attachments')
  const removed = await attachments.clean()
  assert.equal(removed.bytes, 200)
  assert.equal(existsSync(join(dshHome, 'attachments')), true)
  assert.equal(existsSync(join(dshHome, 'attachments', 'v1')), false)
  assert.equal((await attachments.measure()).bytes, 0)
})

test('the conversations row offers no clean and says where deleting one belongs', () => {
  const providers = createCoreProviders({ dshHome: '/nowhere', home: '/nowhere/bot' })
  const sessions = byId(providers, 'core:sessions')
  assert.equal(sessions.clean, undefined)
  assert.match(sessions.noCleanBecause, /conversation/)
})

test('the smart-clean sweep takes only logs older than a week', async (t) => {
  const { dshHome, home } = fakeHome(t)
  const logs = join(home, 'logs')
  const old = join(logs, 'diagnostics.jsonl.1')
  writeFileSync(old, 'y'.repeat(40))
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
  utimesSync(old, tenDaysAgo, tenDaysAgo)
  const fresh = join(logs, 'diagnostics.jsonl')
  writeFileSync(fresh, 'z'.repeat(10))
  const provider = byId(createCoreProviders({ dshHome, home }), 'core:logs')
  const swept = await provider.sweep()
  assert.equal(swept.files, 1)
  assert.equal(swept.bytes, 40)
  assert.equal(existsSync(old), false)
  assert.equal(existsSync(fresh), true)
})

test('the core providers go on the page under the kinds they belong to', async (t) => {
  const { dshHome, home } = fakeHome(t)
  const storage = createStorageRegistry()
  for (const provider of createCoreProviders({ dshHome, home })) storage.register(provider)
  const summary = await storage.measure()
  assert.equal(summary.total, 450)
  assert.deepEqual(summary.providers.map(row => row.id), [
    'core:sessions', 'core:cache', 'core:backups', 'core:logs', 'core:attachments',
  ])
  const cache = summary.categories.find(category => category.id === 'cache')
  assert.equal(cache.bytes, 100)
})
