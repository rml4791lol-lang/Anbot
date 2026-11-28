// BotSpec: the declarative manifest, its validation, its diff and its apply. The same
// manifest comes back from an export and goes in unchanged; a newer version, an unknown
// field, a field that cannot be set, or a Bot taken over by name are all refused with
// the field named.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { plan, readManifest, SPEC_VERSION } from '../src/host/bot-spec.js'

// Enough of the DSH services for the roster to make Sessions. Every model is served and
// every Session's agent resolves without a turn.
function start({ models = ['deepseek-v4-flash', 'deepseek-v4-pro'] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-spec-'))
  const services = {}
  const ctx = fakeContext({ services })
  const workspaces = new Map()
  let sessions = 0
  ctx.logger.warn = () => {}
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => models.map(id => ({ id })),
      resolveModelInfo: async () => ({}),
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
  const routes = []
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => {
    routes.push(route)
    return register(route)
  }
  const rt = createRuntime(ctx, { home })
  const route = path => routes.find(entry => entry.path === path)
  const call = async (endpoint, payload) => {
    const response = await routes.find(entry => entry.path === '/api/bot').fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))
    return response.json()
  }
  const spec = async (method, body, query = '') => {
    const handler = route('/api/bot/v1/spec')
    const response = await handler.fetch(new Request(`http://localhost/api/bot/v1/spec${query}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }))
    return { status: response.status, body: await response.json() }
  }
  const stop = async () => {
    await ctx.dispose()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
  return { rt, call, spec, stop, home, routes }
}

// The first Main Bot always exists; the tests start from a team with a model on it.
async function started(t, options) {
  const handle = start(options)
  t.after(handle.stop)
  const team = (await handle.call('state', {})).value
  const main = team.bots.find(bot => bot.id === team.mainBotId)
  await handle.call('update-bot', { id: main.id, model: 'deepseek/deepseek-v4-flash' })
  return { ...handle, mainId: main.id }
}

test('an export goes back in unchanged: the same manifest applies as no change', async (t) => {
  const { call, spec } = await started(t)
  await call('create-bot', { name: 'Writer', role: 'Writer', instructions: 'Write things.', color: 'blue' })
  const exported = await spec('GET')
  assert.equal(exported.status, 200)
  assert.equal(exported.body.value.version, SPEC_VERSION)
  const writer = exported.body.value.bots.find(bot => bot.name === 'Writer')
  assert.equal(writer.id !== undefined, true)
  assert.equal(writer.role, 'Writer')
  assert.equal(writer.color, 'blue')
  // Nothing runs with a spec: sessions and greetings stay out of it.
  assert.equal(writer.sessionId, undefined)
  assert.equal(writer.createdAt, undefined)

  const planned = await spec('POST', exported.body.value, '?dryRun=1')
  assert.equal(planned.status, 200)
  assert.equal(planned.body.value.changed, false)
  assert.deepEqual(planned.body.value.bots.map(entry => entry.action), ['update', 'update'])
  assert.deepEqual(planned.body.value.bots.flatMap(entry => entry.changes), [])

  // The same file, read through the channel endpoint the page uses.
  const channelled = await call('bot-spec-validate', { spec: exported.body.value })
  assert.equal(channelled.ok, true)
  assert.equal(channelled.value.changed, false)
})

test('a new Bot is created by name and a known one is changed by name or by id', async (t) => {
  const { call, spec, rt } = await started(t)
  const writer = (await call('create-bot', { name: 'Writer' })).value
  const applied = await spec('POST', {
    version: 1,
    bots: [
      { name: 'Researcher', role: 'Research', instructions: 'Look things up.', model: 'deepseek-v4-pro' },
      { id: writer.id, role: 'Editor', color: 'violet' },
    ],
  })
  assert.equal(applied.status, 200)
  const researcher = applied.body.value.bots.find(entry => entry.name === 'Researcher')
  assert.equal(researcher.action, 'create')
  assert.equal(applied.body.value.bots.find(entry => entry.id === writer.id).action, 'update')
  assert.equal(rt.botOf(researcher.id).model, 'deepseek/deepseek-v4-pro')
  assert.equal(rt.botOf(writer.id).role, 'Editor')
  assert.equal(rt.botOf(writer.id).color, 'violet')

  // The name a Bot already has finds it too, so the same file applied twice converges
  // instead of making a second Writer.
  const byName = await spec('POST', { bots: [{ name: 'Writer', role: 'Scribe' }] })
  assert.equal(byName.status, 200)
  assert.equal(byName.body.value.bots[0].action, 'update')
  assert.equal(byName.body.value.bots[0].changes.length, 1)
  assert.equal(rt.botOf(writer.id).role, 'Scribe')
  assert.equal(Object.values(rt.state.bots).filter(bot => bot.name === 'Writer').length, 1)

  // An id that names no Bot is refused rather than made.
  const missing = await spec('POST', { bots: [{ id: 'no-such-bot', role: 'Ghost' }] })
  assert.equal(missing.status, 400)
  assert.match(missing.body.error.message, /no Bot has id no-such-bot/)
})

test('an unknown field, a newer version and a bad field are each named and refused', async (t) => {
  const { spec, rt } = await started(t)
  const before = Object.keys(rt.state.bots).length
  const unknown = await spec('POST', { bots: [{ name: 'Writer', message: 'hi' }] })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.body.error.path, 'spec.bots[0].message')

  const newer = await spec('POST', { version: 2, bots: [] })
  assert.equal(newer.status, 400)
  assert.equal(newer.body.error.path, 'spec.version')

  const colour = await spec('POST', { bots: [{ name: 'Writer', color: 'chartreuse' }] })
  assert.equal(colour.status, 400)
  assert.equal(colour.body.error.path, 'spec.bots[0].color')

  const noModel = await spec('POST', { bots: [{ name: 'Writer', effort: 'high' }] })
  assert.equal(noModel.status, 400)
  assert.equal(noModel.body.error.path, 'spec.bots[0].effort')

  assert.equal(Object.keys(rt.state.bots).length, before)
})

test('validate writes nothing; apply writes once and the second apply is a no-change', async (t) => {
  const { spec, rt } = await started(t)
  const manifest = { sections: [{ name: 'Editorial', color: 'rose' }], bots: [{ name: 'Editor', role: 'Editor', section: 'Editorial' }] }
  const planned = await spec('POST', manifest, '?dryRun=1')
  assert.equal(planned.status, 200)
  assert.equal(planned.body.value.changed, true)
  assert.equal(planned.body.value.bots[0].action, 'create')
  assert.equal(Object.values(rt.state.bots).some(bot => bot.name === 'Editor'), false)
  assert.equal((rt.state.sections ?? []).some(section => section.name === 'Editorial'), false)

  const applied = await spec('POST', manifest)
  assert.equal(applied.status, 200)
  const editor = Object.values(rt.state.bots).find(bot => bot.name === 'Editor')
  assert.equal(editor.role, 'Editor')
  const section = rt.state.sections.find(entry => entry.name === 'Editorial')
  assert.equal(editor.sectionId, section.id)
  assert.equal(section.color, 'rose')

  const again = await spec('POST', manifest, '?dryRun=1')
  assert.equal(again.body.value.changed, false)
})

test('a Main Bot cannot be private, and the last Main Bot cannot stop being one', async (t) => {
  const { spec, mainId, rt } = await started(t)
  const priv = await spec('POST', { bots: [{ id: mainId, private: true }] })
  assert.equal(priv.status, 400)
  assert.equal(priv.body.error.path, 'spec.bots[0].private')
  assert.match(priv.body.error.message, /cannot be private/)
  assert.equal(rt.botOf(mainId).private, undefined)

  const demote = await spec('POST', { bots: [{ id: mainId, main: false }] })
  assert.equal(demote.status, 400)
  assert.equal(demote.body.error.path, 'spec.bots[0].main')
  assert.equal(rt.isMain(mainId), true)
})

test('one file can take a Bot out of a group and make it private', async (t) => {
  const { call, spec, rt, mainId } = await started(t)
  const lone = (await call('create-bot', { name: 'Lone' })).value
  const other = (await call('create-bot', { name: 'Other' })).value
  const group = (await call('create-room', { members: [mainId, lone.id, other.id], name: 'Studio' })).value
  // A private Bot's folder is no other Bot's: it needs one of its own.
  const folder = join(mkdtempSync(join(tmpdir(), 'ds-bot-spec-folder-')), 'own')
  mkdirSync(folder)
  const refused = await spec('POST', { bots: [{ id: lone.id, workDir: folder, private: true }] })
  assert.equal(refused.status, 400)
  assert.match(refused.body.error.message, /in a group chat/)
  assert.equal(rt.botOf(lone.id).private, undefined)

  const applied = await spec('POST', {
    bots: [{ id: lone.id, workDir: folder, private: true }],
    groups: [{ id: group.id, members: [mainId, other.id] }],
  })
  assert.equal(applied.status, 200)
  assert.equal(rt.botOf(lone.id).private, true)
  assert.deepEqual(rt.roomOf(group.id).members, [mainId, other.id])
})

test('groups: members by id or by a Bot the same file creates', async (t) => {
  const { spec, rt, mainId } = await started(t)
  const applied = await spec('POST', {
    bots: [{ name: 'Draftsman', role: 'Draft' }],
    groups: [{ name: 'Draft desk', members: [mainId, 'Draftsman'], admin: mainId, mode: 'everyone', notice: 'Draft work stays here.' }],
  })
  assert.equal(applied.status, 200)
  const draftsman = Object.values(rt.state.bots).find(bot => bot.name === 'Draftsman')
  const room = Object.values(rt.state.rooms).find(entry => entry.name === 'Draft desk')
  assert.deepEqual(room.members, [mainId, draftsman.id])
  assert.equal(room.mode, 'everyone')
  assert.equal(room.notice, 'Draft work stays here.')
  assert.equal(applied.body.value.groups[0].action, 'create')

  const unknown = await spec('POST', { groups: [{ name: 'Other desk', members: [mainId, 'Nobody'], admin: mainId }] })
  assert.equal(unknown.status, 400)
  assert.match(unknown.body.error.message, /no Bot named Nobody/)
})

test('capabilities, a skill list and a computer level apply through the same setters', async (t) => {
  const { call, spec, rt, mainId } = await started(t)
  const saved = await call('capability-save', { name: 'notes', kind: 'skill', description: 'Notes on the team', content: 'Keep notes.' })
  assert.equal(saved.ok, true)
  const applied = await spec('POST', {
    bots: [{
      id: mainId,
      capabilities: ['notes'],
      skills: [{ name: 'notes', purpose: 'Use when a note is needed.' }],
      computer: { level: 'view' },
    }],
  })
  assert.equal(applied.status, 200)
  const bot = rt.botOf(mainId)
  assert.deepEqual(bot.capabilities, ['notes'])
  assert.deepEqual(bot.skillShortlist, [{ name: 'notes', purpose: 'Use when a note is needed.' }])
  assert.equal(bot.computer?.level, 'view')

  const cleared = await spec('POST', { bots: [{ id: mainId, capabilities: [], computer: null }] })
  assert.equal(cleared.status, 200)
  assert.deepEqual(rt.botOf(mainId).capabilities, [])
  assert.equal(rt.botOf(mainId).computer?.level, undefined)
})

test('the plain HTTP route answers the same manifest and the same refusals', async (t) => {
  const { spec } = await started(t)
  const read = await spec('GET')
  assert.equal(read.body.ok, true)
  assert.equal(Array.isArray(read.body.value.bots), true)
  const refused = await spec('POST', { bots: [{ role: 'No name' }] })
  assert.equal(refused.status, 400)
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.error.code, 'bot/invalid')
})

test('a plan names every field it would change, both ways', async (t) => {
  const { rt, mainId, spec } = await started(t)
  await spec('POST', { bots: [{ id: mainId, role: 'Chief', pinned: true }] })
  const planned = await plan(rt, { bots: [{ id: mainId, role: 'Boss', pinned: false }] })
  const fields = planned.bots[0].changes.map(change => change.field).sort()
  assert.deepEqual(fields, ['pinned', 'role'])
  const role = planned.bots[0].changes.find(change => change.field === 'role')
  assert.deepEqual([role.from, role.to], ['Chief', 'Boss'])
  const pinned = planned.bots[0].changes.find(change => change.field === 'pinned')
  assert.deepEqual([pinned.from, pinned.to], [true, null])
})

test('a manifest with an unknown key is refused before any Bot is written', async (t) => {
  const { rt } = await started(t)
  assert.throws(() => readManifest({ bots: [], team: 'x' }), /spec\.team: unknown field/)
  assert.throws(() => readManifest({ bots: [{ name: 'A' }, { name: 'A' }] }), /listed twice/)
  assert.throws(() => readManifest({ version: 9 }), /spec\.version/)
  assert.equal(Object.values(rt.state.bots).some(bot => bot.name === 'A'), false)
})
