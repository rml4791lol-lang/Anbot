import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'

const checker = resolve(import.meta.dirname, '..', 'scripts', 'check-module-manifests.mjs')
const generator = resolve(import.meta.dirname, '..', 'scripts', 'generate-feature-registry.mjs')

const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })

// A module.json tree in a temporary directory; --root points the checker at it. The defaults
// are the fields every manifest now states, so a test names only what it is about.
const tree = (t, modules) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-module-manifests-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'host'), { recursive: true })
  for (const [id, fields] of Object.entries(modules)) {
    const dir = join(root, 'features', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'module.json'), JSON.stringify({
      id, entry: {}, switch: null, off: [],
      name: 'Alpha', zh: '甲', description: 'A.', category: 'ui',
      ...fields,
    }))
  }
  return root
}
const scan = (t, modules) => run(checker, '--root', tree(t, modules))

test('the current tree still passes', () => {
  const result = run(checker)
  assert.equal(result.status, 0)
  assert.match(result.stdout, /module manifests: \d+ modules/)
  assert.doesNotMatch(result.stdout, /WARN/)
})

test('a module states its name, description and category', (t) => {
  const result = scan(t, { alpha: { name: undefined, zh: undefined, description: undefined, category: undefined } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: name: is required; the plugin list shows it/)
  assert.match(result.stdout, /FAIL alpha: zh: is required; the plugin list shows it/)
  assert.match(result.stdout, /FAIL alpha: description: is required; the plugin list shows it/)
  assert.match(result.stdout, /FAIL alpha: category: is required/)
})

test('a core module is valid and needs no switch', (t) => {
  const result = scan(t, { alpha: { core: true } })
  assert.equal(result.status, 0)
})

test('a new manifest becomes a module without editing a shared list', (t) => {
  const root = tree(t, { alpha: { name: 'Alpha', zh: '甲', description: 'A.', category: 'ui' } })
  const generated = run(generator, '--root', root)
  assert.equal(generated.status, 0, generated.stderr)
  const registry = readFileSync(join(root, 'host', 'feature-registry.js'), 'utf8')
  assert.match(registry, /export const MODULES = \[/)
  assert.match(registry, /id: 'alpha'.*category: 'ui', core: false, switchable: false, switch: null/)
  const checked = run(checker, '--root', root)
  assert.equal(checked.status, 0, checked.stdout)
  assert.match(checked.stdout, /module manifests: 1 module/)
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

test('a feature states its plugin row in the manifest', (t) => {
  const result = scan(t, {
    alpha: {
      switch: 'anbot:alpha',
      name: 'Alpha', zh: '甲', description: 'A.', zhDescription: '甲。',
      category: 'ui', pluginCategory: 'productivity', perBot: true, defaultEnabled: false,
      toolPrefixes: ['alpha_'], tools: ['alpha_tool'],
    },
  })
  // The temporary tree has no generated registry, so the declared id is unknown there.
  assert.equal(result.status, 1)
  assert.doesNotMatch(result.stdout, /WARN/, 'the new fields are known')
  assert.match(result.stdout, /FAIL alpha: switch: anbot:alpha is not a feature id in host\/feature-registry\.js/)
})

test('a plugin field of the wrong type is rejected', (t) => {
  const result = scan(t, {
    alpha: { perBot: 'yes', defaultEnabled: 1, toolPrefixes: 'alpha_', tools: [7] },
  })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: perBot: must be a boolean/)
  assert.match(result.stdout, /FAIL alpha: defaultEnabled: must be a boolean/)
  assert.match(result.stdout, /FAIL alpha: toolPrefixes: must be an array of strings/)
  assert.match(result.stdout, /FAIL alpha: tools\[0\]: must be a non-empty string/)
})

test('a declared feature without its display fields is rejected', (t) => {
  const result = scan(t, { alpha: { switch: 'anbot:alpha', toolPrefixes: ['alpha_'], name: undefined, zh: undefined, description: undefined } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL alpha: name: a feature declares this; the plugin list shows it/)
  assert.match(result.stdout, /FAIL alpha: zhDescription: a feature declares this; the plugin list shows it/)
})

test('a second switch of one module is validated', (t) => {
  const wellFormed = scan(t, {
    alpha: {
      switch: null,
      tools: ['alpha_tool'],
      switches: [{ id: 'anbot:alpha-two', name: 'Alpha two', zh: '甲二', description: 'A2.', zhDescription: '甲二。' }],
    },
  })
  assert.doesNotMatch(wellFormed.stdout, /WARN/, 'a well-formed second switch has no field warnings')
  // --root has no generated registry, so the id it names is unknown there too.
  assert.match(wellFormed.stdout, /anbot:alpha-two is not a feature id/)
  const invalid = scan(t, { alpha: { switches: [{ id: 'nope', name: 'X' }] } })
  assert.equal(invalid.status, 1)
  assert.match(invalid.stdout, /FAIL alpha: switches\[0\]\.id: must be an anbot: feature id/)
  assert.match(invalid.stdout, /FAIL alpha: switches\[0\]\.zh: a feature declares this/)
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
