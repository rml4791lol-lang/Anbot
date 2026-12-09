// Workflow budgets (#74): a definition's header may carry one, a temporary script takes the
// Bot's own default, and a run keeps the ceiling it started with and each time it was reached.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { budgetView, cleanBudget, install } from '../src/features/workflow/host/workflow-budget.js'
import { formatDefinition, listDefinitions, parseDefinition, readDefinition, saveDefinition } from '../src/features/workflow/host/workflow-definitions.js'

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

test('a budget is a whole positive token count; anything else is no budget', () => {
  assert.equal(cleanBudget(50_000), 50_000)
  assert.equal(cleanBudget(1), 1)
  for (const value of [0, -5, 1.5, '50000', null, undefined, true, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(cleanBudget(value), undefined, String(value))
  }
})

test('a definition header carries its budget, and one written by hand badly reads as none', () => {
  const file = formatDefinition({ name: 'Survey', description: 'Read two notes', budget: 50_000, script: 'return 1' })
  assert.match(file, /"budget": 50000/)
  assert.equal(parseDefinition(file, 'survey').budget, 50_000)
  // Without one the header has no key at all.
  const bare = formatDefinition({ name: 'Survey', description: 'Read two notes', script: 'return 1' })
  assert.equal(bare.includes('budget'), false)
  assert.equal(parseDefinition(bare, 'survey').budget, undefined)
  for (const bad of ['"lots"', '-5', '1.5', '0', 'true', 'null']) {
    const raw = `/* anbot-workflow\n{\n  "name": "Survey",\n  "description": "d",\n  "budget": ${bad}\n}\n*/\nreturn 1`
    assert.equal(parseDefinition(raw, 'survey').budget, undefined, bad)
  }
})

test('a saved definition keeps its budget on disk and in the list', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-'))
  t.after(() => removeHome(dir))
  const saved = await saveDefinition(dir, { name: 'Notes survey', description: 'Read two notes', budget: 120_000, script: 'return 1' })
  assert.equal(saved.saved, true)
  assert.equal(saved.definition.budget, 120_000)
  assert.equal(readDefinition(dir, 'notes-survey').budget, 120_000)
  assert.equal(listDefinitions(dir)[0].budget, 120_000)
  assert.match(readFileSync(join(dir, 'notes-survey.wf.js'), 'utf8'), /"budget": 120000/)
  // The header is written whole each time, so saving again without one leaves none.
  await saveDefinition(dir, { id: 'notes-survey', name: 'Notes survey', description: 'Read two notes', script: 'return 2' }, { overwrite: true })
  assert.equal(readDefinition(dir, 'notes-survey').budget, undefined)
  assert.equal(readDefinition(dir, 'notes-survey').script, 'return 2')
})

// What the run views say of a run's budget: the ceiling in force, what was measured, whether
// the engine is waiting for the user's word, and how often the ceiling was reached.
const member = (seq, outcome, tokens) => ({ seq, label: `m${seq}`, childId: `c${seq}`, ...(outcome === undefined ? {} : { outcome }), ...(tokens === undefined ? {} : { tokens }) })

test('a run without a budget shows neither a bar nor a number', () => {
  assert.deepEqual(budgetView({ status: 'running' }, [member(1, 'completed', 900)]), {})
  // A malformed saved budget reads as none.
  assert.deepEqual(budgetView({ status: 'running', budget: -1 }, []), {})
})

test('the used count is what the ended members measured, and the final total once the run is over', () => {
  const running = { status: 'running', budget: 50_000 }
  assert.deepEqual(budgetView(running, []), { budget: 50_000, limit: 50_000, used: 0 })
  const members = [member(1, 'completed', 17_100), member(2, undefined), member(3, 'completed', 12_900), member(4, 'failed', 4_000), member(5, 'completed')]
  // A member still going and one whose Session could not be read add nothing.
  assert.deepEqual(budgetView(running, members), { budget: 50_000, limit: 50_000, used: 34_000 })
  // Over the ceiling, with the engine waiting for the user's word.
  const asking = { ...running, budgetAsk: { at: 5000, used: 50_400, limit: 50_000 }, budgetReached: [] }
  assert.deepEqual(budgetView(asking, [member(1, 'completed', 50_400)]), { budget: 50_000, limit: 50_000, used: 50_400, asking: { at: 5000, used: 50_400, limit: 50_000 } })
  // Once the user continued, the ceiling is the raised one and the question is gone.
  const continued = { ...running, limit: 100_000, budgetReached: [{ at: 5000, used: 50_400, limit: 50_000 }] }
  assert.deepEqual(budgetView(continued, [member(1, 'completed', 50_400)]), { budget: 50_000, limit: 100_000, used: 50_400, reached: 1 })
  // An ended run counts what the record kept as its total; a question it never had answered
  // is not shown any more.
  const ended = { status: 'cancelled', budget: 50_000, tokens: 47_000, budgetAsk: { at: 9000, used: 47_000, limit: 50_000 } }
  assert.deepEqual(budgetView(ended, members), { budget: 50_000, limit: 50_000, used: 47_000 })
  assert.deepEqual(budgetView({ status: 'completed', budget: 50_000 }, []), { budget: 50_000, limit: 50_000 })
})

// The engine's side of the budget, through the service ds-bot provides for it.
test('a start hands the engine its budget once, for that Session and that script', () => {
  const ctx = fakeContext()
  const rt = { ctx, state: {}, load: async () => {}, warn() {} }
  install(rt)
  const { forStart } = rt.workflowBudgetService
  rt.workflowBudgetArm('chat', 'c1', 'return 1', 50)
  assert.equal(forStart('task', 'return 1'), undefined, 'another Session')
  assert.equal(forStart('chat', 'return 2'), undefined, 'another script')
  assert.equal(forStart('chat', 'return 1'), 50)
  assert.equal(forStart('chat', 'return 1'), undefined, 'handed once')
  // A start refused or stopped before it ran is forgotten with its call.
  rt.workflowBudgetArm('chat', 'c2', 'x', 5)
  rt.workflowBudgetForget('chat', 'c2')
  assert.equal(forStart('chat', 'x'), undefined)
  // Nothing is handed for a start without a budget, and two starts of one script in one
  // Session are answered in turn.
  rt.workflowBudgetArm('chat', 'c3', 'y', undefined)
  assert.equal(forStart('chat', 'y'), undefined)
  rt.workflowBudgetArm('chat', 'c4', 'z', 5)
  rt.workflowBudgetArm('chat', 'c5', 'z', 9)
  assert.deepEqual([forStart('chat', 'z'), forStart('chat', 'z')], [5, 9])
})

// The whole plugin, with one run that Anbot's engine stopped at its budget.
async function team(t) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-team-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1,
    mainBotIds: ['m1'],
    revision: 3,
    bots: { m1: { id: 'm1', sessionId: 'm1c', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 } },
    rooms: {},
    exchanges: [],
    exchangeTurns: {},
    questions: {},
    workflow: { runs: [{ id: 'r1', botId: 'm1', sessionId: 'm1c', name: 'survey', status: 'running', jobId: 'j1', at: 1, budget: 50 }] },
  }))
  const killed = []
  const ctx = fakeContext({ services: { jobs: {
    get: () => ({ id: 'j1', status: 'running' }),
    kill: (id, caller, reason) => { killed.push([id, caller, reason]); return 'requested' },
  } } })
  ctx.sessionController = { resolveAgent: async sessionId => ({ agent: { session: { id: sessionId } } }), page: async () => ({ records: [], hasMore: false }) }
  const routes = {}
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = options => { routes[options.path] = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const call = async (endpoint, payload) => (await routes['/api/bot'].fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  await tick()
  // What `anbot-workflow/budget` carries: the run, and where it stands.
  const stopped = (used, limit) => ctx.listeners.get('anbot-workflow/budget')[0]({ id: 'r1', meta: { name: 'survey' } }, { used, limit })
  const view = async () => (await call('workflow-run', { runId: 'r1', sessionId: 'm1c' })).value
  return { ctx, rt, call, killed, stopped, view }
}

test('the engine stopping a run at its budget is the run\'s question: continuing raises the ceiling, and stopping says why', async (t) => {
  const f = await team(t)
  assert.equal('asking' in (await f.view()), false)
  // A run that is over, or one the index does not keep, is not asked about.
  f.stopped(60, 50)
  let run = await f.view()
  assert.deepEqual([run.budget, run.limit, run.asking], [50, 50, { at: run.asking.at, used: 60, limit: 50 }])
  // The question rides with the live list, as the run does.
  assert.deepEqual([run.id, (await f.call('state')).value.workflow[0].asking.used], ['r1', 60])
  // Without an engine that holds the run there is nothing to continue.
  assert.equal((await f.call('workflow-run-continue', { runId: 'r1' })).error.code, 'bot/unavailable')
  assert.equal((await f.call('workflow-run-continue', { runId: 'missing' })).error.code, 'bot/stale')
  // The engine answers with the ceiling it moved to, counted from what the run used.
  const answers = []
  let used = 0
  let ceiling = 50
  const stopped = async (atUsed, atLimit) => { used = atUsed; await f.stopped(atUsed, atLimit) }
  f.rt.workflowBudgetService.register({ continueBudget: (runId, addition) => { answers.push([runId, addition]); return ceiling = Math.max(ceiling, used) + addition } })
  for (const release of [0, -1, 2.5, 'many']) assert.equal((await f.call('workflow-run-continue', { runId: 'r1', release })).error.code, 'bot/invalid')
  assert.deepEqual(answers, [])
  used = 60
  run = (await f.call('workflow-run-continue', { runId: 'r1' })).value
  assert.deepEqual(answers, [['r1', 50]])
  assert.deepEqual([run.budget, run.limit, run.reached, 'asking' in run], [50, 110, 1, false])
  // Answered once: the same stop cannot be answered again.
  assert.equal((await f.call('workflow-run-continue', { runId: 'r1' })).error.code, 'bot/invalid')
  // A later stop, with an amount the user names.
  await stopped(150, 110)
  run = (await f.call('workflow-run-continue', { runId: 'r1', release: 500 })).value
  assert.deepEqual([answers.at(-1), run.limit, run.reached], [['r1', 500], 650, 2])
  // The record keeps the ceiling the run started with, the one in force, and each stop with
  // what was used and what the ceiling was then.
  const [row] = f.rt.state.workflow.runs
  assert.deepEqual([row.budget, row.limit, row.budgetReached.map(({ used, limit }) => [used, limit]), 'budgetAsk' in row], [50, 650, [[60, 50], [150, 110]], false])
  // Stopping a run that waits at its budget says that is why it stopped.
  await stopped(700, 650)
  assert.equal((await f.call('workflow-run-cancel', { runId: 'r1' })).ok, true)
  assert.deepEqual(f.killed, [['j1', 'm1c', 'Stopped at the budget']])
  assert.equal(f.rt.workflowRunEntryOf('r1').reason, 'budget')
})
