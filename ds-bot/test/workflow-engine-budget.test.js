// #74, the engine's `budget` capability: Anbot's engine adds what each ended subagent measured
// to the run's used count. Once the count reaches the ceiling, no new subagent starts: the
// run says so once (`anbot-workflow/budget`) and waits until the ceiling is raised or the run
// is stopped. A subagent already going is left alone. Without a budget, or with the
// capability off, the engine starts every subagent as DSH's base engine does.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { removeHome } from './tmp-home.mjs'
import * as anbotEngine from '../workflow-engine.js'
import { usageTokens } from '../src/shared/session-usage.js'

const EVENTS = ['workflow/start', 'workflow/agent-start', 'workflow/agent-end', 'workflow/end', 'anbot-workflow/budget']
const until = async (condition) => {
  for (let index = 0; index < 500 && !condition(); index += 1) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(condition(), 'the condition did not hold within 2.5 s')
}
// Script bodies, written as plain strings so their own template literals stay theirs.
const STEPS = count => [
  'const done = []',
  'for (let i = 1; i <= ' + count + '; i++) done.push(await agent(`Step ${i}`, { label: \'step-\' + i }))',
  'return { done: done.length }',
].join('\n')
const FAN = count => 'return await parallel(Array.from({ length: ' + count + ' }, (_, i) => () => agent(`Note ${i}`, { label: \'note-\' + i })))'
const META = { name: 'budget-probe', description: 'prove the budget gate' }

// A PTC runtime stand-in that executes the ordinary async function body in this process, as
// the parity test does; the confined process itself is exercised on the bench.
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
        const program = new (async () => {}).constructor('workflowHost', spec.program)
        return { logs: [], value: await program(host) }
      } catch (error) {
        return { logs: [], error: { kind: 'exception', message: error?.stack ?? String(error) } }
      }
    },
  }
}

// Every subagent measures `perChild` tokens in its own Session and ends a few ticks after it
// started, unless `hold` keeps it going until the test ends it.
function fakeSeams({ perChild = 60, hold = false } = {}) {
  const started = []
  const children = []
  let count = 0
  const subagents = {
    started,
    getProvider: provider => (provider === 'spawn' ? { id: 'spawn' } : undefined),
    async startActivation(request) {
      const childId = `child-${++count}`
      const result = Promise.withResolvers()
      started.push(childId)
      children.push({ childId, result, prompt: request.prompt[0].text })
      if (!hold) setTimeout(() => result.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' }), 5)
      return { childId, result: result.promise, dispose: async () => {} }
    },
  }
  const sessionQuery = {
    observeSession: async (sessionId, options) => ({
      events: [],
      projections: options?.projectionMode === 'none' ? undefined : { values: { tokenUsage: { uncachedInputTokens: perChild, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } } },
      [Symbol.dispose]() {},
    }),
  }
  return { subagents, sessionQuery, children }
}

// One engine with the seams it needs. `budgets` is ds-bot's service: what a start runs
// under, and the handle the engine hands back for continuing a stopped run.
async function engine({ config = {}, budget, seams = fakeSeams(), withDsBot = true } = {}) {
  const ctx = new Context()
  const cwd = mkdtempSync(join(tmpdir(), 'ds-bot-engine-budget-'))
  const registrations = []
  const asked = []
  ctx.provide('subagents', seams.subagents)
  ctx.provide('sessionQuery', seams.sessionQuery)
  ctx.provide('ptcRuntime', fakeRuntime())
  ctx.provide('sandboxPolicy', {
    defaultMode: 'danger-full-access',
    resolve: () => ({ mode: 'danger-full-access', sessionId: 'parent-session' }),
  })
  ctx.provide('workingDirectory', { ensure: async () => cwd })
  if (withDsBot) {
    ctx.provide('dsBotWorkflowBudget', {
      forStart: (sessionId, script) => { asked.push([sessionId, script.length]); return typeof budget === 'function' ? budget(script) : budget },
      register: control => { registrations.push(control); return () => {} },
    })
  }
  const events = []
  for (const name of EVENTS) ctx.on(name, (info, payload) => { events.push([name, info?.id, payload]) })
  await ctx.plugin(anbotEngine, config)
  return {
    engine: ctx.get('workflowEngine'),
    events,
    asked,
    registrations,
    control: () => registrations.at(-1),
    of: (run, name) => events.filter(([event, id]) => event === name && id === run.id),
    stop: async () => {
      await ctx.fiber.dispose()
      removeHome(cwd)
    },
  }
}

const PARENT = { id: 'parent-session', session: { id: 'parent-session' } }
const start = (f, script, meta = META) => f.engine.start({ script, meta, parent: PARENT })

test('the usage of a Session is its four buckets added, as the run record counts them', () => {
  assert.equal(usageTokens({ uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1 }), 18)
  assert.equal(usageTokens({ outputTokens: 3 }), 3)
  assert.equal(usageTokens(undefined), 0)
})

test('without a budget the capability starts every subagent and says nothing', async (t) => {
  for (const config of [{ budget: true }, { budget: false }]) {
    const f = await engine({ config, budget: config.budget ? undefined : 100 })
    t.after(f.stop)
    const run = start(f, STEPS(3))
    assert.deepEqual(await run.result.then(result => [result.stopReason, result.agentsStarted]), ['completed', 3])
    assert.deepEqual(f.of(run, 'anbot-workflow/budget'), [])
    await run.dispose()
  }
})

test('with no ds-bot behind it the engine is at parity whatever the switch says', async (t) => {
  const f = await engine({ config: { budget: true }, withDsBot: false })
  t.after(f.stop)
  const run = start(f, STEPS(3))
  assert.equal((await run.result).agentsStarted, 3)
  assert.deepEqual(f.of(run, 'anbot-workflow/budget'), [])
  await run.dispose()
})

test('at the ceiling the run starts no new subagent, says so once, and waits there', async (t) => {
  const f = await engine({ config: { budget: true }, budget: 100 })
  t.after(f.stop)
  const run = start(f, STEPS(4))
  await until(() => f.of(run, 'anbot-workflow/budget').length === 1)
  // Two subagents of 60 tokens each: the first starts under the ceiling, the second still
  // does (60 < 100), and the third finds 120 >= 100. The run is not over.
  let settled = false
  void run.result.then(() => { settled = true })
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(settled, false)
  assert.deepEqual([f.of(run, 'workflow/agent-start').length, f.of(run, 'workflow/agent-end').length, f.of(run, 'anbot-workflow/budget').length], [2, 2, 1])
  assert.deepEqual(f.of(run, 'anbot-workflow/budget')[0][2], { used: 120, limit: 100 })
  // The budget is asked of ds-bot for the Session that starts the run and the script itself.
  assert.deepEqual(f.asked, [['parent-session', STEPS(4).length]])
  // What is not a whole positive token count releases nothing.
  for (const release of [0, -5, 1.5, 'many', undefined]) assert.equal(f.control().continueBudget(run.id, release), false)
  assert.equal(f.control().continueBudget('another-run', 100), false)
  await run.cancel('Stopped at the budget')
  const result = await run.result
  assert.equal(result.stopReason, 'cancelled')
  await run.dispose()
  // Stopped at the ceiling, the run started nothing more.
  assert.equal(f.of(run, 'workflow/agent-start').length, 2)
})

test('continuing raises the ceiling and the same run goes on where it waited', async (t) => {
  const f = await engine({ config: { budget: true }, budget: 100 })
  t.after(f.stop)
  const run = start(f, STEPS(4))
  await until(() => f.of(run, 'anbot-workflow/budget').length === 1)
  // One budget more, counted from what was already used: max(100, 120) + 100.
  assert.equal(f.control().continueBudget(run.id, 100), 220)
  // The question is answered: it is not asked again for this stop.
  assert.equal(f.control().continueBudget(run.id, 100), false)
  const result = await run.result
  assert.deepEqual([result.stopReason, result.agentsStarted, result.value], ['completed', 4, { done: 4 }])
  assert.equal(f.of(run, 'anbot-workflow/budget').length, 1)
  assert.equal(f.of(run, 'workflow/agent-start').length, 4)
  await run.dispose()
  // A run that is over is no longer live in the engine.
  assert.equal(f.control().continueBudget(run.id, 100), false)
})

test('a run that reaches the raised ceiling stops and asks again', async (t) => {
  const f = await engine({ config: { budget: true }, budget: 100 })
  t.after(f.stop)
  const run = start(f, STEPS(6))
  await until(() => f.of(run, 'anbot-workflow/budget').length === 1)
  // 20 more lets the third subagent start (120 < 140) and end at 180.
  assert.equal(f.control().continueBudget(run.id, 20), 140)
  await until(() => f.of(run, 'anbot-workflow/budget').length === 2)
  assert.deepEqual(f.of(run, 'anbot-workflow/budget').map(([, , payload]) => payload), [{ used: 120, limit: 100 }, { used: 180, limit: 140 }])
  assert.equal(f.of(run, 'workflow/agent-start').length, 3)
  await run.cancel('Stopped at the budget')
  await run.result
  await run.dispose()
})

test('a subagent already going is not cut off at the ceiling', async (t) => {
  const f = await engine({ config: { budget: true, maxConcurrentAgents: 3 }, budget: 100 })
  t.after(f.stop)
  // Three subagents start together, each under the ceiling because nothing was used yet;
  // together they end at 180, over it, and nothing else was asked for.
  const run = start(f, FAN(3))
  const result = await run.result
  assert.deepEqual([result.stopReason, result.agentsStarted], ['completed', 3])
  assert.deepEqual(f.of(run, 'anbot-workflow/budget'), [])
  await run.dispose()
})

test('several subagents waiting at the ceiling all start once the run is continued', async (t) => {
  const f = await engine({ config: { budget: true, maxConcurrentAgents: 2 }, budget: 60 })
  t.after(f.stop)
  const run = start(f, FAN(5))
  await until(() => f.of(run, 'anbot-workflow/budget').length === 1)
  // Two at a time: the first two start at once, end at 120, and the next one waits.
  assert.equal(f.of(run, 'workflow/agent-start').length, 2)
  // Counted from what was used, not from the old ceiling: max(60, 120) + 500.
  assert.equal(f.control().continueBudget(run.id, 500), 620)
  const result = await run.result
  assert.deepEqual([result.stopReason, result.agentsStarted, result.value.length], ['completed', 5, 5])
  await run.dispose()
})

test('a subagent whose Session cannot be read adds nothing and costs the run nothing', async (t) => {
  const seams = fakeSeams({ perChild: 40 })
  seams.sessionQuery.observeSession = async () => { throw new Error('no such Session') }
  const f = await engine({ config: { budget: true }, budget: 100, seams })
  t.after(f.stop)
  const run = start(f, STEPS(4))
  const result = await run.result
  assert.deepEqual([result.stopReason, result.agentsStarted], ['completed', 4])
  assert.deepEqual(f.of(run, 'anbot-workflow/budget'), [])
  await run.dispose()
})
