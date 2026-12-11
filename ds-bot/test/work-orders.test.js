// The finished work orders of a Bot: the read the details drawer lists, and the
// detail one of them opens. Nothing is written for it: the closed works, the pair
// ledger and the background tasks are read as they are.
import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'

const seed = () => ({
  version: 1,
  mainBotIds: ['a'],
  bots: {
    a: { id: 'a', name: 'Chief', role: 'Boss', sessionId: 'a', createdAt: 1 },
    b: { id: 'b', name: 'Writer', role: 'Write', sessionId: 'b', createdAt: 2 },
    c: { id: 'c', name: 'Tester', role: 'Test', sessionId: 'c', createdAt: 3 },
    d: { id: 'd', name: 'Editor', role: 'Edit', sessionId: 'd', createdAt: 4 },
  },
  rooms: {},
  agents: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  works: {},
  closedWorks: {},
  revision: 0,
})

async function startHost(home, team) {
  if (team !== undefined) writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  const agents = new Map()
  const agentOf = sessionId => {
    if (!agents.has(sessionId)) {
      agents.set(sessionId, {
        session: { id: sessionId, requestHeader: () => undefined },
        id: sessionId,
        status: 'idle',
        followup() {},
        steer() {},
        inject() {},
        cancel() {},
        async whenIdle() {},
        inbox: { nextStep: [], nextTurn: [], remove: () => false },
      })
    }
    return agents.get(sessionId)
  }
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async () => ({ id: 'w1' }), archiveSession: async () => {} },
    sessionController: {
      create: async () => ({ sessionId: 's1' }),
      resolveAgent: async sessionId => ({ agent: agentOf(sessionId) }),
      selectModel: async () => {},
      page: async () => ({ records: [], hasMore: false }),
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = options => {
    route = options
    return register(options)
  }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST', body: JSON.stringify({ endpoint, payload }),
  }))).json()
  await rt.load()
  return { ctx, rt, call, stop: () => ctx.dispose() }
}

function bench(t) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-work-orders-'))
  const hosts = []
  t.after(async () => {
    for (const host of hosts.reverse()) await host.stop()
    removeHome(home)
  })
  return { home, start: async team => { const host = await startHost(home, team); hosts.push(host); return host } }
}

// A team with three finished work orders and the messages that opened and closed them.
const teamWith = () => {
  const team = seed()
  team.closedWorks = {
    w1: { id: 'w1', ref: 'W1', from: 'a', to: 'b', status: 'closed', at: 100, report: { state: 'ready', at: 100, verified: true } },
    w2: { id: 'w2', ref: 'W2', from: 'b', to: 'c', status: 'closed', at: 200, report: { state: 'ready', at: 200, manual: true } },
    w3: { id: 'w3', ref: 'W3', from: 'c', to: 'a', status: 'cancelled', at: 300, reason: 'Not needed.' },
  }
  team.exchanges = [
    { id: 'w1', from: 'a', to: 'b', role: 'request', text: 'Draft the release note' },
    { id: 'r1', from: 'b', to: 'a', role: 'reply', replyTo: 'w1', text: 'The note is written and checked.' },
    { id: 'w2', from: 'b', to: 'c', role: 'request', text: 'Run the test suite' },
    { id: 'r2', from: 'c', to: 'b', role: 'reply', replyTo: 'w2', text: 'All 42 tests pass.' },
  ]
  return team
}

test('the read gives a Bot its own finished work orders and no other Bot\'s', async t => {
  const { start } = bench(t)
  const host = await start(teamWith())
  const writer = await host.call('bot-work-orders', { botId: 'b' })
  assert.equal(writer.ok, true)
  assert.deepEqual(writer.value.map(order => order.id), ['w2', 'w1'])
  assert.deepEqual(writer.value.map(order => order.role), ['given', 'received'])
  assert.equal(writer.value[1].from.name, 'Chief')
  assert.equal(writer.value[1].to.name, 'Writer')
  assert.equal(writer.value[1].ref, 'W1')

  // The order between Chief and Tester is not the Writer\'s.
  const chief = await host.call('bot-work-orders', { botId: 'a' })
  assert.deepEqual(chief.value.map(order => order.id), ['w3', 'w1'])
  const tester = await host.call('bot-work-orders', { botId: 'c' })
  assert.deepEqual(tester.value.map(order => order.id), ['w3', 'w2'])
})

test('a Bot with no finished work orders gets an empty list', async t => {
  const { start } = bench(t)
  const host = await start(teamWith())
  const editor = await host.call('bot-work-orders', { botId: 'd' })
  assert.equal(editor.ok, true)
  assert.deepEqual(editor.value, [])
  const unknown = await host.call('bot-work-orders', { botId: 'nobody' })
  assert.equal(unknown.ok, false)
})

test('a finished work order opens its detail: the ask, the result and the outcome', async t => {
  const { start } = bench(t)
  const team = teamWith()
  team.bots.b.tasks = [{ id: 'k1', title: 'Draft the note', sessionId: 's1', exchangeId: 'w1', status: 'completed' }]
  const host = await start(team)
  const list = await host.call('bot-work-orders', { botId: 'b' })
  const row = list.value.find(order => order.id === 'w1')
  assert.equal(row.title, 'Draft the release note')
  assert.equal(row.taskId, 'k1')
  assert.equal(row.sessionId, 's1')

  const detail = await host.call('bot-work-order', { botId: 'b', id: 'w1' })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.ask, 'Draft the release note')
  assert.equal(detail.value.result, 'The note is written and checked.')
  assert.equal(detail.value.askWhole, true)
  assert.equal(detail.value.resultWhole, true)
  assert.equal(detail.value.report.state, 'ready')
  assert.equal(detail.value.report.verified, true)
  assert.equal(detail.value.from.name, 'Chief')
  assert.equal(detail.value.to.name, 'Writer')

  // Another Bot\'s order is not this Bot\'s to open.
  const other = await host.call('bot-work-order', { botId: 'b', id: 'w3' })
  assert.equal(other.ok, false)
})

test('a cancelled work order keeps its reason and no result of its own', async t => {
  const { start } = bench(t)
  const host = await start(teamWith())
  const detail = await host.call('bot-work-order', { botId: 'a', id: 'w3' })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.status, 'cancelled')
  assert.equal(detail.value.result, '')
  assert.equal(detail.value.report.state, 'dropped')
  assert.equal(detail.value.report.reason, 'Not needed.')
})
