import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })

const TEAM = {
  version: 1,
  revision: 1,
  whaleStored: true,
  mainBotIds: ['anbot', 'leadA', 'leadB'],
  bots: {
    anbot: bot('anbot', 'Anbot', { role: '沟通', createdAt: 1 }),
    leadA: bot('leadA', 'Lead A', { createdAt: 2 }),
    leadB: bot('leadB', 'Lead B', { createdAt: 3 }),
    p1: bot('p1', 'Writer', { createdAt: 4, createdBy: 'leadA', managers: ['leadA'] }),
    p2: bot('p2', 'Coder', { createdAt: 5, createdBy: 'leadB', managers: ['leadB'] }),
    p3: bot('p3', 'Scout', { createdAt: 6, createdBy: 'anbot' }),
    p4: bot('p4', 'Tester', { createdAt: 7, createdBy: 'anbot' }),
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

let rt
function start(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-managers-'))
  if (!existsSync(join(home, 'state.json'))) writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  const sent = []
  let created = 0
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }],
      resolveModelInfo: async () => ({}),
    },
    sessionController: {
      create: async () => ({ sessionId: `new-${++created}` }),
      resolveAgent: async sessionId => ({
        agent: {
          session: { id: sessionId, seq: 1 },
          followup: message => sent.push({ sessionId, message }),
          send: (message, target, wakeup) => sent.push({ sessionId, message, target, wakeup }),
          inject: message => sent.push({ sessionId, message, target: 'inject', wakeup: false }),
        },
      }),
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
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  rt = createRuntime(ctx, { home })
  const tool = (name, args, sessionId) => rt.teamTools.find(d => d.name === name).execute(args, { agent: { id: sessionId } })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const stop = async () => {
    await ctx.dispose()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
  return { ctx, tool, call, state, sent, rt, stop }
}

test('the user sets the whole managers list, in order, and the Bot record carries it to the client', async (t) => {
  const { call, state, stop } = start()
  t.after(stop)
  const result = await call('update-bot', { id: 'p1', managers: ['leadB', 'anbot'] })
  assert.equal(result.ok, true)
  assert.deepEqual(state().bots.p1.managers, ['leadB', 'anbot'])
  // The Bot record the sidebar already reads carries the list.
  const team = (await call('state')).value
  assert.deepEqual(team.bots.find(bot => bot.id === 'p1').managers, ['leadB', 'anbot'])
  // An empty list means unassigned, and the field is not kept as an empty array.
  assert.equal((await call('update-bot', { id: 'p1', managers: [] })).ok, true)
  assert.equal('managers' in state().bots.p1, false)
})

test('Anbot may set the whole managers list of a professional Bot', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  assert.equal(await tool('update_bot', { bot: 'Writer', managers: ['leadA', 'leadB'] }, 'anbot'), 'Updated Writer.')
  assert.deepEqual(state().bots.p1.managers, ['leadA', 'leadB'])
})

test('a lead only adds or removes itself in a professional Bot managers list', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  // It cannot take Writer from Lead A or move Lead A out of the first place.
  assert.match(await tool('update_bot', { bot: 'Writer', managers: ['leadB'] }, 'leadB'), /^Could not update the Bot: A lead can only add or remove itself/)
  // Coder is led by Lead B: Lead A adds itself at the end, then removes itself.
  assert.equal(await tool('update_bot', { bot: 'Coder', managers: ['leadB', 'leadA'] }, 'leadA'), 'Updated Coder.')
  assert.deepEqual(state().bots.p2.managers, ['leadB', 'leadA'])
  assert.equal(await tool('update_bot', { bot: 'Coder', managers: ['leadB'] }, 'leadA'), 'Updated Coder.')
  assert.deepEqual(state().bots.p2.managers, ['leadB'])
  // It cannot move itself to the front or drop the other lead.
  assert.match(await tool('update_bot', { bot: 'Coder', managers: ['leadA', 'leadB'] }, 'leadA'), /^Could not update the Bot: A lead can only add or remove itself/)
  assert.match(await tool('update_bot', { bot: 'Coder', managers: ['leadA'] }, 'leadA'), /^Could not update the Bot: A lead can only add or remove itself/)
  assert.deepEqual(state().bots.p2.managers, ['leadB'])
})

test('a professional Bot cannot change who manages it, and its managers must be Main Bots', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  assert.match(await tool('update_bot', { managers: ['leadB'] }, 'p1'), /^Could not update the Bot: Only the user or a Main Bot can change who manages Writer/)
  assert.deepEqual(state().bots.p1.managers, ['leadA'])
  assert.match(await tool('update_bot', { bot: 'Writer', managers: ['p3'] }, 'anbot'), /^Could not update the Bot: Scout is not a Main Bot/)
  assert.match(await tool('update_bot', { bot: 'Writer', managers: ['nobody'] }, 'anbot'), /^Could not update the Bot: Unknown Bot/)
  const notArray = await call('update-bot', { id: 'p1', managers: 'leadB' })
  assert.equal(notArray.ok, false)
  assert.match(notArray.error.message, /managers must be an array of Main Bot ids/)
  assert.match(await tool('update_bot', { bot: 'Lead A', managers: ['leadB'] }, 'anbot'), /^Could not update the Bot: Only a professional Bot has managers/)
})

test('a manager may change the Bot it manages, like itself and a Main Bot; an outsider may not', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  // Itself.
  assert.equal(await tool('update_bot', { instructions: 'Ship the fix' }, 'p1'), 'Updated Writer.')
  assert.equal(state().bots.p1.instructions, 'Ship the fix')
  // A Main Bot that is not one of its managers.
  assert.equal(await tool('update_bot', { bot: 'Writer', role: '主笔' }, 'leadB'), 'Updated Writer.')
  // Its manager.
  assert.equal(await tool('update_bot', { bot: 'Writer', instructions: 'Keep the docs current' }, 'leadA'), 'Updated Writer.')
  assert.equal(state().bots.p1.instructions, 'Keep the docs current')
  // The job contract is part of the same configuration.
  assert.equal(await tool('update_bot', { bot: 'Writer', spec: { domain: 'Documentation' } }, 'leadA'), 'Updated Writer.')
  assert.deepEqual(state().bots.p1.spec, { domain: 'Documentation' })
  // Another professional Bot is an outsider.
  assert.match(await tool('update_bot', { bot: 'Writer', role: 'boss' }, 'p3'), /^Only a Main Bot can change another Bot/)
  assert.match(await tool('update_bot', { bot: 'Coder', role: 'boss' }, 'p3'), /^Only a Main Bot can change another Bot/)
  assert.equal(state().bots.p1.role, '主笔')
})

test('a category is set when a Bot is created, with or without one', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  const created = await call('create-bot', { name: 'Researcher', role: '研究', instructions: 'Look things up', category: 'research' })
  assert.equal(created.ok, true)
  assert.equal(created.value.category, 'research')
  assert.equal(state().bots[created.value.id].category, 'research')
  const plain = await call('create-bot', { name: 'Generalist', role: '杂项', instructions: 'Help anywhere' })
  assert.equal(plain.ok, true)
  assert.equal(plain.value.category, undefined)
  assert.equal('category' in state().bots[plain.value.id], false)
  const bad = await call('create-bot', { name: 'Wrong', role: '错误', instructions: 'x', category: 'operations' })
  assert.equal(bad.ok, false)
  assert.match(bad.error.message, /Category must be research, thinking or industry/)
  assert.equal(Object.values(state().bots).some(entry => entry.name === 'Wrong'), false)
  // A Main Bot creating a professional Bot may set it too.
  assert.match(await tool('create_bot', { name: 'Thinker', role: '思考', instructions: 'Think it through', category: 'thinking' }, 'anbot'), /^Created Thinker/)
  const thinker = Object.values(state().bots).find(entry => entry.name === 'Thinker')
  assert.equal(thinker.category, 'thinking')
  // The model reads the category where it reads the rest of the Bot.
  assert.match(await tool('list_bots', {}, 'anbot'), /Researcher .*category research/)
})

test('only the user and Anbot change a category; another lead and the Bot itself are refused', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  const user = await call('update-bot', { id: 'p1', category: 'thinking' })
  assert.equal(user.ok, true)
  assert.equal(state().bots.p1.category, 'thinking')
  assert.equal(await tool('update_bot', { bot: 'Writer', category: 'research' }, 'anbot'), 'Updated Writer.')
  assert.equal(state().bots.p1.category, 'research')
  // The lead that manages it, and another lead, may not change it.
  assert.match(await tool('update_bot', { bot: 'Writer', category: 'thinking' }, 'leadA'), /^Could not update the Bot: Only the user or Anbot can change the category/)
  assert.match(await tool('update_bot', { bot: 'Writer', category: 'thinking' }, 'leadB'), /^Could not update the Bot: Only the user or Anbot can change the category/)
  // The professional Bot itself may not.
  assert.match(await tool('update_bot', { category: 'industry' }, 'p1'), /^Could not update the Bot: Only the user or Anbot can change the category/)
  assert.equal(state().bots.p1.category, 'research')
  // Only the three values are accepted.
  const bad = await call('update-bot', { id: 'p1', category: 'operations' })
  assert.equal(bad.ok, false)
  assert.match(bad.error.message, /Category must be research, thinking or industry/)
  // A Main Bot has no category.
  const main = await call('update-bot', { id: 'leadA', category: 'research' })
  assert.equal(main.ok, false)
  assert.match(main.error.message, /Only a professional Bot has a category/)
  // The client reads it on the Bot record it already loads.
  assert.equal((await call('state')).value.bots.find(entry => entry.id === 'p1').category, 'research')
})

test('Anbot direct needs a research or thinking category and room under the cap', async (t) => {
  const { call, state, stop } = start()
  t.after(stop)
  // A record without a category counts as industry, so it cannot be made direct.
  const missing = await call('update-bot', { id: 'p2', managers: ['anbot'] })
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'bot/direct-category')
  assert.match(missing.error.message, /Anbot only leads research and thinking Bots directly/)
  assert.match(missing.error.message, /fixed category is industry/)
  assert.deepEqual(state().bots.p2.managers, ['leadB'])

  // Clear the unassigned Bots, then research and thinking succeed below the cap.
  await call('update-bot', { id: 'p3', managers: ['leadA'] })
  await call('update-bot', { id: 'p4', managers: ['leadB'] })
  await call('update-bot', { id: 'p1', category: 'research' })
  assert.equal((await call('update-bot', { id: 'p1', managers: ['anbot'] })).ok, true)
  assert.deepEqual(state().bots.p1.managers, ['anbot'])
  await call('update-bot', { id: 'p2', category: 'thinking' })
  assert.equal((await call('update-bot', { id: 'p2', managers: ['anbot'] })).ok, true)
  assert.deepEqual(state().bots.p2.managers, ['anbot'])

  // industry is refused with the category reason.
  await call('update-bot', { id: 'p3', category: 'industry' })
  const industry = await call('update-bot', { id: 'p3', managers: ['anbot'] })
  assert.equal(industry.ok, false)
  assert.equal(industry.error.code, 'bot/direct-category')
  assert.match(industry.error.message, /fixed category is industry/)
  assert.deepEqual(state().bots.p3.managers, ['leadA'])

  // Three counted Bots fill the cap; a research Bot would be the fourth.
  await call('update-bot', { id: 'p3', managers: [] })
  await call('update-bot', { id: 'p4', category: 'research' })
  const cap = await call('update-bot', { id: 'p4', managers: ['anbot'] })
  assert.equal(cap.ok, false)
  assert.equal(cap.error.code, 'bot/direct-cap')
  assert.match(cap.error.message, /Anbot can lead at most 3 professional Bots directly/)
  assert.deepEqual(state().bots.p4.managers, ['leadB'])
})

test('old data without managers stays unassigned and is not migrated', async (t) => {
  const team = {
    ...TEAM,
    bots: {
      ...TEAM.bots,
      p1: bot('p1', 'Writer', { createdAt: 4, createdBy: 'leadA' }),
      p2: bot('p2', 'Coder', { createdAt: 5, createdBy: 'leadB' }),
    },
  }
  const { state, rt, stop } = start(team)
  t.after(stop)
  await rt.load()
  assert.equal('managers' in rt.botOf('p1'), false)
  assert.equal('managers' in rt.botOf('p2'), false)
  // Nothing was written back to add one.
  assert.equal('managers' in state().bots.p1, false)
  assert.equal('managers' in state().bots.p2, false)
})

test('the store keeps only current Main Bot ids in managers and drops unknown categories', async (t) => {
  const team = {
    ...TEAM,
    bots: {
      ...TEAM.bots,
      p1: bot('p1', 'Writer', { createdAt: 4, createdBy: 'leadA', managers: ['leadA', 'leadB', 'leadA', 'bogus', 'p1'], category: 'research' }),
      p2: bot('p2', 'Coder', { createdAt: 5, createdBy: 'leadB', category: 'operations' }),
      leadA: bot('leadA', 'Lead A', { createdAt: 2, managers: ['anbot'], category: 'research' }),
    },
  }
  const { state, rt, stop } = start(team)
  t.after(stop)
  await rt.load()
  assert.deepEqual(rt.botOf('p1').managers, ['leadA', 'leadB'])
  assert.equal('managers' in rt.botOf('leadA'), false)
  assert.equal(rt.botOf('p1').category, 'research')
  assert.equal('category' in rt.botOf('p2'), false)
  assert.equal('category' in rt.botOf('leadA'), false)
  assert.deepEqual(state().bots.p1.managers, ['leadA', 'leadB'])
  assert.equal(state().bots.p1.category, 'research')
  assert.equal('category' in state().bots.p2, false)
  assert.equal('category' in state().bots.leadA, false)
})
