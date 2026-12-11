import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { botWorktreeView, gitRepository, linkedWorktree, observeGitWorktreeStatus, probeBotWorktree } from '../src/features/details/host/bot-worktree.js'
import { checkpointWorktree, materializeCheckpoint, snapshotWorktree } from '../src/features/checkpoints/host/bot-checkpoint.js'
import { createWorktreeHold } from '../src/features/checkpoints/host/worktree-hold.js'

test('Git and DSH independently prove worktree creation, attachment, and only the active turn start', async (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'anbot-worktree-probe-'))
  t.after(() => removeHome(fixture))
  const source = join(fixture, 'repo')
  const worker = join(fixture, 'worker')
  const sibling = join(fixture, 'sibling')
  mkdirSync(source)
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim()
  git('init', '--quiet')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base')
  git('worktree', 'add', '--quiet', '--detach', worker)
  git('worktree', 'add', '--quiet', '--detach', sibling)
  const primary = await gitRepository(source)
  assert.equal(primary.status, 'observed')
  assert.deepEqual(primary.value, {
    root: realpathSync.native(source), gitDir: realpathSync.native(join(source, '.git')),
    commonDir: realpathSync.native(join(source, '.git')), revision: git('rev-parse', 'HEAD'), linked: false,
  })
  const checkout = await gitRepository(worker)
  assert.equal(checkout.status, 'observed')
  assert.equal(checkout.value.root, realpathSync.native(worker))
  assert.equal(checkout.value.commonDir, realpathSync.native(join(source, '.git')))
  assert.equal(checkout.value.linked, true)
  assert.match((await linkedWorktree(source)).reason, /primary checkout/u)
  assert.equal((await linkedWorktree(fixture)).status, 'unavailable')

  let live
  let directory = sibling
  const events = []
  const rt = {
    ctx: { get: () => ({ get: () => live }) },
    botOf: () => ({}), chatOf: () => 'current', workDirOf: () => worker,
    sessionFolder: (_session, { observedOnly }) => {
      assert.equal(observedOnly, true)
      return directory
    },
  }
  const expected = { root: realpathSync.native(worker), sessionId: 'current', revision: git('rev-parse', 'HEAD') }
  // No live Session yet: the panel shows the Bot's saved folder.
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'created' })
  live = { status: 'running', session: { id: 'current', inheritedEventCount: 1, snapshotEvents: () => events } }
  // The Session runs in another worktree: the panel shows where it really is.
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, root: realpathSync.native(sibling), state: 'session-ready' })
  directory = undefined
  assert.equal((await probeBotWorktree(rt, 'bot')).status, 'unavailable')
  directory = worker
  events.push({ type: 'turn/start', seq: 41, data: { turn: 1 } })
  assert.equal((await probeBotWorktree(rt, 'bot')).value.state, 'session-ready')
  events.push({ type: 'turn/start', seq: 42, data: { turn: 1 } })
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'turn-started', turnSequence: 42 })
  events.push({ type: 'turn/end', seq: 43, data: { turn: 1, reason: { kind: 'completed' } } })
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'session-ready' })

  events.push({ type: 'turn/start', seq: 44, data: { turn: 2 } })
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'turn-started', turnSequence: 44 })
  events.push({ type: 'turn/end', seq: 45, data: { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } } })
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'session-ready' })

  events.push({ type: 'turn/start', seq: 46, data: { turn: 3 } })
  events.push({ type: 'turn/end', seq: 47, data: { turn: 3, reason: { kind: 'error', error: { message: 'failed' } } } })
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'session-ready' })

  events.push({ type: 'turn/start', seq: 48, data: { turn: 4 } })
  live.status = 'idle'
  assert.deepEqual((await probeBotWorktree(rt, 'bot')).value, { ...expected, state: 'session-ready' })
})

// The panel and the takeover must read the same folder. The Bot's saved folder and the
// folder its Session runs in are often not the same place: a takeover acts on the
// Session's own folder, so a panel that read the saved one could promise a takeover
// the host refuses.
test('the worktree panel offers a takeover only where the takeover would work', async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'anbot-worktree-gate-')))
  t.after(() => removeHome(root))
  const source = join(root, 'checkout')
  const worker = join(root, 'worker')
  mkdirSync(source)
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '--quiet')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base')
  git('worktree', 'add', '--quiet', '--detach', worker)

  const bot = { id: 'b1', name: 'Worker' }
  const agent = { status: 'idle', session: { id: 's1' }, inbox: { hasPending: false }, whenIdle: async () => {} }
  const registry = { get: () => agent, list: () => [agent] }
  let folder = source
  const rt = {
    ctx: { get: () => registry }, state: { bots: { b1: bot } },
    botOf: id => (id === 'b1' ? bot : undefined), selfOf: () => 'b1', chatOf: () => 's1',
    workDirOf: () => worker,
    sessionFolder: () => folder,
    real: async path => realpathSync.native(path),
    hasSubagents: () => false, botWorkflowView: () => ({}),
    engineOfBot: () => undefined, isLocalAgentRoute: () => false,
    localAgentCanConfirmStop: () => true, localAgentHasUnsettledPrompt: () => false,
    load: async () => {}, save: async () => {},
  }
  const ownership = createWorktreeHold(rt)
  const view = () => botWorktreeView(rt, 'b1', { hold: ownership.view('b1'), executorCanTakeOver: ownership.executorOf('b1').canTakeOver })

  // The Bot's saved folder is a linked worktree, but its Session runs in the primary
  // checkout: the takeover refuses that folder, so the panel must not offer it.
  const refused = await view()
  assert.equal(refused.canTakeOver, false)
  assert.match(refused.takeoverReason, /primary checkout/u)
  assert.equal(refused.status, 'unavailable')
  assert.equal(refused.savedFolder, worker)
  assert.equal(refused.sessionFolder, source)
  await assert.rejects(ownership.change('b1', true), /primary checkout/u)

  // Both in a linked worktree: the panel offers exactly what the takeover does.
  folder = worker
  const ready = await view()
  assert.equal(ready.canTakeOver, true)
  assert.equal(ready.takeoverReason, undefined)
  assert.equal(ready.value.root, realpathSync.native(worker))
  assert.equal(ready.value.state, 'session-ready')
  const held = await ownership.change('b1', true)
  assert.equal(held.status, 'held')
})

test('the live Git worktree status reports its branch and working changes without altering the index', async t => {
  const fixture = mkdtempSync(join(tmpdir(), 'anbot-worktree-status-'))
  t.after(() => removeHome(fixture))
  const source = join(fixture, 'source')
  const worker = join(fixture, 'worker')
  mkdirSync(source)
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base', '--allow-empty')
  git('worktree', 'add', '-qb', 'anbot-status-test', worker)
  const revision = git('rev-parse', 'HEAD')
  assert.deepEqual(await observeGitWorktreeStatus(worker), { branch: 'anbot-status-test', revision, dirty: false })
  writeFileSync(join(worker, 'notes.txt'), 'An untracked draft\n')
  assert.deepEqual(await observeGitWorktreeStatus(worker), { branch: 'anbot-status-test', revision, dirty: true })
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(await observeGitWorktreeStatus(join(fixture, 'missing')), null)
})

test('a Git checkpoint captures working contents without moving HEAD or changing the staged index', async t => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-worktree-checkpoint-'))
  t.after(() => removeHome(root))
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '--quiet')
  git('config', 'core.autocrlf', 'false')
  const tracked = join(root, 'tracked.txt')
  writeFileSync(tracked, 'original\n')
  git('add', 'tracked.txt')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'base')
  writeFileSync(tracked, 'staged\n')
  git('add', 'tracked.txt')
  writeFileSync(tracked, 'working copy\n')
  writeFileSync(join(root, 'untracked.txt'), 'untracked\n')
  const head = git('rev-parse', 'HEAD')
  const status = git('status', '--porcelain')
  const snapshot = await snapshotWorktree(root)
  assert.equal(git('rev-parse', snapshot.checkpointRef), snapshot.commit)
  assert.equal(git('show', `${snapshot.checkpointRef}:tracked.txt`), 'working copy')
  assert.equal(git('ls-tree', '--name-only', snapshot.checkpointRef), 'tracked.txt')
  assert.equal(git('show', ':tracked.txt'), 'staged')
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('status', '--porcelain'), status)
  await snapshot.discard()
  assert.equal(git('for-each-ref', 'refs/anbot/checkpoints'), '')
})

test('local takeover keeps the worktree stopping until the original executor confirms the turn ended', async t => {
  // The ownership check compares the Session folder with the worktree root by real path,
  // so the fixture root must already be the path the system reports.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'anbot-local-worktree-hold-')))
  t.after(() => removeHome(root))
  const folder = join(root, 'checkout')
  const worker = join(root, 'worker')
  mkdirSync(folder)
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '--quiet')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base')
  git('worktree', 'add', '--quiet', '--detach', worker)

  const bot = {}
  const agent = { status: 'idle', session: { id: 's1' }, inbox: { hasPending: false }, whenIdle: async () => {} }
  const other = { status: 'idle', session: { id: 's2' } }
  const registry = { get: () => agent, list: () => [agent, other] }
  const native = Promise.withResolvers()
  const called = Promise.withResolvers()
  const saved = []
  let proof = native.promise
  let otherHasPrompt = true
  let ownHasPrompt = false
  let hasSubagents = false
  let workflowStatus
  let saveRelease
  const rt = {
    ctx: { get: () => registry }, state: { bots: { b1: bot } },
    botOf: id => id === 'b1' ? bot : undefined, selfOf: () => 'b1', chatOf: () => agent.session.id,
    sessionFolder: () => worker, real: async path => realpathSync.native(path), hasSubagents: () => hasSubagents,
    botWorkflowView: () => ({ status: workflowStatus }),
    engineOfBot: () => 'local-opencode', isLocalAgentRoute: route => route === 'local-opencode', localAgentCanConfirmStop: () => true,
    stopLocalAgentForTakeover: () => { called.resolve(); return proof },
    localAgentProcessId: () => process.pid,
    localAgentHasUnsettledPrompt: id => id === 's2' ? otherHasPrompt : ownHasPrompt,
    save: async () => {
      if (bot.worktreeHold === undefined && saveRelease) await saveRelease()
      saved.push(bot.worktreeHold?.status ?? null)
    },
  }
  const ownership = createWorktreeHold(rt)
  await assert.rejects(ownership.change('b1', true), /Another Agent is active/)
  assert.equal(ownership.view('b1'), null)
  otherHasPrompt = false
  const taking = ownership.change('b1', true)
  await called.promise
  assert.equal(ownership.view('b1').status, 'stopping')
  assert.equal(bot.worktreeHold.pid, process.pid)
  assert.throws(() => ownership.assertUnheld('s1'), /paused/)
  native.resolve(false)
  await assert.rejects(taking, /has not confirmed it stopped/)
  await assert.rejects(createWorktreeHold(rt).change('b1', true), /previous host/)
  await assert.rejects(ownership.change('b1', false), /has not confirmed it stopped/)
  assert.deepEqual(saved, ['stopping'])

  // One pending list for the rest: a quiet note (silent, starts no turn) and a message
  // someone waits on are told apart by the source delivery wrote.
  agent.inbox.nextTurn = []
  agent.inbox.remove = (id) => {
    const before = agent.inbox.nextTurn.length
    agent.inbox.nextTurn = agent.inbox.nextTurn.filter(message => message.id !== id)
    return agent.inbox.nextTurn.length < before
  }
  const note = (id, source) => ({ id, source: { kind: 'bot', ...source } })
  proof = Promise.resolve(true)
  // A note that waits for the next turn would wait forever while the worktree is held:
  // the takeover drops it instead of leaving it to block the way back.
  agent.inbox.nextTurn = [note('quiet-1', { role: 'update', silent: true })]
  assert.equal((await ownership.change('b1', true)).status, 'held')
  assert.deepEqual(agent.inbox.nextTurn, [])
  assert.equal(Object.hasOwn(bot.worktreeHold, 'pid'), false)
  agent.status = 'running'
  await assert.rejects(ownership.change('b1', false), /Session.*idle/)
  agent.status = 'idle'
  // A message that would start a turn keeps the worktree held: the refusal is Chinese, says
  // how many wait and carries them for the panel.
  agent.inbox.nextTurn = [note('m1', { role: 'request', senderName: 'Chief' })]
  const blocked = await ownership.change('b1', false).then(() => undefined, error => error)
  assert.match(blocked.message, /交回失败：还有 1 条消息在等这个 Bot 处理（来自 Chief）/)
  assert.deepEqual(blocked.details.blockers, [{ id: 'm1', from: 'Chief', role: 'request' }])
  assert.equal(blocked.code, 'bot/refused')
  // A quiet note that arrives while held is dropped on the way back, not waited on.
  agent.inbox.nextTurn = [note('quiet-2', { role: 'update', silent: true })]
  agent.inbox.hasPending = agent.inbox.nextTurn.length > 0
  hasSubagents = true
  await assert.rejects(ownership.change('b1', false), /delegated work/)
  hasSubagents = false
  workflowStatus = 'cancelling'
  await assert.rejects(ownership.change('b1', false), /Workflow/)
  workflowStatus = 'cancelled'
  ownHasPrompt = true
  await assert.rejects(ownership.change('b1', false), /local Agent/)
  ownHasPrompt = false
  assert.equal(ownership.view('b1').status, 'held')

  const saving = Promise.withResolvers()
  const disk = Promise.withResolvers()
  saveRelease = () => { saving.resolve(); return disk.promise }
  const releasing = ownership.change('b1', false)
  const failed = assert.rejects(releasing, /save failed/)
  await saving.promise
  try {
    assert.equal(ownership.view('b1')?.status, 'held')
    assert.throws(() => ownership.assertUnheld('s1'), /paused/)
    assert.equal(await ownership.heldFor(other.session), true)
  } finally {
    disk.reject(new Error('save failed'))
    await failed
  }
  assert.equal(ownership.view('b1').status, 'held')

  saveRelease = undefined
  agent.inbox.hasPending = false
  agent.inbox.nextTurn = []
  await ownership.change('b1', false)
  assert.deepEqual(saved, ['stopping', 'held', null])
  assert.doesNotThrow(() => ownership.assertUnheld('s1'))
})

test('a hold whose process exits after startup can be taken over without a restart', async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'anbot-hold-late-')))
  t.after(() => removeHome(root))
  const folder = join(root, 'checkout')
  const worker = join(root, 'worker')
  mkdirSync(folder)
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '--quiet')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base')
  git('worktree', 'add', '--quiet', '--detach', worker)

  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => { try { child.kill('SIGKILL') } catch {} })
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  const observed = await linkedWorktree(worker)
  assert.equal(observed.status, 'observed')
  const bot = {
    id: 'b1', sessionId: 's1',
    worktreeHold: { sessionId: 's1', root: observed.value.root, gitDir: observed.value.gitDir, status: 'stopping', at: 1, local: true, hostRun: 'previous-host', pid: child.pid },
  }
  const agent = { status: 'idle', session: { id: 's1' }, inbox: { hasPending: false }, whenIdle: async () => {} }
  const registry = { get: () => agent, list: () => [agent] }
  const rt = {
    ctx: { get: () => registry }, state: { bots: { b1: bot } },
    botOf: id => (id === 'b1' ? bot : undefined), selfOf: () => 'b1', chatOf: () => 's1',
    sessionFolder: () => worker, real: async path => realpathSync.native(path), hasSubagents: () => false,
    botWorkflowView: () => ({}), engineOfBot: () => 'local-opencode', isLocalAgentRoute: route => route === 'local-opencode',
    localAgentCanConfirmStop: () => true, stopLocalAgentForTakeover: () => Promise.resolve(true),
    localAgentHasUnsettledPrompt: () => false,
    load: async () => {}, readOnly: () => undefined, save: async () => {},
  }
  const ownership = createWorktreeHold(rt)
  await ownership.recoverPendingRestores()
  assert.equal(bot.worktreeHold.status, 'stopping')
  assert.match(bot.worktreeHold.reason, /still running/)

  // The same host run: the process exits after startup, with no new recovery.
  child.kill('SIGKILL')
  await new Promise(resolve => child.once('exit', resolve))
  await new Promise(resolve => setTimeout(resolve, 20))
  const held = await ownership.change('b1', true)
  assert.equal(held.status, 'held')
  assert.equal(bot.worktreeHold.status, 'held')
  assert.equal(Object.hasOwn(bot.worktreeHold, 'pid'), false)
})

test('a stopping local worktree hold left by a previous host is reconciled at startup', async t => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-hold-reconcile-'))
  t.after(() => removeHome(root))
  const holds = {
    b1: { sessionId: 's1', root: join(root, 'w1'), gitDir: join(root, 'g1'), status: 'stopping', at: 1, local: true, hostRun: 'previous-host' },
    b2: { sessionId: 's2', root: join(root, 'w2'), gitDir: join(root, 'g2'), status: 'stopping', at: 2, local: true, hostRun: 'previous-host' },
    b3: { sessionId: 's3', root: join(root, 'w3'), gitDir: join(root, 'g3'), status: 'stopping', at: 3, local: true, hostRun: 'previous-host', pid: 999_999_999 },
    b4: { sessionId: 's4', root: join(root, 'w4'), gitDir: join(root, 'g4'), status: 'stopping', at: 4, local: true, hostRun: 'previous-host', pid: process.pid },
  }
  const bots = { b1: { id: 'b1', worktreeHold: holds.b1 }, b2: { id: 'b2', worktreeHold: holds.b2 }, b3: { id: 'b3', worktreeHold: holds.b3 }, b4: { id: 'b4', worktreeHold: holds.b4 } }
  const stops = []
  const saved = []
  const rt = {
    ctx: {}, state: { bots },
    botOf: id => bots[id], selfOf: id => id, chatOf: id => id,
    load: async () => {}, readOnly: () => undefined,
    save: async () => { saved.push(Object.values(bots).map(bot => bot.worktreeHold.status)) },
    // The real adapter answers true for a Session this host is not running.
    stopLocalAgentForTakeover: (id) => { stops.push(id); return Promise.resolve(true) },
  }
  const ownership = createWorktreeHold(rt)
  await ownership.recoverPendingRestores()
  assert.deepEqual(stops, [], 'a missing process id cannot be proven stopped')
  assert.equal(bots.b1.worktreeHold.status, 'stopping')
  assert.match(bots.b1.worktreeHold.reason, /did not record the local Agent process/)
  assert.equal(bots.b2.worktreeHold.status, 'stopping')
  assert.match(bots.b2.worktreeHold.reason, /did not record the local Agent process/)
  assert.equal(bots.b3.worktreeHold.status, 'held')
  assert.equal(Object.hasOwn(bots.b3.worktreeHold, 'pid'), false)
  assert.equal(bots.b4.worktreeHold.status, 'stopping')
  assert.match(bots.b4.worktreeHold.reason, /still running/)
  assert.equal(ownership.view('b1').status, 'stopping')
  assert.match(ownership.view('b1').reason, /did not record the local Agent process/)
  assert.deepEqual(saved, [
    ['stopping', 'stopping', 'stopping', 'stopping'],
    ['stopping', 'stopping', 'stopping', 'stopping'],
    ['stopping', 'stopping', 'held', 'stopping'],
    ['stopping', 'stopping', 'held', 'stopping'],
  ])
})

test('restart cleans only the reserved unpublished restore and retains a dirty checkout for operator recovery', async t => {
  const fixture = mkdtempSync(join(tmpdir(), 'anbot-restore-reconcile-'))
  t.after(() => removeHome(fixture))
  const root = realpathSync.native(fixture)
  const source = join(root, 'project')
  mkdirSync(source)
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '--quiet')
  git('-c', 'user.name=Anbot test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base')
  const checkpoint = { ...await snapshotWorktree(source), worktree: source }
  const sessionId = 'session-4f063ccc-ed95-4202-9bd6-0395374f5f0e'
  const reservation = { sessionId, checkpointRef: checkpoint.checkpointRef, createdAfter: 100 }
  const restored = checkpointWorktree(source, sessionId)
  await materializeCheckpoint(source, checkpoint, restored)
  const bot = { id: 'b1', checkpoints: [checkpoint], checkpointRestore: reservation }
  const warnings = []
  const archived = new Set()
  let header = { id: sessionId, cwd: source, isSeeded: true, createdAt: 101 }
  const persistence = { stat: async () => header === null ? undefined : { header } }
  const rt = {
    ctx: { get: name => name === 'sessionPersistence' ? persistence : undefined,
      sessions: { get: () => undefined }, workspaceRegistry: { archiveSession: async id => { archived.add(id) } } },
    state: { bots: { b1: bot } }, botOf: id => id === bot.id ? bot : undefined,
    selfOf: () => undefined, load: async () => {}, readOnly: () => undefined,
    save: async ({ required }) => { assert.equal(required, true) },
    warn: (...args) => warnings.push(args),
  }
  const dirt = join(restored, 'human.txt')
  writeFileSync(dirt, 'keep this')
  const ownership = createWorktreeHold(rt)
  assert.equal(await ownership.heldFor({ id: sessionId }), true)
  await ownership.recoverPendingRestores()
  assert.equal(archived.size, 0)
  assert.equal(existsSync(dirt), true)
  assert.equal(bot.checkpointRestore, reservation)
  header = { ...header, cwd: restored }
  await ownership.recoverPendingRestores()
  assert.deepEqual([...archived], [sessionId])
  assert.equal(existsSync(dirt), true)
  assert.equal(bot.checkpointRestore, reservation)
  assert.equal(warnings.length, 2)
  rmSync(dirt)
  const ignored = join(restored, 'ignored.txt')
  writeFileSync(join(source, '.git', 'info', 'exclude'), 'ignored.txt\n')
  writeFileSync(ignored, 'keep this too')
  await ownership.recoverPendingRestores()
  assert.equal(existsSync(ignored), true)
  assert.equal(bot.checkpointRestore, reservation)
  rmSync(ignored)
  const restarted = createWorktreeHold(rt)
  await restarted.recoverPendingRestores()
  assert.equal(existsSync(restored), false)
  assert.equal(bot.checkpointRestore, undefined)
  assert.equal(await restarted.heldFor({ id: sessionId }), false)

  // A process can exit after creating the Git worktree and before creating the DSH Session.
  archived.clear()
  header = null
  bot.checkpointRestore = reservation
  await materializeCheckpoint(source, checkpoint, restored)
  writeFileSync(dirt, 'keep this pre-session change')
  await restarted.recoverPendingRestores()
  assert.equal(existsSync(dirt), true)
  assert.equal(bot.checkpointRestore, reservation)
  rmSync(dirt)
  await restarted.recoverPendingRestores()
  assert.equal(existsSync(restored), false)
  assert.equal(bot.checkpointRestore, undefined)
  assert.equal(archived.size, 0)
})
