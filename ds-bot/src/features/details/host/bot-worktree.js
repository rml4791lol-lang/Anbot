import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { promisify } from 'node:util'

const runGit = promisify(execFile)

export async function gitRepository(folder) {
  if (typeof folder !== 'string' || folder === '') return { status: 'unavailable', reason: 'No working folder is set for this Bot.' }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)))
  try {
    const { stdout } = await runGit('git', ['-C', folder, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', 'HEAD'], {
      env, timeout: 5000, maxBuffer: 16 * 1024, windowsHide: true,
    })
    const [path, metadata, common, revision] = stdout.trimEnd().split(/\r?\n/u)
    const [root, gitDir, commonDir] = await Promise.all([path, metadata, common].map(value => realpath(value)))
    return { status: 'observed', value: { root, gitDir, commonDir, revision, linked: gitDir !== commonDir } }
  } catch (error) {
    return { status: 'unavailable', reason: error.code === 'ENOENT' ? 'Git or the working folder is missing.' : 'The working folder has no readable Git repository with a commit.' }
  }
}

export async function linkedWorktree(folder) {
  const repository = await gitRepository(folder)
  if (repository.status === 'unavailable') return repository
  if (!repository.value.linked) return { status: 'unavailable', reason: 'The working folder is the primary checkout. Select a linked Git worktree.' }
  const { root, gitDir, revision } = repository.value
  return { status: 'observed', value: { root, gitDir, revision } }
}

export async function observeGitWorktreeStatus(root) {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name))), GIT_OPTIONAL_LOCKS: '0' }
  try {
    const { stdout } = await runGit('git', ['-C', root, '-c', 'core.fsmonitor=false', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal', '--ignore-submodules=all'], {
      env, timeout: 3000, maxBuffer: 512 * 1024, windowsHide: true,
    })
    const rows = stdout.split('\0')
    const head = rows.find(row => row.startsWith('# branch.head '))?.slice('# branch.head '.length)
    const revision = rows.find(row => row.startsWith('# branch.oid '))?.slice('# branch.oid '.length)
    if (!head || !revision) return null
    return { branch: head === '(detached)' ? null : head, revision, dirty: rows.some(row => /^[12u?] /u.test(row)) }
  } catch {
    return null
  }
}

// The Bot's live Session and the folder it runs in. The takeover acts on this folder,
// not on the Bot's saved folder: the Session is where the Bot actually works, and the
// two are often not the same place.
export async function sessionWorktree(rt, botId) {
  const sessionId = rt.chatOf(botId)
  const agents = rt.ctx.get?.('agents')
  const agent = agents?.get?.(sessionId)
  if (agent?.session?.id !== sessionId || agents.get(sessionId) !== agent) {
    return {
      sessionId,
      agent: undefined,
      folder: undefined,
      worktree: { status: 'unavailable', reason: 'Open the Bot Session before taking control of its workspace.' },
    }
  }
  let folder
  try {
    folder = typeof rt.sessionFolder === 'function' ? rt.sessionFolder(agent.session, { observedOnly: true }) : undefined
  } catch {
    folder = undefined
  }
  return { sessionId, agent, folder, worktree: await linkedWorktree(folder) }
}

// The gate the takeover itself runs (worktree-hold.js change): the Session's own folder
// must be a linked worktree, and the executor must be able to confirm that it stopped.
// The panel reads this gate, so the view cannot offer a takeover the host refuses.
export async function takeoverGate(rt, botId, executorCanTakeOver, live = undefined) {
  const session = live ?? await sessionWorktree(rt, botId)
  if (session.agent === undefined || typeof session.agent.whenIdle !== 'function') {
    return { canTakeOver: false, reason: 'Open the Bot Session before taking control of its workspace.', sessionId: session.sessionId }
  }
  if (session.worktree.status !== 'observed') {
    return { canTakeOver: false, reason: session.worktree.reason, sessionId: session.sessionId }
  }
  if (executorCanTakeOver !== true) {
    return { canTakeOver: false, reason: 'Workspace takeover is not ready for this local Agent.', sessionId: session.sessionId }
  }
  return {
    canTakeOver: true,
    reason: undefined,
    sessionId: session.sessionId,
    root: session.worktree.value.root,
    gitDir: session.worktree.value.gitDir,
  }
}

/** @returns {Promise<import('../../../host/harness-contracts.js').WorktreeObservation>} */
export async function probeBotWorktree(rt, botId, live = undefined) {
  if (rt.botOf(botId) === undefined) throw Object.assign(new Error('Unknown Bot'), { code: 'bot/not-found' })
  const session = live ?? await sessionWorktree(rt, botId)
  const sessionId = session.sessionId
  const at = Date.now()
  // Without a live Session there is nothing to take over, and the Bot's saved folder
  // is what the panel has to show.
  if (session.agent === undefined) {
    const saved = await linkedWorktree(rt.workDirOf({ botId }) ?? rt.teamFolder())
    if (saved.status === 'unavailable') return { status: 'unavailable', at, reason: saved.reason }
    const { root, revision } = saved.value
    return { status: 'observed', at, source: 'git rev-parse', value: { sessionId, root, revision, state: 'created' } }
  }
  // The worktree the takeover acts on is the Session's own: the Session is where the
  // Bot runs, and its folder is not always the Bot's saved folder.
  const worktree = session.worktree
  if (worktree.status === 'unavailable') return { status: 'unavailable', at, reason: worktree.reason }
  const { root, revision } = worktree.value
  const value = { sessionId, root, revision }
  const source = 'git rev-parse + DSH Agent registry'
  const ready = { status: 'observed', at, source, value: { ...value, state: 'session-ready' } }
  if (session.agent.status !== 'running') return ready
  const events = session.agent.session.snapshotEvents?.() ?? []
  let start
  for (let i = session.agent.session.inheritedEventCount ?? 0; i < events.length; i += 1) {
    const event = events[i]
    if (event.type === 'turn/start') start = event
    else if (start !== undefined && event.type === 'turn/end' && event.data.turn === start.data.turn) start = undefined
  }
  return start === undefined ? ready : { status: 'observed', at, source: source + ' + Session turn/start',
    value: { ...value, state: 'turn-started', turnSequence: start.seq } }
}

// The panel's one read: the worktree the takeover acts on, its Git state, and the gate
// that decides whether the takeover is offered. The saved folder and the folder the
// Session runs in are both named, so a panel can say which one it shows and why the
// two differ.
export async function botWorktreeView(rt, botId, { hold, executorCanTakeOver } = {}) {
  // One read of the Session's folder: the observation and the gate read the same one.
  const live = await sessionWorktree(rt, botId)
  const worktree = await probeBotWorktree(rt, botId, live)
  const bot = rt.botOf(botId)
  const gate = await takeoverGate(rt, botId, executorCanTakeOver, live)
  const savedFolder = rt.workDirOf({ botId }) ?? rt.teamFolder()
  const root = worktree.status === 'observed' ? worktree.value.root : undefined
  const git = root === undefined ? null : await observeGitWorktreeStatus(root)
  const allocation = root === bot.projectWorkspace?.root ? bot.projectWorkspace : undefined
  return {
    ...worktree,
    hold: hold ?? null,
    git,
    owner: bot.name,
    baseCommit: allocation?.baseCommit,
    canTakeOver: gate.canTakeOver,
    takeoverReason: gate.reason,
    savedFolder,
    sessionFolder: live.folder ?? null,
    sessionRoot: live.worktree.status === 'observed' ? live.worktree.value.root : null,
    checkpoints: bot.checkpoints ?? [],
    previews: bot.checkpointPreviews ?? [],
  }
}
