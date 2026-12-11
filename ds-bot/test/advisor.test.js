import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as dshSession from '@deepseek-ai/dsh-session'
import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { validateStoredEvents } from '@deepseek-ai/dsh-session-persistence'
import { createRuntime } from '../index.js'
import { ADVISOR_MAX_ITEMS, ADVISOR_REASON_MAX, ADVISOR_WHERE_MAX, advisorPromptOf, parseAdvisorOpinion } from '../src/features/advisor/host/advisor.js'
import { ADVISOR_SYSTEM } from '../src/features/advisor/host/advisor-prompt.js'
import { advisorItemOf } from '../src/features/checkpoints/host/parts.js'
import { ADVISOR_ADOPTED_RECORD, ADVISOR_OPINION_RECORD, ADVISOR_SOURCE_KIND } from '../src/shared/advisor-records.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const allOn = { plan: true, stage: true, turnEnd: true, failure: true, manual: true }
const advised = (patch = {}) => ({
  on: true, target: { kind: 'model', id: 'deepseek/test' }, triggers: { ...allOn },
  scope: 'digest', delivery: 'show', limits: { perTurn: 1, tokensPerDay: 50_000 }, ...patch,
})
const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, model: 'deepseek/test', ...extra })

function team(patch = {}) {
  return {
    version: 1, revision: 1, mainBotIds: ['b1', 'b2'],
    bots: {
      b1: bot('b1', 'Anbot', { advisor: advised() }),
      b2: bot('b2', 'Lead', { sessionId: 's2', advisor: advised() }),
      p1: bot('p1', 'Writer', { managers: ['b2'], advisor: advised() }),
      p2: bot('p2', 'Reviewer', { managers: ['b1'], instructions: 'You review code.' }),
    },
    rooms: { r1: { id: 'r1', name: 'Ops', named: true, members: ['b1', 'p1'], admin: 'b1', mode: 'admin', log: [], seq: 0, seen: {}, sessions: { b1: 's1', p1: 'sp' } } },
    exchanges: [], exchangeTurns: {}, questions: {}, works: {}, closedWorks: {}, privateArchives: [], agents: {}, sections: [],
    capabilities: { items: {} }, plugins: { slots: {}, enabled: {}, offFor: {}, custom: {}, snapshots: {}, sources: [], knownPrefixes: {} },
    pairLoops: {}, workSeq: 0, requests: {}, views: {}, closedCards: {}, prefs: {}, switching: {}, roomBatches: {}, roomReports: {},
    ...patch,
  }
}

const okReply = JSON.stringify({ items: [
  { level: 'suggest', reason: 'The parser change has no new test.', where: 'turn 1' },
  { level: 'optional', reason: 'Keep the closing report short.' },
] })
const mustReply = JSON.stringify({ items: [{ level: 'must', reason: 'The test does not cover the parser.' }] })

// A short log written the way DSH writes one, into a real Session: the user asks, the model
// reads a file, edits it and runs the tests, and the tests fail.
function seedWork(session) {
  let call = 0
  const user = (text, source = { kind: 'user' }) => session.append('user/message', createUserMessage({ content: [{ type: 'text', text }], source }), { surfaceOp: 'append' })
  const said = text => session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({ content: [{ type: 'text', text }], source: { provider: 'deepseek', model: 'test' } }) }, { surfaceOp: 'append' })
  const tool = (name, args, result) => {
    const callId = `c${++call}`
    session.append('tool/call', { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) })
    session.append('tool/result', { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text: result }], isError: false, id: `r${call}` } }, { surfaceOp: 'append' })
  }
  session.append('turn/start', { turn: 1 })
  user('Fix the parser')
  for (const [step, words, calls] of [
    [1, 'I will read the parser first.', [['read_file', { path: 'src/parser.js' }, 'export const parse = (text) => text.split(",")']]],
    [2, 'Now I edit it.', [['edit_file', { path: 'src/parser.js' }, 'Changed src/parser.js']]],
    [3, 'Run the tests.', [['bash', { command: 'npm test' }, '✖ slugify lowercases and joins words\n1 failed\n[exit code: 1]']]],
  ]) {
    session.append('step/start', { turn: 1, step })
    said(words)
    for (const entry of calls) tool(...entry)
    session.append('step/end', { turn: 1, step })
  }
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
}

async function setup(t, { state = team(), reply = okReply, stuckMs, seed = seedWork, fail = false, hold, firstFailure, windowTokens } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-advisor-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(state))
  const requests = []
  const agents = new Map()
  const services = { sessions: { get: id => agents.get(id)?.session, flush: async () => {} } }
  const ctx = fakeContext({ services })
  // Agents stand where DSH's loop does: a message the host hands one is written to its log.
  // A note injected into a running turn joins that turn; one that reaches an idle Bot opens
  // a turn of its own, as the loop does.
  const makeAgent = (sessionId) => {
    const session = dshSession.Session.create(dshSession.SessionId(sessionId))
    const calls = { injected: [], cancelled: [], followed: [] }
    const last = type => session.snapshotEvents().findLast(event => event.type === type)
    const openTurn = () => {
      const start = last('turn/start')
      return start !== undefined && start.seq > (last('turn/end')?.seq ?? -1)
    }
    const begin = () => session.append('turn/start', { turn: session.snapshotEvents().filter(event => event.type === 'turn/start').length + 1 })
    const land = (message) => {
      session.append('user/message', message, { surfaceOp: 'append' })
    }
    const agent = {
      id: sessionId, session, calls, status: 'idle',
      inject(message) { calls.injected.push(message); if (!openTurn()) begin(); land(message) },
      steer(message) { this.inject(message) },
      followup(message) { calls.followed.push(message); begin(); land(message) },
      send(message) { this.followup(message) },
      cancel(cause, options) { calls.cancelled.push({ cause, options }) },
      async whenIdle() {},
      async runMaintenance(fn) { return fn(AbortSignal.timeout(60_000)) },
      inbox: { nextStep: [], nextTurn: [], remove: () => false },
    }
    agents.set(sessionId, agent)
    return agent
  }
  for (const id of ['s1', 's2', 'p1']) seed(makeAgent(id).session)
  for (const id of ['p2', 'sp']) makeAgent(id)
  Object.assign(ctx, {
    sessions: services.sessions,
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'test', name: 'Test' }],
      resolveModelInfo: async () => ({ defaultMaxTokens: 4096, reasoning: { efforts: [] }, ...(windowTokens === undefined ? {} : { context: { contextWindow: windowTokens } }) }),
      async *stream(options) {
        requests.push(options)
        if (hold !== undefined) await hold
        if (fail) throw new Error('provider down')
        if (requests.length === 1 && firstFailure !== undefined) {
          yield { type: 'finish', reason: { kind: 'error', failure: firstFailure } }
          return
        }
        yield { type: 'text-delta', index: 0, text: typeof reply === 'function' ? reply(options, requests.length) : reply }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} },
    sessionController: {
      create: async () => ({ sessionId: 'new' }),
      resolveAgent: async sessionId => ({ agent: agents.get(sessionId) ?? makeAgent(sessionId) }),
      selectModel: async () => {},
      page: async () => ({ records: [], hasMore: false }),
      inspect: async () => ({ events: [] }),
    },
    sessionTitle: { rename: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home, ...(stuckMs === undefined ? {} : { advisorApprovalStuckMs: stuckMs }) })
  // The real delivery runs; the spy only remembers what was sent.
  const deliveries = []
  const deliver = rt.deliver
  rt.deliver = (options) => { deliveries.push(options); return deliver(options) }
  await rt.load()
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const tool = (name, args, sessionId) => rt.teamTools.find(def => def.name === name).execute(args, { agent: { id: sessionId } })
  const configure = async (patch, botId = 'p1') => {
    const current = rt.state.bots[botId].advisor ?? advised()
    rt.state.bots[botId].advisor = {
      ...current, ...patch,
      ...(patch.triggers === undefined ? {} : { triggers: { ...current.triggers, ...patch.triggers } }),
      ...(patch.limits === undefined ? {} : { limits: { ...current.limits, ...patch.limits } }),
    }
    await rt.save()
  }
  const opinions = (sessionId) => agents.get(sessionId).session.snapshotEvents().filter(event => event.type === ADVISOR_OPINION_RECORD)
  const promptOf = request => request.messages[0].content[0].text
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { rt, ctx, call, tool, configure, requests, agents, deliveries, opinions, promptOf }
}

const toolNamed = (rt, name) => rt.teamTools.find(entry => entry.name === name)
const signal = () => new AbortController().signal

// ---------------------------------------------------------------------------
// The five review items on the first version of the advisor.

test('review 1: the reply is consumed by the host; nothing is delivered and no Bot is woken, for a Bot advisor as for a model', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  const reviewer = env.agents.get('p2')
  await env.configure({ target: { kind: 'bot', id: 'p2' }, triggers: { plan: false, stage: false, turnEnd: false, failure: false } })
  const result = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(result.reviewed, true, JSON.stringify(result))
  assert.equal(env.deliveries.length, 0, 'a review is never a Bot-to-Bot delivery')
  assert.equal(reviewer.calls.followed.length + reviewer.calls.injected.length, 0, 'the advisor Bot is not woken')
  assert.equal(env.requests.length, 1, 'the advisor answers in one model call the host makes')
  assert.equal(env.requests[0].model, 'test', 'the advisor Bot answers on its own model route')
  assert.equal(reviewer.session.snapshotEvents().length, 0, "the advisor Bot's chat gets no record")
  assert.equal(Object.keys(env.rt.state.exchanges ?? {}).length, 0)
  assert.equal(writer.calls.injected.length + writer.calls.followed.length, 0, "with 'show' the advised Bot is not handed the reply")
  const record = env.opinions('p1')[0]
  assert.deepEqual(record.data.advisor, { kind: 'bot', id: 'p2' })
  assert.equal(record.data.items.length, 2)
  assert.equal(result.opinion.id, record.data.id)
  assert.equal(result.opinion.items.length, 2, 'at most five notes')
})

test('review 2: an approval left open too long asks the advisor once the wait runs out; one that is answered does not', async (t) => {
  const env = await setup(t, { stuckMs: 40 })
  await env.configure({ triggers: { plan: false, stage: false, turnEnd: false, failure: true } })
  const writer = env.agents.get('p1')
  const ask = env.ctx.listeners.get('approval/request')[0]
  const first = ask({ agent: { id: 'p1', session: writer.session }, toolName: 'bash', reason: 'Delete the old tests', signal: signal() }, () => new Promise(() => {}))
  await sleep(200)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1, 'the wait ran out and no review was asked: the stuck watch is not registered')
  assert.match(env.promptOf(env.requests[0]), /Trigger: failure — .*Delete the old tests/)
  assert.equal(env.opinions('p1')[0]?.data.trigger, 'failure')
  const answered = ask({ agent: { id: 'p1', session: writer.session }, toolName: 'bash', reason: 'Run the linter', signal: signal() }, () => new Promise(() => {}))
  const open = env.rt.approvalsView().find(entry => entry.reason === 'Run the linter')
  env.rt.answerApproval(open.id, 'allow')
  await answered
  await sleep(200)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1, 'an answered approval is not a stuck one')
  const idle = env.rt.approvalsView().find(entry => entry.reason === 'Delete the old tests')
  env.rt.answerApproval(idle.id, 'reject')
  await first
})

test('review 3: a Bot advisor is asked fresh each time and never reads an earlier opinion or the notes the user adopted', async (t) => {
  const env = await setup(t)
  await env.configure({ target: { kind: 'bot', id: 'p2' } })
  const first = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(first.reviewed, true, JSON.stringify(first))
  assert.equal(env.agents.get('p2').session.snapshotEvents().length, 0, 'a Bot advisor keeps no chat of the reviews it was asked')
  const adopted = await env.rt.advisorAdopt({ botId: 'p1', opinionId: first.opinion.id, itemIndexes: [0] })
  assert.equal(adopted.delivered, true)
  // An earlier `send` left its note in the running turn, as the model reads it.
  await env.configure({ delivery: 'send' })
  await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  const log = env.agents.get('p1').session.snapshotEvents()
  assert.equal(log.filter(event => event.type === 'user/message' && event.data.source?.advisor !== undefined).length, 1)
  assert.equal(log.filter(event => event.type === 'user/message' && event.data.source?.kind === ADVISOR_SOURCE_KIND).length, 1)
  const before = env.requests.length
  const third = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(third.reviewed, true)
  const request = env.requests[before]
  assert.equal(request.messages.length, 1, 'one request, one review: no history rides along')
  assert.match(request.system, /You are the Anbot advisor/)
  const digest = env.promptOf(request)
  for (const text of ['The parser change has no new test', 'Keep the closing report short']) {
    assert.equal(digest.includes(text), false, `the advisor reads its own earlier opinion: "${text}"`)
  }
  assert.match(digest, /第 2 轮 · 请求：（用户采纳了顾问的 1 条意见，让它照着改）/)
  assert.match(digest, /第 3 轮 · 请求：（顾问的意见送进了这一轮）/)
  assert.equal(env.agents.get('p2').session.snapshotEvents().length, 0, 'the advisor Bot still has nothing in its chat')
  assert.equal(env.deliveries.length, 1, 'only the adoption was ever delivered, to the advised Bot')
})

test('review 4: an opinion is bounded after it is parsed, however long the answer is', () => {
  const long = 'x'.repeat(5_000)
  const nine = Array.from({ length: 9 }, (_, index) => ({ level: 'must', reason: `note ${index} ${long}`, where: long }))
  const parsed = parseAdvisorOpinion(JSON.stringify({ items: nine }))
  const items = Array.isArray(parsed) ? parsed : parsed.items
  assert.equal(items.length, ADVISOR_MAX_ITEMS, `${nine.length} notes in, ${items.length} kept`)
  assert.equal(ADVISOR_MAX_ITEMS, 5)
  for (const item of items) {
    assert.equal(item.reason.length, ADVISOR_REASON_MAX)
    assert.equal(item.where.length, ADVISOR_WHERE_MAX)
    assert.match(item.reason, /…$/)
  }
  assert.ok(JSON.stringify(items).length < 2_100, `the bounded opinion is still ${JSON.stringify(items).length} characters`)
  // Prose or a fence around the object is tolerated; text after it is ignored.
  const wrapped = parseAdvisorOpinion('Here you go:\n```json\n{"items":[{"level":"suggest","reason":"A"}]}\n```\nHope {it} helps.')
  assert.deepEqual(Array.isArray(wrapped) ? wrapped : wrapped.items, [{ level: 'suggest', reason: 'A' }])
  const empty = parseAdvisorOpinion('{"items":[]}')
  assert.deepEqual(Array.isArray(empty) ? [] : empty.items, [])
})

test('review 5: the prompt, the code and the data contract say the same number of notes', () => {
  const said = /At most (\w+) items/.exec(ADVISOR_SYSTEM)?.[1]
  assert.equal(said, 'five', 'the prompt names its own limit')
  const many = Array.from({ length: 12 }, (_, index) => ({ level: 'suggest', reason: `note ${index}` }))
  const parsed = parseAdvisorOpinion(JSON.stringify({ items: many }))
  const kept = (Array.isArray(parsed) ? parsed : parsed.items).length
  assert.equal(kept, 5)
  assert.equal(ADVISOR_MAX_ITEMS, kept, 'the code keeps what the prompt asks for')
  const contract = readFileSync(new URL('../../docs/design/data-contract.md', import.meta.url), 'utf8')
  const section = contract.slice(contract.indexOf('## Advisor'))
  assert.match(section, /最多 5 条/, 'the data contract tells the reader the same limit')
})

// ---------------------------------------------------------------------------
// One switch for each of the five moments, on a real event each.

test('a plan set: a group Goal, a lead Goal and a checked delegation each ask the advisor of the Bot that set it', async (t) => {
  const env = await setup(t)
  // Two plans in one turn: the per-turn limit is not what this test measures.
  await env.configure({ triggers: { plan: true, stage: false, turnEnd: false, failure: false }, limits: { perTurn: 3 } }, 'b1')
  await env.configure({ triggers: { plan: true, stage: false, turnEnd: false, failure: false } }, 'b2')
  const goal = await env.tool('group_goal', {
    action: 'start', objective: 'Ship it', acceptance: 'It works',
    stages: [{ title: 'Build', acceptance: 'Built', tasks: [{ bot: 'Writer', task: 'write it' }] }],
  }, 's1')
  assert.doesNotMatch(goal, /[Ee]rror/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.match(env.promptOf(env.requests[0]), /Trigger: plan — .*Ship it/)
  const own = await env.tool('lead_goal', {
    action: 'start', title: 'Release check', objective: 'Finish the release checks', acceptance: 'Every check passes',
    stages: [{ title: 'Check', acceptance: 'Checklist checked', tasks: [{ bot: 'Writer', task: 'check the list' }] }],
  }, 's2')
  assert.match(own, /Started/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 2)
  assert.match(env.promptOf(env.requests[1]), /Trigger: plan — .*Release check/)
  const sent = await env.tool('delegate_work', {
    to: 'Reviewer', goal: 'Review the parser change',
    checks: [{ id: 'tests', kind: 'command', label: 'test suite', command: 'npm test', expect: { exitCode: 0 } }],
  }, 'p1')
  assert.doesNotMatch(String(sent), /rror/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 3)
  assert.match(env.promptOf(env.requests[2]), /Trigger: plan — .*1 acceptance check/)
})

test('the plan moment off: a Goal that starts asks no one', async (t) => {
  const env = await setup(t)
  await env.configure({ triggers: { plan: false, stage: false, turnEnd: false, failure: false } }, 'b1')
  const goal = await env.tool('group_goal', {
    action: 'start', objective: 'Ship it', acceptance: 'It works',
    stages: [{ title: 'Build', acceptance: 'Built', tasks: [{ bot: 'Writer', task: 'write it' }] }],
  }, 's1')
  assert.doesNotMatch(goal, /[Ee]rror/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 0)
})

test('a stage passed: group_goal and lead_goal ask; with the moment off they do not', async (t) => {
  const env = await setup(t)
  await env.configure({ triggers: { plan: false, stage: true, turnEnd: false, failure: false } }, 'b1')
  await env.tool('group_goal', {
    action: 'start', objective: 'Ship it', acceptance: 'It works',
    stages: [{ title: 'Build', acceptance: 'Built', tasks: [{ bot: 'Writer', task: 'write it' }] }],
  }, 's1')
  const passed = await env.tool('group_goal', { action: 'pass', evidence: 'built' }, 's1')
  assert.doesNotMatch(passed, /[Ee]rror/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.match(env.promptOf(env.requests[0]), /Trigger: stage — .*Build/)
  await env.configure({ triggers: { plan: false, stage: true, turnEnd: false, failure: false } }, 'b2')
  await env.tool('lead_goal', {
    action: 'start', title: 'Release check', objective: 'Finish the release checks', acceptance: 'Every check passes',
    stages: [
      { title: 'Check', acceptance: 'Checklist checked', tasks: [{ bot: 'Writer', task: 'check the list' }] },
      { title: 'Fix', acceptance: 'Missing items fixed', tasks: [{ bot: 'Writer', task: 'fix the items' }] },
    ],
  }, 's2')
  const own = await env.tool('lead_goal', { action: 'pass', evidence: 'scout reported the checklist is complete' }, 's2')
  assert.match(own, /Stage 1 passed/)
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 2)
  assert.match(env.promptOf(env.requests[1]), /Trigger: stage — .*Check/)
  // Off: the second stage passes and no one is asked.
  await env.configure({ triggers: { stage: false } }, 'b2')
  await env.tool('lead_goal', { action: 'pass', evidence: 'fixer reported the items fixed' }, 's2')
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 2)
})

test('before a turn ends: the stopping hook asks; with the moment off it does not', async (t) => {
  const env = await setup(t)
  await env.configure({ triggers: { plan: false, stage: false, turnEnd: true, failure: false } })
  const writer = env.agents.get('p1')
  await env.ctx.emitAsync('agent/turn-stopping', { agent: writer, turn: 1, signal: signal() })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.match(env.promptOf(env.requests[0]), /Trigger: turnEnd/)
  assert.equal(env.opinions('p1')[0]?.data.turn, 1)
  await env.configure({ triggers: { turnEnd: false } })
  await env.ctx.emitAsync('agent/turn-stopping', { agent: writer, turn: 2, signal: signal() })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
})

test('a failure: an errored turn and a work that must be reviewed ask; with the moment off they do not', async (t) => {
  const env = await setup(t)
  await env.configure({ triggers: { plan: false, stage: false, turnEnd: false, failure: true } })
  const writer = env.agents.get('p1')
  env.ctx.emit('agent/error', { agent: writer, turn: 2, step: 1, error: new Error('boom') })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  assert.match(env.promptOf(env.requests[0]), /Trigger: failure — .*boom/)
  await env.configure({ triggers: { failure: false } })
  env.ctx.emit('agent/error', { agent: writer, turn: 3, step: 1, error: new Error('boom again') })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
})

test('when the user asks: the button is the manual moment; with it off the button asks no one', async (t) => {
  const env = await setup(t)
  const looked = await env.call('advisor-review', { botId: 'p1', sessionId: 'p1' })
  assert.equal(looked.ok, true, JSON.stringify(looked))
  assert.equal(looked.value.reviewed, true)
  assert.equal(looked.value.opinion.trigger, 'manual')
  await env.configure({ triggers: { manual: false } })
  const off = await env.call('advisor-review', { botId: 'p1', sessionId: 'p1' })
  assert.equal(off.value.reviewed, false)
  assert.equal(off.value.reason, 'disabled')
  assert.equal(env.requests.length, 1)
})

// ---------------------------------------------------------------------------
// What a review reads, costs and leaves behind.

test('the per-turn limit counts every automatic moment of one turn together; a manual look is free', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  env.ctx.emit('agent/error', { agent: writer, turn: 2, step: 1, error: new Error('boom') })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1)
  await env.ctx.emitAsync('agent/turn-stopping', { agent: writer, turn: 2, signal: signal() })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 1, "the failure look used this turn's one look")
  const manual = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(manual.reviewed, true, 'a manual look is not counted')
  await env.ctx.emitAsync('agent/turn-stopping', { agent: writer, turn: 3, signal: signal() })
  await env.rt.advisorWhenIdle()
  assert.equal(env.requests.length, 3, 'the next turn gets its own look')
})

test('the daily limit is real usage: once it is used up no look is asked until the next day', async (t) => {
  const env = await setup(t)
  await env.configure({ limits: { tokensPerDay: 17 } })
  const first = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(first.usage.tokens, 17)
  assert.equal(first.usage.exhausted, true)
  const usage = await env.call('advisor-usage', { botId: 'p1' })
  assert.deepEqual(usage.value, { botId: 'p1', day: usage.value.day, tokens: 17, reviews: 1, limit: 17, remaining: 0, exhausted: true })
  const next = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(next.reviewed, false)
  assert.equal(next.reason, 'quota')
  assert.equal(env.requests.length, 1)
  env.rt.state.advisorUsage.p1.day = '2000-01-01'
  const tomorrow = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(tomorrow.reviewed, true)
})

test('show only records; send hands the notes to a running turn or to an idle Bot; block stops a running turn for the user', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(writer.calls.injected.length + writer.calls.followed.length, 0)
  assert.equal(writer.calls.cancelled.length, 0)
  await env.configure({ delivery: 'send' })
  writer.status = 'running'
  const sent = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(writer.calls.injected.length, 1, 'a running turn reads the notes at its next step')
  assert.equal(writer.calls.injected[0].source.kind, ADVISOR_SOURCE_KIND)
  assert.equal(writer.calls.injected[0].source.opinionId, sent.opinion.id)
  assert.match(writer.calls.injected[0].content[0].text, /The parser change has no new test/)
  assert.equal(sent.opinion.delivered, true, 'a hand-off that reached the model is marked delivered')
  assert.equal(env.rt.advisorView().opinions[sent.opinion.id].delivered, true)
  assert.equal(env.rt.advisorView().opinions[sent.opinion.id].delivery, 'send')
  writer.status = 'idle'
  await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(writer.calls.followed.length, 1, 'an idle Bot gets the notes as its next turn')
  assert.equal(writer.calls.followed[0].source.kind, ADVISOR_SOURCE_KIND)
  assert.equal(writer.calls.cancelled.length, 0)
  await env.configure({ delivery: 'block' })
  env.ctx.llm.stream = async function* stream(options) {
    env.requests.push(options)
    yield { type: 'text-delta', index: 0, text: mustReply }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  // Before a turn ends, a must is waited for, so the stop lands inside the turn.
  writer.status = 'running'
  await env.ctx.emitAsync('agent/turn-stopping', { agent: writer, turn: 5, signal: signal() })
  assert.equal(env.opinions('p1').at(-1)?.data.stopped, true, 'the turn is stopped before the hook returns')
  const blocked = env.opinions('p1').at(-1).data
  assert.equal(env.rt.advisorView().opinions[blocked.id]?.stopped, true, 'the state index the cards read carries the stop')
  assert.equal(writer.calls.cancelled.length, 1)
  assert.equal(writer.calls.cancelled[0].options.keepInbox, true)
  assert.match(writer.calls.cancelled[0].cause.reason, /advisor-block/)
  assert.equal(blocked.delivered, undefined, 'a block does not hand the notes over, so the card stays')
})

test('a send that does not reach the model stays for the user to adopt', async (t) => {
  const env = await setup(t)
  await env.configure({ delivery: 'send' })
  const writer = env.agents.get('p1')
  writer.status = 'running'
  writer.inject = () => { throw new Error('inject failed') }
  const sent = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(sent.opinion.delivered, false)
  assert.equal(env.rt.advisorView().opinions[sent.opinion.id].delivered, false)
  assert.equal(env.rt.advisorView().opinions[sent.opinion.id].delivery, 'send')
})

test('with show the end of a turn is not held up for the advisor', async (t) => {
  let answer
  const holding = new Promise((resolve) => { answer = resolve })
  const env = await setup(t, { hold: holding })
  await env.configure({ triggers: { plan: false, stage: false, turnEnd: true, failure: false } })
  const writer = env.agents.get('p1')
  const stopped = env.ctx.emitAsync('agent/turn-stopping', { agent: writer, turn: 1, signal: signal() }).then(() => 'returned')
  assert.equal(await Promise.race([stopped, sleep(1_500).then(() => 'held')]), 'returned', 'the hook waited for the advisor')
  assert.equal(env.requests.length, 1, 'and the look was asked')
  assert.equal(env.opinions('p1').length, 0, 'but its answer had not come')
  answer()
  await env.rt.advisorWhenIdle()
  assert.equal(env.opinions('p1').length, 1)
})

test('an empty answer leaves no card and is still counted; an unreadable one leaves one plain note; a failed call leaves none', async (t) => {
  const empty = await setup(t, { reply: '{"items":[]}' })
  const quiet = await empty.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.deepEqual([quiet.reviewed, quiet.empty, quiet.opinion], [true, true, undefined])
  assert.equal(empty.opinions('p1').length, 0)
  assert.equal(quiet.usage.reviews, 1)
  const unreadable = await setup(t, { reply: 'Looks fine to me.' })
  const lost = await unreadable.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(lost.reviewed, true)
  assert.equal(lost.opinion.unreadable, true)
  assert.deepEqual(lost.opinion.items, [{ level: 'optional', reason: "The advisor's answer could not be read." }])
  const down = await setup(t, { fail: true })
  const failed = await down.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.deepEqual([failed.reviewed, failed.reason, down.opinions('p1').length], [false, 'failed', 0])
  assert.equal(failed.usage.reviews, 0, 'a call that did not answer costs nothing')
})

test('the three read scopes add a change list and a cut test output, never the session text', async (t) => {
  const env = await setup(t)
  const prompts = []
  for (const scope of ['digest', 'digest-and-changes', 'digest-changes-tests']) {
    await env.configure({ scope })
    await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
    prompts.push(env.promptOf(env.requests.at(-1)))
  }
  assert.doesNotMatch(prompts[0], /Changed files this turn:/)
  assert.match(prompts[1], /Changed files this turn:\nsrc\/parser.js/)
  assert.doesNotMatch(prompts[1], /Test output/)
  assert.match(prompts[2], /\$ npm test\n✖ slugify lowercases and joins words/)
  assert.match(prompts[0], /结果：失败 · ✖ slugify/, 'the digest is the same text the star map shows')
  for (const prompt of prompts) assert.doesNotMatch(prompt, /export const parse/)
})

test('an advisor request past the window is sent again, smaller and without the session', async (t) => {
  const env = await setup(t, {
    windowTokens: 750_000,
    firstFailure: { code: 'CONTEXT_WINDOW_EXCEEDED', status: 413, message: 'maximum context length is 750000 tokens, got about 1690000' },
  })
  await env.configure({ target: { kind: 'model', id: 'deepseek/test' } })
  const result = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(result.reviewed, true, JSON.stringify(result))
  assert.equal(env.requests.length, 2)
  assert.equal(env.requests[0].sessionId, 'p1')
  assert.equal(env.requests[1].sessionId, undefined)
  assert.ok(env.requests[1].messages[0].content[0].text.length <= env.requests[0].messages[0].content[0].text.length)
  const notes = (await env.rt.diagnostics.entries()).filter(entry => String(entry.code).startsWith('SIDE_REQUEST'))
  assert.ok(notes.some(entry => entry.code === 'SIDE_REQUEST'))
})

test('the digest an advisor reads is bounded to the latest turns', async (t) => {
  const many = (session) => {
    for (let turn = 1; turn <= 30; turn += 1) {
      session.append('turn/start', { turn })
      session.append('user/message', createUserMessage({ content: [{ type: 'text', text: `request of turn ${turn}` }], source: { kind: 'user' } }), { surfaceOp: 'append' })
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
  }
  const env = await setup(t, { seed: many })
  await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  const prompt = env.promptOf(env.requests[0])
  assert.equal(prompt.match(/· 请求：/g).length, 8, 'the latest eight turns')
  assert.match(prompt, /the last 8 of 30 turns/)
  assert.equal(prompt.includes('request of turn 22'), false)
  assert.match(prompt, /request of turn 30/)
})

// ---------------------------------------------------------------------------
// Records, adoption and configuration.

test('the opinion is a plugin record a start reads back, and it becomes one card item', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  const { opinion } = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  const stored = JSON.parse(JSON.stringify(writer.session.snapshotEvents()))
  assert.equal(validateStoredEvents({ id: 'p1', version: 4 }, stored), stored, "DSH's own check of a stored log")
  assert.deepEqual(stored.filter(event => event.type.startsWith('plugin:')).map(event => [event.type, event.ignorable === true]), [[ADVISOR_OPINION_RECORD, true]])
  assert.equal(stored.find(event => event.type === ADVISOR_OPINION_RECORD).data.id, opinion.id)
  assert.equal(opinion.digest, undefined, 'the record keeps the notes, not the digest it read')
  const restored = dshSession.Session.create(dshSession.SessionId('p1'), stored)
  const item = advisorItemOf(restored.snapshotEvents().find(event => event.type === ADVISOR_OPINION_RECORD), env.rt.state)
  assert.equal(item.kind, 'advisor')
  assert.equal(item.opinionId, opinion.id)
  assert.deepEqual(item.items.map(entry => entry.level), ['suggest', 'optional'])
  assert.deepEqual(item.adopted, [])
  assert.equal(item.turn, 1)
})

test('the user adopts notes from the card: the adoption is recorded and the notes reach the Bot once, as a user message', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  const { opinion } = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  const adopted = await env.call('advisor-adopt', { botId: 'p1', opinionId: opinion.id, itemIndexes: [0] })
  assert.equal(adopted.ok, true, JSON.stringify(adopted))
  assert.deepEqual(adopted.value.adopted, [0])
  assert.deepEqual(env.rt.state.advisorAdoptions[opinion.id].itemIndexes, [0])
  assert.equal(env.deliveries.length, 1)
  assert.equal(env.deliveries[0].toId, 'p1', "the notes go to the advised Bot's own chat")
  assert.equal(env.deliveries[0].audience, 'user')
  assert.deepEqual(env.deliveries[0].advisor, { opinionId: opinion.id, itemIndexes: [0] })
  assert.equal(writer.calls.followed.length, 1)
  const landed = writer.session.snapshotEvents().find(event => event.type === 'user/message' && event.data.source?.advisor !== undefined)
  assert.deepEqual(landed.data.source.advisor, { opinionId: opinion.id, itemIndexes: [0] })
  const record = writer.session.snapshotEvents().find(event => event.type === ADVISOR_ADOPTED_RECORD)
  assert.deepEqual([record.data.opinionId, record.data.itemIndexes, record.data.by], [opinion.id, [0], 'user'])
  const item = advisorItemOf(writer.session.snapshotEvents().find(event => event.type === ADVISOR_OPINION_RECORD), env.rt.state)
  assert.deepEqual(item.adopted, [0])
  // Adopting the same note again sends nothing; a new note sends only that one.
  const again = await env.call('advisor-adopt', { botId: 'p1', opinionId: opinion.id, itemIndexes: [0, 1] })
  assert.deepEqual(again.value.adopted, [0, 1])
  assert.equal(writer.calls.followed.length, 2)
  assert.deepEqual(env.deliveries[1].advisor, { opinionId: opinion.id, itemIndexes: [1] })
  const none = await env.call('advisor-adopt', { botId: 'p1', opinionId: opinion.id, itemIndexes: [1] })
  assert.equal(none.value.delivered, false)
  assert.equal(writer.calls.followed.length, 2)
  const unknown = await env.call('advisor-adopt', { botId: 'p1', opinionId: 'adv:nope', itemIndexes: [0] })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'bot/not-found')
})

test('a failed adoption delivery is not recorded, and the card can send the same note again', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  const { opinion } = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  const real = env.rt.deliver
  env.rt.deliver = async () => { throw new Error('the Bot is not reachable') }
  const failed = await env.call('advisor-adopt', { botId: 'p1', opinionId: opinion.id, itemIndexes: [0] })
  assert.equal(failed.ok, true, JSON.stringify(failed))
  assert.equal(failed.value.delivered, false)
  assert.equal(failed.value.failed, true, 'the card says the notes did not arrive')
  assert.deepEqual(failed.value.adopted, [], 'nothing is adopted until the Bot has the notes')
  assert.equal(env.rt.state.advisorAdoptions[opinion.id], undefined)
  assert.equal(writer.session.snapshotEvents().filter(event => event.type === ADVISOR_ADOPTED_RECORD).length, 0)
  assert.equal(writer.calls.followed.length, 0)
  env.rt.deliver = real
  const retry = await env.call('advisor-adopt', { botId: 'p1', opinionId: opinion.id, itemIndexes: [0] })
  assert.equal(retry.value.delivered, true, 'the same note can be sent again')
  assert.deepEqual(retry.value.adopted, [0])
  assert.deepEqual(env.rt.state.advisorAdoptions[opinion.id].itemIndexes, [0])
  assert.equal(writer.calls.followed.length, 1)
  const record = writer.session.snapshotEvents().find(event => event.type === ADVISOR_ADOPTED_RECORD)
  assert.equal(record.data.itemIndexes[0], 0)
})

test('the Bot records what it adopted with a tool that only an advised Bot is served', async (t) => {
  const env = await setup(t)
  const writer = env.agents.get('p1')
  const { opinion } = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  assert.equal(env.rt.hiddenTeamToolsFor('p1').has('advisor_adopt'), false)
  assert.equal(env.rt.hiddenTeamToolsFor('p2').has('advisor_adopt'), true)
  const adopt = toolNamed(env.rt, 'advisor_adopt')
  const answer = await adopt.execute({ opinionId: opinion.id, itemIndexes: [0, 1] }, { agent: writer })
  assert.match(answer, /item 0, 1/)
  assert.deepEqual(env.rt.state.advisorAdoptions[opinion.id].itemIndexes, [0, 1])
  const record = writer.session.snapshotEvents().find(event => event.type === ADVISOR_ADOPTED_RECORD)
  assert.equal(record.data.by, 'bot')
  assert.equal(env.deliveries.length, 0, 'a Bot adopting needs no message')
  const refused = await adopt.execute({ opinionId: opinion.id, itemIndexes: [9] }, { agent: writer })
  assert.match(refused, /item numbers are 0 to 1/)
  const outsider = await adopt.execute({ opinionId: opinion.id, itemIndexes: [0] }, { agent: env.agents.get('p2') })
  assert.match(outsider, /No advisor is set/)
})

test('advisor-set is a user-channel write with real refusals; the record survives a reload', async (t) => {
  const env = await setup(t)
  assert.equal(env.rt.teamTools.some(entry => /advisor[-_]set/.test(entry.name)), false)
  const saved = await env.call('advisor-set', { botId: 'p1', on: true, target: null, scope: 'digest-and-changes', delivery: 'send', limits: { perTurn: 2, tokensPerDay: 1200 } })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.deepEqual(saved.value.config, { on: true, target: null, triggers: allOn, scope: 'digest-and-changes', delivery: 'send', limits: { perTurn: 2, tokensPerDay: 1200 } })
  assert.deepEqual(saved.value.target, { kind: 'bot', id: 'b2' }, 'with no target saved, the first manager advises')
  assert.equal(saved.value.targetSource, 'manager')
  assert.equal(saved.value.effective, true)
  const bad = async (patch, message) => {
    const answer = await env.call('advisor-set', { botId: 'p1', ...patch })
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.equal(answer.error.code, 'bot/invalid')
    assert.match(answer.error.message, message)
  }
  await bad({ target: { kind: 'bot', id: 'p1' } }, /cannot advise itself/)
  await bad({ limits: { perTurn: 99 } }, /0 to 20/)
  await bad({ delivery: 'shout' }, /delivery/)
  await bad({ triggers: { plan: 'yes' } }, /plan/)
  await bad({ target: { kind: 'model', id: 'not-a-route' } }, /model/)
  env.rt.readOnly = () => 'another window holds the team'
  const reading = await env.call('advisor-config', { botId: 'p1' })
  assert.equal(reading.ok, true)
  assert.equal(reading.value.config.scope, 'digest-and-changes')
  const refused = await env.call('advisor-set', { botId: 'p1', on: false })
  assert.equal(refused.error.code, 'bot/read-only')
})

test('the advisor is off by default, and a Main Bot inherits no one', async (t) => {
  const env = await setup(t)
  await env.configure({ on: false, target: null }, 'p1')
  const config = await env.call('advisor-config', { botId: 'p1' })
  assert.deepEqual([config.value.config.on, config.value.target, config.value.effective], [false, { kind: 'bot', id: 'b2' }, false])
  await env.configure({ on: true, target: null }, 'b1')
  const anbot = await env.call('advisor-config', { botId: 'b1' })
  assert.equal(anbot.value.target, null)
  assert.equal(anbot.value.targetSource, 'none')
  const skipped = await env.rt.advisorReview({ botId: 'b1', sessionId: 's1', trigger: 'manual' })
  assert.deepEqual([skipped.reviewed, skipped.reason], [false, 'no-target'])
  const gone = await env.call('advisor-config', { botId: 'nope' })
  assert.equal(gone.ok, false)
})

test('a Bot that runs on a local agent cannot be the advisor: the setting is refused', async (t) => {
  const env = await setup(t)
  await env.configure({ target: null, triggers: { manual: true } })
  env.rt.isLocalAgentRef = ref => String(ref).startsWith('claude/')
  env.rt.state.bots.p2.model = 'claude/claude-sonnet'
  const local = await env.call('advisor-set', { botId: 'p1', target: { kind: 'bot', id: 'p2' }, triggers: { manual: true } })
  assert.equal(local.ok, false, JSON.stringify(local))
  assert.equal(local.error.code, 'bot/invalid')
  assert.match(local.error.message, /runs a local agent/)
  assert.equal(env.rt.state.bots.p1.advisor.target, null, 'the refused choice is not saved')
  assert.equal(env.requests.length, 0)
  env.rt.state.bots.p2.model = undefined
  env.rt.defaultBotModel = async () => undefined
  const noRoute = await env.call('advisor-set', { botId: 'p1', target: { kind: 'bot', id: 'p2' } })
  assert.equal(noRoute.ok, false, JSON.stringify(noRoute))
  assert.match(noRoute.error.message, /no model route/)
  assert.equal(env.rt.state.bots.p1.advisor.target, null)
})

test('a saved record is cleaned on load, and records of a deleted Bot go with it', async (t) => {
  const state = team()
  state.bots.p2.advisor = { on: 'yes', target: { kind: 'bot', id: 'ghost' }, triggers: { plan: false }, scope: 'nope', delivery: 'send', limits: { perTurn: 999, tokensPerDay: -5 } }
  state.advisorUsage = { p9: { day: '2000-01-01', tokens: 5, reviews: 1 }, p1: { day: 'today', tokens: 'many', reviews: 1 } }
  state.advisorOpinions = { 'adv:gone': { botId: 'p9', sessionId: 'p9', items: [] } }
  const env = await setup(t, { state })
  assert.deepEqual(env.rt.state.bots.p2.advisor, { on: false, target: null, triggers: { plan: false, stage: true, turnEnd: true, failure: true, manual: true }, scope: 'digest', delivery: 'send', limits: { perTurn: 1, tokensPerDay: 50_000 } })
  assert.deepEqual(env.rt.state.advisorUsage, {})
  assert.deepEqual(env.rt.state.advisorOpinions, {})
  const { opinion } = await env.rt.advisorReview({ botId: 'p1', sessionId: 'p1', trigger: 'manual' })
  await env.rt.advisorAdopt({ botId: 'p1', opinionId: opinion.id, itemIndexes: [1] })
  assert.ok(env.rt.state.advisorOpinions[opinion.id])
  await env.rt.deleteBot('p1')
  assert.equal(env.rt.state.advisorOpinions[opinion.id], undefined)
  assert.equal(env.rt.state.advisorAdoptions[opinion.id], undefined)
  assert.equal(env.rt.state.advisorUsage.p1, undefined)
})

test('the prompt names the moment and the Bot, and a long plan detail is cut', () => {
  const prompt = advisorPromptOf({
    bot: { name: 'Writer' }, trigger: 'plan', detail: `Goal "Ship it" started.${'x'.repeat(9_000)}`,
    digest: '第 1 轮 · 请求：Fix the parser\n汇报：还在做，没有汇报。', scope: 'digest', changes: [], tests: '',
  })
  const sections = prompt.split('\n\n')
  assert.match(sections[0], /^Trigger: plan — Goal "Ship it" started\./)
  assert.ok(sections[0].length < 2_100, `the detail line is ${sections[0].length} characters`)
  assert.match(sections[1], /^Bot: Writer/)
  assert.match(sections[2], /^Material: digest$/)
  assert.match(prompt, /Session digest:\n第 1 轮 · 请求：Fix the parser/)
})
