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
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }],
      resolveModelInfo: async () => ({}),
    },
    sessionController: {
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
    workspaceRegistry: { archiveSession: async () => {} },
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

test('Anbot direct refuses at the cap and without an eligible fixed category', async (t) => {
  const { tool, call, state, rt, stop } = start()
  t.after(stop)
  // No fixed-category source exists yet, so Anbot cannot take a Bot directly.
  const noCategory = await call('update-bot', { id: 'p1', managers: ['anbot'] })
  assert.equal(noCategory.ok, false)
  assert.equal(noCategory.error.code, 'bot/direct-category')
  assert.match(noCategory.error.message, /Anbot only leads research and thinking Bots directly/)
  assert.deepEqual(state().bots.p1.managers, ['leadA'])

  // The facts a future preset category source will supply are read through this hook.
  rt.botCategoryOf = () => 'research'
  // Two unassigned Bots and one Anbot-direct Bot are already at the cap.
  rt.botOf('p2').managers = undefined
  rt.botOf('p3').managers = undefined
  rt.botOf('p4').managers = ['anbot']
  await rt.save()
  assert.equal(await tool('update_bot', { bot: 'Writer', managers: ['anbot'] }, 'anbot'), 'Could not update the Bot: Anbot can lead at most 3 professional Bots directly; this one would be one more. Give it to a lead instead.')
  assert.deepEqual(state().bots.p1.managers, ['leadA'])

  // Below the cap, a research Bot may be made Anbot direct, and it is saved.
  rt.botOf('p4').managers = ['leadB']
  rt.botOf('p3').managers = ['leadB']
  await rt.save()
  assert.equal(await tool('update_bot', { bot: 'Writer', managers: ['anbot'] }, 'anbot'), 'Updated Writer.')
  assert.deepEqual(state().bots.p1.managers, ['anbot'])

  // A category that is not research or thinking is refused as well.
  rt.botCategoryOf = () => 'industry'
  assert.match(await tool('update_bot', { bot: 'Coder', managers: ['anbot'] }, 'anbot'), /^Could not update the Bot: Anbot only leads research and thinking Bots directly/)
  assert.equal('managers' in state().bots.p2, false)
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

test('the store keeps only current Main Bot ids in managers', async (t) => {
  const team = {
    ...TEAM,
    bots: {
      ...TEAM.bots,
      p1: bot('p1', 'Writer', { createdAt: 4, createdBy: 'leadA', managers: ['leadA', 'leadB', 'leadA', 'bogus', 'p1'] }),
      leadA: bot('leadA', 'Lead A', { createdAt: 2, managers: ['anbot'] }),
    },
  }
  const { state, rt, stop } = start(team)
  t.after(stop)
  await rt.load()
  assert.deepEqual(rt.botOf('p1').managers, ['leadA', 'leadB'])
  assert.equal('managers' in rt.botOf('leadA'), false)
  assert.deepEqual(state().bots.p1.managers, ['leadA', 'leadB'])
})
