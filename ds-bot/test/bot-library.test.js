import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { botLibrary, ENGINEERING_PRESET_IDS } from '../src/shared/bot-library.js'
import { DICTIONARY } from '../src/client/i18n.js'
import { LIBRARY_INSTRUCTIONS_MAX } from '../src/host/constants.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const FIELDS = ['id', 'name', 'role', 'label', 'summary', 'avatar', 'methods', 'skills', 'plugin', 'localAgent', 'model', 'effort', 'workspace', 'permission', 'acceptance', 'output']

function start(home) {
  const SKILLS = ['anbot-debugging', 'anbot-code-review', 'anbot-ui-review', 'anbot-assets', 'anbot-coordination', 'anbot-workflow-authoring']
  const ctx = fakeContext({ services: { skills: { list: async () => SKILLS.map(name => ({ name, description: `use ${name}`, provider: 'filesystem', source: 'user', invocation: { modelInvocable: true, userInvocable: true } })) } } })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const workspaces = new Map()
  let sessions = 0
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash' }],
      resolveModelInfo: async () => {},
    },
    workspaceRegistry: {
      get: id => workspaces.get(id),
      resolveByPath: async path => [...workspaces.values()].find(workspace => workspace.path === path),
      create: async (path) => {
        const workspace = { id: `w${workspaces.size + 1}`, path }
        workspaces.set(workspace.id, workspace)
        return workspace
      },
      archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: `s${++sessions}` }),
      resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: () => {} } }),
      selectModel: async () => {},
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  const call = async (endpoint, payload) => {
    const response = await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))
    return response.json()
  }
  return { rt, ctx, call, stop: async () => { await ctx.dispose(); removeHome(home) } }
}

const entryOf = id => botLibrary.find(entry => entry.id === id)

test('the library ships seventeen entries, the ten old presets unchanged in id and text', () => {
  assert.equal(botLibrary.length, 17)
  assert.deepEqual(botLibrary.slice(0, 10).map(entry => entry.id), ENGINEERING_PRESET_IDS)
  for (const entry of botLibrary) {
    for (const field of FIELDS) {
      assert.ok(entry[field] !== undefined && entry[field] !== '', `${entry.id}.${field}`)
    }
    assert.ok(entry.methods.length > 40, `${entry.id}.methods`)
    assert.ok(entry.role.length <= 24, `${entry.id}.role fits the roster field`)
    assert.ok(Array.isArray(entry.skills), `${entry.id}.skills`)
    assert.ok(entry.instructions.includes(entry.acceptance), `${entry.id}.instructions acceptance`)
    assert.ok(entry.instructions.includes(entry.output), `${entry.id}.instructions output`)
    // The Chinese default name and role label travel with the interface dictionary.
    for (const key of [entry.name, entry.role, entry.label]) {
      assert.equal(typeof DICTIONARY.zh[key], 'string', `${entry.id}: ${key}`)
      assert.ok(DICTIONARY.zh[key].trim() !== '', `${entry.id}: ${key}`)
    }
  }
  assert.equal(new Set(botLibrary.map(entry => entry.id)).size, 17)
})

test('a Bot made from a library entry takes its role, instructions and look and records the entry', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  await rt.bootstrap()
  const writing = entryOf('writing')
  const bot = await rt.createBot({ name: 'Writer', preset: 'writing', skillShortlist: writing.skills })
  assert.equal(bot.presetId, 'writing')
  assert.equal(bot.preset, 'writing')
  assert.equal(bot.role, '写作')
  assert.equal(bot.instructions, writing.instructions)
  assert.deepEqual(bot.skillShortlist, writing.skills)
  assert.equal(bot.avatar?.shape, 'chef')

  const entries = Object.values(rt.state.library)
  assert.equal(entries.length, 1)
  const entry = entries[0]
  assert.ok(entry.id.startsWith('user-'))
  assert.equal(entry.name, 'Writer')
  assert.equal(entry.presetId, 'writing')
  assert.equal(entry.role, bot.role)
  assert.equal(entry.instructions, bot.instructions)
  // A chat, a memory or a working folder never enters the library.
  assert.equal(entry.workDir, undefined)
  assert.equal(entry.sessionId, undefined)
  assert.equal(entry.memory, undefined)

  const listed = await rt.teamTools.find(item => item.name === 'list_professional_bots').execute({}, { agent: { id: 'main' } })
  assert.match(listed, /Built-in entries:/)
  assert.match(listed, /writing · Writer/)
  assert.match(listed, /Your entries:/)
  assert.match(listed, new RegExp(`- ${entry.id} · ${entry.name}`, 'u'))
})

test('a user entry can make another Bot, and only user entries can be deleted', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  await rt.bootstrap()
  const first = await rt.createBot({ name: 'First', preset: 'review' })
  const entry = Object.values(rt.state.library)[0]
  const second = await rt.createBot({ name: 'Second', preset: entry.id })
  assert.equal(second.presetId, entry.id)
  assert.equal(second.preset, undefined)
  assert.equal(second.role, first.role)
  assert.equal(second.instructions, first.instructions)
  assert.equal(Object.values(rt.state.library).length, 2)

  assert.equal(rt.deleteBotLibraryEntry(entry.id), true)
  assert.equal(rt.state.library[entry.id], undefined)
  await assert.rejects(async () => rt.deleteBotLibraryEntry('review'), /Built-in entries cannot be deleted/)
})

test('create_bot fills a library entry when the caller leaves name, role and text out', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  await rt.bootstrap()
  const tool = rt.teamTools.find(item => item.name === 'create_bot')
  const answer = await tool.execute({ preset: 'writing' }, { agent: { id: rt.state.mainBotIds[0] } })
  assert.match(answer, /^Created 作家 from the library entry writing \(作家\)/)
  const created = Object.values(rt.state.bots).find(bot => bot.presetId === 'writing')
  assert.equal(created.name, '作家')
  assert.equal(created.role, '写作')
  assert.equal(created.instructions, entryOf('writing').instructions)
  assert.deepEqual(created.skillShortlist, entryOf('writing').skills)
  assert.equal(Object.values(rt.state.library).length, 1)
})

test('create_bot refuses a user entry whose Skill is not served, naming it', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  await rt.bootstrap()
  rt.state.library['user-gone'] = {
    id: 'user-gone', name: 'Gone', role: 'Tester', instructions: 'Do the work.',
    skills: [{ name: 'missing-skill', purpose: 'Use a Skill this profile lacks' }], createdAt: 1,
  }
  const tool = rt.teamTools.find(item => item.name === 'create_bot')
  const answer = await tool.execute({ preset: 'user-gone' }, { agent: { id: rt.state.mainBotIds[0] } })
  assert.match(answer, /Could not create the Bot: No skill named missing-skill is available/u)
  assert.equal(Object.values(rt.state.bots).some(bot => bot.name === 'Gone'), false)
})

test('create-bot makes a Bot from a library entry alone with the Chinese defaults', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const { rt, call, stop } = start(home)
  t.after(stop)
  await rt.load()
  await rt.bootstrap()
  const answer = await call('create-bot', { preset: 'writing' })
  assert.equal(answer.ok, true)
  assert.equal(answer.value.name, '作家')
  assert.equal(answer.value.role, '写作')
  assert.equal(answer.value.presetId, 'writing')
})

test('the library and the user entries survive a restart', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const first = start(home)
  await first.rt.load()
  await first.rt.bootstrap()
  await first.rt.createBot({ name: 'Keeper', preset: 'self-maintenance' })
  await first.rt.save()
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.equal(Object.values(saved.library).length, 1)
  await first.ctx.dispose()

  const second = start(home)
  t.after(second.stop)
  await second.rt.load()
  const view = second.rt.libraryView()
  assert.equal(view.builtin.length, 17)
  assert.equal(view.yours.length, 1)
  assert.equal(view.yours[0].name, 'Keeper')
})

test('the library and delete endpoints answer with the library view', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const { rt, call, stop } = start(home)
  t.after(stop)
  await rt.load()
  await rt.bootstrap()
  const answer = await call('bot-library', {})
  assert.equal(answer.ok, true)
  assert.equal(answer.value.builtin.length, 17)
  assert.deepEqual(answer.value.yours, [])
  await rt.createBot({ name: 'Last', preset: 'qa' })
  const again = await call('bot-library', {})
  assert.equal(again.value.yours.length, 1)
  const deleted = await call('delete-bot-library', { id: again.value.yours[0].id })
  assert.equal(deleted.ok, true)
  assert.deepEqual(deleted.value.yours, [])
})

test('damaged user entries are dropped on load and named in the log', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({ version: 1, library: {
    'user-good': { id: 'user-good', name: 'Good', role: 'Test', instructions: 'Do it.', skills: [], createdAt: 1 },
    'user-long': { id: 'user-long', name: 'x'.repeat(41) },
    'user-role': { id: 'user-role', name: 'Role', role: 42 },
    'user-skills': { id: 'user-skills', name: 'Skills', skills: 'not a list' },
    'user-instructions': { id: 'user-instructions', name: 'Instructions', instructions: 42 },
    'not-a-user-id': { id: 'not-a-user-id', name: 'Other' },
  } }))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  assert.deepEqual(rt.libraryView().yours.map(entry => entry.name), ['Good'])
  const log = await rt.diagnostics.entries()
  for (const id of ['user-long', 'user-role', 'user-skills', 'user-instructions', 'not-a-user-id']) {
    assert.ok(log.some(entry => entry.text.includes(`dropped damaged library entry ${id}`)), id)
  }
})

test('a user entry id must be plain characters and match its key', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({ version: 1, library: {
    'user-good': { id: 'user-good', name: 'Good', createdAt: 1 },
    'user-bang': { id: 'user-bang!', name: 'Bang', createdAt: 1 },
    'user-empty': { id: '', name: 'Empty', createdAt: 1 },
    'user-mismatch': { id: 'user-other', name: 'Mismatch', createdAt: 1 },
  } }))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  assert.deepEqual(rt.libraryView().yours.map(entry => entry.name), ['Good'])
  const log = await rt.diagnostics.entries()
  for (const id of ['user-bang', 'user-empty', 'user-mismatch']) {
    assert.ok(log.some(entry => entry.text.includes(`dropped damaged library entry ${id}`)), id)
  }
})

test('instructions at the limit stay across a restart, and longer ones are cut when recorded', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const first = start(home)
  await first.rt.load()
  await first.rt.bootstrap()
  await first.rt.createBot({ name: 'Exact', instructions: 'x'.repeat(LIBRARY_INSTRUCTIONS_MAX) })
  await first.rt.createBot({ name: 'Over', instructions: 'y'.repeat(LIBRARY_INSTRUCTIONS_MAX + 1) })
  const entries = Object.values(first.rt.state.library)
  assert.equal(entries.length, 2)
  assert.equal(entries.find(entry => entry.name === 'Exact').instructions.length, LIBRARY_INSTRUCTIONS_MAX)
  assert.equal(entries.find(entry => entry.name === 'Over').instructions.length, LIBRARY_INSTRUCTIONS_MAX)
  await first.rt.save()
  await first.ctx.dispose()

  const second = start(home)
  t.after(second.stop)
  await second.rt.load()
  const yours = second.rt.libraryView().yours
  assert.equal(yours.length, 2)
  assert.equal(yours.find(entry => entry.name === 'Exact').instructions.length, LIBRARY_INSTRUCTIONS_MAX)
  assert.equal(yours.find(entry => entry.name === 'Over').instructions.length, LIBRARY_INSTRUCTIONS_MAX)
})

test('an overlong saved instructions keeps the entry, truncated and named in the log', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({ version: 1, library: {
    'user-longtext': {
      id: 'user-longtext', name: 'Longtext', role: 'Tester', createdAt: 1,
      instructions: 'z'.repeat(LIBRARY_INSTRUCTIONS_MAX + 1), skills: [],
    },
  } }))
  const { rt, stop } = start(home)
  t.after(stop)
  await rt.load()
  const yours = rt.libraryView().yours
  assert.equal(yours.length, 1)
  assert.equal(yours[0].name, 'Longtext')
  assert.equal(yours[0].instructions.length, LIBRARY_INSTRUCTIONS_MAX)
  const log = await rt.diagnostics.entries()
  assert.ok(log.some(entry => entry.text.includes('truncated library entry user-longtext')))
})

test('a deleted user entry stays gone after a restart', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-library-'))
  const first = start(home)
  await first.rt.load()
  await first.rt.bootstrap()
  await first.rt.createBot({ name: 'Gone', preset: 'qa' })
  const entry = Object.values(first.rt.state.library)[0]
  const deleted = await first.call('delete-bot-library', { id: entry.id })
  assert.equal(deleted.ok, true)
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.equal(saved.library[entry.id], undefined)
  assert.equal(Object.values(saved.library).length, 0)
  await first.ctx.dispose()

  const second = start(home)
  t.after(second.stop)
  await second.rt.load()
  assert.deepEqual(second.rt.libraryView().yours, [])
})

test('the library files parse as plain JSON with one entry each', () => {
  for (const entry of botLibrary) {
    const raw = readFileSync(new URL(`../presets/${entry.id}.json`, import.meta.url), 'utf8')
    assert.equal(JSON.parse(raw).id, entry.id)
  }
})
