// A host for the ticket tests: the real plugin over a temporary folder, with Agents that
// only record what they are sent, offered and told to run. No model, no DSH: the test is
// the one that ends a turn, so the host's own steps are what get checked.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { createRuntime } from '../index.js'
import { fakeApproval, fakeContext } from './fake-ctx.js'
import { afterRound } from './relay-rows.js'
import { removeHome } from './tmp-home.mjs'

// The tools the test profile serves outside the team's own.
export const SERVED_TOOLS = ['read', 'bash', 'ask_user_question', 'browser_handoff', 'computer_handoff', 'workflow']

export const textBlock = content => [{ type: 'text', text: content }]
export const textOf = content => (Array.isArray(content) ? content : []).map(block => block?.text ?? '').join('\n')
const assistantText = text => ({ message: { content: textBlock(text) } })

// Anbot and a lead are Main Bots; Writer and Coder are the lead's professional Bots.
// The lead administers one group chat all four are in.
export function team(over = {}) {
  return {
    version: 1,
    mainBotIds: ['anbot', 'lead'],
    bots: {
      anbot: { id: 'anbot', name: 'Anbot', role: 'Chief', sessionId: 'anbot', createdAt: 1 },
      lead: { id: 'lead', name: 'Lead', role: 'Lead', sessionId: 'lead', createdAt: 2 },
      writer: { id: 'writer', name: 'Writer', role: 'Write', sessionId: 'writer', createdAt: 3, managers: ['lead'] },
      coder: { id: 'coder', name: 'Coder', role: 'Code', sessionId: 'coder', createdAt: 4, managers: ['lead'] },
    },
    rooms: {
      r1: {
        id: 'r1', name: 'Ops', members: ['anbot', 'lead', 'writer', 'coder'], mode: 'admin', admin: 'lead',
        sessions: { anbot: 'room-anbot', lead: 'room-lead', writer: 'room-writer', coder: 'room-coder' },
        log: [], seq: 0, seen: {},
      },
    },
    exchanges: [],
    exchangeTurns: {},
    questions: {},
    prefs: {},
    revision: 1,
    ...over,
  }
}

export async function startTicketHost(t, { state, files, approval = 'allowed-once', services = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-tickets-'))
  if (state !== undefined) writeFileSync(join(home, 'state.json'), JSON.stringify(state))
  // Other files of the data folder a test starts from, by name.
  for (const [name, content] of Object.entries(files ?? {})) writeFileSync(join(home, name), typeof content === 'string' ? content : JSON.stringify(content))
  const ctx = fakeContext({
    services: {
      approval: fakeApproval(approval),
      sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
      permissionPresets: {
        catalog: () => ({ options: [{ value: 'workspace-write', name: 'Workspace write' }], defaultPreset: 'workspace-write' }),
        resolve: name => ({ sandbox: 'workspace-write', value: name }),
        current: () => 'workspace-write',
      },
      ...services,
    },
  })
  const agents = new Map()
  const registered = new Map()
  const denied = new Map()
  // What each Session was told to run: `['followup' | 'steer' | 'inject' | 'cancel' | 'prompt', …]`.
  const agentOf = (sessionId) => {
    if (agents.has(sessionId)) return agents.get(sessionId)
    const calls = []
    const keep = (kind, message) => { calls.push([kind, message]) }
    const agent = {
      id: sessionId,
      session: { id: sessionId, requestHeader: () => undefined, snapshotEvents: () => [] },
      status: 'idle',
      calls,
      followup: message => keep('followup', message),
      steer: message => keep('steer', message),
      inject: message => keep('inject', message),
      cancel: cause => calls.push(['cancel', cause]),
      send: (message, lane) => keep(lane === 'next-step' ? 'steer' : 'followup', message),
      async whenIdle() {},
      async runMaintenance(fn) { return fn(AbortSignal.timeout(60_000)) },
      inbox: {
        nextStep: [],
        nextTurn: [],
        remove(id) {
          for (const lane of [this.nextStep, this.nextTurn]) {
            const at = lane.findIndex(message => message.id === id)
            if (at !== -1) return lane.splice(at, 1).length === 1
          }
          return false
        },
      },
      ctx: {
        tools: {
          register: (def) => { registered.set(sessionId, [...(registered.get(sessionId) ?? []), def.name]); return () => {} },
          restrict: (filter) => { denied.set(sessionId, [...(denied.get(sessionId) ?? []), [...filter.deny]]); return () => {} },
        },
        on: () => () => {},
        effect: execute => execute(),
      },
    }
    agents.set(sessionId, agent)
    return agent
  }
  ctx.tools.schemas = () => SERVED_TOOLS.map(name => ({ name }))
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: id => (id === 'w1' ? { id: 'w1', path: join(home, 'team') } : undefined),
      list: () => [{ id: 'w1', path: join(home, 'team') }],
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: `s${agents.size + 1}` }),
      resolveAgent: async id => ({ agent: agentOf(id) }),
      selectModel: async () => {},
      prompt: async (request) => { agentOf(request.sessionId).calls.push(['prompt', request]) },
      page: async () => ({ records: [], hasMore: false }),
      inspect: async () => ({ events: [] }),
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  let seq = 0
  const emit = (id, type, data) => {
    for (const listener of ctx.listeners.get('session/event') ?? []) {
      if (listener.length >= 2) listener({ id }, { type, seq: ++seq, time: Date.now(), data })
    }
  }
  const tool = (name, args, sessionId, exec = {}) => rt.teamTools.find(def => def.name === name).execute(args, { agent: { id: sessionId, session: { id: sessionId } }, ...exec })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST', body: JSON.stringify({ endpoint, payload }),
  }))).json()
  // The guard reasons the host would give a tool call in a Session, if any.
  const guardFor = (name, sessionId) => ctx.guards.map(check => check({ name, agent: { id: sessionId } })).find(reason => reason !== undefined)
  // Each Session takes up the newest message it was sent as its next turn.
  const turns = new Map()
  const open = (id, message) => {
    turns.set(id, (turns.get(id) ?? 0) + 1)
    emit(id, 'turn/start', { turn: turns.get(id) })
    emit(id, 'user/message', { content: message.content, source: message.source })
    return message
  }
  const taker = {
    // The Session starts a turn on the last message it was sent.
    take: (id) => {
      const last = agentOf(id).calls.findLast(([kind]) => kind === 'followup' || kind === 'steer')
      if (last === undefined) throw new Error(`nothing was sent to ${id}`)
      return open(id, last[1])
    },
    userTurn: (id, text) => {
      turns.set(id, (turns.get(id) ?? 0) + 1)
      emit(id, 'turn/start', { turn: turns.get(id) })
      emit(id, 'user/message', { content: textBlock(text), source: { kind: 'user' } })
    },
    say: (id, text) => emit(id, 'assistant/message', assistantText(text)),
    end: (id, reason = { kind: 'completed' }) => emit(id, 'turn/end', { turn: turns.get(id), reason }),
    // A tool the Session ran, with what came back.
    run: (id, callId, name, args, output = 'ok') => {
      emit(id, 'tool/call', { callId, name, arguments: JSON.stringify(args) })
      emit(id, 'tool/result', { callId, message: { ok: true, content: textBlock(output) } })
    },
  }
  const waitFor = async (check, ms = 3000) => {
    const until = Date.now() + ms
    while (!check() && Date.now() < until) await delay(10)
    if (!check()) throw new Error('condition not reached')
  }
  // The user's message in a group chat, and the round it starts. The round runs on
  // after the relay call returns; `read()` gives its result once the group is quiet.
  const round = (sessionId, text) => {
    emit(sessionId, 'user/message', { content: textBlock(text), source: { kind: 'user' } })
    const stop = new AbortController()
    let result
    void tool('group_relay', {}, sessionId, { callId: `relay-${++seq}`, signal: stop.signal })
      .then(value => afterRound(rt, sessionId, value))
      .then((value) => { result = value }, () => {})
    return { read: () => result, stop: () => { stop.abort(); rt.stopRoomRound?.(rt.roomOf(sessionId)?.id ?? sessionId) } }
  }
  // Loading once fills the Session-owner indexes the host filters events by.
  await tool('list_bots', {}, 'anbot')
  return { home, ctx, rt, agents, agentOf, registered, denied, emit, tool, call, guardFor, turns: taker, waitFor, round }
}
