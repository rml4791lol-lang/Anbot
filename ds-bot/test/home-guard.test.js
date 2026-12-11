import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ALLOW_ENV, HOME_STATE, MARKER_NAME, allowedByEnv, classifyHome, dataRootOf, install } from '../src/host/home-guard.js'

const mk = name => {
  const dir = mkdtempSync(join(tmpdir(), `anbot-home-guard-${name}-`))
  return dir
}

// A runtime with the pieces the guard reads: the data directory, the folders it may
// work in, and the working directory service that holds a Session's folder.
const harness = ({ home, dshHome, team, registered, model }) => {
  const calls = { warns: [], failures: [], sets: [] }
  const listeners = []
  const workingDirectory = {
    defaultDirectory: join(home, 'nowhere'),
    get: session => session.current,
    set: async (agent, path) => {
      calls.sets.push(path)
      agent.session.current = path
      return path
    },
  }
  const rt = {
    home,
    dshHome,
    ctx: {
      get: name => (name === 'workingDirectory' ? workingDirectory : undefined),
      on: (event, listener) => { listeners.push({ event, listener }) },
    },
    isBotSession: id => id === 's1',
    taskOwners: new Map(),
    roomOf: () => undefined,
    botOf: () => ({ name: 'Chief', model }),
    // The routes a Bot can run on, as the local-agents module reports them.
    localAgentBadge: ref => (ref === 'local/agent' ? 'local/agent' : undefined),
    selfOf: id => (id === 's1' ? 'b1' : undefined),
    defaultTeamFolder: () => team,
    teamFolder: () => registered,
    warn: (template, ...args) => calls.warns.push([template, ...args]),
    noteFailure: entry => calls.failures.push(entry),
  }
  install(rt)
  const assemble = listeners.find(entry => entry.event === 'system-prompt/assemble')?.listener
  assert.ok(assemble, 'the guard listens to the system prompt')
  const agent = (cwd) => ({ id: 's1', session: { id: 's1', current: cwd, header: { cwd } } })
  const run = async cwd => assemble({}, { agent: agent(cwd) }, async () => 'assembled')
  return { rt, calls, run, agent, assemble }
}

// A data directory with the Anbot home in it, as an installation has.
const data = name => {
  const root = mk(name)
  mkdirSync(join(root, 'bot', 'workspace'), { recursive: true })
  writeFileSync(join(root, 'bot', 'state.json'), '{}')
  return root
}

test('a fresh data directory names itself and is never a copy', async () => {
  const root = data('fresh')
  const { rt, calls, run } = harness({ home: join(root, 'bot'), dshHome: root })
  await run(join(root, 'bot', 'workspace'))

  assert.equal(rt.homeGuard.state, HOME_STATE.FRESH)
  const marker = JSON.parse(readFileSync(join(root, 'bot', MARKER_NAME), 'utf8'))
  assert.equal(marker.root, await realpath(root))
  assert.deepEqual(calls.sets, [])
  assert.deepEqual(calls.failures, [])
  rmSync(root, { recursive: true, force: true })
})

test('the same data directory is read again as its own', async () => {
  const root = data('own')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))
  const second = harness({ home: join(root, 'bot'), dshHome: root })
  await second.run(join(root, 'bot', 'workspace'))

  assert.equal(second.rt.homeGuard.state, HOME_STATE.OWN)
  assert.equal(second.rt.homeGuard.original, undefined)
  assert.deepEqual(second.calls.sets, [])
  rmSync(root, { recursive: true, force: true })
})

test('a copied data directory is seen, and the original is named', async () => {
  const root = data('copy')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('copy-of')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy })
  await second.run(join(copy, 'bot', 'workspace'))

  assert.equal(second.rt.homeGuard.state, HOME_STATE.COPIED)
  assert.equal(second.rt.homeGuard.original, await realpath(root))
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

test('data that was moved is not a copy, and the marker names the new place', async () => {
  const root = data('moved')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const moved = `${root}-moved`
  renameSync(root, moved)
  const second = harness({ home: join(moved, 'bot'), dshHome: moved })
  await second.run(join(moved, 'bot', 'workspace'))

  assert.equal(second.rt.homeGuard.state, HOME_STATE.OWN)
  assert.equal(second.rt.homeGuard.original, undefined)
  const marker = JSON.parse(readFileSync(join(moved, 'bot', MARKER_NAME), 'utf8'))
  assert.equal(marker.root, await realpath(moved))
  rmSync(moved, { recursive: true, force: true })
})

test('the same data directory reached through a link is its own', async () => {
  const root = data('link')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const link = mk('link-to')
  rmSync(link, { recursive: true, force: true })
  symlinkSync(root, link)
  const second = harness({ home: join(link, 'bot'), dshHome: link })
  await second.run(join(link, 'bot', 'workspace'))

  assert.equal(second.rt.homeGuard.state, HOME_STATE.OWN)
  assert.equal(second.rt.homeGuard.original, undefined)
  rmSync(root, { recursive: true, force: true })
  rmSync(link, { recursive: true, force: true })
})

test('a session that still works in the original data is moved into the copy', async () => {
  const root = data('mapped')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('mapped-copy')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy })
  const agent = second.agent(join(root, 'bot', 'workspace'))
  await second.assemble({}, { agent }, async () => 'assembled')

  const inCopy = join(await realpath(copy), 'bot', 'workspace')
  assert.deepEqual(second.calls.sets, [inCopy])
  assert.equal(agent.session.current, inCopy)
  assert.deepEqual(second.calls.failures, [])
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

// A Bot on a local agent CLI runs its turns in the folder the CLI session opened with, and
// DSH's record of the Session's folder never reaches the CLI: moving the Session would leave
// the CLI in the original's folders while the log and the system prompt named the copy.
test('a session of a Bot on a local agent CLI is refused, not moved', async () => {
  const root = data('local-agent')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('local-agent-copy')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy, model: 'local/agent' })
  const agent = second.agent(join(root, 'bot', 'workspace'))
  await assert.rejects(() => second.assemble({}, { agent }, async () => 'assembled'), error => {
    assert.equal(error.code, 'COPIED_HOME')
    assert.match(error.message, /local\/agent/)
    assert.match(error.message, new RegExp(`${ALLOW_ENV}=1`))
    assert.match(error.message, /move to a folder inside/)
    assert.doesNotMatch(error.message, /Give the Bot a folder/)
    return true
  })
  assert.deepEqual(second.calls.sets, [])
  assert.equal(agent.session.current, join(root, 'bot', 'workspace'))
  assert.equal(second.calls.failures.length, 1)
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

// The same Session of a Bot on an Anbot model is moved, so the refusal is the local CLI's.
test('a session of a Bot on a model is still moved into the copy', async () => {
  const root = data('model-route')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('model-route-copy')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy, model: 'deepseek/chat' })
  await second.run(join(root, 'bot', 'workspace'))

  assert.deepEqual(second.calls.sets, [join(await realpath(copy), 'bot', 'workspace')])
  assert.deepEqual(second.calls.failures, [])
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

test('a session whose folder is not in the copy is refused with a readable reason', async () => {
  const root = data('refused')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('refused-copy')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy })
  const away = join(root, 'bot', 'not-in-the-copy')
  mkdirSync(away, { recursive: true })
  await assert.rejects(() => second.run(away), error => {
    assert.equal(error.code, 'COPIED_HOME')
    assert.match(error.message, /copied from/)
    assert.match(error.message, /not-in-the-copy/)
    assert.match(error.message, new RegExp(ALLOW_ENV))
    return true
  })
  assert.deepEqual(second.calls.sets, [])
  assert.equal(second.calls.failures.length, 1)
  assert.equal(second.calls.failures[0].code, 'COPIED_HOME')
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

test('a session outside the original data and outside the team folder is refused', async () => {
  const root = data('outside')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('outside-copy')
  cpSync(root, copy, { recursive: true })
  const elsewhere = mk('elsewhere')
  const second = harness({ home: join(copy, 'bot'), dshHome: copy, team: join(copy, 'bot', 'workspace') })
  await assert.rejects(() => second.run(elsewhere), error => {
    assert.equal(error.code, 'COPIED_HOME')
    assert.match(error.message, /not inside this copy's data/)
    return true
  })
  assert.deepEqual(second.calls.sets, [])
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
  rmSync(elsewhere, { recursive: true, force: true })
})

// The team folder inside this copy's own data is a folder of the copy, so it is left
// alone.
test('the team folder inside this copy is left alone', async () => {
  const root = data('team')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('team-copy')
  cpSync(root, copy, { recursive: true })
  const team = join(copy, 'bot', 'workspace')
  const second = harness({ home: join(copy, 'bot'), dshHome: copy, team })
  await second.run(team)

  assert.deepEqual(second.calls.sets, [])
  assert.deepEqual(second.calls.failures, [])
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

// The desktop app keeps the team workspace beside the data and not inside it, so a copy
// of the data inherits a workspace that belongs to the original. The copy must not work
// there: the workspace is outside the copy's own data.
test('the team folder outside the data root is refused', async () => {
  const root = mk('desktop')
  const dataDir = join(root, 'data')
  mkdirSync(join(dataDir, 'bot'), { recursive: true })
  writeFileSync(join(dataDir, 'bot', 'state.json'), '{}')
  const workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const first = harness({ home: join(dataDir, 'bot'), dshHome: dataDir, team: workspace, registered: workspace })
  await first.run(workspace)

  const copy = mk('desktop-copy')
  cpSync(dataDir, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy, team: workspace, registered: workspace })
  await assert.rejects(() => second.run(workspace), error => {
    assert.equal(error.code, 'COPIED_HOME')
    assert.match(error.message, /copied from/)
    assert.match(error.message, /not inside this copy's data/)
    assert.match(error.message, new RegExp(ALLOW_ENV))
    return true
  })
  assert.deepEqual(second.calls.sets, [])
  assert.equal(second.calls.failures.length, 1)
  assert.equal(second.calls.failures[0].code, 'COPIED_HOME')
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

// A Windows installation: its paths carry the Windows rules, whichever host the guard
// runs on. The state is set by hand, because a Windows path is no folder on this
// machine and the marker cannot name one.
test('a Windows path is contained the way a POSIX one is', async () => {
  const root = data('win')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('win-copy')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy })
  await second.run(join(copy, 'bot', 'workspace'))

  const original = 'C:\\anbot-home-guard\\original'
  const dataRoot = 'C:\\anbot-home-guard\\copy'
  Object.assign(second.rt.homeGuard, { state: HOME_STATE.COPIED, root: dataRoot, original })

  // A folder inside the copy works where it is.
  const inside = await second.rt.checkHomeGuard(second.agent('C:\\anbot-home-guard\\copy\\bot\\workspace'))
  assert.equal(inside, undefined)

  // A folder inside the original does not: it is mapped into the copy, and the folder
  // the copy would need is no folder here, so the Session is refused.
  const inOriginal = await second.rt.checkHomeGuard(second.agent('C:\\anbot-home-guard\\original\\bot\\workspace'))
  assert.equal(inOriginal.action, 'refuse')
  assert.match(inOriginal.reason, /copied from/)
  assert.match(inOriginal.reason, /does not exist in this copy/)
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

test('the switch lets a copied data work in the original folders on purpose', async () => {
  const root = data('allowed')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('allowed-copy')
  cpSync(root, copy, { recursive: true })
  const second = harness({ home: join(copy, 'bot'), dshHome: copy })
  process.env[ALLOW_ENV] = '1'
  try {
    await second.run(join(root, 'bot', 'workspace'))
  } finally {
    delete process.env[ALLOW_ENV]
  }

  assert.deepEqual(second.calls.sets, [])
  assert.deepEqual(second.calls.failures, [])
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

test('the switch says so when the copy is left alone', async () => {
  const root = data('allowed-notice')
  const first = harness({ home: join(root, 'bot'), dshHome: root })
  await first.run(join(root, 'bot', 'workspace'))

  const copy = mk('allowed-notice-copy')
  cpSync(root, copy, { recursive: true })
  process.env[ALLOW_ENV] = '1'
  const second = harness({ home: join(copy, 'bot'), dshHome: copy })
  try {
    await second.run(join(root, 'bot', 'workspace'))
  } finally {
    delete process.env[ALLOW_ENV]
  }

  assert.equal(second.calls.warns.length, 1)
  assert.match(second.calls.warns[0].join(' '), new RegExp(ALLOW_ENV))
  rmSync(root, { recursive: true, force: true })
  rmSync(copy, { recursive: true, force: true })
})

test('the data directory of an installation is the folder that holds the Bot home', () => {
  assert.equal(dataRootOf('/data/bot', '/data'), '/data')
  assert.equal(dataRootOf('/data/bot', '/other'), '/data/bot')
  assert.equal(dataRootOf('/data/bot', undefined), '/data/bot')
})

test('the marker tells a copy from a move and from the data itself', () => {
  assert.equal(classifyHome({ marked: undefined, current: '/a' }), HOME_STATE.FRESH)
  assert.equal(classifyHome({ marked: '/a', current: '/a', originalExists: true, originalIsAnbot: true }), HOME_STATE.OWN)
  assert.equal(classifyHome({ marked: '/a', current: '/b', originalExists: false, originalIsAnbot: false }), HOME_STATE.MOVED)
  assert.equal(classifyHome({ marked: '/a', current: '/b', originalExists: true, originalIsAnbot: false }), HOME_STATE.MOVED)
  assert.equal(classifyHome({ marked: '/a', current: '/b', originalExists: true, originalIsAnbot: true }), HOME_STATE.COPIED)
})

test('the switch is read as a switch, not as any value', () => {
  assert.equal(allowedByEnv({}), false)
  assert.equal(allowedByEnv({ [ALLOW_ENV]: '0' }), false)
  assert.equal(allowedByEnv({ [ALLOW_ENV]: 'off' }), false)
  assert.equal(allowedByEnv({ [ALLOW_ENV]: ' ' }), false)
  assert.equal(allowedByEnv({ [ALLOW_ENV]: '1' }), true)
  assert.equal(allowedByEnv({ [ALLOW_ENV]: 'yes' }), true)
})
