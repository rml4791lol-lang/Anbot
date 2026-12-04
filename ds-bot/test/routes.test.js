import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'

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
      goals: [
        goal('own', 'active', [
          stage('os1', 'active', [task('ot1', 'leadA', 'working')]),
          stage('os2', 'pending', [task('ot2', 'leadA', 'pending')]),
        ]),
        goal('ownStopped', 'stopped', []),
      ],
    }),
    leadB: bot('leadB', 'Lead B', { createdAt: 3 }),
    p1: bot('p1', 'Scout', { createdAt: 4, createdBy: 'leadA', managers: ['leadA'] }),
  },
  rooms: {
    r1: {
      id: 'r1', name: 'Ops', named: true, members: ['leadA', 'p1'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('g1', 'active', [
        stage('s1', 'passed', [task('t1', 'p1', 'done', { evidence: [{ at: 1, summary: 'ok' }] })], { evidence: 'Stage one passed.' }),
        stage('s2', 'active', [task('t2', 'p1', 'reported')]),
        stage('s3', 'pending', [task('t3', 'p1', 'pending')]),
      ]),
    },
    r2: {
      id: 'r2', name: 'Other', named: true, members: ['leadB'], admin: 'leadB', mode: 'admin', log: [], seq: 0,
      goal: goal('g2', 'active', [stage('s4', 'active', [task('t4', 'leadB', 'working')])]),
    },
    r3: {
      id: 'r3', name: 'Old', named: true, members: ['leadA'], admin: 'leadA', mode: 'admin', log: [], seq: 0,
      goal: goal('gone', 'stopped', [stage('s5', 'passed', [task('t5', 'leadA', 'done')])]),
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
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
  return { ctx, call, state, rt, stop }
}

test('routesOf gives a lead its group Goals first, then its own, and leaves stopped Goals out', async (t) => {
  const { call, rt, stop } = start()
  t.after(stop)
  const { routes, summary } = rt.routesOf('leadA')
  assert.deepEqual(routes.map(route => route.id), ['g1', 'own'])
  assert.deepEqual(routes.map(route => route.source), ['group', 'self'])
  assert.equal(routes[0].roomId, 'r1')
  assert.equal(routes[1].roomId, undefined)
  // A Goal in a group led by someone else and a stopped Goal are not paths.
  assert.equal(routes.some(route => route.id === 'g2' || route.id === 'gone' || route.id === 'ownStopped'), false)
  assert.deepEqual(routes[1].stages.map(s => s.state), ['working', 'pending'])
  // Stage states come from the stored facts: a passed stage, a work ticket on review,
  // and a stage not started yet.
  assert.deepEqual(routes[0].stages.map(s => s.state), ['done', 'stuck', 'pending'])
  assert.deepEqual(routes[0].stages.map(s => s.end), [false, false, true])
  assert.deepEqual(summary, { routes: 2, working: 1, stuck: 1 })

  const answer = await call('bot-routes', { leadId: 'leadA' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.routes.map(route => route.id), ['g1', 'own'])
  assert.deepEqual(answer.value.summary, summary)
})

test('a lead without Goals gets an empty list, never invented stages', async (t) => {
  const { call, rt, stop } = start()
  t.after(stop)
  assert.deepEqual(rt.routesOf('leadB').routes.map(route => route.id), ['g2'])
  assert.deepEqual(rt.routesOf('p1').routes, [])
  assert.deepEqual(rt.routesOf('p1').summary, { routes: 0, working: 0, stuck: 0 })
  const answer = await call('bot-routes', { leadId: 'p1' })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.value.routes, [])
  assert.deepEqual(answer.value.summary, { routes: 0, working: 0, stuck: 0 })
})

test('bot-routes refuses an unknown Bot', async (t) => {
  const { call, stop } = start()
  t.after(stop)
  const answer = await call('bot-routes', { leadId: 'nobody' })
  assert.equal(answer.ok, false)
  assert.equal(answer.error.code, 'bot/not-found')
})
