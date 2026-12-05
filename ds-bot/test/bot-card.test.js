import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
// its tasks; the other lead's group and p2's tasks must stay out. One stage was sent
// back after the third record, so old evidence there is a cross and newer is waiting.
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
        stage('sa1', 'passed', [task('ot1', 'p1', 'done', { evidence: [{ id: 'e-own-1', at: 100, summary: 'own lead passed' }] })], { passedAt: 200 }),
        stage('sa2', 'active', [task('ot2', 'p1', 'reported', { evidence: [{ id: 'e-own-2', at: 300, summary: 'own lead waiting' }] })]),
      ], { createdAt: 3 }),
    }),
    leadB: bot('leadB', 'Lead B', {
      createdAt: 4,
      goal: goal('own-b', 'active', [
        stage('sb1', 'active', [task('bt1', 'p1', 'working', { evidence: [{ id: 'e-own-b', at: 50, summary: 'other lead own' }] })]),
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
            { id: 'e1-old', at: 10, summary: 'before the rework' },
            { id: 'e1-new', at: 40, summary: 'after the rework' },
          ] }),
        ], { passedAt: 60 }),
        stage('s2', 'active', [
          task('t2', 'p1', 'pending', { evidence: [
            { id: 'e2-old', at: 20, summary: 'sent back' },
            { id: 'e2-new', at: 30, summary: 'still waiting' },
          ] }),
        ], { reworks: 1 }),
        stage('s3', 'active', [task('t3', 'p1', 'reported', { evidence: [{ id: 'e3', at: 70, summary: 'reported' }] })]),
        stage('s4', 'pending', [task('t4', 'p2', 'pending')]),
      ], { createdAt: 2, events: [{ kind: 'rework', at: 25, stage: 's2', text: 'not enough' }] }),
    },
    r2: {
      id: 'r2', name: 'Other', named: true, members: ['leadB', 'p1'], admin: 'leadB', mode: 'admin', log: [], seq: 0,
      goal: goal('g2', 'active', [stage('s5', 'active', [task('t5', 'p1', 'working', { evidence: [{ id: 'e5', at: 80, summary: 'working' }] })])], { createdAt: 4 }),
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
function start(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-bot-card-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }],
      resolveModelInfo: async () => ({}),
    },
    sessionController: {
      resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: async () => {} } }),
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
  ])
  assert.deepEqual(answer.value.tasks.map(row => row.route), ['Goal own-b', 'Goal g1', 'Goal g1', 'Goal g1', 'Goal own-a', 'Goal own-a', 'Goal g2'])
  assert.deepEqual(answer.value.tasks.map(row => row.stage), ['Stage sb1', 'Stage s1', 'Stage s2', 'Stage s3', 'Stage sa1', 'Stage sa2', 'Stage s5'])
  assert.deepEqual(answer.value.tasks.map(row => row.task), ['Task bt1', 'Task t1', 'Task t2', 'Task t3', 'Task ot1', 'Task ot2', 'Task t5'])
  assert.deepEqual(answer.value.tasks.map(row => row.state), ['working', 'done', 'pending', 'reported', 'done', 'reported', 'working'])
  // A stopped Goal and another Bot's task are not on this card.
  assert.equal(answer.value.tasks.some(row => row.key.includes('g3') || row.key.endsWith(':t4')), false)
})

test('a card keeps evidence newest first and says passed, returned or waiting', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-card', { id: 'p1' })
  assert.deepEqual(answer.value.evidence.map(row => row.id), [
    'e-own-2', 'e-own-1', 'e5', 'e3', 'e-own-b', 'e1-new', 'e2-new', 'e2-old', 'e1-old',
  ])
  assert.deepEqual(answer.value.evidence.map(row => row.state), [
    'waiting', 'passed', 'waiting', 'waiting', 'waiting', 'passed', 'waiting', 'returned', 'passed',
  ])
  // The task and its evidence are what the host has; no summary is invented.
  assert.deepEqual(answer.value.evidence.map(row => row.summary), [
    'own lead waiting', 'own lead passed', 'working', 'reported', 'other lead own',
    'after the rework', 'still waiting', 'sent back', 'before the rework',
  ])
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
})
