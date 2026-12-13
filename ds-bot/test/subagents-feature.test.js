import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { removeHome } from './tmp-home.mjs'
import { fakeContext } from './fake-ctx.js'

// DSH's delegation and Agent Teams tools, the names tools.js masks and the guard refuses.
const SUBAGENTS = ['subagent', 'subagent_fork', 'subagent_codex', 'subagent_claude_code', 'list_subagent_models', 'send_message', 'interrupt_agent', 'list_agents', 'ralph', 'spawn_teammate', 'wait_agent', 'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update']
const DELEGATION_REFUSAL = 'Bots do not start subagents or teammates. Do the work yourself, or delegate it to another Bot with delegate_work.'
const SERVED = ['read', 'ask_user', 'ask_user_question', 'create_goal', ...SUBAGENTS]

const team = (plugins) => ({
  version: 1,
  mainBotIds: ['chief'],
  bots: {
    chief: { id: 'chief', sessionId: 'chief', name: 'Chief', role: 'Lead', instructions: '', createdAt: 1 },
    writer: { id: 'writer', sessionId: 'writer', name: 'Writer', role: 'Write', instructions: '', createdAt: 2 },
  },
  agents: { dsh: { id: 'dsh', name: 'DSH Agent', sessions: ['plain'], createdAt: 3 } },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  revision: 1,
  ...(plugins === undefined ? {} : { plugins }),
})

async function setup(plugins) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-subagents-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team(plugins)))
  const ctx = fakeContext({ services: {} })
  const agents = new Map()
  const hidden = []
  const created = agent => Promise.all((ctx.listeners.get('agent/created') ?? []).map(listener => listener({ agent })))
  const agentFor = async (id) => {
    if (agents.has(id)) return agents.get(id)
    const agent = {
      id,
      session: { id },
      ctx: {
        tools: {
          register: () => () => {},
          restrict: (filter) => {
            hidden.push([id, [...filter.deny]])
            return () => {}
          },
        },
        on: () => () => {},
        effect: execute => execute(),
      },
      followup: () => {},
    }
    agents.set(id, agent)
    await created(agent)
    return agent
  }
  ctx.tools.schemas = () => SERVED.map(name => ({ name }))
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash' }],
      resolveModelInfo: async () => ({}),
    },
    workspaceRegistry: {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: 'new' }),
      resolveAgent: async id => ({ agent: await agentFor(id) }),
      selectModel: async () => {},
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  await rt.load()
  const guard = (name, sessionId) => ctx.guards
    .map(check => check({ name, agent: sessionId === undefined ? undefined : { id: sessionId } }))
    .find(reason => reason !== undefined)
  const denied = id => hidden.filter(([sessionId]) => sessionId === id).flatMap(([, names]) => names)
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { rt, agentFor, denied, guard, stop }
}

const ON = { enabled: { 'anbot:subagents': true }, offFor: {} }

test('a Bot chat masks and refuses the delegation tools until the feature is switched on', async (t) => {
  const { rt, agentFor, denied, guard, stop } = await setup()
  t.after(stop)
  await agentFor('chief')
  for (const name of ['subagent', 'send_message', 'list_agents', 'team_task_create']) {
    assert.ok(denied('chief').includes(name), `${name} is masked from a Bot chat`)
    assert.equal(guard(name, 'chief'), DELEGATION_REFUSAL)
  }
  assert.equal(rt.featureEnabled('anbot:subagents'), false)
  assert.equal(rt.featureEnabledFor('chief', 'anbot:subagents'), false)
})

test('switched on, an executing Bot keeps the delegation tools and the guard lets them through', async (t) => {
  const { rt, agentFor, denied, guard, stop } = await setup(ON)
  t.after(stop)
  await agentFor('chief')
  await agentFor('writer')
  for (const name of ['subagent', 'send_message', 'list_agents', 'team_task_create']) {
    assert.ok(!denied('writer').includes(name), `${name} stays in a Bot chat`)
    assert.equal(guard(name, 'writer'), undefined)
  }
  // A Main Bot works directly by default (D-238), so the switch opens the tools to it too.
  assert.equal(guard('subagent', 'chief'), undefined)
  // Nothing else a Bot Session lacks comes back with them.
  assert.ok(denied('writer').includes('ask_user_question'))
  assert.equal(rt.featureEnabledFor('writer', 'anbot:subagents'), true)
  assert.equal(rt.featureEnabledFor('chief', 'anbot:subagents'), true)
})

test('while a Main Bot only coordinates, the work refusal comes before the open switch', async (t) => {
  const { agentFor, guard, stop } = await setup({ enabled: { 'anbot:subagents': true, 'anbot:lead-executes': false }, offFor: {} })
  t.after(stop)
  await agentFor('chief')
  assert.match(guard('subagent', 'chief'), /Anbot does not do the work/)
})

test('switched off for one Bot, only that Bot is masked and refused again', async (t) => {
  const { agentFor, denied, guard, stop } = await setup({ enabled: ON.enabled, offFor: { 'anbot:subagents': ['chief'] } })
  t.after(stop)
  await agentFor('chief')
  await agentFor('writer')
  assert.ok(denied('chief').includes('subagent'))
  assert.equal(guard('subagent', 'chief'), DELEGATION_REFUSAL)
  assert.ok(!denied('writer').includes('subagent'))
  assert.equal(guard('subagent', 'writer'), undefined)
})
