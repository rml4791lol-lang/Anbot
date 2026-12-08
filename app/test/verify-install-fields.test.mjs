import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { REPORTED_FIELDS, STRICT_FIELDS } from '../scripts/verify-install-fields.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')

test('the install check compares nine Bot settings exactly, the model included', () => {
  assert.deepEqual(STRICT_FIELDS, [
    'name', 'role', 'avatar', 'instructions', 'model', 'effort', 'workDir', 'directWorkDir', 'capabilities',
  ])
})

test('the skill shortlist is reported, not compared', () => {
  assert.deepEqual(REPORTED_FIELDS, ['skillShortlist'])
  assert.equal(STRICT_FIELDS.length, 9)
  assert.ok(!STRICT_FIELDS.includes('skillShortlist'))
})

test('verify-install.mjs uses that list, not one of its own', () => {
  const source = read('../scripts/verify-install.mjs')
  assert.match(source, /import \{ REPORTED_FIELDS, STRICT_FIELDS \} from '\.\/verify-install-fields\.mjs'/u)
  assert.match(source, /for \(const field of STRICT_FIELDS\)/u)
  assert.doesNotMatch(source, /const SETTINGS = /u)
})
