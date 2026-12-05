import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { isNewBot } from '../src/host/proposals.js'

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
    writer: bot('writer', 'Writer', { createdAt: 4, createdBy: 'leadA', managers: ['leadA'] }),
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

const DIRECT_AT_CAP = {
  ...TEAM,
  bots: {
    ...TEAM.bots,
    p1: bot('p1', 'One', { managers: ['anbot'], category: 'research' }),
    p2: bot('p2', 'Two', { managers: ['anbot'], category: 'research' }),
    p3: bot('p3', 'Three', { managers: ['anbot'], category: 'research' }),
  },
}

const SAY = 'Add a Bot that watches competitor updates'

let rt
function start(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-proposals-'))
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
          session: {
            id: sessionId,
            seq: 1,
            snapshotEvents: () => [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: SAY }] } }],
          },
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
  const tool = (name, args, sessionId = 'anbot') => rt.teamTools.find(def => def.name === name).execute(args, {
    agent: {
      id: sessionId,
      session: { id: sessionId, seq: 1, snapshotEvents: () => [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: SAY }] } }] },
    },
  })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { ctx, tool, call, state, sent, rt, created: () => created, stop }
}

const draft = (extra = {}) => ({
  name: 'Scout',
  does: 'Watch competitor updates every morning and list what is worth following.',
  not: 'Does not write the comparison; that is the analyst\'s work.',
  lead_id: 'leadA',
  done: 'A list by 08:00, three entries with links.',
  why: 'Lead A has no watcher yet and this runs every day.',
  first_tasks: [
    { task: 'Read the five tracked pages once', done: 'A list of every page that changed', evidence: 'The fetched pages, saved in the work folder' },
    { task: 'Make tomorrow\'s first list', done: 'Three entries with links', evidence: 'The list file and its links' },
  ],
  ...extra,
})

test('propose_bot drafts the Bot without creating it, and the card reads the record', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  const answer = await tool('propose_bot', draft())
  assert.match(answer, /^Proposed Scout under Lead A as proposal proposal-/)
  const current = state()
  const record = Object.values(current.proposals)[0]
  assert.equal(record.state, 'proposed')
  assert.equal(record.name, 'Scout')
  assert.equal(record.leadId, 'leadA')
  assert.equal(record.sessionId, 'anbot')
  assert.equal(record.from, SAY)
  assert.deepEqual(record.firstTasks, draft().first_tasks)
  assert.equal(record.skills.length, 0)
  assert.deepEqual(record.changes, [])
  assert.equal(Object.values(current.bots).some(entry => entry.name === 'Scout'), false)
  const view = await call('state')
  assert.equal(view.value.proposals[record.id].name, 'Scout')
})

test('only Anbot proposes Bots', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  assert.match(await tool('propose_bot', draft(), 'leadA'), /^Only Anbot proposes Bots\./)
  assert.match(await tool('propose_bot', draft(), 'writer'), /^Only Anbot proposes Bots\./)
  assert.deepEqual(state().proposals, {})
})

test('a proposal cannot carry a new lead with a professional Bot', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  const answer = await tool('propose_bot', draft({ lead_id: 'A New Lead' }))
  assert.match(answer, /^Not proposed: No Main Bot is called "A New Lead"\. A new lead cannot be created in the same proposal/)
  assert.deepEqual(state().proposals, {})
})

test('the host checks the name and the Anbot-direct rules before the card is made', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  assert.match(await tool('propose_bot', draft({ name: 'Writer' })), /^Not proposed: A Bot named Writer is already on the team\./)
  // Anbot-direct needs a research or thinking category, and room under the cap.
  assert.match(await tool('propose_bot', draft({ lead_id: 'anbot' })), /^Not proposed: Anbot only leads research and thinking Bots directly/)
  const accepted = await tool('propose_bot', draft({ lead_id: 'anbot', category: 'research', name: 'Watcher' }))
  assert.match(accepted, /^Proposed Watcher under Anbot/)
  assert.equal(Object.values(state().bots).some(entry => entry.name === 'Scout'), false)
})

test('at the Anbot-direct cap a proposal is refused and says who can take it', async (t) => {
  const { tool, stop } = start(DIRECT_AT_CAP)
  t.after(stop)
  assert.match(await tool('propose_bot', draft({ lead_id: 'anbot', category: 'thinking', name: 'Another' })), /^Not proposed: Anbot already leads 3 professional Bots directly\. Give Another a lead with lead_id, or free a slot\./)
})

test('revise records what changed on the proposal and changes nothing else', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', draft())
  const before = Object.values(state().proposals)[0]
  assert.match(await tool('revise_bot_proposal', { id: before.id, name: 'Eagle', lead_id: 'leadB' }), /^Revised proposal/)
  const record = state().proposals[before.id]
  assert.equal(record.name, 'Eagle')
  assert.equal(record.leadId, 'leadB')
  assert.deepEqual(record.changes.map(change => change.field), ['Name', 'Lead'])
  assert.equal(record.changes[0].from, 'Scout')
  assert.equal(record.changes[0].to, 'Eagle')
  assert.equal(record.state, 'proposed')
  // Nothing changed is reported as nothing.
  assert.match(await tool('revise_bot_proposal', { id: record.id }), /^Revised proposal .*Nothing changed\./)
  assert.deepEqual(state().proposals[record.id].changes, [])
  // Only a proposed proposal this chat proposed can change.
  await tool('propose_bot', draft({ name: 'Second' }))
  const second = Object.values(state().proposals).find(entry => entry.name === 'Second')
  await call('proposal-drop', { id: second.id })
  assert.match(await tool('revise_bot_proposal', { id: second.id, name: 'Third' }), /^Not revised: Proposal .* is dropped; only a proposed one can change\./)
  assert.equal(state().proposals[second.id].name, 'Second')
})

test('agree creates the Bot once, under its lead, and starts its two tasks', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', draft())
  const record = Object.values(state().proposals)[0]
  const agreed = await call('proposal-agree', { id: record.id })
  assert.equal(agreed.ok, true)
  const botRecord = Object.values(state().bots).find(entry => entry.name === 'Scout')
  assert.equal(botRecord.createdBy, 'anbot')
  assert.deepEqual(botRecord.managers, ['leadA'])
  assert.equal(botRecord.createdVia, 'proposal')
  assert.equal(botRecord.spec.domain, draft().does)
  assert.equal(botRecord.spec.notResponsible, draft().not)
  assert.equal(botRecord.spec.dod, draft().done)
  assert.equal(state().proposals[record.id].state, 'created')
  assert.equal(state().proposals[record.id].botId, botRecord.id)
  // A second agree (a double click or a retry) creates nothing again.
  const botsBefore = Object.keys(state().bots).length
  const again = await call('proposal-agree', { id: record.id })
  assert.equal(again.ok, true)
  assert.equal(Object.keys(state().bots).length, botsBefore)
  // The first two work orders are its own, opened by Anbot and not yet Goal tasks.
  const current = state()
  const works = [...Object.values(current.works ?? {}), ...Object.values(current.closedWorks ?? {})]
  const first = works.filter(work => work?.to === botRecord.id)
  assert.equal(first.length >= 2, true)
  assert.equal(first.every(work => work.from === 'anbot'), true)
  const view = await call('state')
  const seen = view.value.bots.find(entry => entry.id === botRecord.id)
  assert.equal(seen.isNew, true)
})

test('a name taken before the user agrees does not create a second Bot', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  const answer = await tool('propose_bot', draft())
  const id = /proposal (\S+)\./.exec(answer)[1]
  const user = await call('create-bot', { name: 'Scout', role: 'Watcher', instructions: 'Watch.' })
  assert.equal(user.ok, true)
  const agreed = await call('proposal-agree', { id })
  assert.equal(agreed.ok, true)
  assert.equal(agreed.value.conflict, 'name')
  assert.equal(state().proposals[id].state, 'proposed')
  assert.equal(Object.values(state().bots).filter(entry => entry.name === 'Scout').length, 1)
})

test('drop ends a proposal and agree on it creates nothing', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', draft())
  const id = Object.values(state().proposals)[0].id
  const dropped = await call('proposal-drop', { id })
  assert.equal(dropped.ok, true)
  assert.equal(dropped.value.state, 'dropped')
  assert.equal(state().proposals[id].state, 'dropped')
  const agree = await call('proposal-agree', { id })
  assert.equal(agree.ok, false)
  assert.equal(Object.values(state().bots).some(entry => entry.name === 'Scout'), false)
})

test('a working folder in ask is approved by Agree and becomes the Bot\'s folder', async (t) => {
  const { tool, call, state, stop } = start()
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'ds-bot-proposal-folder-')))
  t.after(async () => {
    await stop()
    rmSync(folder, { recursive: true, force: true })
  })
  await tool('propose_bot', draft({ ask: { what: 'A working folder of its own', value: folder } }))
  const id = Object.values(state().proposals)[0].id
  assert.equal(state().proposals[id].ask.value, folder)
  const agreed = await call('proposal-agree', { id })
  assert.equal(agreed.ok, true)
  const bot = Object.values(state().bots).find(entry => entry.name === 'Scout')
  assert.equal(bot.workDir, folder)
})

test('a local agent is refused until the user can choose it in ask', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  assert.match(await tool('propose_bot', draft({ engine: 'local' })), /^Not proposed: A local agent needs its model ref; set model to the local agent/)
  assert.deepEqual(state().proposals, {})
})

test('the proposal index keeps the newest 200', async (t) => {
  const team = { ...TEAM, proposals: {} }
  for (let index = 1; index <= 200; index += 1) {
    team.proposals[`old-${index}`] = {
      id: `old-${index}`, state: 'dropped', name: `Old ${index}`, leadId: 'leadA',
      createdAt: index, updatedAt: index, changes: [], firstTasks: [],
    }
  }
  const { tool, state, stop } = start(team)
  t.after(stop)
  await tool('propose_bot', draft({ name: 'Newest' }))
  const current = state().proposals
  assert.equal(Object.keys(current).length, 200)
  assert.equal(Object.values(current).some(record => record.name === 'Old 1'), false)
  assert.equal(Object.values(current).some(record => record.name === 'Newest'), true)
})

test('isNew is true only for a proposal Bot without a Goal task', () => {
  const bots = { fresh: { id: 'fresh', createdVia: 'proposal' }, old: { id: 'old' } }
  assert.equal(isNewBot({ bots, rooms: {} }, 'fresh'), true)
  assert.equal(isNewBot({ bots, rooms: {} }, 'old'), false)
  assert.equal(isNewBot({ bots, rooms: { r: { goal: { stages: [{ tasks: [{ botId: 'fresh' }] }] } } } }, 'fresh'), false)
  assert.equal(isNewBot({ bots, rooms: { r: { pastGoals: [{ stages: [{ tasks: [{ botId: 'fresh' }] }] }] } } }, 'fresh'), false)
})
