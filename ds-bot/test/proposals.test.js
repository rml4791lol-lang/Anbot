// Bot proposals on the host (design §12, #98): Anbot turns the user's one sentence into a
// draft, nothing is on the roster until the user agrees, and a refusal creates nothing.
// The old roads (a lead's create_bot, the user's create-bot) stay open beside it (#115).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { PROPOSALS_MAX, isNewBot } from '../src/features/proposals/host/proposals.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })

const TEAM = {
  version: 1,
  revision: 1,
  whaleStored: true,
  mainBotIds: ['anbot', 'leadA', 'leadB'],
  // The team's default model is v4; 侦察 runs on flash, so "follows its lead" can be told from "takes the default".
  prefs: { defaultBotModel: 'deepseek/v4' },
  bots: {
    anbot: bot('anbot', 'Anbot', { role: '沟通', model: 'deepseek/v4' }),
    leadA: bot('leadA', '厨师', { model: 'deepseek/v4' }),
    leadB: bot('leadB', '侦察', { model: 'deepseek/flash' }),
    p1: bot('p1', '拾贝', { managers: ['leadA'] }),
    // An archived Bot keeps its record, so its name stays taken (#115, decision 37).
    old: bot('old', '顺风耳', { archived: true }),
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}
// Anbot's seat in a group, and its own chat.
const GROUPED = {
  ...TEAM,
  rooms: { r1: { id: 'r1', name: '研发群', members: ['anbot', 'leadA'], admin: 'anbot', sessions: { anbot: 'ga', leadA: 'ga2' } } },
}

const SPEC = {
  domain: '按选题写出要发的文案',
  notResponsible: '不画分镜，不剪片',
  inputs: '选题和字数',
  deliverables: '一篇可以直接发布的文案',
  dod: '每篇 600 字以内，通读过才算交',
  escalation: '选题涉及价格时交回用户',
  stopRules: '素材不全时先停下来说明',
}

// What a model sends for 「帮我建一个写文案的 Bot」.
const DRAFT = {
  name: '折页',
  leads: ['厨师'],
  spec: SPEC,
  why: '厨师自己写脚本，写作和校对分开，返工会少。',
  first_tasks: [
    { task: '把这周选题的第一篇写出来', done: '600 字以内，开头三秒有结论', evidence: '文案文件和自测清单' },
    { task: '给上月的三篇挑一遍错字', done: '列出错字表，每条带位置', evidence: '错字表文件' },
  ],
  skills: [{ name: 'copywriting', purpose: 'Write and polish short copy' }],
}
const FIRST_TASKS = DRAFT.first_tasks.map(entry => ({ task: entry.task, done: entry.done, evidence: entry.evidence }))

function start(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-proposals-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  const sent = []
  let created = 0
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }, { id: 'flash' }],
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
  const rt = createRuntime(ctx, { home })
  // The live skill catalog is not part of these tests; one test puts the real check back.
  const liveSkills = rt.validateSkillShortlist
  rt.validateSkillShortlist = async list => list
  const tool = (name, args, sessionId = 'anbot', session) => rt.teamTools.find(d => d.name === name).execute(args, { agent: { id: sessionId, ...(session ? { session } : {}) } })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const stop = async () => { await ctx.dispose(); removeHome(home) }
  return { ctx, tool, call, state, sent, rt, stop, liveSkills: () => { rt.validateSkillShortlist = liveSkills } }
}

const said = text => ({ snapshotEvents: () => [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } }] })
const only = (records) => { const [id, record] = Object.entries(records)[0]; assert.ok(id && record, 'no proposal record'); return { id, record } }
const rosterSize = team => Object.values(team.bots).length
const openOf = (team, name) => Object.values(team.proposals).find(record => record.state === 'proposed' && record.name === name)

test('one sentence becomes a proposed draft; the roster does not change until the user agrees', async (t) => {
  const { tool, call, state, rt, stop } = start()
  t.after(stop)
  await rt.load()
  const before = rosterSize(state())

  const answer = await tool('propose_bot', DRAFT, 'anbot', said('帮我建一个写文案的 Bot'))
  const { id, record } = only(state().proposals)
  assert.match(answer, new RegExp(`^Proposed 折页 under 厨师 as proposal ${id}\\.`), answer)
  assert.equal(record.state, 'proposed')
  assert.equal(record.name, '折页')
  // The six things of design §12.3: its name, who owns it, the job contract, what it runs on, its first two orders.
  assert.deepEqual(record.leads, ['leadA'])
  assert.deepEqual(record.spec, SPEC)
  assert.deepEqual(record.firstTasks, FIRST_TASKS)
  assert.deepEqual(record.skills, DRAFT.skills)
  assert.equal(record.why, DRAFT.why)
  assert.equal(record.from, '帮我建一个写文案的 Bot')
  // No model was named, so the draft keeps none of its own: it follows its lead (#115, decision 38).
  assert.equal(record.model, undefined)
  assert.equal(record.category, undefined)
  assert.equal(record.by, 'anbot')
  assert.equal(record.sessionId, 'anbot')
  assert.equal(rosterSize(state()), before)
  assert.equal(Object.values(state().bots).some(entry => entry.name === '折页'), false)

  // The card reads the record from the state view.
  const view = await call('state', {})
  assert.equal(view.ok, true)
  assert.equal(view.value.proposals[id].state, 'proposed')
})

// A model may leave skills out altogether: the draft then has none, the card still reads
// it, and Agree builds the Bot with every skill available.
test('a draft with no skills is a whole draft: on the card, and built on Agree', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  const { skills: _skills, ...bare } = DRAFT
  assert.match(await tool('propose_bot', bare, 'anbot'), /^Proposed 折页/)
  const { id, record } = only(state().proposals)
  assert.deepEqual(record.skills, [])
  const view = await call('state', {})
  assert.equal(view.ok, true, JSON.stringify(view))
  assert.deepEqual(view.value.proposals[id].skills, [])
  const agreed = await call('proposal-agree', { id })
  assert.equal(agreed.ok, true, JSON.stringify(agreed))
  const bot = Object.values(state().bots).find(entry => entry.name === '折页')
  assert.equal(bot.skillShortlist, undefined)
})

test('agree creates the Bot with the existing create logic, under its lead, and the record says what it became', async (t) => {
  const { tool, call, state, rt, stop } = start()
  t.after(stop)
  await rt.load()
  const kickoffs = []
  const delivers = []
  const deliver = rt.deliver
  rt.deliver = (args) => { delivers.push(args); if (args.role === 'kickoff') kickoffs.push(args.text); return deliver(args) }
  const creates = []
  const createBot = rt.createBot
  rt.createBot = (options, actor) => { creates.push({ options, actor }); return createBot(options, actor) }
  const before = rosterSize(state())
  await tool('propose_bot', DRAFT, 'anbot', said('帮我建一个写文案的 Bot'))
  const { id } = only(state().proposals)

  const agreed = await call('proposal-agree', { id })
  assert.equal(agreed.ok, true, JSON.stringify(agreed))
  assert.equal(agreed.value.state, 'created')
  const botId = agreed.value.botId
  assert.equal(creates.length, 1, 'agree ran the create logic once')
  assert.equal(creates[0].actor, 'anbot')
  const team = state()
  assert.equal(rosterSize(team), before + 1)
  const created = team.bots[botId]
  assert.ok(created, 'the new Bot is on the roster')
  assert.equal(created.name, '折页')
  assert.deepEqual(created.managers, ['leadA'])
  assert.equal(created.createdBy, 'anbot')
  assert.equal(created.createdVia, 'proposal')
  assert.equal(created.model, 'deepseek/v4')
  assert.deepEqual(created.spec, SPEC)
  assert.deepEqual(creates[0].options.skillShortlist, DRAFT.skills)
  assert.equal(creates[0].options.createdVia, 'proposal')
  // The new Bot opens on the user's own sentence and the two orders the user agreed to.
  // Its greeting goes out once its model is in place, a moment after the create returns.
  const settles = async (done) => { for (let i = 0; i < 200 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5)); return done() }
  assert.ok(await settles(() => kickoffs.length > 0), `no greeting went out: ${JSON.stringify(delivers.map(d => [d.role, head(d.text)]))}`)
  assert.match(kickoffs[0], /Why you exist: 帮我建一个写文案的 Bot\n/u)
  assert.match(kickoffs[0], /把这周选题的第一篇写出来/u)
  assert.match(kickoffs[0], /给上月的三篇挑一遍错字/u)
  // Agreeing hands over no work: the first two orders are its lead's or the user's to give.
  assert.equal(delivers.some(entry => entry.role === 'request' && entry.toId === botId), false)

  // The roster row reads as new until a Goal gives it a task.
  const view = await call('state', {})
  assert.equal(view.value.bots.find(entry => entry.id === botId).isNew, true)
  assert.equal('isNew' in view.value.bots.find(entry => entry.id === 'p1'), false)

  // Agreeing again creates nothing more.
  const again = await call('proposal-agree', { id })
  assert.equal(again.ok, true)
  assert.equal(again.value.botId, botId)
  assert.equal(creates.length, 1)
  assert.equal(state().proposals[id].state, 'created')
})
const head = text => String(text).slice(0, 40)

test('a draft with no model of its own runs on what its first lead runs on, not on the team default; one the user named stays', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', { ...DRAFT, name: '夜莺', leads: ['侦察'] })
  await tool('propose_bot', { ...DRAFT, name: '路标', leads: ['侦察'], model: 'deepseek/v4' })
  const team = state()
  assert.equal(team.proposals[openOf(team, '夜莺').id].model, undefined)
  assert.equal(team.proposals[openOf(team, '路标').id].model, 'deepseek/v4')
  await call('proposal-agree', { id: openOf(team, '夜莺').id })
  await call('proposal-agree', { id: openOf(team, '路标').id })
  const byName = name => Object.values(state().bots).find(entry => entry.name === name)
  assert.equal(byName('夜莺').model, 'deepseek/flash')
  assert.equal(byName('路标').model, 'deepseek/v4')
})

test('drop ends the proposal and nothing is created; an agreed proposal cannot be dropped', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', DRAFT)
  const { id } = only(state().proposals)
  const before = rosterSize(state())

  const dropped = await call('proposal-drop', { id })
  assert.equal(dropped.ok, true, JSON.stringify(dropped))
  assert.equal(dropped.value.state, 'dropped')
  assert.equal(rosterSize(state()), before)
  assert.equal(state().proposals[id].botId, undefined)
  // A dropped proposal stays dropped: agreeing late creates nothing.
  const late = await call('proposal-agree', { id })
  assert.equal(late.ok, false)
  assert.equal(late.error.code, 'bot/stale')
  assert.equal(rosterSize(state()), before)
  // Dropping again is harmless.
  assert.equal((await call('proposal-drop', { id })).value.state, 'dropped')

  await tool('propose_bot', { ...DRAFT, name: '书签' })
  const next = openOf(state(), '书签')
  await call('proposal-agree', { id: next.id })
  const settled = await call('proposal-drop', { id: next.id })
  assert.equal(settled.ok, false)
  assert.equal(settled.error.code, 'bot/stale')
  assert.equal(state().proposals[next.id].state, 'created')
  assert.equal(rosterSize(state()), before + 1)
})

test('a revision changes only the fields it names and records what changed, in words the card can show', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', DRAFT)
  const { id, record } = only(state().proposals)

  const answer = await tool('revise_bot_proposal', { id, name: '小剪刀', leads: ['侦察', '厨师'], spec: { domain: '只写卖货的短文案' }, skills: [] })
  assert.match(answer, /^Revised proposal /, answer)
  assert.match(answer, /Name: 折页 → 小剪刀/u, answer)
  assert.match(answer, /Reports to: 厨师 → 侦察, 厨师/u, answer)
  assert.match(answer, /Does: 按选题写出要发的文案 → 只写卖货的短文案/u, answer)
  assert.match(answer, /Skills: copywriting → —/u, answer)
  const next = state().proposals[id]
  assert.equal(next.name, '小剪刀')
  assert.deepEqual(next.leads, ['leadB', 'leadA'])
  assert.equal(next.spec.domain, '只写卖货的短文案')
  assert.deepEqual(next.spec.notResponsible, SPEC.notResponsible, 'a field the revision left out keeps its text')
  assert.deepEqual(next.skills, [])
  assert.deepEqual(next.firstTasks, record.firstTasks)
  assert.equal(next.state, 'proposed')
  assert.deepEqual(next.changes, [
    { field: 'Name', from: '折页', to: '小剪刀' },
    { field: 'Reports to', from: '厨师', to: '侦察, 厨师' },
    { field: 'Does', from: '按选题写出要发的文案', to: '只写卖货的短文案' },
    { field: 'Skills', from: 'copywriting', to: '—' },
  ])
  // The draft named no model of its own, so a new lead changes nothing there.
  assert.equal(next.model, undefined)
  // A revision that changes nothing says so and keeps what was recorded before.
  const same = await tool('revise_bot_proposal', { id, name: '小剪刀' })
  assert.match(same, /Nothing changed\./, same)
  assert.deepEqual(state().proposals[id].changes, next.changes)
})

test('a revision sent without an id reaches the newest proposed Bot in this chat, or the one the message names', async (t) => {
  const { tool, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', DRAFT)
  await tool('propose_bot', { ...DRAFT, name: '书签' })
  const older = openOf(state(), '折页')
  const newer = openOf(state(), '书签')
  assert.ok(newer.createdAt >= older.createdAt)

  // 「折页」的名字：小剪刀 — the message quotes one proposed Bot, so that one changes.
  await tool('revise_bot_proposal', { name: '小剪刀' }, 'anbot', said('「折页」的名字：小剪刀'))
  assert.equal(state().proposals[older.id].name, '小剪刀')
  assert.equal(state().proposals[newer.id].name, '书签')
  // No quoted name: the newest proposed Bot in the chat.
  await tool('revise_bot_proposal', { name: '回形针' }, 'anbot', said('名字：回形针'))
  assert.equal(state().proposals[newer.id].name, '回形针')
  assert.equal(state().proposals[older.id].name, '小剪刀')
})

test('a settled proposal cannot be revised, and a chat with no waiting draft has nothing to change', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', DRAFT)
  const { id } = only(state().proposals)
  await call('proposal-drop', { id })
  assert.match(await tool('revise_bot_proposal', { id, name: '晚一步' }), /^Not revised: Proposal .* is dropped; only a proposed one can change\./)
  assert.equal(state().proposals[id].name, '折页')
  assert.match(await tool('revise_bot_proposal', { name: '晚一步' }, 'anbot', said('名字：晚一步')), /^Not revised: There is no proposed Bot to change in this chat\./)
  assert.match(await tool('revise_bot_proposal', { id: 'proposal-nope', name: '晚一步' }), /^Not revised: No proposal has that id/)
})

test('refusals: who may propose, where, and what cannot be a draft', async (t) => {
  const { tool, state, rt, stop } = start(GROUPED)
  t.after(stop)
  await rt.load()
  rt.chatOwners.set('anbot-task', 'anbot')
  rt.taskOwners.set('anbot-task', { botId: 'anbot', taskId: 't1' })

  const refused = async (args, sessionId, pattern) => {
    const answer = await tool('propose_bot', args, sessionId)
    assert.match(answer, pattern, answer)
    assert.deepEqual(state().proposals, {})
  }
  await refused(DRAFT, 'leadA', /^Only Anbot proposes Bots\./)
  await refused(DRAFT, 'p1', /^Only Anbot proposes Bots\./)
  await refused(DRAFT, 'ga', /^Not proposed: Propose a Bot in your own chat with the user, not in a group chat\./)
  await refused(DRAFT, 'anbot-task', /^Not proposed: A background task cannot propose a Bot/)
  // The name is taken, by a Bot on the roster or by a Bot that was archived.
  await refused({ ...DRAFT, name: '拾贝' }, 'anbot', /^Not proposed: A Bot named 拾贝 is already on the team/)
  await refused({ ...DRAFT, name: '顺风耳' }, 'anbot', /^Not proposed: A Bot named 顺风耳 is already on the team/)
  // The leads must be Main Bots.
  await refused({ ...DRAFT, leads: ['拾贝'] }, 'anbot', /^Not proposed: 拾贝 is not a Main Bot/)
  await refused({ ...DRAFT, leads: ['没有人'] }, 'anbot', /^Not proposed: No Bot is called "没有人"/)
  // Two first orders, each saying what counts as done and where the evidence comes from.
  await refused({ ...DRAFT, first_tasks: DRAFT.first_tasks.slice(0, 1) }, 'anbot', /^Not proposed: first_tasks must be exactly two/)
  // The tool's own shape stops an order without done or evidence before any draft is made.
  await assert.rejects(tool('propose_bot', { ...DRAFT, first_tasks: [{ task: '只有一件事' }, DRAFT.first_tasks[1]] }), /missing required property "first_tasks\[0\]\.done"/)
  assert.deepEqual(state().proposals, {})
  // One that is blank gets as far as the draft's own check.
  await refused({ ...DRAFT, first_tasks: [{ task: '只有一件事', done: ' ', evidence: '清单' }, DRAFT.first_tasks[1]] }, 'anbot', /^Not proposed: first_tasks\[0\]\.done is empty/)
  // The three fields the card reads at a glance.
  await refused({ ...DRAFT, spec: { ...SPEC, dod: '' } }, 'anbot', /^Not proposed: spec\.dod is empty/)
  // Anbot leads directly only research and thinking Bots, and at most three.
  await refused({ ...DRAFT, name: '直属的', leads: ['Anbot'] }, 'anbot', /^Not proposed: .*research or thinking/)
  await refused({ ...DRAFT, name: '直属的', leads: ['Anbot'], category: 'industry' }, 'anbot', /^Not proposed: .*research or thinking/)
  // A working folder must be a folder that exists.
  await refused({ ...DRAFT, work_dir: join(tmpdir(), 'no-such-folder-for-proposals') }, 'anbot', /^Not proposed: There is no folder at/)
  // A model that is not served is refused before the card shows it.
  await refused({ ...DRAFT, model: 'deepseek/nope' }, 'anbot', /^Not proposed: Model deepseek\/nope is not available/)

  // A direct draft within the rules is accepted.
  assert.match(await tool('propose_bot', { ...DRAFT, name: '调研员', leads: ['Anbot'], category: 'research' }), /^Proposed 调研员 under Anbot/)
  assert.equal(Object.values(state().proposals)[0].category, 'research')
})

test('a local agent is the user’s own choice: it must be on the card as the one thing to decide', async (t) => {
  const { tool, state, rt, stop } = start()
  t.after(stop)
  // No local agent is installed in a test: the two tells of one are enough here.
  rt.isLocalAgentRef = ref => String(ref).startsWith('claude-code/')
  rt.resolveModel = async ref => ref
  const answer = await tool('propose_bot', { ...DRAFT, model: 'claude-code/default' })
  assert.match(answer, /^Not proposed: Using a local agent is the user's to decide/, answer)
  assert.deepEqual(state().proposals, {})
  assert.match(await tool('propose_bot', { ...DRAFT, model: 'claude-code/default', ask: { what: 'Run on Claude Code', value: 'Yes' } }), /^Proposed 折页/)
})

test('a skill the catalog does not have is refused when the draft is submitted, not when the user agrees', async (t) => {
  const { tool, state, liveSkills, stop } = start()
  t.after(stop)
  liveSkills()
  const answer = await tool('propose_bot', DRAFT)
  assert.match(answer, /^Not proposed: No skill named copywriting is available/, answer)
  assert.deepEqual(state().proposals, {})
})

test('a working folder of its own is the user’s to approve: it is on the card and the Bot works there', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  const folder = mkdtempSync(join(tmpdir(), 'ds-bot-proposal-folder-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  // native: on Windows the JavaScript realpath keeps the short form of a user name that the
  // host's own resolution expands.
  const real = realpathSync.native(folder)
  await tool('propose_bot', { ...DRAFT, work_dir: folder })
  const { id, record } = only(state().proposals)
  assert.equal(record.workDir, real)
  const agreed = await call('proposal-agree', { id })
  assert.equal(agreed.ok, true, JSON.stringify(agreed))
  assert.equal(state().bots[agreed.value.botId].workDir, real)
})

test('a name taken between propose and agree is said on the record; agreeing then creates nothing', async (t) => {
  const { tool, call, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', DRAFT)
  const { id } = only(state().proposals)
  // The user builds a Bot with that name through the form meanwhile.
  const built = await call('create-bot', { name: '折页', role: '写', instructions: 'Write.' })
  assert.equal(built.ok, true, JSON.stringify(built))
  const before = rosterSize(state())

  const agreed = await call('proposal-agree', { id })
  assert.equal(agreed.ok, true, JSON.stringify(agreed))
  assert.equal(agreed.value.state, 'proposed')
  assert.equal(agreed.value.conflict, 'name')
  assert.equal(rosterSize(state()), before)
  // A new name clears it.
  await tool('revise_bot_proposal', { id, name: '小剪刀' })
  assert.equal(state().proposals[id].conflict, undefined)
  assert.equal((await call('proposal-agree', { id })).value.state, 'created')
  assert.equal(rosterSize(state()), before + 1)
})

test('with no name from the user the draft takes the usual default name, numbered when that is taken', async (t) => {
  const { tool, state, rt, stop } = start()
  t.after(stop)
  const { name, ...rest } = DRAFT
  await tool('propose_bot', rest)
  assert.equal(only(state().proposals).record.name, 'New Bot')
  await tool('propose_bot', rest)
  assert.deepEqual(Object.values(state().proposals).map(record => record.name).sort(), ['New Bot', 'New Bot 2'])
  rt.uiLanguage = () => 'zh'
  await tool('propose_bot', rest)
  assert.ok(Object.values(state().proposals).some(record => record.name === '新 Bot'))
})

test('the proposal tools are offered to Anbot’s own chat alone; the old roads stay open', async (t) => {
  const { tool, rt, call, stop } = start(GROUPED)
  t.after(stop)
  await rt.load()
  const own = ['propose_bot', 'revise_bot_proposal']
  for (const name of own) assert.equal(rt.hiddenSessionTools('anbot').has(name), false, `${name} is hidden in Anbot's chat`)
  for (const id of ['leadA', 'p1', 'ga']) {
    for (const name of own) assert.equal(rt.hiddenSessionTools(id).has(name), true, `${name} is offered to ${id}`)
  }
  // The transition (#115, decision 36): a lead still creates with create_bot, and the user still has the form.
  assert.match(await tool('create_bot', { name: '自己建的', role: '新', instructions: 'Work.' }, 'leadA'), /^Created 自己建的\./)
  const user = await call('create-bot', { name: '表单建的', role: '新', instructions: 'Work.' })
  assert.equal(user.ok, true, JSON.stringify(user))
})

test('the channel refuses a proposal it cannot name, and a read-only host changes nothing', async (t) => {
  const { tool, call, rt, state, stop } = start()
  t.after(stop)
  await tool('propose_bot', DRAFT)
  const { id } = only(state().proposals)
  for (const endpoint of ['proposal-agree', 'proposal-drop']) {
    assert.equal((await call(endpoint, {})).error.code, 'bot/invalid')
    assert.equal((await call(endpoint, { id: 'proposal-nope' })).error.code, 'bot/not-found')
  }
  rt.readOnly = () => 'Another host holds the team.'
  assert.equal((await call('proposal-agree', { id })).error.code, 'bot/read-only')
  assert.equal((await call('proposal-drop', { id })).error.code, 'bot/read-only')
  assert.match(await tool('propose_bot', { ...DRAFT, name: '第二个' }), /^Not proposed: Another host holds the team\./)
  assert.match(await tool('revise_bot_proposal', { id, name: '改不动' }), /^Not revised: Another host holds the team\./)
})

test('a saved team loads only whole proposal records, and keeps at most the newest', async (t) => {
  const now = Date.now()
  const whole = { leads: ['leadA'], spec: SPEC, firstTasks: [], skills: [], changes: [] }
  const proposals = {
    torn: { state: 'proposed', name: 'no id' },
    bad: { id: 'bad', state: 'finished', name: 'x', createdAt: 1 },
    half: { id: 'half', state: 'proposed', name: '少了订单和技能', createdAt: 9, ...whole, firstTasks: undefined, skills: undefined },
    keep: { id: 'keep', state: 'proposed', name: '留着的', createdAt: 5, ...whole },
  }
  for (let index = 0; index < PROPOSALS_MAX; index += 1) {
    proposals[`p${index}`] = { id: `p${index}`, state: 'dropped', name: `n${index}`, createdAt: now + index, ...whole }
  }
  const { rt, state, stop } = start({ ...TEAM, proposals })
  t.after(stop)
  await rt.load()
  const loaded = rt.state.proposals
  assert.equal(loaded.torn, undefined)
  assert.equal(loaded.bad, undefined)
  assert.equal(loaded.half, undefined)
  // A proposed draft is never the record that goes: the oldest dropped one does.
  assert.ok(loaded.keep, 'the open proposal was dropped')
  assert.equal(loaded.p0, undefined)
  assert.equal(Object.keys(loaded).length, PROPOSALS_MAX)
  await rt.save()
  assert.equal(state().proposals.keep.state, 'proposed')
  assert.equal('torn' in state().proposals, false)
})

test('a Bot is new while no Goal has given it a task', () => {
  const goal = tasks => ({ stages: [{ tasks }] })
  const state = { bots: { x: { id: 'x', createdVia: 'proposal' }, y: { id: 'y' } }, rooms: {} }
  assert.equal(isNewBot(state, 'x'), true)
  assert.equal(isNewBot(state, 'y'), false)
  assert.equal(isNewBot(state, 'nobody'), false)
  assert.equal(isNewBot({ ...state, rooms: { r: { goal: goal([{ botId: 'y' }]) } } }, 'x'), true)
  assert.equal(isNewBot({ ...state, rooms: { r: { pastGoals: [goal([{ botId: 'x' }])] } } }, 'x'), false)
  assert.equal(isNewBot({ ...state, bots: { x: { ...state.bots.x, goals: [goal([{ botId: 'x' }])] } } }, 'x'), false)
})
