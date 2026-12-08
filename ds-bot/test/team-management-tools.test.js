import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeApproval, fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })

// Chief, two more Main Bots, a manager-owned Writer in the group Ops, a Chief-owned
// Coder, a private Bot and an archived one.
const TEAM = {
  version: 1,
  revision: 1,
  mainBotIds: ['chief', 'leadA', 'idleLead'],
  bots: {
    chief: bot('chief', 'Chief', { role: 'Chief', createdAt: 1 }),
    leadA: bot('leadA', 'Lead A', { createdAt: 2 }),
    idleLead: bot('idleLead', 'Lead B', { createdAt: 3 }),
    writer: bot('writer', 'Writer', {
      createdAt: 4,
      createdBy: 'leadA',
      role: 'Write',
      instructions: 'Write the drafts.',
      managers: ['leadA'],
      model: 'deepseek/v4',
      effort: 'high',
      skillShortlist: [{ name: 'test-driven-development', purpose: 'when writing tests' }],
    }),
    coder: bot('coder', 'Coder', { createdAt: 5, createdBy: 'chief', role: 'Code', instructions: 'Write the code.', managers: ['chief'] }),
    diary: bot('diary', 'Diary', { createdAt: 6, role: 'Notes', instructions: 'Keep the diary.', private: true }),
    retired: bot('retired', 'Retired', { createdAt: 7, role: 'Old', instructions: 'Was a Bot.', archived: true }),
  },
  rooms: {
    r1: { id: 'r1', name: 'Ops', named: true, members: ['chief', 'leadA', 'writer'], admin: 'chief', mode: 'admin', log: [], seq: 0, seen: {}, sessions: {} },
  },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  revision: 0,
}

const noManagers = (record) => record !== undefined && !Array.isArray(record.managers)

function start(team = TEAM, approval = fakeApproval('allowed-once')) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-team-tools-'))
  const project = join(home, 'project')
  mkdirSync(project, { recursive: true })
  // The Writer's saved working folder lives under the test home, never a real one.
  const seeded = {
    ...team,
    bots: Object.fromEntries(Object.entries(team.bots).map(([id, entry]) => [id, id === 'writer' ? { ...entry, workDir: project } : entry])),
  }
  writeFileSync(join(home, 'state.json'), JSON.stringify(seeded))
  const ctx = fakeContext({ services: { approval } })
  let created = 0
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }],
      resolveModelInfo: async () => ({}),
    },
    sessionController: {
      create: async () => ({ sessionId: `new-${++created}` }),
      resolveAgent: async sessionId => ({ agent: { session: { id: sessionId, seq: 1 }, followup() {}, send() {}, inject() {} } }),
      selectModel: async () => {},
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
    workspaceRegistry: {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
  })
  const rt = createRuntime(ctx, { home })
  const tool = (name, args, sessionId, extra = {}) => rt.teamTools.find(def => def.name === name).execute(args, { agent: { id: sessionId }, ...extra })
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const memoryFile = (botId) => {
    const dir = join(home, 'memory', 'bots', botId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'MEMORY.md'), 'Remembered things.')
    return dir
  }
  const archivedMemory = () => readdirSync(join(home, 'memory', 'archive'))
  const rebuildLists = () => {
    const dir = join(home, 'rebuild-lists')
    return existsSync(dir) ? readdirSync(dir).filter(name => /^team-.*\.json$/.test(name)).map(name => join(dir, name)) : []
  }
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { ctx, rt, tool, state, home, memoryFile, archivedMemory, rebuildLists, approval, stop }
}

test('delete_bot belongs to a Main Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.equal(await env.tool('delete_bot', { bot: 'Writer' }, 'writer'), 'Only a Main Bot can delete Bots.')
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('delete_bot names the team when the target does not exist', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Nobody' }, 'chief')
  assert.match(out, /^No Bot named Nobody\. Team: /)
  assert.match(out, /Chief/)
})

test('delete_bot refuses a Main Bot before writing anything', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Lead A' }, 'chief')
  assert.match(out, /A Main Bot cannot be deleted; remove its Main Bot role first/)
  assert.deepEqual(env.rebuildLists(), [])
  assert.equal(env.approval.requests.length, 0)
  assert.equal(env.state().bots.leadA.name, 'Lead A')
})

test('delete_bot writes a rebuild list of the whole team and its groups before the confirmation', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief', { name: 'delete_bot', callId: 'call-1', arguments: { bot: 'Writer' } })
  const [path] = env.rebuildLists()
  assert.ok(path !== undefined, 'the rebuild list file was written')
  assert.ok(out.includes(path), `the result names the file: ${out}`)
  assert.match(out, /Deleting Writer|deleted/i)
  const list = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(list.deletedBot.id, 'writer')
  assert.equal(list.deletedBot.name, 'Writer')
  assert.equal(typeof list.exportedAt, 'string')
  assert.deepEqual(list.mainBotIds, ['chief', 'leadA', 'idleLead'])
  assert.deepEqual(list.rooms, [{ id: 'r1', name: 'Ops' }])
  const written = list.bots.find(entry => entry.id === 'writer')
  assert.deepEqual(
    { name: written.name, role: written.role, instructions: written.instructions, groups: written.groups },
    { name: 'Writer', role: 'Write', instructions: 'Write the drafts.', groups: [{ id: 'r1', name: 'Ops' }] },
  )
  assert.equal(written.model, 'deepseek/v4')
  assert.equal(written.effort, 'high')
  assert.equal(typeof written.workDir, 'string')
  assert.deepEqual(written.skillShortlist, [{ name: 'test-driven-development', purpose: 'when writing tests' }])
  // Every other Bot is in the list too, with its groups; the Coder is in none.
  assert.deepEqual(list.bots.map(entry => entry.id).sort(), ['chief', 'coder', 'diary', 'idleLead', 'leadA', 'retired', 'writer'])
  assert.deepEqual(list.bots.find(entry => entry.id === 'coder').groups, [])
  // The approval card names the Bot and its consequences, in both interface languages.
  const request = env.approval.requests[0]
  assert.equal(request.toolName, 'delete_bot')
  assert.equal(request.callId, 'call-1')
  assert.match(request.reason, /Writer/)
  assert.match(request.reason, /group/)
  assert.match(request.reason, /archiv/)
  assert.equal(typeof request.displayReason.en, 'string')
  assert.equal(typeof request.displayReason.zh, 'string')
  assert.match(request.displayReason.en, /Writer/)
})

test('a rejected delete_bot keeps the Bot but leaves the rebuild list', async (t) => {
  const env = start(TEAM, fakeApproval('rejected'))
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.match(out, /^Nothing was deleted/)
  assert.match(out, /did not approve|rejected/)
  assert.deepEqual(env.state().bots.writer.name, 'Writer')
  assert.equal(env.state().rooms.r1.members.includes('writer'), true)
  const [path] = env.rebuildLists()
  assert.ok(path !== undefined)
  assert.ok(out.includes(path))
  assert.match(await env.tool('delete_bot', { bot: 'Writer' }, 'chief'), /^Nothing was deleted/)
})

test('an allowed delete_bot removes the Bot, its group membership and archives its memory', async (t) => {
  const env = start()
  t.after(env.stop)
  env.memoryFile('writer')
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.match(out, /^Deleted Writer\./)
  const [path] = env.rebuildLists()
  assert.ok(out.includes(path))
  assert.match(out, /memory is archived/)
  assert.equal(env.state().bots.writer, undefined)
  assert.equal(env.state().rooms.r1.members.includes('writer'), false)
  assert.equal(existsSync(join(env.home, 'memory', 'bots', 'writer')), false)
  assert.ok(env.archivedMemory().some(name => name.startsWith('writer-')))
})

test('delete_bot cannot reach a private Bot from the chat', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Diary' }, 'chief')
  assert.match(out, /private Bot/)
  assert.equal(env.state().bots.diary.name, 'Diary')
  assert.deepEqual(env.rebuildLists(), [])
})

test('set_main_bot belongs to a Main Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Coder' }, 'writer')
  assert.equal(out, 'Only a Main Bot can set Main Bot status.')
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot promotes a professional Bot, appends it, and drops its managers', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Writer' }, 'chief')
  assert.match(out, /^Made Writer a Main Bot/)
  assert.match(out, /4 Main Bots/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead', 'writer'])
  assert.equal(noManagers(env.state().bots.writer), true)
})

test('set_main_bot with primary makes the promoted Bot the sidebar tile', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Writer', primary: true }, 'chief')
  assert.match(out, /first one/)
  assert.deepEqual(env.state().mainBotIds, ['writer', 'chief', 'leadA', 'idleLead'])
})

test('set_main_bot moves an existing Main Bot to the front when primary is true', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead A', primary: true }, 'chief')
  assert.match(out, /^Made Lead A the first Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['leadA', 'chief', 'idleLead'])
})

test('any Main Bot may change the status, not only the first one', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.match(await env.tool('set_main_bot', { bot: 'Coder' }, 'leadA'), /^Made Coder a Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead', 'coder'])
  assert.equal(noManagers(env.state().bots.coder), true)
})

test('set_main_bot removes an ordinary Main Bot role and keeps its record', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead B', main: false }, 'chief')
  assert.match(out, /^Removed Lead B's Main Bot role\./)
  assert.match(out, /2 Main Bots/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA'])
  assert.equal(env.state().bots.idleLead.name, 'Lead B')
})

test('set_main_bot refuses to demote the caller itself', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Chief', main: false }, 'chief')
  assert.match(out, /cannot demote yourself/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot cannot remove the last Main Bot', async (t) => {
  const env = start({ ...TEAM, mainBotIds: ['chief'] })
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Chief', main: false }, 'chief')
  assert.match(out, /at least one Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief'])
})

test('set_main_bot refuses to demote a Main Bot that still manages professional Bots', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead A', main: false }, 'chief')
  assert.match(out, /still manages Writer/)
  assert.match(out, /update_bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
  assert.deepEqual(env.state().bots.writer.managers, ['leadA'])
})

test('set_main_bot refuses to promote a private Bot and an archived Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.match(await env.tool('set_main_bot', { bot: 'Diary' }, 'chief'), /private/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
  assert.match(await env.tool('set_main_bot', { bot: 'Retired' }, 'chief'), /archived/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot names the team when the target does not exist, and demoting a non-Main changes nothing', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.match(await env.tool('set_main_bot', { bot: 'Nobody' }, 'chief'), /^No Bot named Nobody\. Team: /)
  assert.match(await env.tool('set_main_bot', { bot: 'Writer', main: false }, 'chief'), /not a Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})
