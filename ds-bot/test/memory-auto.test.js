import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AUTO_FEATURE_ID, PROVIDER_PACKAGE, PROVIDER_TOOLS, PROVIDER_TOOL_PREFIX, PROVIDER_WRITE_TOOL,
  installAutoMemory,
} from '../src/features/memory/host/memory-auto.js'
import { MEMORY_FACTS, MEMORY_HOMES, factOf, isAutoFact, routeFact } from '../src/features/memory/host/memory-route.js'

// A runtime whose switch state the test sets, and whose tool registry records what Anbot
// asks of it. Nothing here reaches DSH: the adapter takes both in.
function hostOf({ on = false, write } = {}) {
  const registered = new Map()
  if (write !== undefined) registered.set(PROVIDER_WRITE_TOOL, { name: PROVIDER_WRITE_TOOL, execute: write })
  const rt = {
    plugins: { featureEnabled: id => (id === AUTO_FEATURE_ID ? on : true) },
  }
  const ctx = { tools: { executable: name => registered.get(name) } }
  return { rt, ctx, registered }
}

// --- the table itself ---------------------------------------------------------------

test('every kind of fact has exactly one home, and no kind has two', () => {
  const homes = new Map()
  for (const fact of MEMORY_FACTS) {
    assert.ok(!homes.has(fact.id), `${fact.id} is in the table twice`)
    homes.set(fact.id, fact.home)
  }
  assert.deepEqual([...homes.keys()].sort(), ['group', 'identity', 'source', 'team', 'user', 'work'])
  assert.deepEqual([...new Set(homes.values())].sort(), ['anbot', 'auto'])
})

test('a fact about people or the team is Anbot\'s, a fact about work or a source is the provider\'s', () => {
  for (const id of ['identity', 'user', 'team', 'group']) {
    assert.equal(factOf(id).home, MEMORY_HOMES.ANBOT, id)
    assert.equal(isAutoFact(id), false, id)
  }
  for (const id of ['work', 'source']) {
    assert.equal(factOf(id).home, MEMORY_HOMES.AUTO, id)
    assert.equal(isAutoFact(id), true, id)
  }
})

test('a kind of fact nobody defined is refused rather than guessed into a home', () => {
  assert.throws(() => routeFact('favourite-colour', { autoEnabled: true }), /unknown kind of memory fact/)
  // The lookup itself answers undefined for a kind nobody defined; it is routeFact that
  // refuses, so a caller cannot mistake "not in the table" for a home.
  assert.equal(factOf('favourite-colour'), undefined)
  assert.equal(factOf(undefined), undefined)
})

// --- 1. switched off: exactly today ------------------------------------------------

test('switched off, a write with no declared kind keeps Anbot\'s own path and never asks the provider', async () => {
  let asked = 0
  const auto = installAutoMemory({
    ...hostOf({ on: false, write: () => { asked += 1; return 'provider wrote' } }),
    resolveProvider: async () => { asked += 1; return { manifest: {} } },
  })
  assert.equal(auto.enabled(), false)
  // The tool offers no fact argument while off, so a write arrives without one.
  assert.equal(await auto.writeFact({ fact: undefined, exec: {}, args: { text: 'a fact' } }), undefined)
  assert.equal(asked, 0, 'the provider was neither resolved nor written while switched off')
})

test('switched off, the outward memory tools are still only Anbot\'s', () => {
  const auto = installAutoMemory(hostOf({ on: false }))
  // The prefix the mask denies is the provider's; no bot_* name is touched by it.
  for (const tool of PROVIDER_TOOLS) assert.ok(tool.startsWith(auto.deniedPrefixes()[0]), tool)
  for (const tool of ['bot_remember', 'bot_recall', 'bot_forget']) {
    assert.equal(tool.startsWith(auto.deniedPrefixes()[0]), false, `${tool} must not be masked`)
  }
})

test('an id nobody registered reads as off, so a missing registry cannot switch the provider on', () => {
  const auto = installAutoMemory({ rt: {}, ctx: {} })
  assert.equal(auto.enabled(), false)
})

// --- 2. switched on: one fact, one home --------------------------------------------

test('switched on, a work fact lands in the provider and in nothing else', async () => {
  const calls = []
  const auto = installAutoMemory({
    ...hostOf({ on: true, write: args => { calls.push(args); return 'Saved to session memory.' } }),
    resolveProvider: async () => ({ manifest: { name: PROVIDER_PACKAGE } }),
  })
  const said = await auto.writeFact({ fact: 'work', exec: { agent: 'a' }, args: { text: 'the build moved to vite' } })
  assert.equal(said, 'Saved to session memory.')
  assert.equal(calls.length, 1, 'exactly one write reached the store')
  assert.equal(calls[0].type, 'project', 'a work fact is stored as the provider\'s project type')
  // Anbot's own memory is not written at all for this fact: the adapter answered with the
  // provider's sentence, so the caller never reaches its own addEntry.
  assert.equal(calls[0].body, 'the build moved to vite')
})

test('switched on, an identity fact is Anbot\'s and the provider is never called', async () => {
  const calls = []
  const auto = installAutoMemory({
    ...hostOf({ on: true, write: args => { calls.push(args); return 'provider' } }),
    resolveProvider: async () => ({ manifest: {} }),
  })
  // undefined means "the caller keeps its own path", which is Anbot's own memory.
  assert.equal(await auto.writeFact({ fact: 'identity', exec: {}, args: { text: 'I am the builder' } }), undefined)
  assert.equal(await auto.writeFact({ fact: 'user', exec: {}, args: { text: 'prefers short replies' } }), undefined)
  assert.equal(calls.length, 0)
})

test('switched on, one fact is written once: the two homes never both receive it', async () => {
  // The real write path is Anbot's addEntry or the adapter, never both: the adapter answers
  // with a sentence only when it wrote, and undefined only when it did not.
  const wrote = { anbot: 0, provider: 0 }
  const auto = installAutoMemory({
    ...hostOf({ on: true, write: () => { wrote.provider += 1; return 'provider wrote it' } }),
    resolveProvider: async () => ({ manifest: {} }),
  })
  for (const fact of ['work', 'source', 'identity', 'user', 'team', 'group']) {
    const routed = await auto.writeFact({ fact, exec: {}, args: { text: `a ${fact} fact` } })
    if (routed === undefined) wrote.anbot += 1
  }
  assert.deepEqual(wrote, { anbot: 4, provider: 2 }, 'six facts, six writes, each to one home')
})

// --- 3. the provider's tools never reach a Bot --------------------------------------

test('every provider tool the package registers is covered by the masked prefix', () => {
  assert.deepEqual([...PROVIDER_TOOLS].sort(), [
    'memory_delete', 'memory_delete_all', 'memory_list', 'memory_prune',
    'memory_read', 'memory_search', 'memory_write',
  ])
  assert.equal(PROVIDER_TOOL_PREFIX, 'memory_')
  const auto = installAutoMemory(hostOf())
  const prefixes = auto.deniedPrefixes()
  assert.deepEqual(prefixes, ['memory_'])
  for (const tool of PROVIDER_TOOLS) {
    assert.ok(prefixes.some(prefix => tool.startsWith(prefix)), `${tool} would be visible to a Bot`)
  }
})

// --- 4. missing dependency, or a provider that never applied -----------------------

test('missing dependency: the routed write fails closed and is not written into Anbot\'s memory', async () => {
  const auto = installAutoMemory({
    ...hostOf({ on: true }),
    resolveProvider: async () => undefined,
  })
  const status = await auto.status()
  assert.equal(status.enabled, true)
  assert.equal(status.usable, false)
  assert.match(status.reason, /is not installed/)
  await assert.rejects(
    () => auto.writeFact({ fact: 'work', exec: {}, args: { text: 'x' } }),
    /session memory, which is not usable: .*is not installed.*Nothing was saved/s,
  )
})

test('a provider that did not register its write tool fails closed too', async () => {
  const auto = installAutoMemory({
    ...hostOf({ on: true }),
    resolveProvider: async () => ({ manifest: { name: PROVIDER_PACKAGE } }),
  })
  const status = await auto.status()
  assert.equal(status.usable, false)
  assert.match(status.reason, /did not register memory_write/)
  await assert.rejects(() => auto.writeFact({ fact: 'source', exec: {}, args: { text: 'x' } }), /Nothing was saved/)
})

test('an unreadable package fails closed rather than guessing', async () => {
  const auto = installAutoMemory({
    ...hostOf({ on: true }),
    resolveProvider: async () => { throw new Error('EACCES') },
  })
  const status = await auto.status()
  assert.equal(status.usable, false)
  assert.match(status.reason, /could not be read: EACCES/)
})

test('a kind of fact the provider keeps is refused while the switch is off, not quietly re-homed', async () => {
  const auto = installAutoMemory({ ...hostOf({ on: false }), resolveProvider: async () => ({ manifest: {} }) })
  // This is the path a declared fact takes if the schema ever reaches a caller while the
  // switch is off. It must refuse: writing it into Anbot's memory would be a second home.
  await assert.rejects(() => auto.writeFact({ fact: 'work', exec: {}, args: { text: 'x' } }), /switched off/)
})
