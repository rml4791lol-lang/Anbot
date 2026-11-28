// A team needs no agent CLI. This boots the plugin in a child process whose PATH
// is empty, so nothing Codex- or Claude-shaped is found on it, and checks what an
// install without those CLIs depends on: the team starts, the extras it ships
// with still apply, and a CLI extra that is missing says so instead of silently
// doing nothing.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'

const FIXTURE = fileURLToPath(new URL('./fixtures/no-cli-boot.mjs', import.meta.url))

async function boot() {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--import', './test/harness-resolve.mjs', FIXTURE], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, PATH: '', SHELL: '/bin/false' },
    timeout: 90_000,
    maxBuffer: 8 * 1024 * 1024,
  }).catch((error) => {
    throw new Error(`the child could not boot the team: ${error.stderr || error.message}`)
  })
  if (stderr.trim() !== '') throw new Error(`the child wrote to stderr: ${stderr}`)
  return JSON.parse(stdout.trim().split('\n').at(-1))
}

test('a team boots and answers with nothing from the machine on its PATH', async () => {
  const answer = await boot()
  assert.equal(answer.state, true, 'the team answers state with no CLI on its PATH')
  assert.equal(answer.agents.ok, true, 'the Local agents page answers')
  assert.equal(answer.extras.ok, true, 'the extras list answers')
  const byId = Object.fromEntries(answer.extras.value.map(entry => [entry.id, entry]))
  for (const id of ['library-docs', 'context7']) assert.equal(byId[id].on, true, `${id} is on`)
})

test('a CLI extra reports whether its program is on this machine, never pretending', async () => {
  const answer = await boot()
  const byId = Object.fromEntries(answer.after.value.map(entry => [entry.id, entry]))
  // The fixed search folders (/opt/homebrew/bin and the like) are not on PATH, so a
  // machine that really has the CLI may still find it. What must hold either way: the
  // answer is a real check, and an uninstalled one offers no button without npm.
  assert.equal(typeof byId['claude-code'].installed, 'boolean')
  if (byId['claude-code'].installed === false) assert.equal(byId['claude-code'].installable, undefined)
  assert.equal(byId['claude-code'].on, true, 'the choice is saved even when it is not installed')
})
