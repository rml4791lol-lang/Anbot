import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })
const task = (id, botId, status, extra = {}) => ({ id, botId, task: `Task ${id}`, status, ...extra })
const stage = (id, status, tasks, extra = {}) => ({ id, title: `Stage ${id}`, acceptance: `Do ${id}`, status, tasks, ...extra })
const goal = (id, status, stages, extra = {}) => ({
  id, revision: 0, status, title: `Goal ${id}`, objective: '', acceptance: '', constraints: [],
  stages, current: stages.findIndex(stage => stage.status === 'active'), nudges: 0, by: 'user',
  createdAt: 1, updatedAt: 1, events: [], counter: { stage: 0, task: 0 }, ...extra,
})

// p1 is managed by both leads. Its own Goal and the Goals of both leads' groups carry
// its tasks; the other lead's group and p2's tasks must stay out. What a record proves
// follows acceptance (evidenceRoleOf): one stage verified one of its records, one is back
// for rework, one task waits for its review, and two records are the Bot's own words.
const verified = (...evidenceIds) => ({ state: 'verified', status: 'verified', evidenceIds, checks: [], missing: [] })
const TEAM = {
  version: 1,
  revision: 1,
  whaleStored: true,
  mainBotIds: ['anbot', 'leadA', 'leadB'],
  bots: {
    anbot: bot('anbot', 'Anbot', { createdAt: 1 }),
    leadA: bot('leadA', 'Lead A', {
      createdAt: 2,
      goal: goal('own-a', 'active', [
        stage('sa1', 'passed', [task('ot1', 'p1', 'done', { evidence: [{ id: 'e-own-1', at: 100, summary: 'own lead passed', state: 'executed' }] })], { passedAt: 200, verification: verified('e-own-1') }),
        stage('sa2', 'active', [task('ot2', 'p1', 'reported', { evidence: [{ id: 'e-own-2', at: 300, summary: 'own lead waiting', state: 'reported' }] })]),
      ], { createdAt: 3 }),
    }),
    leadB: bot('leadB', 'Lead B', {
      createdAt: 4,
      goal: goal('own-b', 'active', [
        stage('sb1', 'active', [task('bt1', 'p1', 'working', { evidence: [{ id: 'e-own-b', at: 50, summary: 'other lead own', state: 'executed' }, { summary: 'no time and no id' }] })]),
      ], { createdAt: 1 }),
    }),
    p1: bot('p1', 'Scout', {
      createdAt: 5, createdBy: 'leadA', managers: ['leadA', 'leadB'],
      skillShortlist: [{ name: 'storyboard', purpose: 'draw the frames' }, { name: 'imagen', purpose: 'make pictures' }],
    }),
    p2: bot('p2', 'Writer', { createdAt: 6, createdBy: 'leadA', managers: ['leadA'] }),
    p3: bot('p3', 'Idle', { createdAt: 7, createdBy: 'leadA', managers: ['leadA'] }),
  },
  rooms: {
    r1: {
      id: 'r1', name: 'Ops', named: true, members: ['leadA', 'p1', 'p2'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('g1', 'active', [
        stage('s1', 'passed', [
          task('t1', 'p1', 'done', { evidence: [
            { id: 'e1-old', at: 10, summary: 'before the rework', state: 'executed' },
            { id: 'e1-new', at: 40, summary: 'after the rework', state: 'executed' },
          ] }),
        ], { passedAt: 60, verification: verified('e1-new') }),
        stage('s2', 'active', [
          task('t2', 'p1', 'pending', { evidence: [
            { id: 'e2-old', at: 20, summary: 'sent back', state: 'executed' },
            { id: 'e2-new', at: 30, summary: 'still waiting', state: 'executed' },
          ] }),
        ], { feedback: 'not enough', reworks: 1 }),
        stage('s3', 'active', [task('t3', 'p1', 'reported', { evidence: [{ id: 'e3', at: 70, summary: 'reported', state: 'reported' }] })]),
        stage('s4', 'pending', [task('t4', 'p2', 'pending')]),
      ], { createdAt: 2, events: [{ kind: 'rework', at: 25, stage: 's2', text: 'not enough' }] }),
    },
    r2: {
      id: 'r2', name: 'Other', named: true, members: ['leadB', 'p1'], admin: 'leadB', mode: 'admin', log: [], seq: 0,
      goal: goal('g2', 'active', [
        stage('s5', 'active', [task('t5', 'p1', 'working', { evidence: [{ id: 'e5', at: 80, summary: 'working', state: 'executed' }] })]),
        stage('s5b', 'active', [task('t5b', 'p1', 'needs-review', { evidence: [{ id: 'e5b', at: 82, summary: 'check failed', state: 'executed' }] })]),
        stage('s5c', 'active', [task('t5c', 'p1', 'pending', { evidence: [{ id: 'e5c', at: 84, summary: 'not judged yet', state: 'executed' }] })]),
      ], { createdAt: 4 }),
    },
    r3: {
      id: 'r3', name: 'Old', named: true, members: ['leadA', 'p1'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('g3', 'stopped', [stage('s6', 'active', [task('t6', 'p1', 'working', { evidence: [{ id: 'e6', at: 90, summary: 'stopped' }] })])]),
    },
  },
  works: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

let rt
function start(team = TEAM, { evidence = [] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-bot-card-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  if (evidence.length > 0) {
    mkdirSync(join(home, 'ledger'), { recursive: true })
    const byDay = new Map()
    for (const row of evidence) byDay.set(row.at.slice(0, 10), [...(byDay.get(row.at.slice(0, 10)) ?? []), JSON.stringify(row)])
    for (const [day, lines] of byDay) writeFileSync(join(home, 'ledger', `evidence-${day}.jsonl`), `${lines.join('\n')}\n`)
  }
  const ctx = fakeContext()
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }],
      resolveModelInfo: async () => ({}),
    },
    sessionController: {
      create: async () => ({ sessionId: `room-${String(Math.random()).slice(2, 8)}` }),
      resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: async () => {} } }),
      selectModel: async () => {},
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { ctx, call, state, rt, stop }
}

test('a card lists the tasks of every Goal its managers lead, in Goal and stage order', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-card', { id: 'p1' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.tasks.map(row => row.key), [
    'own-b:sb1:bt1',
    'g1:s1:t1',
    'g1:s2:t2',
    'g1:s3:t3',
    'own-a:sa1:ot1',
    'own-a:sa2:ot2',
    'g2:s5:t5',
    'g2:s5b:t5b',
    'g2:s5c:t5c',
  ])
  assert.deepEqual(answer.value.tasks.map(row => row.route), ['Goal own-b', 'Goal g1', 'Goal g1', 'Goal g1', 'Goal own-a', 'Goal own-a', 'Goal g2', 'Goal g2', 'Goal g2'])
  assert.deepEqual(answer.value.tasks.map(row => row.stage), ['Stage sb1', 'Stage s1', 'Stage s2', 'Stage s3', 'Stage sa1', 'Stage sa2', 'Stage s5', 'Stage s5b', 'Stage s5c'])
  assert.deepEqual(answer.value.tasks.map(row => row.task), ['Task bt1', 'Task t1', 'Task t2', 'Task t3', 'Task ot1', 'Task ot2', 'Task t5', 'Task t5b', 'Task t5c'])
  assert.deepEqual(answer.value.tasks.map(row => row.state), ['working', 'done', 'pending', 'reported', 'done', 'reported', 'working', 'needs-review', 'pending'])
  // A stopped Goal and another Bot's task are not on this card.
  assert.equal(answer.value.tasks.some(row => row.key.includes('g3') || row.key.endsWith(':t4')), false)
})

test('a card keeps evidence newest first, and each record proves only what acceptance says', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-card', { id: 'p1' })
  // A record without an id gets one from its task, and one without a time sorts last.
  assert.deepEqual(answer.value.evidence.map(row => row.id), [
    'e-own-2', 'e-own-1', 'e5c', 'e5b', 'e5', 'e3', 'e-own-b', 'e1-new', 'e2-new', 'e2-old', 'e1-old', 'bt1:2',
  ])
  // The same rule as the lead page: a check only for a record the verification names, a cross
  // only for a task waiting for its review or sent back for rework, a Bot's own words are said.
  assert.deepEqual(answer.value.evidence.map(row => row.role), [
    'said', 'passed', 'none', 'failed', 'none', 'said', 'none', 'passed', 'failed', 'failed', 'none', 'none',
  ])
  // The task and its evidence are what the host has; no summary is invented.
  assert.deepEqual(answer.value.evidence.map(row => row.summary), [
    'own lead waiting', 'own lead passed', 'not judged yet', 'check failed', 'working', 'reported', 'other lead own',
    'after the rework', 'still waiting', 'sent back', 'before the rework', 'no time and no id',
  ])
  assert.equal(answer.value.evidence.at(-1).at, null)
})

test('a card with no tasks, no evidence, no shortlist and no tail gives empty fields', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-card', { id: 'p3' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.tasks, [])
  assert.deepEqual(answer.value.evidence, [])
  assert.deepEqual(answer.value.skills, [])
  assert.equal(answer.value.said, null)
  // The dex read model is installed here: a Bot without evidence reads as its grade F.
  assert.deepEqual(answer.value.grade, { letter: 'F', start: 'F', cappedBy: null })
})

test('skills are the names in the shortlist, in its order', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-card', { id: 'p1' })
  assert.deepEqual(answer.value.skills, ['storyboard', 'imagen'])
})

test("said is the read tail of the Bot's own chat and null without one", async (t) => {
  const { call, rt, stop } = start()
  t.after(stop)
  const tail = rt.chatTail
  rt.chatTail = () => ({ lastAt: 9, preview: '  Third version drawn to twelve.  ' })
  const said = await call('bot-card', { id: 'p1' })
  assert.equal(said.value.said, 'Third version drawn to twelve.')
  rt.chatTail = () => undefined
  const none = await call('bot-card', { id: 'p1' })
  assert.equal(none.value.said, null)
  rt.chatTail = tail
})

test('the evidence log reads the growth ledger the grade counts, not only the goal tasks', async (t) => {
  const at = Date.now() - 60_000
  const row = (unit, ago) => ({
    id: `handoff:${unit}`, botId: 'p1', at: new Date(at - ago).toISOString(), source: 'handoff',
    ref: { type: 'work', id: unit }, outcome: 'done', completion: true,
    fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: true },
    fitItems: [{ key: 'firstPass', ok: true }], blind: false, difficulty: 1, model: 'deepseek/v4',
  })
  // A Bot with no Goal of its own: its work went through hand-offs, which the ledger records
  // and the grade counts. The card lists those units, newest first, each with the role its own
  // outcome proves — the same rows, not a second account of the work.
  const team = {
    ...TEAM,
    bots: { ...TEAM.bots, p1: bot('p1', 'Scout', { createdAt: 5, createdBy: 'leadA', managers: ['leadA'] }) },
    rooms: {},
  }
  const { call, stop } = start(team, {
    evidence: [
      row('W1', 0),
      row('W2', 1000),
      { ...row('W3', 2000), completion: null, outcome: 'unjudged', fitItems: [], fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: null } },
    ],
  })
  t.after(stop)
  const answer = await call('bot-card', { id: 'p1' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.evidence.map(item => [item.summary, item.role]), [
    ['handoff W1', 'passed'],
    ['handoff W2', 'passed'],
    ['handoff W3', 'said'],
  ])
  assert.deepEqual(answer.value.evidence.map(item => item.at), [at, at - 1000, at - 2000])
  // Two units with a completion verdict are below E's three samples, so the grade is F.
  assert.equal(answer.value.grade.letter, 'F')
})

test('grade comes from the dex read model and stays null without it', async (t) => {
  const { call, rt, stop } = start()
  t.after(stop)
  // The installed dex read model grades the Bot itself; the card only passes it on.
  assert.deepEqual((await call('bot-card', { id: 'p1' })).value.grade, rt.growthDex.detail('p1').grade)
  rt.growthDex = { detail: () => ({ grade: { letter: 'B', start: 'F', cappedBy: null } }) }
  const answer = await call('bot-card', { id: 'p1' })
  assert.deepEqual(answer.value.grade, { letter: 'B', start: 'F', cappedBy: null })
  delete rt.growthDex
  assert.equal((await call('bot-card', { id: 'p1' })).value.grade, null)
})

test('bot-card refuses an unknown Bot', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-card', { id: 'nobody' })
  assert.equal(answer.ok, false)
  assert.equal(answer.error.code, 'bot/not-found')
})

test('a professional Bot is archived and restored, never a Main Bot', async (t) => {
  const { call, state, stop } = start()
  t.after(stop)
  const archived = await call('set-flags', { id: 'p1', archived: true })
  assert.equal(archived.ok, true)
  assert.equal(state().bots.p1.archived, true)
  const restored = await call('set-flags', { id: 'p1', archived: false })
  assert.equal(restored.ok, true)
  assert.equal('archived' in state().bots.p1, false)
  const main = await call('set-flags', { id: 'leadA', archived: true })
  assert.equal(main.ok, false)
  // An archived Bot is restored before it is made a Main Bot, so a lead never takes no work.
  await call('set-flags', { id: 'p1', archived: true })
  const promoted = await call('set-main', { id: 'p1', main: true })
  assert.equal(promoted.ok, false)
  assert.match(promoted.error.message, /Scout is archived\. Restore it on its card/)
  assert.equal(state().mainBotIds.includes('p1'), false)
  await call('set-flags', { id: 'p1', archived: false })
  assert.equal((await call('set-main', { id: 'p1', main: true })).ok, true)
})

test('a Bot that leads a group is not archived, and an archived Bot is made no group’s admin', async (t) => {
  const { ctx, rt, call, state, stop } = start({ ...TEAM, rooms: { ...TEAM.rooms, r2: { ...TEAM.rooms.r2, admin: 'p1' } } })
  t.after(stop)
  // The admin answers for the group and carries its Goal: archiving it would leave the group without one.
  const refused = await call('set-flags', { id: 'p1', archived: true })
  assert.equal(refused.ok, false)
  assert.match(refused.error.message, /Scout leads "Other"\. Choose another admin before you archive it/)
  assert.equal('archived' in state().bots.p1, false)
  assert.equal(state().rooms.r2.admin, 'p1')
  await call('update-room', { id: 'r2', admin: 'leadB' })
  assert.equal((await call('set-flags', { id: 'p1', archived: true })).ok, true)
  const made = await call('update-room', { id: 'r2', admin: 'p1' })
  assert.equal(made.ok, false)
  assert.match(made.error.message, /Scout is archived, so it takes no new work\. Restore it before you make it the admin/)
  assert.equal(state().rooms.r2.admin, 'leadB')
  // Nor is a group created with it as the admin. As a plain member it is still taken.
  const born = await call('create-room', { name: 'Born', members: ['leadB', 'p1'], admin: 'p1' })
  assert.equal(born.ok, false)
  assert.match(born.error.message, /Scout is archived, so it takes no new work\. Restore it before you make it the admin/)
  const withIt = await call('create-room', { name: 'With it', members: ['leadB', 'p1'], admin: 'leadB' })
  assert.equal(withIt.ok, true, JSON.stringify(withIt.error))
  assert.deepEqual(withIt.value.members, ['leadB', 'p1'])
  // Archived while the group's Session was being made: the group is checked again as it is
  // written, and is not written.
  await call('set-flags', { id: 'p1', archived: false })
  ctx.sessionController.create = async () => { await rt.setFlags('p1', { archived: true }); return { sessionId: 'late-session' } }
  const late = await call('create-room', { name: 'Late', members: ['leadB', 'p1'], admin: 'p1' })
  assert.equal(late.ok, false)
  assert.match(late.error.message, /Scout is archived, so it takes no new work\. Restore it before you make it the admin/)
  assert.equal('late-session' in state().rooms, false)
})
