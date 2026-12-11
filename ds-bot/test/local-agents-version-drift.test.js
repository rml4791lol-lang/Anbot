// #44: a local CLI whose upstream version changed is not ok. Its sign-in prompt, output
// format and model list move with the version, so the health the host reports has to say
// the CLI changed instead of leaving the route looking healthy until a turn fails.
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { ENGINES } from '../src/features/local-agents/host/local-agents/engines.js'
import { install as installLocalAgents } from '../src/features/local-agents/host/local-agents/index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const ROUTE = 'local-codex-cli'

// A bench with one CLI of our own on the path, and probes under the test's control: the
// version and the sign-in answer are what a real `--version` and status command vary on.
function bench(t, { state = { bots: {} } } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-cli-version-'))
  const owner = new Context()
  const ctx = fakeContext({ services: { llm: new LlmRuntime(owner) } })
  const original = ENGINES[ROUTE]
  // Windows only accepts an executable with an extension, and runs a .cmd through cmd.
  const cli = join(home, process.platform === 'win32' ? 'codex.cmd' : 'codex')
  writeFileSync(cli, process.platform === 'win32' ? `@ECHO off\r\n"${process.execPath}" -e "0" %*\r\n` : '')
  chmodSync(cli, 0o755)
  ENGINES[ROUTE] = { ...original, command: cli, commands: [cli] }
  const seen = { version: 'codex-cli 0.1.0', signedIn: true }
  const probes = { version: 0, signIn: 0 }
  const saves = []
  const rt = {
    ctx,
    state,
    save: () => { saves.push(JSON.parse(JSON.stringify(state.localAgents ?? {}))); return Promise.resolve() },
  }
  installLocalAgents(rt, {
    probeSignIn: async () => { probes.signIn += 1; return seen.signedIn },
    probeVersion: async () => {
      probes.version += 1
      return seen.version === undefined ? { ok: false } : { ok: true, version: seen.version }
    },
  })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    ENGINES[ROUTE] = original
    await ctx.dispose()
    await owner.fiber.dispose()
    removeHome(home)
  }
  t.after(close)
  const read = async (endpoint = 'local-agents') => {
    const list = await rt.localAgentsEndpoint(endpoint, {})
    return list.detected.find(entry => entry.route === ROUTE)
  }
  return { rt, read, seen, probes, saves, state, cli, close }
}

test('a CLI upgraded since the version it worked at reports version-drift, never ok (#44)', async (t) => {
  const f = bench(t)
  const first = await f.read()
  assert.equal(first.health, 'ok')
  assert.equal(first.version, 'codex-cli 0.1.0')
  assert.equal(first.versionDrift, null)
  assert.deepEqual(f.state.localAgents.versions[ROUTE].version, 'codex-cli 0.1.0')

  f.seen.version = 'codex-cli 0.2.0'
  const changed = await f.read('local-agent-refresh')
  assert.equal(changed.health, 'version-drift')
  assert.deepEqual(changed.versionDrift, { from: 'codex-cli 0.1.0', to: 'codex-cli 0.2.0' })
  // The CLI is still signed in: the version is what moved, and the state says so on its own.
  assert.equal(changed.signedIn, true)
  // Nothing moves the baseline by itself; only a recheck accepts a version.
  assert.equal(f.state.localAgents.versions[ROUTE].version, 'codex-cli 0.1.0')
  assert.equal(f.state.localAgents.versions[ROUTE].changed.to, 'codex-cli 0.2.0')
})

test('a recheck that finds the CLI usable accepts the new version and returns to ok', async (t) => {
  const f = bench(t)
  await f.read()
  f.seen.version = 'codex-cli 0.2.0'
  assert.equal((await f.read('local-agent-refresh')).health, 'version-drift')

  const checked = await f.read('local-agent-refresh')
  assert.equal(checked.health, 'ok')
  assert.equal(checked.versionDrift, null)
  assert.equal(checked.version, 'codex-cli 0.2.0')
  const recorded = f.state.localAgents.versions[ROUTE]
  assert.equal(recorded.version, 'codex-cli 0.2.0')
  assert.equal(recorded.changed, undefined, 'an accepted version leaves nothing pending')
})

test('a recheck that finds the CLI signed out keeps the change visible', async (t) => {
  const f = bench(t)
  await f.read()
  f.seen.version = 'codex-cli 0.2.0'
  f.seen.signedIn = false
  assert.equal((await f.read('local-agent-refresh')).health, 'version-drift')

  const again = await f.read('local-agent-refresh')
  // Signed out at a version nobody checked is still the version change: saying only
  // "not signed in" is the symptom #44 is about.
  assert.equal(again.health, 'version-drift')
  assert.equal(again.signedIn, false)
  assert.equal(f.state.localAgents.versions[ROUTE].version, 'codex-cli 0.1.0')
})

test('a change one run recorded is still a drift in the next', async (t) => {
  const first = bench(t)
  await first.read()
  first.seen.version = 'codex-cli 0.2.0'
  assert.equal((await first.read('local-agent-refresh')).health, 'version-drift')
  const carried = first.state
  await first.close()

  const second = bench(t, { state: carried })
  assert.equal(second.seen.version, 'codex-cli 0.1.0', 'the next run reads the version it now sees')
  second.seen.version = 'codex-cli 0.2.0'
  const row = await second.read()
  assert.equal(row.health, 'version-drift')
  assert.deepEqual(row.versionDrift, { from: 'codex-cli 0.1.0', to: 'codex-cli 0.2.0' })
})

test('a CLI back at the version it worked at is ok again without a recheck', async (t) => {
  const first = bench(t)
  await first.read()
  first.seen.version = 'codex-cli 0.2.0'
  assert.equal((await first.read('local-agent-refresh')).health, 'version-drift')
  const carried = first.state
  await first.close()

  const second = bench(t, { state: carried })
  const row = await second.read()
  assert.equal(row.version, 'codex-cli 0.1.0')
  assert.equal(row.health, 'ok')
  assert.equal(row.versionDrift, null)
  assert.equal(second.state.localAgents.versions[ROUTE].changed, undefined)
})

test('a CLI whose --version does not answer records no baseline', async (t) => {
  const f = bench(t)
  f.seen.version = undefined
  const row = await f.read()
  assert.equal(row.version, null)
  assert.equal(row.versionDrift, null)
  // No version dimension was read, so the four states decide: it is installed and signed
  // in, which is what the route needs to run. An unreadable version proves nothing.
  assert.equal(row.health, 'ok')
  assert.equal(f.state.localAgents.versions, undefined)

  // The first version it does report becomes the one it works at, so it cannot be read as
  // a change from a version nothing ever confirmed.
  f.seen.version = 'codex-cli 0.1.0'
  const read = await f.read('local-agent-refresh')
  assert.equal(read.versionDrift, null)
  assert.equal(read.health, 'ok')
  f.seen.version = 'codex-cli 0.2.0'
  assert.deepEqual((await f.read('local-agent-refresh')).versionDrift, { from: 'codex-cli 0.1.0', to: 'codex-cli 0.2.0' })
})

test('removing a custom agent takes its version baseline with it', async (t) => {
  const f = bench(t)
  const added = await f.rt.localAgentsEndpoint('local-agent-add', { name: 'Mine', command: f.cli, args: [] })
  const versions = (f.state.localAgents.versions ??= {})
  versions[added.route] = { version: 'mine 1.0.0', at: 1 }
  await f.rt.localAgentsEndpoint('local-agent-remove', { id: added.id })
  assert.equal(f.state.localAgents.versions[added.route], undefined)
})

test('the Bot runtime view carries the same health as the Local agents list', async (t) => {
  const f = bench(t)
  await f.read()
  const before = await f.rt.observeLocalAgent(ROUTE)
  assert.equal(before.installed, true)
  assert.equal(before.health, 'ok')
  assert.equal(before.version, 'codex-cli 0.1.0')

  f.seen.version = 'codex-cli 0.2.0'
  await f.read('local-agent-refresh')
  const after = await f.rt.observeLocalAgent(ROUTE)
  assert.equal(after.health, 'version-drift')
  assert.deepEqual(after.versionDrift, { from: 'codex-cli 0.1.0', to: 'codex-cli 0.2.0' })

  unlinkSync(f.cli)
  const gone = await f.rt.observeLocalAgent(ROUTE)
  assert.deepEqual([gone.installed, gone.health, gone.version], [false, 'missing', null])
})
