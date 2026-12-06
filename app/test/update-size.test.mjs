import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import YAML from 'yaml'
import { updateSizeCap, updateSizeVerdict } from '../scripts/update-size.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const MiB = 1024 ** 2

test('the cap is read from the installed app source, and a version without one has none', () => {
  assert.equal(updateSizeCap('export const MAX_SELF_UPDATE_BYTES = 512 * 1024 * 1024\n'), 512 * MiB)
  assert.equal(updateSizeCap('export const MAX_SELF_UPDATE_BYTES = 536870912'), 536870912)
  assert.equal(updateSizeCap('// this version downloads without a limit'), null)
  assert.equal(updateSizeCap(undefined), null)
})

test('a package that fits passes, one near the cap warns, a larger one fails', () => {
  const cap = 512 * MiB
  assert.equal(updateSizeVerdict({ size: 480 * MiB, cap }), 'ok')
  assert.equal(updateSizeVerdict({ size: Math.floor(cap * 0.94), cap }), 'ok')
  assert.equal(updateSizeVerdict({ size: Math.floor(cap * 0.95), cap }), 'ok')
  assert.equal(updateSizeVerdict({ size: Math.ceil(cap * 0.95), cap }), 'warn')
  assert.equal(updateSizeVerdict({ size: cap, cap }), 'warn')
  assert.equal(updateSizeVerdict({ size: cap + 1, cap }), 'fail')
  assert.equal(updateSizeVerdict({ size: cap + 1, cap: null }), 'none')
  assert.throws(() => updateSizeVerdict({ size: 0, cap }), TypeError)
})

test('the release workflow checks the size before it attaches the packages', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const steps = workflow.jobs.downloads.steps
  const check = steps.findIndex(step => String(step.name ?? '').startsWith('Check the macOS packages'))
  const upload = steps.findIndex(step => String(step.name ?? '').startsWith('Attach the plugin'))
  assert.ok(check >= 0, 'the size check step is missing')
  assert.ok(upload > check, 'the size check has to run before the upload')
  assert.match(steps[check].run, /check-update-size\.mjs/)
})
