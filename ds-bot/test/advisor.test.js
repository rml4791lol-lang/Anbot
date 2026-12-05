import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { parseAdvisorOpinion } from '../src/host/advisor.js'
import { ADVISOR_SOURCE } from '../src/host/advisor.js'

const modelAdvisor = {
  on: true,
  target: { kind: 'model', id: 'deepseek/test' },
  triggers: { plan: true, stage: true, turnEnd: true, failure: true, manual: true },
  scope: 'digest',
  delivery: 'show',
  limits: { perTurn: 1, tokensPerDay: 50_000 },
}

const team = (extra = {}) => ({
  version: 1,
  mainBotIds: ['b1', 'b2'],
  revision: 1,
  bots: {
    b1: { id: 'b1', sessionId: 's1', name: 'Anbot', role: '', instructions: '', createdAt: 1 },
    b2: { id: 'b2', sessionId: 's2', name: 'Lead', role: '', instructions: '', createdAt: 2 },
    p1: { id: 'p1', sessionId: 'p1', name: 'Writer', role: '', instructions: '', createdAt: 3, managers: ['b2'], advisor: modelAdvisor },
    p2: { id: 'p2', sessionId: 'p2', name: 'Reviewer', role: '', instructions: '', createdAt: 4, managers: ['b1'] },
  },
  rooms: {
    r1: { id: 'r1', name: 'Ops', members: ['b1', 'p1'], mode: 'admin', admin: 'b1', named: true, sessions: { b1: 's1', p1: 'sp' }, log: [], seq: 0, seen: {} },
  },
  agents: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  works: {},
  ...extra,
})

const sessionEvents = () => [
  { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
  { type: 'user/message', seq: 2, time: 2, data: { content: [{ type: 'text', text: 'Fix the parser' }] } },
  { type: 'step/start', seq: 3, time: 3, data: { step: 1 } },
  { type: 'assistant/message', seq: 4, time: 4, data: { message: { role: 'assistant', content: [{ type: 'text', text: 'I will read the parser.' }] }, usage: { inputTokens: 11, outputTokens: 4 } } },
  { type: 'tool/call', seq: 5, time: 5, data: { callId: 'c1', name: 'read_file', arguments: '{"path":"src/parser.js"}' } },
  { type: 'tool/result', seq: 6, time: 6, data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: '(End of file - total 12 lines)' }] } } },
  { type: 'step/end', seq: 7, time: 7, data: { step: 1 } },
  { type: 'step/start', seq: 8, time: 8, data: { step: 2 } },
  { type: 'assistant/message', seq: 9, time: 9, data: { message: { role: 'assistant', content: [{ type: 'text', text: 'Now I edit it.' }] } } },
  { type: 'tool/call', seq: 10, time: 10, data: { callId: 'c2', name: 'edit_file', arguments: '{"path":"src/parser.js"}' } },
  { type: 'tool/result', seq: 11, time: 11, data: { message: { toolCallId: 'c2', content: [{ type: 'text', text: 'Changed src/parser.js' }] } } },
  { type: 'tool/call', seq: 12, time: 12, data: { callId: 'c3', name: 'bash', arguments: '{"command":"npm test"}' } },
  { type: 'tool/result', seq: 13, time: 13, data: { message: { toolCallId: 'c3', content: [{ type: 'text', text: '✔ 3 passed' }] } } },
  { type: 'step/end', seq: 14, time: 14, data: { step: 1 } },
]

const okReply = JSON.stringify({
  items: [
    { level: 'suggest', reason: 'The parser change has no new test.', where: 'turn 1' },
    { level: 'optional', reason: 'Keep the closing report short.' },
  ],
})

function setup({ state = team(), reply = okReply } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-advisor-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(state))
  const ctx = fakeContext()
  const requests = []
  const sessions = new Map()
  const agents = new Map()
  const makeAgent = (sessionId) => {
    const session = { id: sessionId, parts: [], snapshotEvents: () => sessionEvents() }
    const calls = { injected: [], cancelled: [] }
    const agent = {
      id: sessionId,
      session,
      calls,
      inject: message => calls.injected.push(message),
      cancel: (reason, options) => calls.cancelled.push({ reason, options }),
    }
    sessions.set(sessionId, session)
    agents.set(sessionId, agent)
    return agent
  }
  for (const id of ['s1', 's2', 'p1', 'p2', 'sp']) makeAgent(id)
  ctx.llm = {
    listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
    listModels: async () => [{ id: 'test', name: 'Test' }],
    resolveModelInfo: async () => ({ reasoning: { efforts: [] } }),
    async* stream(options) {
      requests.push(options)
      yield { type: 'text-delta', index: 0, text: reply }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const deliveries = []
  ctx.sessionController = {
    resolveAgent: async id => ({ agent: agents.get(id) ?? makeAgent(id) }),
    page: async () => ({ records: [], hasMore: false }),
    selectModel: async () => {},
  }
  Object.assign(ctx, {
    sessions: { flush: async () => {} },
    sessionTitle: { rename: async () => {} },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  rt.resolveAgent = async id => agents.get(id) ?? makeAgent(id)
  rt.deliver = async (options) => { deliveries.push(options) }
  rt.deliveredReplyOf = () => ({ text: reply })
  rt.appendAdvisorRecord = (session, type, data) => { session.parts.push({ type, data }) }
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const configure = async (patch, botId = 'p1') => {
    const bot = rt.state.bots[botId]
    bot.advisor = { ...modelAdvisor, ...patch, ...(patch.triggers === undefined ? {} : { triggers: { ...modelAdvisor.triggers, ...patch.triggers } }), ...(patch.limits === undefined ? {} : { limits: { ...modelAdvisor.limits, ...patch.limits } }) }
    await rt.save()
  }
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { rt, ctx, call, configure, requests, sessions, agents, deliveries, stop, state }
}

const tool = (rt, name) => rt.teamTools.find(entry => entry.name === name)

test('the advisor is off by default; Anbot has no manager to inherit', async (t) => {
  const env = setup()
  t.after(env.stop)
  const config = await env.call('advisor-config', { botId: 'b1' })
  assert.equal(config.ok, true, JSON.stringify(config))
  assert.equal(config.value.config.on, false)
  assert.equal(config.value.target, null)
  assert.equal(config.value.effective, false)
  const usage = await env.call('advisor-usage', { botId: 'b1' })
  assert.deepEqual(usage.value, { botId: 'b1', date: usage.value.date, tokens: 0, reviews: 0, limit: 50_000, remaining: 50_000, exhausted: false })
  assert.equal(env.rt.hiddenTeamToolsFor('p1').has('advisor_adopt'), false)
  assert.equal(env.rt.hiddenTeamToolsFor('p2').has('advisor_adopt'), true)
})

test('opening the advisor with no target takes the first manager; a Main Bot gets no default', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({ on: true, target: null })
  const config = await env.call('advisor-config', { botId: 'p1' })
  assert.equal(config.value.config.on, true)
  assert.deepEqual(config.value.target, { kind: 'bot', id: 'b2' })
  assert.equal(config.value.targetSource, 'manager')
  assert.equal(config.value.effective, true)
  await env.configure({ on: true, target: null }, 'b1')
  const anbot = await env.call('advisor-config', { botId: 'b1' })
  assert.equal(anbot.value.target, null)
  assert.equal(anbot.value.targetSource, 'none')
  const review = await env.rt.advisorReview({ botId: 'b1', sessionId: 's1', trigger: 'manual' })
  assert.equal(review.reviewed, false)
  assert.equal(review.reason, 'no-target')
})

test('a turn end asks the model once and records the opinion in the session', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({}, 'b1')
  const agent = env.agents.get('s1')
  await env.rt.advisorNotice('turnEnd', { botId: 'b1', sessionId: 's1', agent, turn: 1 })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.equal(env.requests[0].purpose, 'advisor')
  assert.equal(env.requests[0].provider, 'deepseek')
  assert.equal(env.requests[0].model, 'test')
  assert.match(env.requests[0].messages[0].content[0].text, /Session digest:/)
  const parts = agent.session.parts.filter(part => part.type === 'plugin:ds-bot/advisor-opinion')
  assert.equal(parts.length, 1)
  assert.equal(parts[0].data.kind, 'advisor-opinion')
  assert.equal(parts[0].data.version, 1)
  assert.equal(parts[0].data.trigger, 'turnEnd')
  assert.deepEqual(parts[0].data.advisor, { kind: 'model', id: 'deepseek/test' })
  assert.equal(parts[0].data.items.length, 2)
  assert.equal(parts[0].data.tokens, 17)
  const usage = await env.call('advisor-usage', { botId: 'b1' })
  assert.equal(usage.value.tokens, 17)
  assert.equal(usage.value.reviews, 1)
})

test('the turn-end trigger does not run when it is off, and perTurn caps it', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({ triggers: { turnEnd: false } })
  await env.rt.advisorNotice('turnEnd', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1'), turn: 1 })
  assert.equal(env.requests.length, 0)
  await env.configure({ triggers: { turnEnd: true }, limits: { perTurn: 1 } })
  await env.rt.advisorNotice('turnEnd', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1'), turn: 1 })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  const again = await env.rt.advisorNotice('turnEnd', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1'), turn: 1 })
  assert.equal(again.reviewed, false)
  assert.equal(again.reason, 'per-turn')
  assert.equal(env.requests.length, 1)
  await env.rt.advisorNotice('turnEnd', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1'), turn: 2 })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 2)
})

test('the daily token limit is real usage and stops the next review', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({ limits: { tokensPerDay: 10 } })
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1') })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  const usage = await env.call('advisor-usage', { botId: 'p1' })
  assert.equal(usage.value.tokens, 17)
  assert.equal(usage.value.exhausted, true)
  const skipped = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(skipped.reviewed, false)
  assert.equal(skipped.reason, 'quota')
  assert.equal(env.requests.length, 1)
})

test('the three scopes add a change list and a cut test output, never the session text', async (t) => {
  const env = setup()
  t.after(env.stop)
  const prompts = []
  await env.configure({ scope: 'digest' })
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1') })
  await env.rt.advisorWhenIdle()
  prompts.push(env.requests.at(-1).messages[0].content[0].text)
  await env.configure({ scope: 'digest-and-changes' })
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1') })
  await env.rt.advisorWhenIdle()
  prompts.push(env.requests.at(-1).messages[0].content[0].text)
  await env.configure({ scope: 'digest-changes-tests' })
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent: env.agents.get('p1') })
  await env.rt.advisorWhenIdle()
  prompts.push(env.requests.at(-1).messages[0].content[0].text)
  assert.doesNotMatch(prompts[0], /Changed files this turn:/)
  assert.match(prompts[1], /Changed files this turn:\nsrc\/parser.js/)
  assert.doesNotMatch(prompts[1], /Test output/)
  assert.match(prompts[2], /Test output \(cut to 4000 characters\)/)
  assert.match(prompts[2], /\$ npm test/)
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /End of file - total 12 lines/)
    assert.doesNotMatch(prompt, /Changed src\/parser.js/)
  }
})

test('the opinion parser keeps valid items and replaces an unreadable answer', () => {
  assert.deepEqual(parseAdvisorOpinion(JSON.stringify({ items: [{ level: 'must', reason: 'Fix it', where: 'src/a.js' }] })), [{ level: 'must', reason: 'Fix it', where: 'src/a.js' }])
  assert.deepEqual(parseAdvisorOpinion('```json\n{"items":[]}\n```'), [])
  const bad = parseAdvisorOpinion('I think it is fine.')
  assert.equal(bad.length, 1)
  assert.equal(bad[0].level, 'optional')
  assert.equal(bad[0].reason, "The advisor's answer could not be read.")
})

test('delivery show only records; send injects the opinion; block stops a must', async (t) => {
  const env = setup()
  t.after(env.stop)
  const agent = env.agents.get('p1')
  await env.configure({ delivery: 'show' })
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent })
  await env.rt.advisorWhenIdle()
  assert.equal(agent.calls.injected.length, 0)
  assert.equal(agent.calls.cancelled.length, 0)
  await env.configure({ delivery: 'send' })
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent })
  await env.rt.advisorWhenIdle()
  assert.equal(agent.calls.injected.length, 1)
  assert.equal(agent.calls.injected[0].source.kind, ADVISOR_SOURCE)
  await env.configure({ delivery: 'block' })
  env.ctx.llm.stream = async function* stream() {
    yield { type: 'text-delta', index: 0, text: JSON.stringify({ items: [{ level: 'must', reason: 'The test does not cover the parser.' }] }) }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent })
  await env.rt.advisorWhenIdle()
  assert.equal(agent.calls.cancelled.length, 1)
  assert.equal(agent.calls.cancelled[0].options.keepInbox, true)
  assert.match(agent.calls.cancelled[0].reason.reason, /advisor-block/)
  const parts = agent.session.parts.filter(part => part.data?.kind === 'advisor-opinion')
  assert.equal(parts.at(-1).data.stopped, true)
})

test('a professional Bot advisor answers through Bot-to-Bot delivery, not the user', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({ target: { kind: 'bot', id: 'p2' }, triggers: { manual: true } })
  const result = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(result.reviewed, true)
  assert.equal(env.deliveries.length, 1)
  assert.equal(env.deliveries[0].fromId, 'p1')
  assert.equal(env.deliveries[0].toId, 'p2')
  assert.equal(env.deliveries[0].role, 'request')
  assert.equal(result.opinion.advisor.kind, 'bot')
  assert.equal(result.opinion.items.length, 2)
})

test('the adopt tool records which items were adopted', async (t) => {
  const env = setup()
  t.after(env.stop)
  const agent = env.agents.get('p1')
  await env.rt.advisorNotice('manual', { botId: 'p1', sessionId: 'p1', agent })
  await env.rt.advisorWhenIdle()
  const opinionId = Object.keys(env.rt.state.advisorOpinions)[0]
  const adopt = tool(env.rt, 'advisor_adopt')
  const answer = await adopt.execute({ opinionId, itemIndexes: [0, 1] }, { agent })
  assert.match(answer, /item 0, 1/)
  assert.deepEqual(env.rt.state.advisorAdoptions[opinionId].itemIndexes, [0, 1])
  assert.equal(env.rt.state.advisorAdoptions[opinionId].botId, 'p1')
  const part = agent.session.parts.find(entry => entry.type === 'plugin:ds-bot/advisor-adopted')
  assert.equal(part.data.kind, 'advisor-adopted')
  assert.equal(part.data.opinionId, opinionId)
  const refusal = await adopt.execute({ opinionId, itemIndexes: [9] }, { agent })
  assert.match(refusal, /item numbers are 0 to 1/)
})

test('advisor-set is a user-channel write, not a Bot tool', async (t) => {
  const env = setup()
  t.after(env.stop)
  assert.equal(env.rt.teamTools.some(entry => /advisor[-_]set/.test(entry.name)), false)
  const saved = await env.call('advisor-set', { botId: 'p1', on: false, target: null, scope: 'digest-and-changes', delivery: 'send', limits: { perTurn: 2, tokensPerDay: 1200 } })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.equal(saved.value.config.on, false)
  assert.equal(saved.value.config.target, null)
  assert.equal(saved.value.config.scope, 'digest-and-changes')
  assert.equal(saved.value.config.delivery, 'send')
  assert.deepEqual(saved.value.config.limits, { perTurn: 2, tokensPerDay: 1200 })
  const rejected = await env.call('advisor-set', { botId: 'p1', target: { kind: 'bot', id: 'p1' } })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error.code, 'bot/invalid')
  env.rt.readOnly = () => 'another dsh holds the team'
  const readConfig = await env.call('advisor-config', { botId: 'p1' })
  assert.equal(readConfig.ok, true)
  const readOnlyWrite = await env.call('advisor-set', { botId: 'p1', on: true })
  assert.equal(readOnlyWrite.error.code, 'bot/read-only')
})

test('a Goal start and a passed stage ask the advisor of the Bot that owns them', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({ triggers: { plan: true, stage: true, turnEnd: false, failure: false, manual: false } }, 'b1')
  const goal = tool(env.rt, 'group_goal')
  const started = await goal.execute({
    action: 'start', objective: 'Ship it', acceptance: 'It works',
    stages: [{ title: 'Build', acceptance: 'Built', tasks: [{ bot: 'Writer', task: 'write it' }] }],
  }, { agent: { id: 's1' } })
  assert.doesNotMatch(started, /[Ee]rror/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.match(env.requests[0].messages[0].content[0].text, /Trigger: plan/)
  const passed = await goal.execute({ action: 'pass', evidence: 'built' }, { agent: { id: 's1' } })
  assert.doesNotMatch(passed, /[Ee]rror/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 2)
  assert.match(env.requests[1].messages[0].content[0].text, /Trigger: stage/)
})

test('a turn error asks the failure trigger; manual asks on demand', async (t) => {
  const env = setup()
  t.after(env.stop)
  await env.configure({ triggers: { plan: false, stage: false, turnEnd: false, failure: true, manual: true } })
  const agent = env.agents.get('p1')
  env.ctx.emit('agent/error', { agent, turn: 1, step: 1, error: new Error('boom') })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.match(env.requests[0].messages[0].content[0].text, /Trigger: failure/)
  const manual = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(manual.reviewed, true)
})
