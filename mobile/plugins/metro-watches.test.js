const assert = require('node:assert/strict')
const { existsSync, readdirSync, readFileSync } = require('node:fs')
const { dirname, join, relative, resolve, sep } = require('node:path')
const { test } = require('node:test')
const watched = require('../metro.watched.js')

// Metro reads the app folder and the folders metro.config.js watches, and nothing else. An import
// that leaves the app therefore has to land in a watched folder, or the release bundle stops at
// "Unable to resolve module". No pull request bundles the app, so this is the check that says so.
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']

// A // line is not a comment inside a string or a URL, so only strip it after whitespace or the
// start of a line; block comments are stripped everywhere.
const withoutComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/(^|[^:'"`])\/\/.*$/gmu, '$1')

// Every way a module can name a file: static import/export, dynamic import, require and
// require.resolve, and the mock APIs the test projects use. A template literal with ${} is not
// a static specifier, so it is ignored.
const SPECIFIER = /(?:\bfrom|\bimport|\brequire(?:\.resolve)?|\bjest\.mock|\bvi\.mock|\bmock\.module)\s*\(?\s*(['"`])([^'"`]+)\1/gu

const resolves = (target) => {
  if (existsSync(target)) return true
  if (EXTENSIONS.some((extension) => existsSync(target + extension))) return true
  if (EXTENSIONS.some((extension) => existsSync(join(target, `index${extension}`)))) return true
  return false
}

test('every import that leaves the app folder lands in a folder Metro watches', () => {
  const app = resolve(__dirname, '..')
  const roots = [app, ...watched.map((folder) => resolve(folder))]
  const inside = (path) => roots.some((root) => path === root || path.startsWith(root + sep))
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      if (/\.(?:ts|tsx|js|jsx)$/u.test(entry.name)) files.push(path)
    }
  }
  walk(join(app, 'src'))
  for (const entry of ['index.ts', 'App.tsx']) {
    const path = join(app, entry)
    if (existsSync(path)) files.push(path)
  }
  const offenders = []
  const unresolved = []
  for (const file of files) {
    const text = withoutComments(readFileSync(file, 'utf8'))
    for (const [, , specifier] of text.matchAll(SPECIFIER)) {
      if (!specifier.startsWith('.')) continue
      if (specifier.includes('${')) continue
      const target = resolve(dirname(file), specifier)
      const where = `${relative(app, file)} imports ${specifier}`
      if (!inside(target)) { offenders.push(where); continue }
      if (!resolves(target)) unresolved.push(where)
    }
  }
  assert.deepEqual(offenders, [], `Metro cannot read these: ${offenders.join(', ')}`)
  assert.deepEqual(unresolved, [], `these imports resolve to nothing: ${unresolved.join(', ')}`)
})
