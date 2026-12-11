import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeAttachments, fakeContext } from './fake-ctx.js'

// A Bot that is busy with its own turn must not settle an API Run queued behind it:
// the Run settles only on the turn that carries its own user/message.
function createHarness() {
  const home = mkdtempSync(join(tmpdir(), 'dsb-run-turn-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1,
    mainBotIds: ['b1'],
    bots: { b1: { id: 'b1', name: 'Chief', role: 'Lead', createdAt: 1 } },
    rooms: {},
    exchanges: [],
    exchangeTurns: {},
    revision: 1,
  }))

  const sessions = new Map()
  const agents = new Map()
  const prompted = []
  let seq = 0

  const ensure = (sid) => {
    let session = sessions.get(sid)
    if (session !== undefined) return session
    const events = []
    session = {
      id: sid,
      seq: 1,
      events,
      snapshotEvents: () => [...events],
      requestHeader: () => ({ config: { provider: 'mock' } }),
      header: { cwd: home },
    }
    sessions.set(sid, session)
    agents.set(sid, {
      id: sid,
      session,
      status: 'running',
      inbox: { nextStep: [], nextTurn: [] },
    })
    return session
  }

  const emit = (sid, type, data) => {
    const session = ensure(sid)
    const event = { type, seq: ++seq, time: Date.now(), data }
    session.events.push(event)
    session.seq = Math.max(session.seq, seq + 1)
    for (const listener of ctx.listeners.get('session/event') ?? []) listener(session, event)
  }
  const discard = (sid, message) => {
    ensure(sid)
    for (const listener of ctx.listeners.get('agent/inbox/discarded') ?? []) {
      listener({ agent: agents.get(sid), message })
    }
  }
  const claim = (sid, message, turn) => {
    ensure(sid)
    for (const listener of ctx.listeners.get('agent/inbox/claimed') ?? []) {
      listener({ agent: agents.get(sid), message, turn })
    }
  }

  const control = {
    // 'deliver' completes a turn like DSH does; 'hold' leaves the prompt queued.
    mode: 'deliver',
    fail: undefined,
  }
  const answer = (sid, turn, text) => {
    emit(sid, 'assistant/message', {
      turn,
      message: { content: [{ type: 'text', text }] },
      usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 },
    })
    emit(sid, 'turn/end', { turn, reason: { kind: 'completed' } })
  }

  const ctx = fakeContext({ services: { attachments: fakeAttachments(home), agents } })
  ctx.workspaceRegistry = { get: () => undefined, list: () => [] }
  ctx.sessions = { flush: async () => {}, rename: async () => {} }
  ctx.sessionController = {
    resolveAgent: async (sid) => ({ agent: agents.get(ensure(sid).id) }),
    page: async ({ address }) => ({ records: ensure(address.sessionId).events.map(event => ({ event })), hasMore: false }),
    prompt: async ({ requestId, sessionId, content }) => {
      prompted.push({ requestId, sessionId, content })
      if (control.fail !== undefined) throw Object.assign(new Error(control.fail.message), { code: control.fail.code })
      if (control.mode === 'hold') return
      const text = (content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n')
      emit(sessionId, 'user/message', { content, source: { kind: 'user', rpcId: requestId } })
      setImmediate(() => {
        emit(sessionId, 'turn/start', { turn: 1 })
        answer(sessionId, 1, `Echo: ${text}`)
      })
    },
  }

  const rt = createRuntime(ctx, { home })
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { home, ctx, rt, emit, discard, claim, control, prompted, agents, stop }
}

async function setup(t) {
  const h = createHarness()
  t.after(h.stop)
  await h.rt.load()
  const view = await h.rt.apiEndpoint('api-set', { enabled: true, port: 0 })
  const { token } = await h.rt.apiEndpoint('api-token-create', {
    name: 'Runner', scopes: ['read', 'message'], targetScope: 'all_public',
  })
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const send = (body) => fetch(`${view.baseUrl}/v1/bots/b1/messages`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  const getRun = async (runId) => fetch(`${view.baseUrl}/v1/runs/${runId}`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then(response => response.json())
  return { h, view, token, headers, send, getRun }
}

const waitFor = async (check, ms = 2_000) => {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value !== undefined && value !== false) return value
    if (Date.now() > deadline) return value
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('a Run queued behind a running turn is not completed by that turn', async (t) => {
  const { h, send, getRun } = await setup(t)

  // The Bot is busy with its own turn 1 when the API message is queued behind it.
  h.emit('b1', 'turn/start', { turn: 1 })
  h.emit('b1', 'user/message', { content: [{ type: 'text', text: 'Earlier request' }], source: { kind: 'user', rpcId: 'desktop:1' } })
  h.control.mode = 'hold'
  const response = await send({ text: 'Do the API task', wait: 0 })
  assert.equal(response.status, 202)
  const created = await response.json()
  assert.equal(created.status, 'queued')

  // Turn 1 finishes with its own answer.
  h.emit('b1', 'assistant/message', {
    turn: 1,
    message: { content: [{ type: 'text', text: 'Answer for the earlier request' }] },
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 },
  })
  h.emit('b1', 'turn/end', { turn: 1, reason: { kind: 'completed' } })

  const afterOtherTurn = await getRun(created.runId)
  assert.notEqual(afterOtherTurn.status, 'completed', 'a foreign turn/end must not settle this Run')
  assert.equal(afterOtherTurn.error, null)
  assert.equal(afterOtherTurn.output.text, '', 'a foreign turn must not write into this Run')

  // The Bot now runs the queued message in its own turn 2.
  const requestId = h.prompted.at(-1).requestId
  h.emit('b1', 'turn/start', { turn: 2 })
  h.emit('b1', 'user/message', { content: [{ type: 'text', text: 'Do the API task' }], source: { kind: 'user', rpcId: requestId } })
  h.emit('b1', 'assistant/message', {
    turn: 2,
    message: { content: [{ type: 'text', text: 'API task done' }] },
    usage: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0 },
  })
  h.emit('b1', 'turn/end', { turn: 2, reason: { kind: 'completed' } })

  const done = await getRun(created.runId)
  assert.equal(done.status, 'completed')
  assert.equal(done.output.text, 'API task done')
  assert.equal(done.usage.calls, 1)
  assert.notEqual(done.startedAt, null, 'a started Run records startedAt')
})

test('a Run refused by a pre-step gate before its message is logged fails and the next Run completes', async (t) => {
  const { h, send, getRun } = await setup(t)

  h.control.mode = 'hold'
  const response = await send({ text: 'Refused by a gate', wait: 0 })
  assert.equal(response.status, 202)
  const created = await response.json()
  assert.equal(created.status, 'queued')

  // DSH opens the turn and claims the message, then a pre-step gate rejects the step:
  // no user/message is ever logged and the turn ends blocked.
  const requestId = h.prompted.at(-1).requestId
  h.emit('b1', 'turn/start', { turn: 1 })
  h.claim('b1', { id: 'm_blocked', content: [{ type: 'text', text: 'Refused by a gate' }], source: { kind: 'user', rpcId: requestId } }, 1)
  h.emit('b1', 'turn/end', { turn: 1, reason: { kind: 'blocked' } })

  const failed = await waitFor(async () => {
    const run = await getRun(created.runId)
    return run.status !== 'queued' ? run : undefined
  })
  assert.equal(failed?.status, 'failed')
  assert.equal(failed.error.code, 'api/not-delivered')
  assert.equal(failed.output.text, '')

  // The same Bot still answers the next Run.
  h.control.mode = 'deliver'
  const second = await send({ text: 'Second try', wait: 5 })
  assert.equal(second.status, 200)
  const done = await second.json()
  assert.equal(done.status, 'completed')
  assert.equal(done.output.text, 'Echo: Second try')
})

test('a Run fails with a clear code when the message is discarded before a turn runs it', async (t) => {
  const { h, send, getRun } = await setup(t)

  h.control.mode = 'hold'
  const response = await send({ text: 'Never delivered', wait: 0 })
  assert.equal(response.status, 202)
  const created = await response.json()
  assert.equal(created.status, 'queued')
  assert.equal((await getRun(created.runId)).status, 'queued')

  // The user stops the Bot while the message still waits in the inbox.
  const requestId = h.prompted.at(-1).requestId
  h.discard('b1', { id: 'm_queued', content: [{ type: 'text', text: 'Never delivered' }], source: { kind: 'user', rpcId: requestId } })

  const failed = await waitFor(async () => {
    const run = await getRun(created.runId)
    return run.status === 'failed' ? run : undefined
  })
  assert.equal(failed?.status, 'failed')
  assert.equal(failed.error.code, 'api/not-delivered')
  assert.match(failed.error.message, /discarded/i)
})

test('a Run whose delivery is rejected reports failed instead of an empty completion', async (t) => {
  const { h, send, view, token } = await setup(t)

  h.control.fail = { code: 'session/agent-busy', message: 'prompt rejected' }
  const response = await send({ text: 'Rejected', wait: 5 })
  assert.equal(response.status, 500)
  const body = await response.json()
  assert.equal(body.error.code, 'session/agent-busy')

  const list = await fetch(`${view.baseUrl}/v1/runs`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then(result => result.json())
  assert.equal(list.runs.length, 1)
  assert.equal(list.runs[0].status, 'failed')
  assert.equal(list.runs[0].error.code, 'session/agent-busy')
  assert.equal(list.runs[0].output.text, '')
})

test('a Run counts its own start once, and an empty completion says what ran', async (t) => {
  const { h, send, getRun } = await setup(t)

  // Turn 1 belongs to the desktop, not to the Run queued behind it.
  h.emit('b1', 'turn/start', { turn: 1 })
  h.emit('b1', 'user/message', { content: [{ type: 'text', text: 'Earlier request' }], source: { kind: 'user', rpcId: 'desktop:1' } })
  h.control.mode = 'hold'
  const response = await send({ text: 'Do the API task', wait: 0 })
  assert.equal(response.status, 202)
  const created = await response.json()

  // The Run's own turn runs empty: one start, one end, no text and no tool call.
  const requestId = h.prompted.at(-1).requestId
  h.emit('b1', 'turn/start', { turn: 2 })
  h.emit('b1', 'user/message', { content: [{ type: 'text', text: 'Do the API task' }], source: { kind: 'user', rpcId: requestId } })
  // A second start of the same turn (a resumed step) is not a new start.
  h.emit('b1', 'turn/start', { turn: 2 })
  h.emit('b1', 'turn/end', { turn: 2, reason: { kind: 'completed' } })

  const done = await waitFor(async () => {
    const run = await getRun(created.runId)
    return run.status === 'completed' ? run : undefined
  })
  assert.equal(done?.status, 'completed')
  assert.equal(done.output.text, '')
  const entry = (await h.rt.diagnostics.entries()).find(item => item.code === 'api/empty-completion')
  assert.ok(entry, 'the empty completion is in the diagnostics')
  assert.deepEqual(entry.metrics, { turns: 1, tools: 0, calls: 0, outputTokens: 0 })
  assert.match(await h.rt.diagnostics.logText(), /api\/empty-completion.*\{turns=1 tools=0 calls=0 outputTokens=0\}/)
})
