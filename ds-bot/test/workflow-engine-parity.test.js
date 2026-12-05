// #67 engine parity: DSH's base engine and Anbot's port run the same scripts with the same
// fake services, and their six workflow/* events must match name by name, in order, with the
// same payload fields. Run ids and child ids differ per run, so those are normalized.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import BaseEngine from '@deepseek-ai/dsh-workflow-ptc'
import { removeHome } from './tmp-home.mjs'
import * as anbotEngine from '../workflow-engine.js'
import { LONG, REVIEW, SURVEY } from '../dev/workflow-scripts.mjs'

const AsyncFunction = (async () => {}).constructor
const EVENTS = ['workflow/start', 'workflow/phase', 'workflow/log', 'workflow/agent-start', 'workflow/agent-end', 'workflow/end']
const scrubbed = value => {
  if (Array.isArray(value)) return value.map(scrubbed)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === 'id' || key === 'childId' ? '<id>' : scrubbed(entry)]))
}

// A PTC runtime stand-in that executes the ordinary async function body in this process.
// The real confined process is exercised by the bench smoke; parity needs the same host
// contract and the same event order, not process isolation twice.
function fakeRuntime() {
  return {
    language: 'typescript',
    isolation: 'test',
    programFormat: 'function-body',
    sandboxMode: 'danger-full-access',
    resolve: request => ({ ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: null }),
    async run(spec) {
      const host = {}
      for (const namespace of spec.bindings) for (const [name, fn] of Object.entries(namespace.functions)) host[name] = fn
      try {
        const program = new AsyncFunction('workflowHost', spec.program)
        return { logs: [], value: await program(host) }
      } catch (error) {
        return { logs: [], error: { kind: 'exception', message: error?.stack ?? String(error) } }
      }
    },
  }
}

function fakeSubagents() {
  let children = 0
  return {
    getProvider: provider => (provider === 'spawn' ? { id: 'spawn' } : undefined),
    async startActivation(request) {
      const childId = `child-${++children}`
      return {
        childId,
        result: Promise.resolve({ output: [{ type: 'text', text: `done: ${request.prompt}` }], stopReason: 'completed' }),
        dispose: async () => {},
      }
    },
  }
}

async function engineContext(engine, config = {}) {
  const ctx = new Context()
  const cwd = mkdtempSync(join(tmpdir(), 'ds-bot-engine-parity-'))
  const registrations = []
  ctx.provide('subagents', fakeSubagents())
  ctx.provide('ptcRuntime', fakeRuntime())
  ctx.provide('sandboxPolicy', {
    defaultMode: 'danger-full-access',
    resolve: () => ({ mode: 'danger-full-access', sessionId: 'parent-session' }),
  })
  ctx.provide('workingDirectory', { ensure: async () => cwd })
  ctx.provide('dsBotWorkflowEngine', {
    register: info => { registrations.push(info); return () => {} },
    view: () => ({ engine: registrations.at(-1) ?? null, instances: registrations.length }),
  })
  const events = []
  for (const name of EVENTS) ctx.on(name, (info, payload) => { events.push([name, { info, payload }]) })
  if (engine === 'anbot') await ctx.plugin(anbotEngine, config)
  else await ctx.plugin(BaseEngine, { provider: 'spawn', ...config })
  const instance = ctx.get('workflowEngine')
  return {
    ctx,
    instance,
    events,
    registrations,
    stop: async () => {
      await ctx.fiber.dispose()
      removeHome(cwd)
    },
  }
}

const PARENT = { id: 'parent', session: { id: 'parent-session' } }

async function runScript(engine, script) {
  const fixture = await engineContext(engine)
  const run = fixture.instance.start({
    script: script.script,
    meta: script.meta,
    ...script.args === undefined ? {} : { args: script.args },
    parent: PARENT,
  })
  const result = await run.result
  await run.dispose()
  const events = fixture.events.map(([name, { info, payload }]) => [name, scrubbed({ ...info, id: info.id }), scrubbed(payload)])
  await fixture.stop()
  return { events, stopReason: result.stopReason, agentsStarted: result.agentsStarted }
}

const SCRIPT_CASES = [
  ['SURVEY', SURVEY],
  ['LONG', LONG],
  ['REVIEW', REVIEW],
]

for (const [label, script] of SCRIPT_CASES) {
  test(`${label} emits the same workflow/* events under both engines`, async () => {
    const base = await runScript('base', script)
    const anbot = await runScript('anbot', script)
    assert.equal(base.stopReason, 'completed')
    assert.equal(anbot.stopReason, 'completed')
    assert.equal(anbot.agentsStarted, base.agentsStarted)
    assert.deepEqual(anbot.events, base.events)
  })
}

const REJECTED = [
  ['meta without a name', { meta: { description: 'x' }, script: 'return 1' }, 'META_INVALID'],
  ['meta with an unknown field', { meta: { name: 'x', description: 'y', extra: true }, script: 'return 1' }, 'META_INVALID'],
  ['a body carrying export const meta', { meta: { name: 'x', description: 'y' }, script: 'export const meta = {}' }, 'SCRIPT_PARSE'],
  ['a body that does not parse', { meta: { name: 'x', description: 'y' }, script: 'return ((' }, 'SCRIPT_PARSE'],
  ['maxTotalAgents zero', { meta: { name: 'x', description: 'y' }, script: 'return 1', maxTotalAgents: 0 }, 'INVALID_ARGUMENT'],
  ['maxTotalAgents over the engine ceiling', { meta: { name: 'x', description: 'y' }, script: 'return 1', maxTotalAgents: 1001 }, 'INVALID_ARGUMENT'],
  ['an unregistered subagent provider', { meta: { name: 'x', description: 'y' }, script: 'return 1', subagentProvider: 'missing' }, 'AGENT_START'],
]

for (const [label, request, code] of REJECTED) {
  test(`both engines reject ${label} with ${code}`, async () => {
    const codes = []
    for (const engine of ['base', 'anbot']) {
      const fixture = await engineContext(engine)
      try {
        fixture.instance.start({ ...request, parent: PARENT })
        assert.fail('the start was accepted')
      } catch (error) {
        codes.push(error.code)
      } finally {
        await fixture.stop()
      }
    }
    assert.deepEqual(codes, [code, code])
  })
}

test('the plugin registers its name, version and the switches it actually enabled', async () => {
  const fixture = await engineContext('anbot', { journal: true, world: true, resume: false })
  const registered = fixture.registrations.at(-1)
  assert.equal(registered?.name, 'ds-bot/workflow-engine')
  assert.equal(registered?.version, anbotEngine.VERSION)
  assert.deepEqual(registered?.capabilities, {
    journal: true, resume: false, escalate: false, holes: false, world: true, report: false, budget: false,
  })
  await fixture.stop()
})
