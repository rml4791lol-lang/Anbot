import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The Bot team package is left out of the asar on purpose (the `!node_modules/ds-bot{,/**/*}`
// line of electron-builder.yml): it ships beside the app as the seed, and the app loads it from
// its own data directory. An import of the package therefore resolves in a checkout, where
// node_modules has it, and fails in every packaged app, whose main process then never reaches
// its window. No pull request builds a package, so this is the check that says so.
test('no source that ships in the app imports the Bot team package', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url))
  const offenders = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      if (!/\.(?:mjs|cjs|js)$/u.test(entry.name)) continue
      for (const [, specifier] of readFileSync(path, 'utf8').matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](ds-bot(?:\/[^'"]*)?)['"]/gu)) {
        offenders.push(`${path.slice(src.length)} imports ${specifier}`)
      }
    }
  }
  walk(src)
  assert.deepEqual(offenders, [], `these resolve in a checkout and fail in a packaged app: ${offenders.join(', ')}`)
})
