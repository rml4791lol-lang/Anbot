import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, test } from 'node:test'
import { composeEntries } from '@deepseek-ai/dsh-app-boot'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { load } from 'js-yaml'
import { ENGINE_ROW_NAME, GOAL_PATCH_NAME, engineRow, goalPatch, reconcileGoal } from '../src/goal-patch.mjs'

const PRESETS = fileURLToPath(new URL('presets/', import.meta.resolve('@deepseek-ai/dsh-web-app/package.json')))
const GOAL_NAMES = new Set(['@deepseek-ai/dsh-command-goal', '@deepseek-ai/dsh-tool-goal'])
const ENGINE = 'ds-bot/workflow-engine'
const BASE_ENGINE = '@deepseek-ai/dsh-workflow-ptc'
// The app's own installation resolves the plugin rows its preset mounts.
const requireFromApp = createRequire(fileURLToPath(new URL('../package.json', import.meta.url)))
const resolvesHere = (name) => {
  if (name.startsWith('cordis:')) return true
  try { requireFromApp.resolve(name); return true } catch { return false }
}
const pluginNames = (rows) => rows.flatMap(row => [
  ...(row?.name === undefined || row.name.startsWith('cordis:') ? [] : [row.name]),
  ...(row?.group === true && Array.isArray(row.config) ? pluginNames(row.config) : []),
])

// The dsh-web-app bundle's preset patches, as the app's own launch reads them.
const realLayers = readdirSync(PRESETS).filter(name => name.endsWith('.patch.yml'))
  .map(name => ({ packageName: '@deepseek-ai/dsh-web-app', packageDir: PRESETS, patchPaths: [], patches: load(readFileSync(join(PRESETS, name), 'utf8'), { schema: entryListSchema }) }))

const presetsOf = (layers) => layers.flatMap(layer => layer.patches).flatMap(patch => patch.insert ?? [patch])

const countGoalRows = (rows) => rows.reduce((n, row) => n
  + (GOAL_NAMES.has(row?.name) ? 1 : 0)
  + (row?.group === true && Array.isArray(row.config) ? countGoalRows(row.config) : 0), 0)

const groupOf = (rows, id) => rows.find(row => row?.group === true && row?.id === id && Array.isArray(row.config))

const countEngineRows = (rows, name) => groupOf(rows, 'delegation')?.config.filter(row => row?.name === name).length ?? 0

// The source preset with the engine row swapped in.
const withEngine = (rows) => rows.map(row => (row?.group === true && row.id === 'delegation' && Array.isArray(row.config)
  ? { ...row, config: row.config.map(child => (child?.name === BASE_ENGINE ? engineRow() : child)) }
  : row))

function profile({ layers = realLayers, patches = [] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-goal-patch-'))
  const dir = join(home, 'profiles', 'ds-bot')
  mkdirSync(dir, { recursive: true })
  return { name: 'ds-bot', dir, patchPath: join(dir, 'cordis.patch.yml'), skippedBundles: [], layers, patches, home }
}

function standardWithoutGoals({ engine = true } = {}) {
  const standard = presetsOf(realLayers).find(preset => preset.config?.id === 'standard')
  const plugins = standard.config.plugins
    .filter(row => !GOAL_NAMES.has(row?.name))
    .map(row => (row?.group === true && Array.isArray(row.config)
      ? { ...row, config: row.config.filter(child => !GOAL_NAMES.has(child?.name) && (engine || child?.name !== BASE_ENGINE)) }
      : row))
  return { insert: [{ id: 'preset-standard', name: '@deepseek-ai/dsh-agent-preset', config: { ...standard.config, plugins } }] }
}

describe('goalPatch', () => {
  const made = []
  const track = (...args) => { const p = profile(...args); made.push(p.home); return p }
  after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }) })

  test('restates every real preset that carries goal rows, minus exactly those rows', () => {
    const rows = goalPatch(track(), true)
    assert.ok(rows !== undefined)
    const restated = new Map(rows.map(row => [row.id, row]))
    // At least the standard, ptc and cordis presets carry goal rows.
    assert.equal(restated.size >= 3, true)
    for (const preset of presetsOf(realLayers)) {
      const source = preset.config?.plugins ?? []
      if (countGoalRows(source) === 0) {
        assert.equal(restated.has(preset.id), false)
        continue
      }
      const row = restated.get(preset.id)
      assert.equal(row.name, '@deepseek-ai/dsh-agent-preset')
      const stripped = source
        .map(r => (r?.group === true && Array.isArray(r.config) ? { ...r, config: r.config.filter(c => !GOAL_NAMES.has(c?.name)) } : r))
        .filter(r => !GOAL_NAMES.has(r?.name))
      assert.equal(countGoalRows(row.config.plugins), 0)
      if (preset.config.id === 'standard') {
        assert.equal(countEngineRows(row.config.plugins, ENGINE), 1)
        assert.equal(countEngineRows(row.config.plugins, BASE_ENGINE), 0)
        assert.deepEqual(row.config.plugins, withEngine(stripped))
      } else {
        assert.deepEqual(row.config.plugins, stripped)
      }
      assert.deepEqual({ ...row.config, plugins: source }, preset.config)
    }
  })

  test('the default keeps the base engine row, exactly as engine false does', () => {
    assert.deepEqual(goalPatch(track()), goalPatch(track(), false))
  })

  test('engine false restates the presets with their goal rows gone and the base engine row', () => {
    const rows = goalPatch(track(), false)
    for (const preset of presetsOf(realLayers)) {
      const source = preset.config?.plugins ?? []
      if (countGoalRows(source) === 0) continue
      const row = rows.find(entry => entry.id === preset.id)
      assert.equal(countGoalRows(row.config.plugins), 0)
      assert.equal(countEngineRows(row.config.plugins, ENGINE), 0)
      if (preset.config.id === 'standard') assert.equal(countEngineRows(row.config.plugins, BASE_ENGINE), 1)
    }
  })

  test('with the engine on, a standard preset without a goal row still gets the engine row', () => {
    const rows = goalPatch(track({ layers: [{ packageName: 'x', packageDir: '', patchPaths: [], patches: [standardWithoutGoals()] }] }), true)
    const standard = rows.find(row => row.id === 'preset-standard')
    assert.ok(standard)
    assert.equal(countGoalRows(standard.config.plugins), 0)
    assert.equal(countEngineRows(standard.config.plugins, ENGINE), 1)
    assert.equal(countEngineRows(standard.config.plugins, BASE_ENGINE), 0)
  })

  test('composed over the real bundles, the standard preset has one engine row and no goal row', () => {
    const p = track()
    const [file] = reconcileGoal(p, true)
    const overlay = load(readFileSync(file, 'utf8'), { schema: entryListSchema })
    const layers = [...p.layers.map(layer => layer.patches), p.patches, overlay]
    const composed = composeEntries(layers)
    const standard = composed.find(entry => entry.id === 'preset-standard')
    assert.equal(countGoalRows(standard.config.plugins), 0)
    assert.equal(countEngineRows(standard.config.plugins, ENGINE), 1)
    assert.equal(countEngineRows(standard.config.plugins, BASE_ENGINE), 0)
    for (const id of ['preset-ptc', 'preset-cordis']) {
      const preset = composed.find(entry => entry.id === id)
      assert.equal(countGoalRows(preset.config.plugins), 0)
      assert.equal(countEngineRows(preset.config.plugins, ENGINE), 0)
    }
  })

  test('keeps !!js rows as expression objects the overlay writes back as !!js scalars', () => {
    const p = track()
    const [file] = reconcileGoal(p)
    const content = readFileSync(file, 'utf8')
    assert.match(content, /!!js process\.platform === 'win32'/)
    assert.doesNotMatch(content, /__jsExpr/)
    const parsed = load(content, { schema: entryListSchema })
    const standard = parsed.find(row => row.id === 'preset-standard')
    const bash = standard.config.plugins.find(row => row.id === 'tool-bash')
    assert.deepEqual(bash.disabled, { __jsExpr: "process.platform === 'win32'" })
  })

  test('does nothing when no preset carries goal rows', () => {
    const preset = { insert: [{ id: 'preset-free', name: '@deepseek-ai/dsh-agent-preset', config: { plugins: [{ id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' }] } }] }
    assert.equal(goalPatch(track({ layers: [{ packageName: 'x', packageDir: '', patchPaths: [], patches: [preset] }] }), false), undefined)
  })

  test('the default overlay mounts only plugin specifiers this installation resolves', () => {
    const rows = goalPatch(track())
    const standard = rows.find(row => row.id === 'preset-standard')
    assert.ok(standard)
    for (const name of pluginNames(standard.config.plugins)) {
      // The launch failure this guards: a default mount of ds-bot/workflow-engine
      // before its plugin exists leaves the standard preset broken.
      assert.equal(resolvesHere(name), true, `${name} does not resolve from this installation`)
    }
  })

  test('the engine row turns on the capabilities that have their behavior', () => {
    // A switch without behavior stays off: a schema that is registered costs context.
    assert.deepEqual(engineRow(), {
      id: 'workflow-engine',
      name: ENGINE,
      config: { journal: true, resume: true, escalate: false, holes: false, world: false, report: false, budget: false },
    })
  })

  test('the default overlay leaves the engine row unmounted', () => {
    const standard = goalPatch(track()).find(row => row.id === 'preset-standard')
    assert.equal(countEngineRows(standard.config.plugins, ENGINE), 0)
    assert.equal(countEngineRows(standard.config.plugins, BASE_ENGINE), 1)
  })

  test('a profile-patch edit to a preset survives, minus the goal rows', () => {
    const standard = presetsOf(realLayers).find(row => row.id === 'preset-standard')
    const edited = standard.config.plugins.map(row => (row.id === 'tool-bash' ? { ...row, disabled: false } : row))
    const rows = goalPatch(track({ patches: [{ id: 'preset-standard', config: { ...standard.config, plugins: edited } }] }), true)
    const row = rows.find(r => r.id === 'preset-standard')
    assert.equal(row.config.plugins.find(r => r.id === 'tool-bash').disabled, false)
    assert.equal(countGoalRows(row.config.plugins), 0)
    assert.equal(countEngineRows(row.config.plugins, ENGINE), 1)
  })
})

describe('reconcileGoal', () => {
  test('writes the overlay next to the profiles and drops a stale one when satisfied', () => {
    const p = profile()
    try {
      const [file] = reconcileGoal(p)
      // Outside the profile directory itself, so DSH only reads it through patchFiles.
      assert.equal(file, join(dirname(p.dir), GOAL_PATCH_NAME))
      assert.notEqual(file, p.patchPath)
      assert.equal(readFileSync(file, 'utf8').includes('command-goal') === false, true)
      // The default does not swap the engine row, so no record is left for the copies.
      assert.equal(existsSync(join(dirname(p.dir), ENGINE_ROW_NAME)), false)
      // A later launch with nothing to change drops the stale overlay.
      assert.deepEqual(reconcileGoal({ ...p, layers: [], patches: [] }), [])
      assert.equal(existsSync(file), false)
    } finally { rmSync(p.home, { recursive: true, force: true }) }
  })

  test('records the row it swapped out and its position for the Bot preset copies', () => {
    const p = profile()
    try {
      reconcileGoal(p, true)
      const record = load(readFileSync(join(dirname(p.dir), ENGINE_ROW_NAME), 'utf8'))
      assert.equal(record.base, 'standard')
      assert.equal(record.group, 'delegation')
      assert.equal(record.row.name, BASE_ENGINE)
      assert.deepEqual(record.row.config, { provider: 'spawn' })
      const group = groupOf(presetsOf(p.layers).find(preset => preset.config?.id === 'standard').config.plugins, 'delegation')
      assert.equal(record.index, group.config.findIndex(row => row?.name === BASE_ENGINE))
    } finally { rmSync(p.home, { recursive: true, force: true }) }
  })

  test('engine false drops a record left by an earlier launch', () => {
    const p = profile()
    try {
      reconcileGoal(p, true)
      const engineFile = join(dirname(p.dir), ENGINE_ROW_NAME)
      assert.equal(existsSync(engineFile), true)
      reconcileGoal(p, false)
      assert.equal(existsSync(engineFile), false)
    } finally { rmSync(p.home, { recursive: true, force: true }) }
  })

  test('a standard preset with no engine row leaves no record behind', () => {
    const p = profile({ layers: [{ packageName: 'x', packageDir: '', patchPaths: [], patches: [standardWithoutGoals({ engine: false })] }] })
    try {
      reconcileGoal(p)
      assert.equal(existsSync(join(dirname(p.dir), ENGINE_ROW_NAME)), false)
    } finally { rmSync(p.home, { recursive: true, force: true }) }
  })
})
