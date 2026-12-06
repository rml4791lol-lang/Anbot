// Workflow budgets (#74): a definition's header may carry one, a temporary script takes the
// Bot's own default, and a run keeps the ceiling it started with and each time it was reached.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { removeHome } from './tmp-home.mjs'
import { budgetView, cleanBudget } from '../src/host/workflow-budget.js'
import { formatDefinition, listDefinitions, parseDefinition, readDefinition, saveDefinition } from '../src/host/workflow-definitions.js'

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
