import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'

// A Bot's own chat whose stored log DSH cannot open must not lock the Bot out: the send
// fails as SESSION_RESET, the damaged part is set aside whole — archived and listed as an
// earlier part, never deleted — and the next message goes on in a fresh part.

const TEAM = {
  version: 1,
  mainBotIds: ['chief'],
  revision: 1,
  bots: {
    chief: { id: 'chief', name: 'Chief', role: 'Boss', sessionId: 'chief', createdAt: 1 },
    eng: { id: 'eng', name: 'Engineer', role: 'Dev', sessionId: 'eng-1', createdAt: 2 },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

const corruptError = sessionId => Object.assign(
  new Error(`resume failed for session "${sessionId}": SessionQueryError: stored session "${sessionId}" is corrupt: stored log is corrupt: SessionFormatError: tool/result is outside an open turn (raw log: ~/.ds-bot/sessions/x/session.v4.jsonl.zstd)`),
  { code: 'gateway/internal' },
)

async function start(t, seed = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-recover-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(seed))
  const ctx = fakeContext()
  const broken = new Set(['eng-1', 'grp-1'])
  const agents = new Map()
  const created = []
  const archived = []
  const prompts = []
  const makeAgent = (sessionId) => {
    const events = []
    agents.set(sessionId, {
      id: sessionId,
      status: 'idle',
      session: {
        id: sessionId,
        header: { cwd: home },
        requestHeader: () => undefined,
        deriveMessages: () => [],
        append(type, data, opts) {
          const event = { type, seq: events.length, time: Date.now(), data, ...opts }
          events.push(event)
          return event
        },
        snapshotEvents: () => [...events],
      },
      events,
      inbox: { nextStep: [], nextTurn: [], remove: () => false },
      followup: message => { events.push({ type: 'user/message', seq: events.length, data: { content: message.content, source: message.source } }) },
      steer: message => { events.push({ type: 'user/message', seq: events.length, data: { content: message.content, source: message.source } }) },
      injected: [],
      inject: message => { agents.get(sessionId).injected.push(message); events.push({ type: 'user/message', seq: events.length, data: { content: message.content, source: message.source } }) },
      cancel: () => {},
      async whenIdle() {},
      async runMaintenance(fn) { return fn(AbortSignal.timeout(10_000)) },
      ctx: { tools: { register: () => () => {} }, effect: () => {}, on: () => () => {} },
    })
    return agents.get(sessionId)
  }
  makeAgent('chief')
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async id => { archived.push(String(id)) },
    },
    sessionController: {
      create: async () => {
        const sessionId = `fresh-${created.length + 1}`
        created.push(sessionId)
        return { sessionId }
      },
      resolveAgent: async sessionId => {
        if (broken.has(sessionId)) throw corruptError(sessionId)
        return { agent: agents.get(sessionId) ?? makeAgent(sessionId) }
      },
      selectModel: async () => {},
      prompt: async (request) => {
        if (broken.has(request.sessionId)) throw corruptError(request.sessionId)
        prompts.push({ sessionId: request.sessionId, content: request.content })
        return { accepted: true }
      },
      page: async ({ address }) => {
        if (broken.has(address.sessionId)) throw Object.assign(new Error(`session "${address.sessionId}": stored log is corrupt`), { code: 'session/corrupt' })
        return { records: [], hasMore: false }
      },
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => true, messageProjections: [] },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  await rt.load()
  t.after(async () => {
    await ctx.dispose()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  })
  const call = async (endpoint, payload = {}) => (await route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST',
    body: JSON.stringify({ endpoint, payload }),
  }))).json()
  return { ctx, rt, call, created, archived, prompts, agents }
}

test('a damaged chat Session fails the send as SESSION_RESET, is set aside as an earlier part, and the next message goes on', async (t) => {
  const { rt, call, created, archived, prompts, agents } = await start(t)

  const first = await call('send', { sessionId: 'eng', text: 'Hello there' })
  assert.equal(first.ok, false, 'the send into the damaged Session fails')
  assert.equal(first.error.code, 'SESSION_RESET')
  assert.match(first.error.message, /new conversation/i)

  // The damaged part stops being the Bot's current one but stays in its history, and
  // its log is archived, never deleted.
  assert.notEqual(rt.chatOf('eng'), 'eng-1')
  assert.equal(rt.chatOf('eng'), created.at(-1))
  const bot = rt.botOf('eng')
  assert.deepEqual((bot.segments ?? []).map(segment => [segment.sessionId, segment.fallback]), [['eng-1', 'corrupt']])
  assert.deepEqual(archived, ['eng-1'])

  // The fresh part carries the notice the chat shows and the Bot reads.
  const fresh = agents.get(bot.sessionId)
  const notice = fresh?.events.find(event => event.type === 'user/message' && event.data?.source?.role === 'reset')
  assert.ok(notice, 'the fresh conversation carries a notice about the damaged log')
  assert.match(notice.data.content.map(block => block.text ?? '').join(''), /damaged/i)

  // The next message goes on in the fresh part, without a reset this time.
  const next = await call('send', { sessionId: 'eng', text: 'Again' })
  assert.equal(next.ok, true)
  assert.equal(prompts.at(-1).sessionId, bot.sessionId)

  // The earlier part stays listed and reads as lost instead of failing to load.
  const page = await call('earlier', { sessionId: bot.sessionId })
  assert.equal(page.ok, true)
  assert.equal(page.value.items.some(item => item.kind === 'lost'), true)
})

test('a message from another Bot into the damaged chat fails as SESSION_RESET and the chat recovers the same way', async (t) => {
  const { rt, created, archived } = await start(t)
  await assert.rejects(
    () => rt.deliver({ fromId: 'chief', toId: 'eng', role: 'request', text: 'Please work on it' }),
    error => error?.code === 'SESSION_RESET',
  )
  assert.equal(rt.chatOf('eng'), created.at(-1))
  assert.deepEqual(archived, ['eng-1'])
})

test('a damaged group Session is left to its group, which recovers it on its own', async (t) => {
  const seed = {
    ...TEAM,
    bots: { ...TEAM.bots, eng: { ...TEAM.bots.eng, sessionId: 'eng-1' } },
    rooms: { r1: { id: 'r1', name: 'Ops', members: ['eng'], admin: 'eng', mode: 'admin', named: true, sessions: { eng: 'grp-1' } } },
  }
  const { rt, archived } = await start(t, seed)
  await assert.rejects(
    () => rt.deliver({ fromId: 'chief', toId: 'eng', sessionId: 'grp-1', role: 'room', roomId: 'r1', text: 'x' }),
    error => error?.code !== 'SESSION_RESET',
  )
  assert.equal(rt.roomOf('r1').sessions.eng, 'grp-1', 'the group keeps its own recovery')
  assert.equal(rt.chatOf('eng'), 'eng-1', 'the Bot\'s own chat is untouched')
  assert.equal(archived.includes('eng-1'), false)
})
