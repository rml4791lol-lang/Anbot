import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { createLeadingProvider, ensureLeadSkill, LEAD_SKILL } from '../src/features/skills/host/lead-skills.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })
const task = (id, botId, extra = {}) => ({ id, botId, task: `Task ${id}`, status: 'pending', verification: { state: 'pending', status: 'pending', manual: true, evidenceIds: [], checks: [], missing: [] }, ...extra })
const stage = (id, extra = {}) => ({ id, title: `Stage ${id}`, acceptance: `Do ${id}`, status: 'active', tasks: [], reworks: 0, ...extra })
const goal = (id, extra = {}) => ({
  id, revision: 1, status: 'active', title: `Goal ${id}`, objective: 'Ship it', acceptance: 'All checks pass', constraints: [],
  stages: [], current: 0, nudges: 0, by: 'lead', createdAt: 1, updatedAt: 1, events: [], counter: { stage: 0, task: 0 }, ...extra,
})

// A lead that has done all six steps: a started own Goal with two stages and a
// task each for Scout, a dispatch and a report, a watch event, and two passed stages.
function completeTeam() {
  const own = goal('own', {
    status: 'complete',
    stages: [
      stage('s1', { title: 'Check', status: 'passed', evidence: 'checklist complete', passedAt: 10, tasks: [task('t1', 'scout', { status: 'done' })] }),
      stage('s2', { title: 'Fix', status: 'passed', evidence: 'missing items fixed', passedAt: 20, tasks: [task('t2', 'scout', { status: 'done' })] }),
    ],
    current: 2,
    startedAt: 2,
    events: [
      { id: 'ev-start', kind: 'start', by: 'lead', at: 2 },
      { id: 'ev-task', kind: 'task', by: 'lead', stage: 's1', at: 6 },
      { id: 'ev-watch', kind: 'watch', by: 'lead', at: 7 },
      { id: 'ev-pass', kind: 'pass', by: 'lead', stage: 's1', text: 'checklist complete', at: 10 },
    ],
  })
  return {
    version: 1, revision: 1, whaleStored: true,
    mainBotIds: ['anbot', 'lead'],
    bots: {
      anbot: bot('anbot', 'Anbot', { createdAt: 1 }),
      lead: bot('lead', 'Lead', { createdAt: 2, goal: own }),
      scout: bot('scout', 'Scout', { createdAt: 3, createdBy: 'lead', managers: ['lead'] }),
    },
    rooms: {
      r1: { id: 'r1', name: 'Ops', named: true, members: ['lead', 'scout'], admin: 'lead', mode: 'admin', log: [], seq: 0, sessions: { lead: 'gl', scout: 'gs' } },
    },
    works: {
      w1: { id: 'w1', ref: 'W1', state: 'open', from: 'lead', to: 'scout', at: 5, open: [], results: [], goalTask: { taskId: 'goal:own:s1:t1' } },
    },
    closedWorks: {
      w2: { id: 'w2', ref: 'W2', status: 'closed', from: 'lead', to: 'anbot', at: 30 },
    },
    exchanges: [], exchangeTurns: {}, questions: {},
    privateArchives: [], agents: {}, sections: [], capabilities: { items: {} },
    plugins: { slots: {}, enabled: {}, offFor: {}, custom: {}, snapshots: {}, sources: [], knownPrefixes: {} },
    pairLoops: {}, workSeq: 0, requests: {}, views: {}, closedCards: {}, prefs: {}, switching: {}, roomBatches: {}, roomReports: {},
  }
}

let rt
function start(t, mutate) {
  const team = completeTeam()
  if (mutate !== undefined) mutate(team)
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-lead-cap-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  Object.assign(ctx, {
    llm: { listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }], listModels: async () => [{ id: 'v4' }], resolveModelInfo: async () => ({}) },
    sessionController: { resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: async () => {} } }), selectModel: async () => {} },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
    workspaceRegistry: { archiveSession: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const tool = (name, args, sessionId) => (rt.teamTools.find(def => def.name === name) ?? ctx.registeredTools.get(name)).execute(args, { agent: { id: sessionId } })
  const stop = async () => { await ctx.dispose(); removeHome(home) }
  t.after(stop)
  return { ctx, call, state, rt, tool, home }
}

const ITEMS = ['takeGoal', 'split', 'assign', 'watch', 'review', 'report']

test('acceptance: a lead that did all six is accepted, and each item names its fact', async (t) => {
  const { rt, call, state } = start(t)
  await rt.load()
  const acceptance = rt.leadAcceptanceOf('lead')
  assert.equal(acceptance.lead, true)
  assert.equal(acceptance.accepted, true)
  assert.deepEqual(acceptance.missing, [])
  for (const name of ITEMS) {
    assert.equal(acceptance.items[name].met, true, name)
    assert.ok(acceptance.items[name].evidence.length > 0, name)
  }
  const take = acceptance.items.takeGoal.evidence[0]
  assert.equal(take.kind, 'goal')
  assert.equal(take.id, 'own')
  assert.equal(take.source, 'self')
  const assign = acceptance.items.assign.evidence.find(item => item.kind === 'task')
  assert.equal(assign.taskId, 't1')
  assert.equal(assign.botId, 'scout')
  assert.equal(acceptance.items.assign.evidence.some(item => item.kind === 'work' && item.ref === 'W1'), true)
  assert.equal(acceptance.items.watch.evidence.some(item => item.id === 'ev-watch'), true)
  assert.equal(acceptance.items.review.evidence.some(item => item.kind === 'stage' && item.evidence === 'checklist complete'), true)
  const report = acceptance.items.report.evidence[0]
  assert.equal(report.kind, 'work')
  assert.equal(report.id, 'w2')
  // The roster carries the boolean; the read endpoint gives the facts.
  const view = await call('state', {})
  assert.equal(view.ok, true, JSON.stringify(view.error))
  assert.equal(view.value.bots.find(item => item.id === 'lead').leadAccepted, true)
  assert.equal(view.value.bots.find(item => item.id === 'scout').leadAccepted, false)
  const read = await call('lead-acceptance', { botId: 'lead' })
  assert.equal(read.ok, true)
  assert.equal(read.value.accepted, true)
  assert.deepEqual(read.value.items.assign.evidence.map(item => item.id), acceptance.items.assign.evidence.map(item => item.id))
  assert.deepEqual(state().mainBotIds, ['anbot', 'lead'])
})

test('acceptance: every one of the six can be absent and the whole is not accepted', async (t) => {
  const cases = [
    ['takeGoal', team => { delete team.bots.lead.goal }],
    ['split', team => { team.bots.lead.goal.stages = [team.bots.lead.goal.stages[0]] }],
    ['assign', team => {
      for (const item of team.bots.lead.goal.stages) for (const entry of item.tasks) entry.botId = 'lead'
      delete team.works
    }],
    ['watch', team => { team.bots.lead.goal.events = [] }],
    ['review', team => {
      for (const item of team.bots.lead.goal.stages) { item.status = 'active'; delete item.evidence; delete item.passedAt }
    }],
    ['report', team => { delete team.closedWorks }],
  ]
  for (const [missing, mutate] of cases) {
    await t.test(`without ${missing}`, async (sub) => {
      const host = start(sub, mutate)
      await host.rt.load()
      const acceptance = host.rt.leadAcceptanceOf('lead')
      assert.equal(acceptance.items[missing].met, false, missing)
      assert.equal(acceptance.accepted, false)
      assert.ok(acceptance.missing.includes(missing))
    })
  }
})

test('acceptance: a professional Bot is not a lead and no result promotes it', async (t) => {
  const { rt, state } = start(t)
  await rt.load()
  const acceptance = rt.leadAcceptanceOf('scout')
  assert.equal(acceptance.lead, false)
  assert.equal(acceptance.accepted, false)
  assert.deepEqual(acceptance.items.takeGoal.evidence, [])
  // A professional Bot with its own goal-shaped data is still not read as a lead.
  rt.state.bots.scout.goal = rt.state.bots.lead.goal
  assert.equal(rt.leadAcceptanceOf('scout').accepted, false)
  assert.deepEqual(state().mainBotIds, ['anbot', 'lead'])
  assert.equal(rt.isLead('scout'), false)
  // Only the user's setMain changes the list.
  await rt.setMain('scout', true)
  assert.deepEqual(state().mainBotIds, ['anbot', 'lead', 'scout'])
  await rt.setMain('scout', false)
  assert.deepEqual(state().mainBotIds, ['anbot', 'lead'])
})

const own = () => [{ name: 'anbot-coordination', purpose: 'Plan and hand off work' }]

test('the leading skill is a lead\'s: from the provider, and in a shortlist the lead already has', async (t) => {
  const { rt, state } = start(t)
  await rt.load()
  // A lead without a shortlist stays without one. A shortlist hides every profile skill
  // it does not name, so a list made for the skill alone would take the lead's other
  // skills away.
  assert.equal(state().bots.lead.skillShortlist, undefined)
  assert.equal(state().bots.scout.skillShortlist, undefined)
  const provider = createLeadingProvider(rt)
  const listed = async scope => (await provider.list({ scope })).map(skill => ({ name: skill.name, source: skill.source }))
  assert.deepEqual(await listed({ session: { id: rt.chatOf('lead') } }), [{ name: LEAD_SKILL, source: 'bundled' }])
  assert.deepEqual(await listed({ session: { id: rt.chatOf('scout') } }), [])
  assert.equal((await provider.get({ name: LEAD_SKILL }, { scope: { session: { id: rt.chatOf('scout') } } })) === undefined, true)
  const loaded = await provider.get({ name: LEAD_SKILL }, { scope: { session: { id: rt.chatOf('lead') } } })
  assert.equal(loaded.name, LEAD_SKILL)
  assert.match(loaded.content, /six steps/i)
  // A lead that has a shortlist names the skill in it. With five slots full, the skill
  // keeps one and the oldest choice gives way.
  const bot = { id: 'x', skillShortlist: own() }
  assert.equal(ensureLeadSkill(bot, true), true)
  assert.deepEqual(bot.skillShortlist.map(skill => skill.name), ['anbot-coordination', LEAD_SKILL])
  assert.equal(ensureLeadSkill(bot, true), false)
  const bare = { id: 'y' }
  assert.equal(ensureLeadSkill(bare, true), false)
  assert.equal('skillShortlist' in bare, false)
  const full = { skillShortlist: ['a', 'b', 'c', 'd', 'e'].map(name => ({ name, purpose: name })) }
  assert.equal(ensureLeadSkill(full, true), true)
  assert.deepEqual(full.skillShortlist.map(skill => skill.name), ['b', 'c', 'd', 'e', LEAD_SKILL])
  // A lead that loses the role loses the skill and nothing else; a promotion puts it back.
  rt.state.bots.lead.skillShortlist = own()
  await rt.setMain('lead', false)
  assert.deepEqual(state().bots.lead.skillShortlist.map(skill => skill.name), ['anbot-coordination'])
  await rt.setMain('lead', true)
  assert.deepEqual(state().bots.lead.skillShortlist.map(skill => skill.name), ['anbot-coordination', LEAD_SKILL])
})

test('on load a lead\'s stored shortlist gains the skill, and nobody else\'s keeps it', async (t) => {
  const { rt, state } = start(t, team => {
    team.bots.lead.skillShortlist = own()
    team.bots.scout.skillShortlist = [{ name: LEAD_SKILL, purpose: 'left over from a demotion' }]
  })
  await rt.load()
  assert.deepEqual(state().bots.lead.skillShortlist.map(skill => skill.name), ['anbot-coordination', LEAD_SKILL])
  assert.equal(state().bots.scout.skillShortlist, undefined)
  assert.equal(state().bots.anbot.skillShortlist, undefined)
})

test('lead_goal is served to a lead in its own chat only', async (t) => {
  const { rt } = start(t)
  await rt.load()
  assert.equal(rt.hiddenTeamToolsFor(rt.chatOf('lead')).has('lead_goal'), false)
  assert.equal(rt.hiddenTeamToolsFor(rt.chatOf('scout')).has('lead_goal'), true)
  assert.equal(rt.hiddenTeamToolsFor('gl').has('lead_goal'), true)
  rt.chatOwners.set('task-x', 'lead')
  rt.taskOwners.set('task-x', { botId: 'lead' })
  assert.equal(rt.hiddenTeamToolsFor('task-x').has('lead_goal'), true)
})

test('lead_goal: a lead writes one own Goal with the group Goal rules', async (t) => {
  const { rt, tool, state } = start(t, team => { delete team.works })
  await rt.load()
  const leadSession = rt.chatOf('lead')
  // A professional Bot and a group session cannot use it even if they call it.
  assert.match(await tool('lead_goal', { action: 'start' }, rt.chatOf('scout')), /Only a lead/)
  assert.match(await tool('lead_goal', { action: 'start' }, 'gl'), /your own chat/)
  // Align first: a draft keeps the user's words and starts no stage.
  const drafted = await tool('lead_goal', { action: 'draft', title: 'Release check', brief: 'Finish the release checks: check the list, then fix what is missing.' }, leadSession)
  assert.match(drafted, /drafting/)
  const draft = state().bots.lead.goal
  assert.equal(draft.status, 'drafting')
  assert.match(draft.brief, /release checks/)
  // Start: two stages, one task each, both for the managed professional Bot.
  const started = await tool('lead_goal', {
    action: 'start', title: 'Release check', objective: 'Finish the release checks', acceptance: 'Every check passes',
    stages: [
      { title: 'Check', acceptance: 'Checklist checked', tasks: [{ bot: 'Scout', task: 'check the list' }] },
      { title: 'Fix', acceptance: 'Missing items fixed', tasks: [{ bot: 'Scout', task: 'fix the items' }] },
    ],
  }, leadSession)
  assert.match(started, /Started/)
  let own = state().bots.lead.goal
  assert.equal(own.status, 'active')
  assert.equal(own.stages.length, 2)
  assert.deepEqual(own.stages.map(item => item.tasks.map(entry => entry.botId)), [['scout'], ['scout']])
  // A delegation from the lead's own chat attaches to the current stage's task.
  assert.equal(rt.goalTaskBinding(undefined, 'scout', 'lead').taskId, `goal:${own.id}:${own.stages[0].id}:${own.stages[0].tasks[0].id}`)
  // One own Goal at a time.
  assert.match(await tool('lead_goal', { action: 'start', objective: 'again', acceptance: 'again', stages: [] }, leadSession), /is active/)
  // Evidence is required to pass a stage.
  assert.match(await tool('lead_goal', { action: 'pass' }, leadSession), /evidence is required/)
  // A task status update is allowed and is itself a read of the stage.
  assert.match(await tool('lead_goal', { action: 'task', stage: 1, bot: 'Scout', status: 'reported' }, leadSession), /reported/)
  // Show without a dispatch is just a read; with one, it records the watch fact.
  rt.state.works.w9 = { id: 'w9', state: 'open', from: 'lead', to: 'scout', at: Date.now() }
  assert.match(await tool('lead_goal', { action: 'show' }, leadSession), /Goal:/)
  own = state().bots.lead.goal
  assert.equal(own.events.some(event => event.kind === 'watch'), true)
  // Pass stage 1 with evidence, then rework stage 2.
  const passed = await tool('lead_goal', { action: 'pass', evidence: 'scout reported the checklist is complete' }, leadSession)
  assert.match(passed, /Stage 1 passed/)
  own = state().bots.lead.goal
  assert.equal(own.stages[0].status, 'passed')
  assert.equal(own.stages[0].evidence, 'scout reported the checklist is complete')
  const reworked = await tool('lead_goal', { action: 'rework', reason: 'missing two items' }, leadSession)
  assert.match(reworked, /Sent back/)
  own = state().bots.lead.goal
  assert.equal(own.stages[1].reworks, 1)
  assert.equal(own.stages[1].tasks[0].status, 'pending')
  // Complete needs every stage passed.
  assert.match(await tool('lead_goal', { action: 'complete', evidence: 'done', summary: 'done' }, leadSession), /has not passed yet/)
  // Stop requires a reason.
  assert.match(await tool('lead_goal', { action: 'stop' }, leadSession), /reason is required/)
  const stopped = await tool('lead_goal', { action: 'stop', reason: 'the release moved' }, leadSession)
  assert.match(stopped, /was stopped/)
  assert.equal(state().bots.lead.goal.status, 'stopped')
  // A stopped Goal is archived by the next start; one goal stays current.
  assert.match(await tool('lead_goal', { action: 'start', title: 'Next', objective: 'next', acceptance: 'next', stages: [
    { title: 'A', acceptance: 'a', tasks: [{ bot: 'Scout', task: 'a' }] },
    { title: 'B', acceptance: 'b', tasks: [{ bot: 'Scout', task: 'b' }] },
  ] }, leadSession), /Started/)
  own = state().bots.lead.goal
  assert.equal(own.status, 'active')
  assert.equal(state().bots.lead.pastGoals.length, 2)
})

test('lead_goal: complete works with a verified typed check', async (t) => {
  const team = completeTeam()
  const own = team.bots.lead.goal
  own.status = 'active'
  own.current = 1
  own.stages = [stage('s1', {
    title: 'Check', status: 'passed', evidence: 'the check ran', passedAt: 10,
    checks: [{ id: 'c1', kind: 'command', label: 'check', command: 'echo ok', required: true, expect: { exitCode: 0 } }],
    tasks: [task('t1', 'scout', {
      status: 'done',
      evidence: [{ id: 'ev1', at: 9, state: 'executed', trust: 'executed', kind: 'executed', source: 'tool-result', command: { text: 'echo ok', exitCode: 0, outputDigest: 'x' } }],
    })],
    verification: { state: 'verified', status: 'verified', checkEvidence: { c1: 'ev1' }, evidenceIds: ['ev1'], checks: [{ id: 'c1', status: 'verified' }], missing: [] },
  })]
  delete team.works
  const { rt, tool, state } = start(t, (value) => { value.bots.lead.goal = own })
  await rt.load()
  const completed = await tool('lead_goal', { action: 'complete', evidence: 'echo ok exited 0', summary: 'Release checked' }, rt.chatOf('lead'))
  assert.match(completed, /Complete/)
  const saved = state().bots.lead.goal
  assert.equal(saved.status, 'complete')
  assert.equal(saved.summary, 'Release checked')
  assert.equal(saved.verification.state, 'verified')
})
