import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'

const checker = resolve(import.meta.dirname, '..', 'scripts', 'check-module-manifests.mjs')

const run = (...args) => spawnSync(process.execPath, [checker, ...args], { encoding: 'utf8' })

// A module.json tree in a temporary directory; --root points the checker at it.
const scan = (t, modules) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-module-manifests-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [id, fields] of Object.entries(modules)) {
    const dir = join(root, 'features', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'module.json'), JSON.stringify({ id, entry: {}, switch: null, off: [], ...fields }))
  }
  return run('--root', root)
}

test('the current tree still passes', () => {
  const result = run()
  assert.equal(result.status, 0)
  assert.match(result.stdout, /module manifests: \d+ modules/)
  assert.doesNotMatch(result.stdout, /WARN/)
})

test('a module that predates the plugin fields is valid', (t) => {
  const result = scan(t, { alpha: {} })
  assert.equal(result.status, 0)
})

test('a module with every plugin field is valid', (t) => {
  const result = scan(t, {
    alpha: { category: 'ui', trust: 'capability', needs: [], api: ['alpha-list'], tools: ['alpha-tool'], settings: {} },
  })
  assert.equal(result.status, 0)
})

test('needs may name another module', (t) => {
  const result = scan(t, { alpha: { needs: ['beta'] }, beta: {} })
  assert.equal(result.status, 0)
})

test('an unknown category is rejected', (t) => {
  const result = scan(t, { alpha: { category: 'styling' } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: category: "styling" is not one of control, orchestration, workflow, memory, skills, ui/)
})

test('an unknown trust is rejected', (t) => {
  const result = scan(t, { alpha: { trust: 'trusted' } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: trust: "trusted" is not one of control-plane, capability/)
})

test('needs must be an array', (t) => {
  const result = scan(t, { alpha: { needs: 'beta' } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: needs: needs must be an array of module ids/)
})

test('a need must be a module id string', (t) => {
  const result = scan(t, { alpha: { needs: [7] } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: needs\[0\]: must be a module id/)
})

test('a need that names no module is rejected', (t) => {
  const result = scan(t, { alpha: { needs: ['ghost'] } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: needs\[0\]: "ghost" is not a module/)
})

test('a module cannot need itself', (t) => {
  const result = scan(t, { alpha: { needs: ['alpha'] } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: needs: form a cycle: alpha -> alpha/)
})

test('needs cannot form a cycle', (t) => {
  const result = scan(t, { alpha: { needs: ['beta'] }, beta: { needs: ['alpha'] } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: needs: form a cycle: alpha -> beta -> alpha/)
})

test('api must be an array of strings', (t) => {
  const result = scan(t, { alpha: { api: 'alpha-list' } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: api: must be an array of strings/)
})

test('api names must be non-empty strings', (t) => {
  const result = scan(t, { alpha: { api: [''] } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: api\[0\]: must be a non-empty string/)
})

test('tools must be an array of strings', (t) => {
  const result = scan(t, { alpha: { tools: { name: 'alpha' } } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: tools: must be an array of strings/)
})

test('settings must be an object', (t) => {
  const result = scan(t, { alpha: { settings: [] } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: settings: must be an object/)
})

test('an unknown top-level field is a warning, not a failure', (t) => {
  const result = scan(t, { alpha: { plugin: 'x' } })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /WARN alpha: unknown field "plugin"/)
  assert.match(result.stdout, /0 failed, 1 warning/)
})
