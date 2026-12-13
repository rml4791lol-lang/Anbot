import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'

const plugin = resolve(import.meta.dirname, '..')
const registryFile = join(plugin, 'src', 'host', 'module-registry.js')
const features = join(plugin, 'src', 'features')
const generator = join(plugin, 'scripts', 'generate-module-registry.mjs')

const entries = () => [...readFileSync(registryFile, 'utf8').matchAll(/^\s*\["([^"]+)","([^"]+)","([^"]+)"\],?$/gm)].map(match => [match[1], match[2], match[3]])
const manifests = () => readdirSync(features, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => JSON.parse(readFileSync(join(features, entry.name, 'module.json'), 'utf8')))

test('the registry is generated and up to date', () => {
  const result = spawnSync(process.execPath, [generator, '--check'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /module registry: ok \(\d+ modules\)/)
})

test('the registry installs the same modules in the same order', async () => {
  const { MODULE_ENTRIES, MODULES } = await import('../src/host/module-registry.js')
  const rows = entries()
  assert.equal(MODULE_ENTRIES.length, 105)
  assert.equal(MODULES.length, rows.length)
  for (const [index, [id, , file]] of MODULE_ENTRIES.entries()) {
    assert.ok(existsSync(resolve(plugin, 'src', 'host', file)), `${id}: ${file} exists`)
    assert.equal(typeof MODULES[index].install, 'function', `${id}: ${file} exports install`)
  }
  assert.deepEqual(MODULE_ENTRIES.slice(0, 4).map(row => row[0]), ['feedback', 'core', 'core', 'skills'])
  assert.deepEqual(MODULE_ENTRIES.at(-1).slice(0, 2), ['models', 'chatgpt'])
})

test('the registry keeps the order a few modules depend on', () => {
  const at = name => entries().findIndex(row => row[1] === name)
  assert.ok(at('insights') >= 0 && at('insights') < at('turns'), 'insights installs before turns')
  assert.ok(at('advisor') > at('approvals'), 'advisor installs after approvals')
  assert.ok(at('homeGuard') < at('parts'), 'homeGuard settles before the turn parts')
})

test('every manifest is in the registry or is a host library', async () => {
  const { HOST_LIBRARIES } = await import('../scripts/generate-module-registry.mjs')
  const installed = new Set(entries().map(row => row[0]))
  for (const manifest of manifests()) {
    if (HOST_LIBRARIES.includes(manifest.id)) {
      assert.ok(!installed.has(manifest.id), `${manifest.id} is a host library but the registry installs it`)
    } else if (manifest.entry?.host) {
      assert.ok(installed.has(manifest.id), `${manifest.id} declares ${manifest.entry.host} but the registry does not install it`)
    } else {
      assert.ok(!installed.has(manifest.id), `${manifest.id} has no host entry but the registry installs it`)
    }
  }
  const ids = new Set(manifests().map(manifest => manifest.id))
  for (const id of installed) if (id !== 'core') assert.ok(ids.has(id), `${id} is installed but has no manifest`)
})
