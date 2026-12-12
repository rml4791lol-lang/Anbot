import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { FEATURE_CATEGORIES, FEATURE_TRUST, scanFeatureManifests, validateFeatureManifest } from '../src/host/feature-manifests.js'

const PLUGIN = dirname(import.meta.dirname)
const SCRIPT = join(PLUGIN, 'scripts', 'check-feature-manifests.mjs')

const valid = (overrides = {}) => ({
  id: 'dex',
  category: 'skills',
  trust: 'capability',
  needs: [],
  host: 'host/index.js',
  client: 'client/index.js',
  api: ['dex-list'],
  tools: [],
  settings: [],
  ...overrides,
})

// A features directory built from scratch. `feature` writes the sides a manifest points at, so a
// test can leave one out when the path rule is what it checks.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'anbot-feature-manifests-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const feature = (name, manifest, { category, sides = ['host/index.js', 'client/index.js'] } = {}) => {
    const dir = category === undefined ? join(root, name) : join(root, category, name)
    for (const side of sides) {
      mkdirSync(dirname(join(dir, side)), { recursive: true })
      writeFileSync(join(dir, side), '')
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
    return dir
  }
  return { root, feature }
}

const errorMatching = (result, pattern) => result.errors.find(error => pattern.test(error.message))

test('the category and trust lists are the ones the plan names', () => {
  assert.deepEqual(FEATURE_CATEGORIES, ['control', 'orchestration', 'workflow', 'memory', 'skills'])
  assert.deepEqual(FEATURE_TRUST, ['control-plane', 'capability'])
})

test('a valid manifest is scanned with its fields', (t) => {
  const f = fixture(t)
  const dir = f.feature('dex', valid())
  const { manifests, errors } = scanFeatureManifests(f.root)
  assert.deepEqual(errors, [])
  assert.equal(manifests.length, 1)
  const [entry] = manifests
  assert.equal(entry.id, 'dex')
  assert.equal(entry.category, 'skills')
  assert.equal(entry.trust, 'capability')
  assert.deepEqual(entry.needs, [])
  assert.equal(entry.host, 'host/index.js')
  assert.equal(entry.client, 'client/index.js')
  assert.deepEqual(entry.api, ['dex-list'])
  assert.deepEqual(entry.tools, [])
  assert.deepEqual(entry.settings, [])
  assert.equal(entry.folderName, 'dex')
  assert.equal(entry.dir, dir)
})

test('a manifest in its category folder is scanned', (t) => {
  const f = fixture(t)
  const dir = f.feature('dex', valid({ category: 'memory' }), { category: 'memory' })
  const { manifests, errors } = scanFeatureManifests(f.root)
  assert.deepEqual(errors, [])
  assert.equal(manifests.length, 1)
  assert.equal(manifests[0].dir, dir)
  assert.equal(manifests[0].category, 'memory')
})

test('host, client, api, tools and settings are optional', (t) => {
  const f = fixture(t)
  f.feature('minimal', { id: 'minimal', category: 'workflow', trust: 'control-plane', needs: [] }, { sides: [] })
  const { manifests, errors } = scanFeatureManifests(f.root)
  assert.deepEqual(errors, [])
  assert.equal(manifests.length, 1)
  assert.equal(manifests[0].host, undefined)
  assert.equal(manifests[0].client, undefined)
  assert.equal(manifests[0].api, undefined)
})

test('a valid manifest passes the validator on its own', (t) => {
  const f = fixture(t)
  f.feature('dex', valid())
  const { manifest, errors } = validateFeatureManifest(valid(), { folderName: 'dex', featuresDir: f.root })
  assert.deepEqual(errors, [])
  assert.equal(manifest.id, 'dex')
  assert.equal(manifest.folderName, undefined)
})

test('the real features directory scans without errors', () => {
  const { errors } = scanFeatureManifests(join(PLUGIN, 'src', 'features'))
  assert.deepEqual(errors, [])
})

test('a manifest that is not valid JSON is reported with its path', (t) => {
  const f = fixture(t)
  const dir = f.feature('broken', '{"id":')
  const { manifests, errors } = scanFeatureManifests(f.root)
  assert.equal(manifests.length, 0)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].file, join(dir, 'manifest.json'))
  assert.match(errors[0].message, /not valid JSON/)
})

test('a manifest that is not a JSON object is rejected', (t) => {
  const f = fixture(t)
  f.feature('broken', '[]')
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /must be a JSON object/))
})

test('an unknown field is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', { ...valid(), neeed: [] })
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /unknown field "neeed"/))
})

test('a missing id is rejected', (t) => {
  const f = fixture(t)
  const manifest = valid()
  delete manifest.id
  f.feature('dex', manifest)
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /id is required/))
})

test('an id that is not lowercase letters, digits and hyphens is rejected', (t) => {
  const f = fixture(t)
  f.feature('Dex', valid({ id: 'Dex' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /id "Dex" is not lowercase letters, digits and hyphens/))
})

test('an id that does not match its folder name is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ id: 'other' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /does not match the folder name "dex"/))
})

test('an unknown category is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ category: 'productivity' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /category "productivity" is not one of/))
})

test('an unknown trust is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ trust: 'agent' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /trust "agent" is not one of/))
})

test('needs must be an array of feature ids', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ needs: 'roster' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /needs must be an array of feature ids/))
})

test('a need that is not a feature id is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ needs: ['Roster'] }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /needs\[0\] must be a lowercase feature id/))
})

test('a need that names no manifest is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ needs: ['roster'] }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /needs "roster", which no scanned manifest declares/))
})

test('a need that names another manifest passes', (t) => {
  const f = fixture(t)
  f.feature('roster', valid({ id: 'roster' }))
  f.feature('dex', valid({ needs: ['roster'] }))
  const { manifests, errors } = scanFeatureManifests(f.root)
  assert.deepEqual(errors, [])
  assert.equal(manifests.length, 2)
})

test('a cycle is rejected and names every feature in it', (t) => {
  const f = fixture(t)
  f.feature('a', valid({ id: 'a', needs: ['b'] }))
  f.feature('b', valid({ id: 'b', needs: ['a'] }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /needs form a cycle: a -> b -> a/))
})

test('a feature that needs itself is a cycle', (t) => {
  const f = fixture(t)
  f.feature('a', valid({ id: 'a', needs: ['a'] }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /needs form a cycle: a -> a/))
})

test('two manifests with the same id are rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ category: 'control' }), { category: 'control' })
  f.feature('dex', valid({ category: 'memory' }), { category: 'memory' })
  const { errors } = scanFeatureManifests(f.root)
  const duplicate = errorMatching({ errors }, /duplicate id "dex"/)
  assert.ok(duplicate)
  assert.match(duplicate.message, /control[\\/]dex/)
})

test('an absolute host path is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ host: '/etc/hosts' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /host must be a relative path/))
})

test('a host file that does not exist is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid(), { sides: ['client/index.js'] })
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /host "host\/index.js" does not exist/))
})

test('a host path that escapes the feature folder is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ host: '../outside.js' }))
  writeFileSync(join(f.root, 'outside.js'), '')
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /host "..\/outside.js" resolves outside the feature folder/))
})

test('a host path that is a directory is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ host: 'host' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /host "host" is not a file/))
})

test('a client path that escapes the feature folder is rejected', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ client: '../outside.js' }))
  writeFileSync(join(f.root, 'outside.js'), '')
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /client "..\/outside.js" resolves outside the feature folder/))
})

test('api must be an array of handler names', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ api: 'dex-list' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /api must be an array of handler names/))
})

test('tools and settings must be arrays', (t) => {
  const f = fixture(t)
  f.feature('dex', valid({ tools: {}, settings: 'none' }))
  const { errors } = scanFeatureManifests(f.root)
  assert.ok(errorMatching({ errors }, /tools must be an array/))
  assert.ok(errorMatching({ errors }, /settings must be an array/))
})

test('a missing features directory is reported', (t) => {
  const f = fixture(t)
  const { manifests, errors } = scanFeatureManifests(join(f.root, 'gone'))
  assert.deepEqual(manifests, [])
  assert.ok(errorMatching({ errors }, /features directory does not exist/))
})

test('the check script exits 0 on the current tree', () => {
  const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('the check script prints each broken manifest and exits 1', (t) => {
  const f = fixture(t)
  f.feature('broken', valid({ category: 'nope' }))
  const result = spawnSync(process.execPath, [SCRIPT, f.root], { encoding: 'utf8' })
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /broken.manifest\.json/)
  assert.match(result.stdout, /category "nope" is not one of/)
})
