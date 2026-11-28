// The install runner (src/host/install.js): the command it runs, and the promise
// that a missing program is refused before anything runs. Nothing here starts a
// real global install: both the lookup and the runner are injected.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInstall } from '../src/host/install.js'

const noSuchProgram = () => undefined
const present = name => (name === 'npm' ? '/usr/local/bin/npm' : undefined)

test('a missing program is refused before anything runs', async () => {
  let ran = false
  await assert.rejects(
    runInstall(['npm', 'install', '-g', '@anthropic-ai/claude-code'], { find: noSuchProgram, run: () => { ran = true } }),
    /npm is not installed/,
  )
  assert.equal(ran, false, 'the runner was never called')
})

test('the command is passed through as an argument list, never as a shell line', async () => {
  const calls = []
  const run = (file, args, options, callback) => {
    calls.push({ file, args, options })
    callback(null, 'added 2 packages\n', '')
  }
  const result = await runInstall(['npm', 'install', '-g', '@openai/codex'], { find: present, run })
  assert.deepEqual(calls.map(call => [call.file, call.args]), [['/usr/local/bin/npm', ['install', '-g', '@openai/codex']]])
  assert.equal(calls[0].options.timeout, 5 * 60_000)
  assert.equal(result.output, 'added 2 packages')
})

test('a failing installer rejects with the tail of what it printed', async () => {
  const run = (file, args, options, callback) => {
    const error = Object.assign(new Error('exit 1'), { code: 1 })
    callback(error, '', 'line one\nline two\nline three\nline four\n')
  }
  await assert.rejects(runInstall(['npm', 'install', '-g', '@openai/codex'], { find: present, run }), (error) => {
    assert.match(error.message, /npm could not install @openai\/codex/)
    // Only the last three lines, so a long failure stays readable.
    assert.doesNotMatch(error.message, /line one/)
    assert.match(error.message, /line four/)
    return true
  })
})

test('the output a caller sees is bounded', async () => {
  const run = (file, args, options, callback) => callback(null, 'x'.repeat(10_000), '')
  const { output } = await runInstall(['npm', 'install', '-g', '@openai/codex'], { find: present, run })
  assert.equal(output.length, 2_000)
})
