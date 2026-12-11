import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { createRuntime } from '../index.js'
import { install as installParts } from '../src/features/checkpoints/host/parts.js'
import { fakeContext } from './fake-ctx.js'

// A fresh part the user asks for (issue #43): the conversation moves on and the Bot
// keeps its identity. These tests drive the real DSH agent loop, so the part that opens
// is a real Session: the handoff package it starts with, the earlier Session archived,
// and the memory review that runs before the part moves on.

const waitFor = async (predicate, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  return predicate()
}

const NOTE_SECTIONS = ['Goals', 'Constraints and preferences', 'Progress', 'Decisions', 'Facts to keep', 'Open threads', 'Next step', 'Where to look']
const validNote = marker => NOTE_SECTIONS.map(name => '## ' + name + '\n- ' + marker).join('\n\n')
const REVIEW_REPLY = '{"changes":[{"op":"add","text":"The user keeps launch notes in a single document.","always":true}]}'

// A team of one Main Bot whose chat is 'm1'; the new part DSH creates is 'part-N'.
async function team(t, { review = 'ok', contextWindow = 200_000 } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-new-part-'))
  const root = new Context()
  await mountAgentLoopTestDependencies(root)
  await root.plugin(TokenMeter)
  await root.plugin(BasicCompactionEngine)

  const calls = []
  const archived = []
  let partCounter = 0

  class Adapter extends LlmAdapter {
    providerInfo() { return { id: 'mock', name: 'mock' } }
    async listModels() { return [{ id: 'm', name: 'm', inputModalities: ['text'] }] }
    async resolveModel(provider, id) {
      return {
        provider, id, name: id, inputModalities: ['text'],
        context: { contextWindow }, defaultMaxTokens: 4_000,
        reasoning: { defaultEffort: 'off', efforts: [{ id: 'off', name: 'Off' }] },
      }
    }
    async *stream(req) {
      const sys = req.system ?? ''
      const last = (req.messages?.at(-1)?.content ?? []).map(block => block.text ?? '').join('\n')
      // The memory review reads the part before it moves on.
      if (sys.includes('long-term memory of one')) {
        calls.push({ kind: 'review', sys, text: last })
        if (review === 'fail') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'review unavailable' } } }
          return
        }
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: REVIEW_REPLY }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: REVIEW_REPLY } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      if (req.purpose === 'compaction') {
        const note = /handoff note/i.test(last)
        calls.push({ kind: note ? 'note' : 'compaction', text: last })
        const text = note ? validNote('new-part-note') : '- Done: earlier turns summarized'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const step = calls.filter(call => call.kind === 'turn').length + 1
      calls.push({ kind: 'turn', step, sessionId: req.sessionId })
      const text = 'LAUNCH_PLAN_ANSWER ' + step
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }

  root.llm.registerAdapter(['mock'], new Adapter())
  await mountAgentLoopTestHarness(root)
  const { agents } = await new Promise(resolve => root.inject(['agents'], resolve))

  root.provide('sessionTitle', { setTitle: async () => {}, rename: async () => {} })
  root.provide('workspaceRegistry', {
    archiveSession: async id => { archived.push(String(id)) },
    unarchiveSession: async () => {},
    resolveByPath: async () => ({ id: 'ws-1', path: home }),
    create: async () => ({ id: 'ws-1', path: home }),
    get: () => ({ id: 'ws-1', path: home }),
    list: () => [{ id: 'ws-1', path: home }],
    listAll: async () => [{ id: 'ws-1', path: home }],
  })
  root.provide('connection', { fetch: { register: () => () => {} } })
  root.provide('sessionController', {
    resolveAgent: async id => ({ agent: agents.get(id) }),
    selectModel: async () => {},
    page: async ({ address, beforeSeq, throughSeq, maxMessages = 200 }) => {
      const events = agents.get(address.sessionId)?.session?.snapshotEvents?.() ?? []
      const filtered = events.filter(event =>
        (throughSeq === undefined || event.seq <= throughSeq)
        && (beforeSeq === undefined || event.seq < beforeSeq))
      const slice = filtered.slice(-maxMessages)
      return { records: slice.map(event => ({ event })), hasMore: filtered.length > slice.length }
    },
    create: async ({ cwd }) => {
      const id = 'part-' + (++partCounter)
      const created = await agents.create({
        sessionId: id,
        agentOptions: { provider: 'mock', model: 'm', maxTokens: 4_000, reasoningEffort: 'off' },
        meta: { cwd: cwd ?? home },
      })
      return { sessionId: id, agent: created.agent }
    },
  })
  await new Promise(resolve => root.inject(['sessionTitle', 'workspaceRegistry', 'connection', 'sessionController'], resolve))

  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1,
    workspaceId: 'ws-1',
    mainBotIds: ['m1'],
    revision: 1,
    // The reader spends a model call before each user turn; these tests are not about it.
    intent: { on: false },
    bots: { m1: { id: 'm1', sessionId: 'm1', name: 'Chief', role: 'Chief', instructions: '', createdAt: 1, model: 'mock/m' } },
    rooms: {},
    exchanges: [],
    exchangeTurns: {},
    questions: {},
  }))

  const rt = createRuntime(root, { home, scheduleAttachWaitMs: 0 })
  await rt.load()
  // The memory review answers on the Bot's own model; this catalog is the mock adapter.
  rt.desiredModel = async () => 'mock/m'
  const { agent } = await agents.create({
    sessionId: 'm1',
    agentOptions: { provider: 'mock', model: 'm', maxTokens: 4_000, reasoningEffort: 'off' },
    meta: { cwd: home },
  })
  t.after(async () => {
    await root.fiber.dispose()
    removeHome(home)
  })

  const runTurn = async (text, target = agent) => {
    const done = new Promise((resolve) => {
      const off = root.on('agent/status', ({ agent: inner, status }) => {
        if (inner.id === target.id && status === 'idle') { off(); resolve() }
      })
    })
    target.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await done
  }

  return { root, rt, agent, agents, calls, archived, runTurn, home }
}

test('new part: the Bot keeps its identity and opens on the handoff package with its memory reviewed first', async (t) => {
  const { rt, agent, agents, calls, archived, runTurn, home } = await team(t)
  await runTurn('Keep the launch notes in one document, please.')

  const started = await rt.startFreshPart({ botId: 'm1' })
  assert.equal(started.started, true)
  assert.equal(started.review, 'done', 'the memory of the part is reviewed before it moves on')
  assert.equal(await waitFor(() => rt.chatOf('m1') === 'part-1' && !rt.isSwitchingPart('m1')), true, 'the chat moves on to a fresh part')

  // Before the part moved on: the review read this part, then the note was written from it.
  const order = calls.map(call => call.kind)
  const review = order.indexOf('review')
  const note = order.indexOf('note')
  assert.ok(review >= 0, 'the review runs')
  assert.ok(note >= 0, 'the handoff note is written')
  assert.ok(review < note, 'memory is reviewed before the note and the switch')
  assert.match(calls[review].text, /launch notes/, 'the review reads what the part holds')
  assert.ok((readFileSync(join(home, 'memory', 'bots', 'm1', 'MEMORY.md'), 'utf8') ?? '').includes('launch notes in a single document'), 'what the review kept is in the Bot memory')

  // The new part opens with the handoff package: the note, the recent messages, where the rest is.
  const fresh = agents.get('part-1')
  const first = fresh.session.snapshotEvents().find(event => event.type === 'user/message')
  const text = first.data.content.map(block => block.text ?? '').join('\n')
  assert.match(text, /\[Handoff · part 2\]/, 'the package numbers the part it opens')
  assert.match(text, /the user asked for a fresh part/, 'the package says why the part moved on')
  assert.match(text, /## Handoff note/)
  assert.match(text, /new-part-note/, 'the note the model wrote is in the package')
  assert.match(text, /## Latest messages \(oldest first\)/)
  assert.match(text, /Keep the launch notes in one document/, 'the messages of the part come along')
  assert.match(text, /read_own_chat searches every part/, 'the package says where the rest stays')

  // The earlier part is archived whole, not deleted, and the Bot is still the same Bot.
  assert.ok(archived.includes('m1'), 'the earlier part is archived')
  assert.equal(rt.botOf('m1').name, 'Chief', 'the Bot keeps its identity')
  assert.equal(rt.chatOf('m1'), 'part-1', 'the Bot chat is the fresh part')
  assert.deepEqual(rt.botOf('m1').segments?.map(part => part.sessionId), ['m1'], 'the earlier part stays on record')

  // The fresh part runs on the Bot's own model, never the earlier part's leftovers.
  assert.equal(fresh.session.requestHeader?.()?.config?.model ?? 'm', 'm')

  // And the conversation goes on there.
  const answersBefore = calls.filter(call => call.kind === 'turn').length
  await runTurn('Which document holds the launch notes?', fresh)
  assert.ok(calls.filter(call => call.kind === 'turn').length > answersBefore, 'the fresh part answers the next message')
  assert.ok(agent.id === 'm1')
})

test('new part: a failed memory review is reported, and the part still moves on with its handoff', async (t) => {
  const { rt, calls, archived, runTurn } = await team(t, { review: 'fail' })
  await runTurn('Keep the launch notes in one document, please.')

  const started = await rt.startFreshPart({ botId: 'm1' })
  assert.equal(started.started, true)
  assert.equal(started.review, 'failed', 'the user is told the review did not finish')
  assert.equal(await waitFor(() => rt.chatOf('m1') === 'part-1' && !rt.isSwitchingPart('m1')), true, 'the part moves on anyway')
  assert.ok(calls.some(call => call.kind === 'note'), 'the handoff note still carries the part')
  assert.ok(archived.includes('m1'))
})

// The click also works on a group, and says why nothing happened when there is nothing
// to move on: the entry is one place, whatever the conversation.
function lightRuntime(env) {
  const { home } = env
  const state = {
    bots: {
      b1: { id: 'b1', name: 'One', sessionId: 's-cur', segments: [] },
      b2: { id: 'b2', name: 'Two', sessionId: 's-two', segments: [] },
      bE: { id: 'bE', name: 'Empty', sessionId: 's-empty', segments: [] },
    },
    rooms: { r1: { id: 'r1', name: 'Launch', members: ['b1', 'b2'], sessions: { b1: 'g-b1', b2: 'g-b2' }, parts: [] } },
    prefs: {},
    exchanges: [],
    capabilities: { items: {} },
    switching: {},
    questions: {},
    views: {},
  }
  const live = new Map()
  const agents = new Map()
  const makeAgent = (id, seq) => ({
    id,
    status: 'idle',
    session: {
      id, seq, header: { cwd: home },
      requestHeader: () => ({ config: { provider: 'deepseek', model: 'v4' } }),
      deriveMessages: () => [],
    },
    inbox: { nextStep: [], nextTurn: [], remove() {}, prepend() {} },
    whenIdle: async () => {},
    // Hold the switch open: these tests are about what the entry starts, not the move.
    runMaintenance: () => new Promise(() => {}),
    followup: () => {},
    inject: () => {},
  })
  agents.set('s-cur', makeAgent('s-cur', 4))
  agents.set('s-two', makeAgent('s-two', 4))
  agents.set('s-empty', makeAgent('s-empty', 1))
  agents.set('g-b1', makeAgent('g-b1', 3))
  agents.set('g-b2', makeAgent('g-b2', 3))
  agents.set('g-relay', makeAgent('g-relay', 6))
  const reviewed = []
  const rt = {
    ctx: env.ctx,
    home,
    config: {},
    state,
    live,
    liveOf: (id) => {
      let entry = live.get(id)
      if (entry === undefined) live.set(id, entry = {})
      return entry
    },
    load: async () => {},
    save: async () => {},
    warn: () => {},
    readOnly: () => undefined,
    botOf: id => state.bots[id],
    roomOf: id => state.rooms[id],
    selfOf: id => ({ 's-cur': 'b1', 's-two': 'b2', 's-empty': 'bE' })[id],
    chatOf: id => state.bots[id]?.sessionId,
    sessionOfRoom: room => (room.id === 'r1' ? 'g-relay' : undefined),
    isBotSession: id => id === 's-cur' || id === 's-two' || id === 's-empty',
    isLocalAgentRef: () => false,
    isLocalAgentRoute: () => false,
    chatOwners: new Map([['s-cur', 'b1'], ['s-two', 'b2'], ['s-empty', 'bE']]),
    groupOwners: new Map([['g-b1', { botId: 'b1', roomId: 'r1' }], ['g-b2', { botId: 'b2', roomId: 'r1' }]]),
    pastOwners: new Map(),
    roomOwners: new Map([['g-relay', { roomId: 'r1' }]]),
    teamTools: [],
    groupSessionsOf: () => [],
    unreadOf: () => [],
    ensureCapabilities: async () => {},
    resolveAgent: async id => agents.get(id),
    workDirOf: () => home,
    teamFolder: () => home,
    isFolder: async () => true,
    holdImOrigin: id => 'im-origin:' + id,
    dropImOrigin: () => {},
    renewMemory: () => {},
    moveSchedules: async () => () => {},
    reviewMemoryNow: async (sessionId) => { reviewed.push(sessionId); return 'done' },
  }
  installParts(rt)
  return { rt, reviewed }
}

test('new part: one click moves on every conversation a group holds, and reviews its memory once', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsb-new-part-light-'))
  t.after(() => removeHome(home))
  const ctx = fakeContext()
  ctx.sessions = { flush: async () => {} }
  ctx.workspaceRegistry = { archiveSession: async () => {} }
  const { rt, reviewed } = lightRuntime({ ctx, home })

  const started = await rt.startFreshPart({ roomId: 'r1' })
  assert.equal(started.started, true)
  assert.equal(started.parts, 3, 'the relay Session and both members move on')
  assert.deepEqual(reviewed, ['g-relay'], 'the group memory is reviewed once, not once per member')
  assert.deepEqual(Object.keys(rt.state.switching).sort(), ['g-b1', 'g-b2', 'g-relay'])

  // A second click on a conversation already moving on waits for that one.
  const own = await rt.startFreshPart({ botId: 'b1' })
  assert.equal(own.started, true)
  assert.deepEqual(await rt.startFreshPart({ botId: 'b1' }), { started: false, reason: 'busy' })

  // One nothing has been said in, and one that is not there, move nothing on and review nothing.
  assert.deepEqual(await rt.startFreshPart({ botId: 'bE' }), { started: false, reason: 'empty' })
  assert.deepEqual(await rt.startFreshPart({ botId: 'nobody' }), { started: false, reason: 'unknown' })
  assert.deepEqual(reviewed, ['g-relay', 's-cur'], 'only a conversation that moves on is reviewed')
})
