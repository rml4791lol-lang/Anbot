import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkProvider } from '../src/host/storage/contract.js'
import { createStorageRegistry } from '../src/host/storage/registry.js'

const provider = (id, category, bytes, extra = {}) => ({
  id,
  name: id,
  category,
  what: 'what this is',
  loss: 'what cleaning costs',
  clean: async () => ({ bytes }),
  ...extra,
  measure: extra.measure ?? (async () => ({ bytes })),
})

// A clock the test moves by hand, so the reuse window is not waited for.
function clock(at = 1_000_000) {
  let now = at
  return { now: () => now, advance: (ms) => { now += ms } }
}

test('a registered provider is listed and measured', async () => {
  const storage = createStorageRegistry()
  storage.register(provider('core:sessions', 'conversations', 100))
  assert.deepEqual(storage.list().map(one => one.id), ['core:sessions'])
  const summary = await storage.measure()
  assert.equal(summary.total, 100)
  assert.equal(summary.providers.length, 1)
  assert.equal(summary.providers[0].text, '100 B')
})

test('the same id twice is refused, and so is a description that does not fit the contract', () => {
  const storage = createStorageRegistry()
  storage.register(provider('core:sessions', 'conversations', 1))
  assert.throws(() => storage.register(provider('core:sessions', 'cache', 1)), /already registered/)
  assert.throws(() => storage.register(provider('nocolon', 'cache', 1)), /id must look like/)
  assert.throws(() => storage.register(provider('core:x', 'made-up', 1)), /category must be one of/)
  // No clean: it has to say why, so the page never prints an empty row.
  assert.throws(() => storage.register({ id: 'core:x', name: 'x', category: 'cache', what: 'w', loss: 'l', measure: async () => ({ bytes: 1 }) }), /noCleanBecause/)
})

test('one module may contribute several providers, and a kind adds them up', async () => {
  const storage = createStorageRegistry()
  storage.register(provider('core:cache', 'cache', 300))
  storage.register(provider('core:backups', 'cache', 200))
  storage.register(provider('core:sessions', 'conversations', 500))
  const summary = await storage.measure()
  const cache = summary.categories.find(category => category.id === 'cache')
  assert.equal(cache.bytes, 500)
  assert.equal(cache.share, 0.5)
  assert.equal(cache.providers, 2)
  assert.equal(summary.categories.find(category => category.id === 'conversations').bytes, 500)
  // Every kind is on the answer, even the empty ones, so the bar keeps its order.
  assert.equal(summary.categories.length, 6)
  assert.equal(summary.categories.find(category => category.id === 'runtime').bytes, 0)
})

test('a provider that throws fails alone: its row says so and the rest still count', async () => {
  const storage = createStorageRegistry()
  storage.register(provider('core:cache', 'cache', 400))
  storage.register(provider('broken:sessions', 'conversations', 0, {
    measure: async () => { throw new Error('the folder is not there') },
  }))
  const summary = await storage.measure()
  assert.equal(summary.total, 400)
  const broken = summary.providers.find(row => row.id === 'broken:sessions')
  assert.equal(broken.failed, true)
  assert.match(broken.error, /not there/)
  assert.equal(broken.bytes, 0)
  assert.deepEqual(summary.failures.map(failure => failure.id), ['broken:sessions'])
  // The page can still draw the bar from what did count.
  assert.equal(summary.categories.find(category => category.id === 'conversations').failed, 1)
})

test('a measurement that is not bytes is a failure of that provider only', async () => {
  const storage = createStorageRegistry()
  storage.register(provider('core:cache', 'cache', 10))
  storage.register(provider('odd:one', 'cache', 0, { measure: async () => ({ bytes: 'big' }) }))
  const summary = await storage.measure()
  assert.equal(summary.total, 10)
  assert.equal(summary.providers.find(row => row.id === 'odd:one').failed, true)
})

test('the last walk is reused for a moment, and recounting walks again', async () => {
  const at = clock()
  let calls = 0
  const storage = createStorageRegistry({ now: at.now, ttlMs: 30_000 })
  storage.register(provider('core:cache', 'cache', 10, { measure: async () => { calls += 1; return { bytes: 10 } } }))
  await storage.measure()
  await storage.measure()
  assert.equal(calls, 1)
  at.advance(31_000)
  await storage.measure()
  assert.equal(calls, 2)
  await storage.measure({ force: true })
  assert.equal(calls, 3)
})

test('cleaning a provider that asks for confirmation is refused without it', async () => {
  const storage = createStorageRegistry()
  let cleaned = 0
  storage.register(provider('core:attachments', 'files', 80, {
    clean: async () => { cleaned += 1; return { bytes: 80 } },
  }))
  await assert.rejects(storage.clean('core:attachments'), /needs your confirmation/)
  assert.equal(cleaned, 0)
  const answer = await storage.clean('core:attachments', { confirm: true })
  assert.equal(cleaned, 1)
  assert.equal(answer.bytes, 80)
})

test('a provider that needs no confirmation cleans at once, and one without clean refuses with its reason', async () => {
  const storage = createStorageRegistry()
  let cleaned = 0
  storage.register(provider('core:cache', 'cache', 5, {
    cleanNeedsConfirm: false,
    clean: async () => { cleaned += 1; return { bytes: 5 } },
  }))
  storage.register({
    id: 'core:sessions', name: 'Conversations', category: 'conversations', what: 'w', loss: 'l',
    noCleanBecause: 'Deleting a conversation belongs to that conversation.',
    measure: async () => ({ bytes: 1 }),
  })
  await storage.clean('core:cache')
  assert.equal(cleaned, 1)
  await assert.rejects(storage.clean('core:sessions'), /Deleting a conversation/)
  await assert.rejects(storage.clean('nothing:here'), /no storage provider called/)
})

test('a clean-up that throws is reported, not swallowed', async () => {
  const storage = createStorageRegistry()
  storage.register(provider('core:cache', 'cache', 5, {
    cleanNeedsConfirm: false,
    clean: async () => { throw new Error('the file is open') },
  }))
  await assert.rejects(storage.clean('core:cache'), /could not be cleaned: the file is open/)
})

test('only providers that declare a sweep run unattended, and one that throws does not stop the rest', async () => {
  const storage = createStorageRegistry()
  const ran = []
  storage.register(provider('core:logs', 'cache', 5, { sweep: async () => { ran.push('logs'); return { bytes: 3 } } }))
  storage.register(provider('core:bad', 'cache', 5, { sweep: async () => { throw new Error('nope') } }))
  storage.register(provider('core:quiet', 'cache', 5, { sweep: async () => { ran.push('quiet'); return { bytes: 0 } } }))
  storage.register(provider('core:none', 'cache', 5, {}))
  const done = await storage.sweep()
  assert.deepEqual(ran, ['logs', 'quiet'])
  assert.deepEqual(done.map(item => item.id), ['core:logs'])
})

test('the contract keeps a description it accepts, and a reveal action names a folder', () => {
  const one = provider('core:attachments', 'files', 1, { action: 'reveal', revealPath: '/tmp/x' })
  assert.equal(checkProvider(one), one)
  assert.throws(() => checkProvider(provider('core:x', 'files', 1, { action: 'reveal' })), /revealPath is required/)
  assert.throws(() => checkProvider(provider('core:x', 'files', 1, { action: 'open' })), /action must be one of/)
  // A folder known only while the module runs is handed over as a function.
  assert.doesNotThrow(() => checkProvider(provider('core:y', 'files', 1, { action: 'reveal', revealPath: () => '/tmp/y' })))
})
