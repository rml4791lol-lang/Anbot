// #67's four preconditions, checked against real DSH composition pieces:
// 1. A preset-scoped engine reaches ds-bot's root-provided service.
// 2. `anbot-workflow/*` events reach a root listener through the same dispatch as workflow/*.
// 3. The launch overlay replaces the engine row and leaves exactly one engine enabled.
// 4. The second package entry is loadable (also covered in plugin-entry.test.js).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { composeEntries } from '@deepseek-ai/dsh-app-boot'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { load } from 'js-yaml'
import * as anbotEngine from '../workflow-engine.js'
import { enginePatch } from '../dev/engine-patch.mjs'

const harness = process.env.DSH_HARNESS
const presetsDir = () => {
  const namespace = join(harness, 'node_modules/@deepseek-ai/dsh-web-app/presets')
  return namespace
}

const fakeServices = (registrations) => ({
  subagents: {
    getProvider: provider => (provider === 'spawn' ? { id: 'spawn' } : undefined),
    startActivation: async () => ({
      childId: 'child',
      result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' }),
      dispose: async () => {},
    }),
  },
  ptcRuntime: {
    language: 'typescript',
    isolation: 'test',
    programFormat: 'function-body',
    sandboxMode: 'danger-full-access',
    resolve: request => ({ ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: null }),
    run: async (spec) => {
      const host = {}
      for (const namespace of spec.bindings) Object.assign(host, namespace.functions)
      try {
        const program = new (async function () {}.constructor)('workflowHost', spec.program)
        return { logs: [], value: await program(host) }
      } catch (error) {
        return { logs: [], error: { kind: 'exception', message: error?.message ?? String(error) } }
      }
    },
  },
  sandboxPolicy: {
    defaultMode: 'danger-full-access',
    resolve: () => ({ mode: 'danger-full-access', sessionId: 'parent-session' }),
  },
  workingDirectory: { ensure: async () => process.cwd() },
  dsBotWorkflowEngine: {
    register: info => { registrations.push(info); return () => {} },
    view: () => ({ engine: registrations.at(-1) ?? null, instances: registrations.length }),
  },
})

const until = async (condition) => {
  for (let index = 0; index < 100 && !condition(); index += 1) await new Promise(resolve => setImmediate(resolve))
}

test('a preset-scoped engine injects ds-bot service and emits anbot-workflow/* on the root bus', async () => {
  const root = new Context()
  const registrations = []
  for (const [name, value] of Object.entries(fakeServices(registrations))) root.provide(name, value)
  const scoped = root.isolate('workflowEngine')
  const received = []
  root.on('anbot-workflow/probe', payload => { received.push(['anbot', payload]) })
  root.on('workflow/start', info => { received.push(['dsh', info.id]) })

  await scoped.plugin(anbotEngine, {})
  const engine = scoped.get('workflowEngine')
  assert.ok(engine, 'the engine provided workflowEngine inside the preset scope')
  // The isolated realm keeps another engine row out of the root scope.
  assert.equal(root.get('workflowEngine'), undefined)
  // The ds-bot service at the root is still reachable from inside that scope.
  assert.equal(scoped.get('dsBotWorkflowEngine'), root.get('dsBotWorkflowEngine'))
  await until(() => registrations.length === 1)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].name, 'ds-bot/workflow-engine')

  // An Anbot-prefixed event uses the same base dispatch as DSH's six.
  engine.emitWorkflowEvent('anbot-workflow/probe', { ok: true })
  const run = engine.start({
    meta: { name: 'seam-probe', description: 'prove the event path' },
    script: 'return 1',
    parent: { id: 'parent', session: { id: 'parent-session' } },
  })
  await run.result
  await run.dispose()
  assert.deepEqual(received, [['anbot', { ok: true }], ['dsh', run.id]])
  await root.fiber.dispose()
})

test('the overlay restates the real standard preset with exactly one engine row', async () => {
  const source = load(readFileSync(join(presetsDir(), 'standard.patch.yml'), 'utf8'), { schema: entryListSchema })
  const rows = enginePatch(harness, 'anbot')
  const composed = composeEntries([source, rows])
  const standard = composed.find(entry => entry?.name === '@deepseek-ai/dsh-agent-preset' && entry?.config?.id === 'standard')
  assert.ok(standard, 'the standard preset survives composition')
  const group = standard.config.plugins.find(row => row?.group === true && row?.id === 'delegation')
  const engines = group.config.filter(row => ['ds-bot/workflow-engine', '@deepseek-ai/dsh-workflow-ptc'].includes(row?.name))
  assert.equal(engines.length, 1)
  assert.equal(engines[0].name, 'ds-bot/workflow-engine')
  assert.equal(engines[0].id, 'workflow-engine')
  // The bench overlay writes the switches as the desktop overlay does: on from the release
  // that gives the capability its behavior; journal/resume/escalate/holes with #68/#69, budget with #74.
  assert.deepEqual(engines[0].config, {
    journal: true, resume: true, escalate: true, holes: true, world: false, report: false, budget: true,
  })
  // The base engine is not mounted anywhere else in the preset.
  assert.equal(JSON.stringify(standard.config.plugins).includes('@deepseek-ai/dsh-workflow-ptc'), false)
})

test('the overlay with the base engine leaves the preset untouched', () => {
  assert.equal(enginePatch(harness, 'ptc'), undefined)
})

// The smoke exercises the product's journal, resume, questions and holes, so a bench
// started with no engine chosen mounts the shipped engine. ENGINE=ptc stays available
// for the base engine.
test('the test bench starts the shipped engine when no engine is chosen', () => {
  const bench = readFileSync(new URL('../dev/bench.sh', import.meta.url), 'utf8')
  assert.match(bench, /ENGINE:-anbot/)
})

test('the engine rejects config that is not the row\'s shape', () => {
  assert.throws(() => anbotEngine.normalizeConfig({ journal: 'yes' }), /journal must be a boolean/)
  assert.throws(() => anbotEngine.normalizeConfig({ maxTotalAgents: 0 }), /at least 1/)
  assert.deepEqual(anbotEngine.normalizeConfig({}).capabilities, {
    journal: false, resume: false, escalate: false, holes: false, world: false, report: false, budget: false,
  })
})
