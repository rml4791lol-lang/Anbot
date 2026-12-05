import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 },
    p1: { id: 'p1', sessionId: 'p1', name: 'Writer', role: '', instructions: '', createdAt: 2, workDir: '/work/team' },
    p2: { id: 'p2', sessionId: 'p2', name: 'Researcher', role: '', instructions: '', createdAt: 3, workDir: '/work/team', extraDirs: ['/work/refs'] },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

// The part of DSH's schedule service the plan count reads.
function scheduleService() {
  const tasks = new Map()
  let next = 1
  return {
    async create(sessionId, request) {
      const record = {
        id: `schedule-${next++}`,
        kind: 'every',
        title: request.title,
        prompt: request.prompt,
        scheduledAt: '2030-01-01T01:00:00.000Z',
        everySeconds: request.every_seconds,
      }
      tasks.set(record.id, { sessionId, record })
      return record
    },
    async catalog() {
      return [...tasks.values()].map(task => ({ ...task.record, sessionId: task.sessionId, status: 'active' }))
    },
  }
}

function setup(team, services = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-plan-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext({ services })
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.route = route; return register(route) }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await ctx.route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  return { ctx, home, call, rt }
}

test('the plan reads its record, the three tiers and the three real counts', async (t) => {
  const schedule = scheduleService()
  const { ctx, home, call } = setup(TEAM, { schedule })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await call('schedule-create', { target: 'p1', title: 'Briefing', prompt: 'Sum up', when: { kind: 'every', minutes: 30 } })
  const answer = await call('plan')
  assert.equal(answer.ok, true, JSON.stringify(answer))
  const { current, plans, counts } = answer.value
  assert.equal(current.id, 'free')
  assert.equal(typeof current.since, 'number')
  assert.deepEqual(plans, [
    { id: 'free', name: 'Free' },
    { id: 'basic', name: 'Basic' },
    { id: 'pro', name: 'Pro' },
  ])
  // Two professional Bots; one scheduled task; two different working folders.
  assert.deepEqual(counts, { professionalBots: 2, scheduledTasks: 1, workFolders: 2 })
  // The endpoint only reads: the saved record is still the one the store wrote.
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.equal(saved.plan.id, 'free')
  assert.equal(saved.plan.since, current.since)
})

test('without the schedule service the scheduled-task count is zero', async (t) => {
  const { ctx, home, call } = setup(TEAM)
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const answer = await call('plan')
  assert.equal(answer.ok, true, JSON.stringify(answer))
  assert.deepEqual(answer.value.counts, { professionalBots: 2, scheduledTasks: 0, workFolders: 2 })
})
