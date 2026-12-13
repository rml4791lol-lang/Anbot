// The feature registry is generated from the feature manifests, so a module's module.json is
// what makes it a plugin: a temporary tree with one manifest has to reach the same registry the
// core installs, without feature-plugins.js knowing the module.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { FEATURES, FEATURE_TOOLS, MODULES, TOOL_OWNERS } from '../src/host/feature-registry.js'
import { FEATURES as PLUGIN_FEATURES, install } from '../src/host/feature-plugins.js'

const plugin = resolve(import.meta.dirname, '..')
const generator = join(plugin, 'scripts', 'generate-feature-registry.mjs')
const checker = join(plugin, 'scripts', 'check-module-manifests.mjs')

const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })

test('the registry is generated and up to date', () => {
  const result = run(generator, '--check')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /feature registry: ok \(25 features, 34 tools\)/)
})

test('feature-plugins installs the generated list', () => {
  assert.equal(PLUGIN_FEATURES, FEATURES)
})

test('every feature keeps its id, its row and its default', () => {
  const ids = FEATURES.map(feature => feature.id)
  assert.equal(new Set(ids).size, ids.length, 'ids are unique')
  assert.deepEqual(ids.slice(0, 3), ['anbot:native-sidebar', 'anbot:notify', 'anbot:details'])
  const byId = new Map(FEATURES.map(feature => [feature.id, feature]))
  assert.equal(byId.get('anbot:native-sidebar').name, 'Native sidebar')
  assert.equal(byId.get('anbot:insights').perBot, true)
  assert.equal(byId.get('anbot:insights').toolPrefixes, undefined, 'a feature without tools names none')
  assert.equal(byId.get('anbot:subagents').defaultEnabled, false)
  // D-238: a Main Bot works directly unless the team switched it off.
  assert.equal(byId.get('anbot:lead-executes').defaultEnabled, true)
  assert.equal(byId.get('anbot:memory-auto').zh, '会话记忆')
  assert.ok(byId.get('anbot:team').toolPrefixes.includes('create_bot'))
})

test('the modules marked built in are the twenty the plugin page shows that way', () => {
  // Which modules the team stands on is a product choice (#319): a change to this list is
  // made here, on purpose, and not by an edit to one manifest.
  assert.deepEqual(MODULES.filter(module => module.core === true).map(module => module.id), [
    'account', 'api', 'approvals', 'avatars', 'bot-settings', 'bot-spec', 'channels', 'checkpoints', 'composer', 'context',
    'exchange', 'lead', 'models', 'ownership', 'plugins-page', 'secrets', 'settings', 'storage', 'tasks', 'ui-kit',
  ])
  // One built-in module also declares an optional switch; the page shows the mark, not the switch.
  assert.deepEqual(MODULES.filter(module => module.core === true && module.switchable === true).map(module => module.id), ['lead'])
  assert.equal(MODULES.length, 62)
  assert.equal(MODULES.filter(module => module.switchable === true).length, 24)
})

test('a tool belongs to exactly one feature', () => {
  assert.equal(TOOL_OWNERS.create_bot, 'anbot:team')
  assert.equal(TOOL_OWNERS.bot_remember, 'anbot:memory')
  assert.equal(TOOL_OWNERS.read_star_map, 'anbot:star-map')
  assert.equal(TOOL_OWNERS.subagent, 'anbot:subagents')
  assert.equal(FEATURE_TOOLS['anbot:subagents'].length, 15)
})

// The property this slice exists for: a manifest alone makes a feature.
test('a temporary manifest with a switch becomes a registered feature', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-feature-registry-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const src = join(root, 'src')
  const dir = join(src, 'features', 'demo')
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(src, 'host'), { recursive: true })
  writeFileSync(join(dir, 'module.json'), JSON.stringify({
    id: 'demo',
    entry: {},
    switch: 'anbot:demo',
    name: 'Demo feature',
    zh: '演示功能',
    description: 'A feature that exists only in this test.',
    zhDescription: '只在这个测试里存在的功能。',
    category: 'ui',
    pluginCategory: 'productivity',
    toolPrefixes: ['demo_'],
    off: [],
  }))

  const generated = run(generator, '--root', src)
  assert.equal(generated.status, 0, generated.stderr)
  assert.match(generated.stdout, /wrote 1 feature, 1 tool/)

  const file = join(src, 'host', 'feature-registry.js')
  const text = readFileSync(file, 'utf8')
  assert.match(text, /id: 'anbot:demo'/)
  assert.match(text, /demo_: 'anbot:demo'/)
  const registry = await import(pathToFileURL(file).href)
  assert.deepEqual(registry.FEATURES.map(feature => feature.id), ['anbot:demo'])
  assert.deepEqual(registry.MODULES.map(module => [module.id, module.category, module.switchable]), [['demo', 'ui', true]])

  // The unchanged core installs it through the same path as a real feature.
  const registered = []
  const rt = { plugins: { registerNative: desc => registered.push(desc) } }
  install(rt, registry.FEATURES)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].id, 'anbot:demo')
  assert.equal(registered[0].name, 'Demo feature')
  assert.equal(registered[0].defaultEnabled, true)
  assert.deepEqual(registered[0].toolPrefixes, ['demo_'])
  assert.equal(rt.featureEnabled('anbot:demo'), true)

  // The manifest checker sees the same feature through the generated registry.
  const checked = run(checker, '--root', src)
  assert.equal(checked.status, 0, checked.stdout)
  assert.match(checked.stdout, /module manifests: 1 module/)
})

test('two features cannot own the same tool', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-feature-registry-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const src = join(root, 'src')
  const fields = { entry: {}, name: 'A', zh: '甲', description: 'A.', zhDescription: '甲。', category: 'ui', pluginCategory: 'productivity', toolPrefixes: ['shared_'], off: [] }
  for (const id of ['alpha', 'beta']) {
    const dir = join(src, 'features', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'module.json'), JSON.stringify({ id, switch: `anbot:${id}`, ...fields }))
  }
  const result = run(generator, '--root', src)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /the tool shared_ is owned by both anbot:alpha and anbot:beta/)
})

test('a declared feature says how it reads in the plugin list', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-feature-registry-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const src = join(root, 'src')
  const dir = join(src, 'features', 'alpha')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'module.json'), JSON.stringify({ id: 'alpha', entry: {}, switch: 'anbot:alpha', zh: '甲', off: [] }))
  const result = run(generator, '--root', src)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /needs name; the plugin list shows it/)
})
