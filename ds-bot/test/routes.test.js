import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })
const task = (id, botId, status, extra = {}) => ({ id, botId, task: `Task ${id}`, status, verification: { state: 'pending', status: 'pending', manual: true, evidenceIds: [], checks: [], missing: [] }, ...extra })
const stage = (id, status, tasks, extra = {}) => ({ id, title: `Stage ${id}`, acceptance: `Do ${id}`, status, tasks, ...extra })
const goal = (id, status, stages, extra = {}) => ({
  id, revision: 0, status, title: `Goal ${id}`, objective: '', acceptance: '', constraints: [],
  stages, current: stages.findIndex(s => s.status === 'active'), nudges: 0, by: 'user',
  createdAt: 1, updatedAt: 1, events: [], counter: { stage: 0, task: 0 }, ...extra,
})

const TEAM = {
  version: 1,
  revision: 1,
  whaleStored: true,
  mainBotIds: ['anbot', 'leadA', 'leadB'],
  bots: {
    anbot: bot('anbot', 'Anbot', { createdAt: 1 }),
    leadA: bot('leadA', 'Lead A', {
      createdAt: 2,
      goal: goal('own', 'active', [
        stage('os1', 'active', [task('ot1', 'leadA', 'working')]),
        stage('os2', 'pending', [task('ot2', 'leadA', 'pending')]),
      ], { createdAt: 4 }),
    }),
    leadB: bot('leadB', 'Lead B', { createdAt: 3 }),
    p1: bot('p1', 'Scout', { createdAt: 4, createdBy: 'leadA', managers: ['leadA'] }),
  },
  rooms: {
    r1: {
      id: 'r1', name: 'Ops', named: true, members: ['leadA', 'p1'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('g1', 'active', [
        stage('s1', 'passed', [
          task('t1', 'p1', 'done', { evidence: [{ id: 'e1', at: 1, state: 'executed', summary: 'first' }, { id: 'e2', at: 3, state: 'reported', summary: 'third' }] }),
          task('t1b', 'p1', 'done', { evidence: [{ id: 'e3', at: 2, state: 'executed', summary: 'second' }] }),
        ], { evidence: 'Stage one passed.', reworks: 2, note: 'not on the node', verification: { state: 'verified', status: 'verified', evidenceIds: ['e1'], checks: [], missing: [] } }),
        stage('s2', 'active', [task('t2', 'p1', 'reported')]),
        stage('s3', 'active', [task('t3', 'p1', 'reported'), task('t3b', 'p1', 'done')]),
        stage('s4', 'pending', [task('t4', 'p1', 'pending')]),
      ], { createdAt: 5 }),
    },
    r2: {
      id: 'r2', name: 'Other', named: true, members: ['leadB'], admin: 'leadB', mode: 'admin', log: [], seq: 0,
      goal: goal('g2', 'active', [stage('s5', 'active', [task('t5', 'leadB', 'working')])]),
    },
    r3: {
      id: 'r3', name: 'Old', named: true, members: ['leadA'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('gone', 'stopped', [stage('s6', 'passed', [task('t6', 'leadA', 'done')])]),
    },
    r4: {
      id: 'r4', name: 'Early', named: true, members: ['leadA'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('g4', 'active', [stage('s7', 'pending', [task('t7', 'leadA', 'pending')])], { createdAt: 2 }),
    },
  },
  works: {
    w1: { id: 'w1', state: 'needs-review', to: 'p1', goalTask: { taskId: 'goal:g1:s2:t2' } },
  },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

let rt
function start(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-routes-'))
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

test('routesOf gives a lead its Goals in createdAt order and leaves stopped Goals out', async (t) => {
  const { call, rt, stop } = start()
  t.after(stop)
  const { routes, summary } = rt.routesOf('leadA')
  assert.deepEqual(routes.map(route => route.id), ['g4', 'own', 'g1'])
  assert.deepEqual(routes.map(route => route.source), ['group', 'self', 'group'])
  assert.deepEqual(routes.map(route => route.createdAt), [2, 4, 5])
  assert.deepEqual(routes.map(route => route.leadId), ['leadA', 'leadA', 'leadA'])
  assert.equal(routes[2].roomId, 'r1')
  assert.equal(routes[1].roomId, undefined)
  // A Goal in a group led by someone else and stopped Goals are not paths.
  assert.equal(routes.some(route => route.id === 'g2' || route.id === 'gone'), false)
  assert.deepEqual(routes.map(route => route.nodes.map(node => node.state)), [
    ['next'],
    ['working', 'next'],
    ['done', 'blocked', 'review', 'next'],
  ])
  assert.deepEqual(summary, { routes: 3, working: 1, blocked: 1 })

  const answer = await call('bot-routes', { leadId: 'leadA' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.routes.map(route => route.id), ['g4', 'own', 'g1'])
  assert.deepEqual(answer.value.summary, summary)
})

test('a node carries the stage facts the page draws and nothing else', async (t) => {
  const { rt, stop } = start()
  t.after(stop)
  const route = rt.routesOf('leadA').routes.find(item => item.id === 'g1')
  const node = route.nodes[0]
  assert.equal(node.label, 'Stage s1')
  assert.equal(node.state, 'done')
  assert.equal(node.how, 'Do s1')
  assert.deepEqual(node.by, ['p1'])
  assert.equal(node.reworks, 2)
  assert.equal(node.passed, 'Stage one passed.')
  // Evidence from both tasks, newest first; the page computes its count.
  assert.deepEqual(node.evidence.map(row => row.id), ['e2', 'e3', 'e1'])
  assert.equal(node.evidence.length, 3)
  assert.equal('id' in node, false)
  assert.equal('tasks' in node, false)
  assert.equal('evidenceCount' in node, false)
  assert.equal('note' in node, false)
})

test('evidence roles follow acceptance, not who said it', async (t) => {
  const team = JSON.parse(JSON.stringify(TEAM))
  const goal = team.bots.leadA.goal
  goal.stages = [
    stage('vs1', 'passed', [task('vt1', 'leadA', 'done', { evidence: [
      { id: 'said', at: 1, state: 'reported', summary: 'done, took 3 s' },
      { id: 'bad', at: 2, state: 'executed', summary: 'no files found', command: { text: 'ls', exitCode: 1 } },
      { id: 'good', at: 3, state: 'executed', summary: 'ok', command: { text: 'echo ok', exitCode: 0 } },
    ] })], { evidence: 'Passed.', verification: { state: 'verified', status: 'verified', evidenceIds: ['good', 'said'], checks: [], missing: [] } }),
    stage('vs2', 'active', [task('vt2', 'leadA', 'needs-review', { evidence: [
      { id: 'rework', at: 4, state: 'executed', summary: 'check failed', command: { text: 'npm test', exitCode: 1 } },
    ] })], { feedback: 'Fix it.', reworks: 1 }),
  ]
  goal.current = 1
  const { rt, stop } = start(team)
  t.after(stop)
  const nodes = rt.routesOf('leadA').routes.find(route => route.id === 'own').nodes
  // A stage's verification may name a Bot's own words; they stay what they are.
  assert.deepEqual(nodes[0].verification.evidenceIds, ['good', 'said'])
  assert.deepEqual(nodes[0].evidence.map(row => [row.id, row.role]), [['good', 'passed'], ['bad', 'none'], ['said', 'said']])
  assert.deepEqual(nodes[1].evidence.map(row => [row.id, row.role]), [['rework', 'failed']])
  assert.deepEqual(nodes.map(node => node.state), ['done', 'blocked'])
})

test('a stage state follows its own facts', async (t) => {
  const { rt, stop } = start()
  t.after(stop)
  const nodes = rt.routesOf('leadA').routes.find(item => item.id === 'g1').nodes
  // passed, a work ticket on review, every task reported, not started yet.
  assert.deepEqual(nodes.map(node => node.state), ['done', 'blocked', 'review', 'next'])
})

test('an idle Goal does not block its active stage', async (t) => {
  const team = JSON.parse(JSON.stringify(TEAM))
  team.bots.leadA.goal.idle = true
  const { rt, stop } = start(team)
  t.after(stop)
  assert.deepEqual(rt.routesOf('leadA').routes.find(route => route.id === 'own').nodes.map(node => node.state), ['working', 'next'])
})

test('a lead without Goals gets an empty list, never invented stages', async (t) => {
  const { call, rt, stop } = start()
  t.after(stop)
  assert.deepEqual(rt.routesOf('leadB').routes.map(route => route.id), ['g2'])
  assert.deepEqual(rt.routesOf('p1').routes, [])
  assert.deepEqual(rt.routesOf('p1').summary, { routes: 0, working: 0, blocked: 0 })
  const answer = await call('bot-routes', { leadId: 'p1' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.routes, [])
  assert.deepEqual(answer.value.summary, { routes: 0, working: 0, blocked: 0 })
})

test('bot-routes refuses an unknown Bot', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-routes', { leadId: 'nobody' })
  assert.equal(answer.ok, false)
  assert.equal(answer.error.code, 'bot/not-found')
})
