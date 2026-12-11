const assert = require('node:assert/strict')
const { existsSync, readdirSync, readFileSync } = require('node:fs')
const { dirname, join, relative, resolve, sep } = require('node:path')
const { test } = require('node:test')
const watched = require('../metro.watched.js')

// Metro reads the app folder and the folders metro.config.js watches, and nothing else. An import
// that leaves the app therefore has to land in a watched folder, or the release bundle stops at
// "Unable to resolve module". No pull request bundles the app, so this is the check that says so.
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
  for (const file of files) {
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](\.\.?\/[^'"]+)['"]/gu)) {
      const target = resolve(dirname(file), specifier)
      if (!inside(target)) offenders.push(`${relative(app, file)} imports ${specifier}`)
    }
  }
  assert.deepEqual(offenders, [], `Metro cannot read these: ${offenders.join(', ')}`)
})
