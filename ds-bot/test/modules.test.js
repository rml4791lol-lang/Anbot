import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { MODULES } from '../src/features/workbench/host/modules.js'
import { bundledNotes } from '../src/features/workbench/host/knowledge.js'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 },
    w1: { id: 'w1', name: 'Writer', role: '', instructions: '', createdAt: 2, color: 'blue', avatar: { shape: 'blob' } },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

function setup(t, sites) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-modules-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  if (sites !== undefined) writeFileSync(join(home, 'sites.json'), JSON.stringify({ version: 1, groups: [], sites }))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.route = route; return register(route) }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await ctx.route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { home, call, rt }
}

test('modules lists the prototype declarations and starts every module off but the memory library', async (t) => {
  const { call } = setup(t)
  const answer = await call('modules', {})
  assert.equal(answer.ok, true, JSON.stringify(answer))
  const list = answer.value
  // The memory library (#158) is the ninth card, on for as long as the host keeps a memory.
  assert.deepEqual(list.map(module => module.id), ['desk', 'files', 'notes', 'sites', 'video', 'board', 'circle', 'home', 'memory'])
  // The host serves the declaration and record, not the display text.
  assert.equal(list.some(module => 'name' in module || 'what' in module), false)
  assert.deepEqual(list.map(module => module.plugin), ['builtin:desk', 'builtin:files', 'builtin:notes', 'builtin:sites', null, null, null, null, 'builtin:memory'])
  // The client registers exactly one module page per provider; the provider list is the same set.
  assert.deepEqual(MODULES.filter(module => module.plugin !== null).map(module => module.id), ['desk', 'files', 'notes', 'sites', 'memory'])
  // Every module starts off but the memory library, which is on for as long as the host keeps a
  // memory; the knowledge base says how many notes it holds, as the first read is what registers
  // the notes Anbot ships with. The others have nothing to say.
  const nothing = [false, [], null]
  assert.deepEqual(list.map(module => [module.on, module.bots, module.line]), MODULES.map(module => module.id === 'notes' ? [false, [], { kind: 'knowledge', count: bundledNotes().length }] : module.id === 'memory' ? [true, [], { kind: 'memory', entries: 0 }] : nothing))
})

test('a module without a tool cannot be turned on', async (t) => {
  const { call } = setup(t)
  for (const id of ['video', 'board', 'home']) {
    const answer = await call('module-set', { id, on: true })
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.match(answer.error.message, /no tool yet/)
  }
  const off = await call('module-set', { id: 'video', on: false })
  assert.equal(off.ok, true)
})

test('the publishing desk and the file library can be turned on, and the file card counts named folders', async (t) => {
  const { call, rt } = setup(t)
  rt.state.bots.w1.workDir = '/work/notes'
  rt.state.bots.w1.extraDirs = ['/work/notes', '/work/anbot']
  const on = await call('module-set', { id: 'desk', on: true })
  assert.equal(on.ok, true, JSON.stringify(on))
  assert.equal(on.value.find(module => module.id === 'desk').on, true)
  assert.equal(on.value.find(module => module.id === 'desk').line, null)
  const files = await call('module-set', { id: 'files', on: true })
  assert.equal(files.ok, true, JSON.stringify(files))
  const card = files.value.find(module => module.id === 'files')
  assert.equal(card.on, true)
  assert.deepEqual(card.line, { kind: 'files', folders: 2 })
})

test('an unknown module id is refused', async (t) => {
  const { call } = setup(t)
  const answer = await call('module-set', { id: 'nope', on: true })
  assert.equal(answer.ok, false)
  assert.match(answer.error.message, /No such module/)
})

test('a Bot that is not in the roster cannot be put on a module', async (t) => {
  const { call } = setup(t)
  for (const bots of [['ghost'], ['m1', 'ghost'], [42]]) {
    const answer = await call('module-set', { id: 'sites', bots })
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.match(answer.error.message, /No such Bot/)
  }
})

test('turning sites on and naming its Bots is saved and read back', async (t) => {
  const { home, call } = setup(t)
  const on = await call('module-set', { id: 'sites', on: true })
  assert.equal(on.ok, true, JSON.stringify(on))
  const sites = on.value.find(module => module.id === 'sites')
  assert.equal(sites.on, true)
  assert.deepEqual(sites.bots, [])

  const crew = await call('module-set', { id: 'sites', bots: ['w1', 'm1', 'w1'] })
  assert.equal(crew.ok, true)
  const named = crew.value.find(module => module.id === 'sites')
  assert.deepEqual(named.bots.map(bot => bot.id), ['w1', 'm1'])
  assert.equal(named.bots[0].name, 'Writer')
  assert.equal(named.bots[0].color, 'blue')
  assert.deepEqual(named.bots[0].avatar, { shape: 'blob' })

  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.deepEqual(saved.modules.sites, { on: true, bots: ['w1', 'm1'] })
  const read = await call('modules', {})
  assert.equal(read.value.find(module => module.id === 'sites').on, true)
  assert.deepEqual(read.value.find(module => module.id === 'sites').bots.map(bot => bot.name), ['Writer', 'Chief'])
})

test('the sites line comes from the site directory the host already keeps', async (t) => {
  const { call } = setup(t, [
    { id: 's1', name: 'One', url: 'https://one.example', health: { status: 'online' } },
    { id: 's2', name: 'Two', url: 'https://two.example', health: { status: 'online' } },
    { id: 's3', name: 'Three', url: 'https://three.example', health: { status: 'offline' } },
  ])
  const sites = (await call('modules', {})).value.find(module => module.id === 'sites')
  assert.deepEqual(sites.line, { kind: 'sites', online: 2 })
  // A module without a provider has nothing to say.
  assert.equal((await call('modules', {})).value.find(module => module.id === 'desk').line, null)
})
