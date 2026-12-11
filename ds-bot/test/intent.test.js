import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as dshSession from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { validateStoredEvents } from '@deepseek-ai/dsh-session-persistence'
import { createRuntime } from '../index.js'
import { INTENT_DAILY_TOKENS, install, intentConfigOf, intentUsedToday, parseIntentOutput } from '../src/features/composer/host/intent.js'
import { intentItemOf } from '../src/features/checkpoints/host/parts.js'
import { buildTeamActivity } from '../src/features/team-board/host/team-activity.js'
import { buildTaskDetail } from '../src/features/tasks/host/task-detail.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TASK_REPLY = JSON.stringify({
  version: 1,
  kind: 'task',
  wants: '整理一页进度报告',
  object: 'this week progress',
  constraints: ['one page'],
  missing: ['deadline'],
  lead: { botId: 'lead', reason: 'Owns delivery' },
  risks: ['numbers may be stale'],
})

const team = () => ({
  version: 1,
  mainBotIds: ['anbot', 'lead'],
  bots: {
    anbot: { id: 'anbot', name: 'Anbot', role: 'Chief', sessionId: 'anbot', createdAt: 1 },
    lead: { id: 'lead', name: 'Lead', role: 'Delivery', sessionId: 'lead', createdAt: 2 },
    writer: { id: 'writer', name: 'Writer', role: 'Write', sessionId: 'writer', createdAt: 3 },
  },
  rooms: {},
  works: {},
  closedWorks: {},
  intents: {},
  intent: {},
  prefs: {},
  revision: 0,
})

function setup(t, options = {}) {
  const ctx = fakeContext()
  const state = team()
  Object.assign(state, options.patch ?? {})
  if (options.intent !== undefined) state.intent = options.intent
  const calls = []
  const saves = []
  const warns = []
  // A real DSH session, so the reader writes into the log a start reads back. `events` is
  // that log, read each time it is asked for.
  const session = options.session ?? dshSession.Session.create(dshSession.SessionId('anbot'))
  const log = () => session.snapshotEvents?.() ?? []
  const events = new Proxy([], { get: (target, key) => Reflect.get(log(), key, log()) })
  ctx.llm = {
    resolveModelInfo: async () => ({ defaultMaxTokens: 4096 }),
    async *stream(args) {
      calls.push(args)
      if (options.hold !== undefined) await options.hold
      if (options.error === true) throw new Error('provider failed')
      yield { type: 'text-delta', index: 0, text: options.reply ?? TASK_REPLY }
      yield { type: 'usage', usage: options.usage ?? { inputTokens: 100, outputTokens: 20, cacheReadTokens: 300 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const rt = {
    ctx,
    state,
    config: { timeZone: 'UTC' },
    chatOwners: new Map([['anbot', 'anbot'], ['lead', 'lead'], ['writer', 'writer']]),
    taskOwners: new Map(),
    groupOwners: new Map(),
    isMain: id => state.mainBotIds.includes(id),
    botOf: id => state.bots[id],
    chatOf: id => state.bots[id]?.sessionId ?? id,
    load: async () => {},
    save: async (given) => { saves.push(given) },
    warn(...args) { warns.push(args.map(String).join(' ')) },
    tagUsage: messages => messages,
    isLocalAgentRef: () => false,
    defaultBotModel: async () => 'mock/default',
    readOnly: () => options.readOnly,
    resolveAgent: async () => ({ session }),
  }
  if (options.taskSession === true) {
    rt.chatOwners.set('task', 'anbot')
    rt.taskOwners.set('task', { botId: 'anbot', taskId: 't1' })
  }
  const installEvents = ctx.listeners.get('agent/pre-step') ?? []
  install(rt)
  const hook = (ctx.listeners.get('agent/pre-step') ?? [])[installEvents.length]
  const message = (text = '帮我整理一页报告', id = 'm1') => ({ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' }, id })
  const step = async (payload = {}) => {
    // A recorded turn's user message is a real one, committed to the real session as DSH
    // commits it, so the log shows the order a start reads back.
    const user = options.recordUser === true && payload.messages === undefined
      ? createUserMessage({ content: [{ type: 'text', text: message().content[0].text }], source: { kind: 'user' } })
      : undefined
    const messages = payload.messages ?? (user === undefined ? [message()] : [user])
    const decision = await hook({
      agent: { id: 'anbot', session },
      turn: 1,
      step: 1,
      messages,
      signal: new AbortController().signal,
      ...payload,
    }, async () => ({ kind: 'enter', messages: payload.messages ?? [] }))
    // The reader runs beside the turn; wait for it unless the test wants it in flight.
    if (options.settleRead !== false) await rt.intentReadyForTurn?.('anbot', 1)
    // The turn commits its user message after the pre-step; the reader's record waits
    // for it, as in DSH.
    const userEvent = user === undefined
      ? { type: 'user/message', data: messages.find(item => item.source?.kind === 'user') ?? messages[0], seq: events.length }
      : session.append('user/message', user, { surfaceOp: 'append' })
    for (const listener of ctx.listeners.get('session/event') ?? []) listener(session, userEvent)
    await new Promise(resolve => setImmediate(resolve))
    return decision
  }
  t.after(() => ctx.dispose())
  return { ctx, rt, events, calls, saves, warns, session, step, message }
}

test('ordinary chat is one line in the log and no card', async t => {
  const { rt, events, calls, step } = setup(t, { reply: JSON.stringify({ version: 1, kind: 'chat' }), })
  await step({ messages: [{ role: 'user', content: [{ type: 'text', text: '你好呀，今天心情不错' }], source: { kind: 'user' }, id: 'chat-1' }] })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].tools.length, 0, 'the reader is a model call with no tools')
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'plugin:anbot/intent')
  assert.equal(events[0].data.kind, 'chat')
  const record = Object.values(rt.state.intents)[0]
  assert.equal(record.kind, 'chat')
  assert.equal(intentItemOf(events[0], rt.state.intents), undefined, 'chat makes no card')
  assert.deepEqual(rt.state.works, {}, 'chat hands nothing to anyone')
  assert.equal(record.tokens, 420)
  assert.equal(rt.state.intent.used, 420)
})

test('the intent record lands right after the user message it read', async t => {
  const { events, step } = setup(t, { recordUser: true })
  await step()
  assert.deepEqual(Array.from(events, event => event.type), ['user/message', 'plugin:anbot/intent'])
  assert.equal(events[1].seq, events[0].seq + 1, 'the card waits for the message and lands after it')
})

test('a read that lands after its message still writes the record right after it', async t => {
  let open
  const hold = new Promise(resolve => { open = resolve })
  const { rt, events, step } = setup(t, { recordUser: true, hold, settleRead: false })
  // Sending returns at once: the turn's first step no longer waits for the reader.
  assert.deepEqual(await step(), { kind: 'enter', messages: [] })
  assert.deepEqual(Array.from(events, event => event.type), ['user/message'])
  open()
  await rt.intentReadyForTurn('anbot', 1)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(Array.from(events, event => event.type), ['user/message', 'plugin:anbot/intent'])
  assert.equal(events[1].seq, events[0].seq + 1, 'the card still lands right after its message')
})

test('a chat command, or a team of one Bot, is not read', async t => {
  const command = setup(t)
  await command.step({ messages: [{ role: 'user', content: [{ type: 'text', text: '/clear' }], source: { kind: 'user' }, id: 'c1' }] })
  assert.equal(command.calls.length, 0, 'a command is not a task')
  const single = setup(t, { patch: { mainBotIds: ['anbot'], bots: { anbot: { id: 'anbot', name: 'Anbot', role: 'Chief', sessionId: 'anbot', createdAt: 1 } } } })
  await single.step()
  assert.equal(single.calls.length, 0, 'a team of one Bot has nobody to delegate to')
})

test("the reader's records are read back after a restart, with the card", async t => {
  const { rt, session, step } = setup(t, { recordUser: true })
  await step()
  await rt.intentCorrect({ intentId: Object.values(rt.state.intents)[0].id, text: '不是本周，是下周' })
  // The log as a start reads it from disk. DSH's own check of a stored log refuses a type
  // it does not know unless the record is ignorable.
  const stored = JSON.parse(JSON.stringify(session.snapshotEvents()))
  assert.equal(validateStoredEvents({ id: 'anbot', version: 4 }, stored), stored)
  assert.deepEqual(stored.map(event => event.type), ['user/message', 'plugin:anbot/intent', 'plugin:anbot/intent-correction'])
  assert.deepEqual(stored.map(event => event.ignorable === true), [false, true, true])
  // Read into a session again, the task is still a card, with the correction on it.
  const restored = dshSession.Session.create(dshSession.SessionId('anbot'), stored)
  const item = intentItemOf(restored.snapshotEvents().find(event => event.type === 'plugin:anbot/intent'), rt.state.intents)
  assert.equal(item.kind, 'intent')
  assert.equal(item.wants, '整理一页进度报告')
  assert.deepEqual(item.corrections, ['不是本周，是下周'])
})

test('without a session to write to, a correction is kept and nothing is logged', async t => {
  const { rt, session, warns, step } = setup(t)
  await step()
  rt.resolveAgent = async () => ({})
  await rt.intentCorrect({ intentId: Object.values(rt.state.intents)[0].id, text: '不是本周，是下周' })
  assert.deepEqual(Object.values(rt.state.intents)[0].corrections, ['不是本周，是下周'])
  assert.equal(warns.filter(line => line.includes('did not reach the session')).length, 0)
  assert.equal(session.snapshotEvents().filter(event => event.type === 'plugin:anbot/intent-correction').length, 0)
})

test('a session that cannot keep the record loses the line, not the turn', async t => {
  const { rt, events, warns, step } = setup(t, { session: { id: 'anbot' } })
  const decision = await step()
  assert.equal(decision.kind, 'enter')
  assert.equal(Object.values(rt.state.intents)[0].kind, 'task', 'the record is still kept with the team')
  assert.equal(events.length, 0)
  assert.equal(warns.filter(line => line.includes('did not reach the session')).length, 1)
})

test('a task gives the six fields, a card, and a snapshot a work can carry', async t => {
  const { rt, events, calls, step } = setup(t)
  await step()
  assert.equal(calls.length, 1)
  const event = events[0]
  assert.equal(event.data.kind, 'task')
  const item = intentItemOf(event, rt.state.intents)
  assert.equal(item.kind, 'intent')
  assert.equal(item.wants, '整理一页进度报告')
  assert.equal(item.object, 'this week progress')
  assert.deepEqual(item.constraints, ['one page'])
  assert.deepEqual(item.missing, ['deadline'])
  assert.deepEqual(item.lead, { botId: 'lead', reason: 'Owns delivery' })
  assert.deepEqual(item.risks, ['numbers may be stale'])
  assert.equal(item.tokens, 420)
  assert.equal(typeof item.at, 'number')
  const id = event.data.id
  assert.equal(rt.intentForTurn('anbot', 1), id)
  assert.equal(rt.intentForTurn('anbot', 2), undefined)
  const snapshot = rt.intentWorkOf(id)
  assert.deepEqual(snapshot, {
    id, kind: 'task', at: event.data.at, sessionId: 'anbot', wants: '整理一页进度报告',
    object: 'this week progress', constraints: ['one page'], missing: ['deadline'],
    lead: { botId: 'lead', reason: 'Owns delivery' }, risks: ['numbers may be stale'],
    tokens: 420, corrected: false, corrections: [],
  })
  rt.state.works.w1 = { id: 'w1', from: 'anbot', to: 'lead' }
  assert.equal(rt.setWorkIntent('w1', id), true)
  assert.deepEqual(rt.state.works.w1.intent, snapshot)
})

test('an unreadable answer is a recorded line, not a card and not lost', async t => {
  const { rt, events, step } = setup(t, { reply: 'I think this is a task.' })
  await step()
  assert.equal(events.length, 1)
  assert.equal(events[0].data.kind, 'unreadable')
  assert.match(events[0].data.error, /did not return JSON/)
  assert.equal(intentItemOf(events[0], rt.state.intents), undefined)
  const record = Object.values(rt.state.intents)[0]
  assert.equal(record.kind, 'unreadable')
  assert.equal(record.tokens, 420, 'a failed read still counts its usage')
  assert.deepEqual(rt.state.works, {})
})

test('a failed provider call is a line too and never breaks the turn', async t => {
  const { rt, events, step } = setup(t, { error: true })
  const decision = await step()
  assert.deepEqual(decision, { kind: 'enter', messages: [] })
  assert.equal(events[0].data.kind, 'unreadable')
  assert.match(events[0].data.error, /call failed/)
  assert.equal(Object.values(rt.state.intents).length, 1)
})

test('the lead is a Main Bot on the roster, otherwise null with a reason', async t => {
  const reply = JSON.stringify({
    version: 1, kind: 'task', wants: 'Write it', object: 'a note',
    constraints: [], missing: [], lead: { botId: 'writer', reason: 'Writes well' }, risks: [],
  })
  const { events, step } = setup(t, { reply })
  await step()
  assert.equal(events[0].data.lead.botId, null)
  assert.match(events[0].data.lead.reason, /not a Main Bot/)
  const nullReply = JSON.stringify({
    version: 1, kind: 'task', wants: 'Somebody else', object: 'a note',
    constraints: [], missing: [], lead: { botId: null, reason: 'No lead has this domain' }, risks: [],
  })
  const second = setup(t, { reply: nullReply })
  await second.step()
  assert.deepEqual(second.events[0].data.lead, { botId: null, reason: 'No lead has this domain' })
})

test('the reader says chat only in the fixed shapes it can read', () => {
  assert.deepEqual(parseIntentOutput('{"version":1,"kind":"chat"}'), { intent: { kind: 'chat' } })
  const task = parseIntentOutput(`\`\`\`json\n${TASK_REPLY}\n\`\`\``).intent
  assert.equal(task.kind, 'task')
  for (const text of ['not json', '{"version":2,"kind":"chat"}', '{"version":1}', '{"version":1,"kind":"task"}', '{"version":1,"kind":"task","wants":"x","object":"y","lead":"lead"}']) {
    assert.equal(parseIntentOutput(text).error !== undefined, true, text)
  }
  assert.deepEqual(intentConfigOf({}), { on: true, tokensPerDay: INTENT_DAILY_TOKENS, day: '', used: 0 })
  assert.equal(intentConfigOf({ intent: { on: false } }).on, false)
})

test('one read per turn, and nothing in a group, a subagent, a task, or a professional chat', async t => {
  const several = setup(t)
  await several.step({ step: 2 })
  assert.equal(several.calls.length, 0, 'a later step of a turn is not the turn start')
  await several.step()
  await several.step()
  assert.equal(several.calls.length, 1, 'the same turn reads once')
  assert.equal(Object.values(several.rt.state.intents).length, 1)
  const group = setup(t)
  group.rt.groupOwners.set('group', { botId: 'anbot', roomId: 'r' })
  await group.step({ agent: { id: 'group', session: group.session } })
  assert.equal(group.calls.length, 0, 'a group chat is not read')
  const child = setup(t)
  await child.step({ agent: { id: 'child', session: child.session } })
  assert.equal(child.calls.length, 0, 'a subagent is not read')
  const task = setup(t, { taskSession: true })
  await task.step({ agent: { id: 'task', session: task.session } })
  assert.equal(task.calls.length, 0, 'a background task is not read')
  const pro = setup(t)
  await pro.step({ agent: { id: 'writer', session: pro.session } })
  assert.equal(pro.calls.length, 0, 'a professional Bot’s private chat is not read')
})

test('turned off, over the daily cap, or read-only, the reader does not run', async t => {
  const off = setup(t, { patch: { intent: { on: false } } })
  await off.step()
  assert.equal(off.calls.length, 0)
  const today = new Date().toISOString().slice(0, 10)
  const capped = setup(t, { intent: { on: true, tokensPerDay: 300, day: today, used: 0 } })
  await capped.step()
  assert.equal(capped.calls.length, 1)
  assert.equal(capped.rt.state.intent.used, 420)
  await capped.step({ turn: 2 })
  assert.equal(capped.calls.length, 1, 'the cap stops the next turn')
  const zero = setup(t, { intent: { on: true, tokensPerDay: 0, day: today, used: 0 } })
  await zero.step()
  assert.equal(zero.calls.length, 0)
  const held = setup(t, { readOnly: 'another host holds the team' })
  await held.step()
  assert.equal(held.calls.length, 0)
  assert.equal(intentUsedToday({ intent: { day: '2000-01-01', used: 10 } }, 'UTC') === 0, true, 'a new day starts at zero')
})

test('the user correction is kept and wins on open and closed works', async t => {
  const { rt, events, step } = setup(t)
  await step()
  const id = events[0].data.id
  rt.state.works.w1 = { id: 'w1', from: 'anbot', to: 'lead', intent: rt.intentWorkOf(id) }
  rt.state.closedWorks.c1 = { id: 'c1', status: 'closed', at: Date.now(), intent: rt.intentWorkOf(id) }
  const answer = await rt.intentCorrect({ intentId: id, text: '不是本周，是下周；做成一页表格' })
  assert.equal(answer.intent.corrected, true)
  assert.deepEqual(answer.intent.corrections, ['不是本周，是下周；做成一页表格'])
  assert.equal(rt.state.works.w1.intent.corrected, true)
  assert.deepEqual(rt.state.works.w1.intent.corrections, ['不是本周，是下周；做成一页表格'])
  assert.equal(rt.state.closedWorks.c1.intent.corrected, true)
  assert.equal(events.at(-1).type, 'plugin:anbot/intent-correction', 'the correction is a line in the session too')
  assert.equal(events.at(-1).data.text, '不是本周，是下周；做成一页表格')
  const item = intentItemOf(events[0], rt.state.intents)
  assert.equal(item.corrected, true)
  assert.deepEqual(item.corrections, ['不是本周，是下周；做成一页表格'])
  await assert.rejects(rt.intentCorrect({ intentId: 'nope', text: 'x' }), /No such intent/)
  const chat = setup(t, { reply: JSON.stringify({ version: 1, kind: 'chat' }) })
  await chat.step()
  await assert.rejects(chat.rt.intentCorrect({ intentId: Object.keys(chat.rt.state.intents)[0], text: 'x' }), /Only a task card/)
})

test('the config and usage read and write, and the daily limit clears by day', async t => {
  const { rt } = setup(t)
  const config = rt.intentConfig({ botId: 'anbot' })
  assert.equal(config.on, true)
  assert.equal(config.tokensPerDay, INTENT_DAILY_TOKENS)
  assert.equal(config.applies, true)
  assert.equal(rt.intentConfig({ botId: 'writer' }).applies, false)
  const usage = rt.intentUsage()
  assert.equal(usage.used, 0)
  assert.equal(usage.remaining, INTENT_DAILY_TOKENS)
  const written = await rt.intentSet({ on: false, tokensPerDay: 1_000 })
  assert.equal(written.on, false)
  assert.equal(written.tokensPerDay, 1_000)
  await assert.rejects(rt.intentSet({ on: 'yes' }), /on or off/)
  await assert.rejects(rt.intentSet({ tokensPerDay: 1.5 }), /whole number/)
  await rt.intentSet({ on: true })
  assert.equal(rt.intentConfig({}).on, true)
})

test('the work detail shows the intent six fields', () => {
  const state = team()
  const intent = {
    id: 'i1', kind: 'task', at: 1, sessionId: 'anbot', wants: '整理一页', object: '进度',
    constraints: ['one page'], missing: ['deadline'], lead: { botId: 'lead', reason: 'Owns it' },
    risks: ['stale'], tokens: 12, corrected: true, corrections: ['下周'],
  }
  state.works.w1 = { id: 'w1', from: 'anbot', to: 'lead', open: [], results: [], at: 2, intent }
  const activity = buildTeamActivity({ state, now: 3, timeZone: 'UTC' })
  const detail = buildTaskDetail({ state, activity, taskId: 'handoff:w1', now: 3 })
  assert.deepEqual(detail.intent, {
    id: 'i1', at: 1, sessionId: 'anbot', wants: '整理一页', object: '进度',
    constraints: ['one page'], missing: ['deadline'], lead: { botId: 'lead', reason: 'Owns it' },
    risks: ['stale'], tokens: 12, corrected: true, corrections: ['下周'],
  })
})

function channelSetup(t, seed) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-intent-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(seed))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.apiRoute = route; return register(route) }
  const rt = createRuntime(ctx, { home, diagnosticsFile: false })
  const call = async (endpoint, payload = {}) => (await ctx.apiRoute.fetch(new Request('http://localhost/api/bot', {
    method: 'POST', body: JSON.stringify({ endpoint, payload }),
  }))).json()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { home, rt, call }
}

test('the four channel endpoints read and write, and a correction reaches a work', async t => {
  const seed = team()
  seed.intents.i1 = {
    id: 'i1', kind: 'task', sessionId: 'anbot', at: 1, wants: '旧说法', object: '进度',
    constraints: [], missing: [], lead: { botId: 'lead', reason: 'Owns it' }, risks: [], tokens: 5, corrections: [],
  }
  seed.works.w1 = { id: 'w1', from: 'anbot', to: 'lead', open: [], results: [], at: 2, intent: { id: 'i1', kind: 'task', wants: '旧说法', object: '进度', constraints: [], missing: [], lead: { botId: 'lead', reason: 'Owns it' }, risks: [], tokens: 5, corrected: false, corrections: [] } }
  const { home, rt, call } = channelSetup(t, seed)
  const config = await call('intent-config', { botId: 'anbot' })
  assert.equal(config.ok, true, JSON.stringify(config))
  assert.equal(config.value.on, true)
  assert.equal(config.value.applies, true)
  const usage = await call('intent-usage')
  assert.equal(usage.ok, true)
  assert.equal(usage.value.used, 0)
  const set = await call('intent-set', { on: false, tokensPerDay: 2_000 })
  assert.equal(set.ok, true)
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.equal(saved.intent.on, false)
  assert.equal(saved.intent.tokensPerDay, 2_000)
  const corrected = await call('intent-correct', { intentId: 'i1', text: '新说法' })
  assert.equal(corrected.ok, true, JSON.stringify(corrected))
  assert.equal(corrected.value.intent.corrected, true)
  assert.deepEqual(corrected.value.intent.corrections, ['新说法'])
  assert.equal(rt.intentWorkOf('i1').corrected, true)
  const savedAgain = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.equal(savedAgain.works.w1.intent.corrected, true)
  assert.deepEqual(savedAgain.works.w1.intent.corrections, ['新说法'])
  // The endpoints are the user's; no Bot tool corrects an intent.
  assert.equal(rt.teamTools.some(tool => tool.name.includes('intent')), false)
})
