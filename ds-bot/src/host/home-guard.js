// The data directory's own name, so that a copy of the data cannot work in the folders
// of the installation it was copied from. A copy keeps the Sessions of the original, and
// their folders still point into it, so a Bot would read and write where the first
// installation works. The marker file in the data names the directory the data was made
// in: a copy keeps the marker, so the copy sees that the original is still there and keeps
// every Session out of it. Data that was moved keeps the old name too, but the old
// directory is gone, so the marker is written again and nothing changes.
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { within } from '../features/files/host.js'
import { envValueTrimmed } from '../shared/env.js'

// The marker in the data directory. It is a file of its own, not a part of the team's
// state: the state describes the team, and this describes where the team lives.
export const MARKER_NAME = 'home-origin.json'
// The switch for someone who knows the data was copied and means to work in the old
// folders on purpose: the guard then does nothing at all.
export const ALLOW_ENV = 'ANBOT_ALLOW_COPIED_HOME'
// The code a refused turn carries, so the failure can be told apart from a model failure.
export const REFUSED_CODE = 'COPIED_HOME'

const OFF = new Set(['0', 'false', 'off', 'no'])

// A Windows path is a drive letter or a UNC name; a POSIX path is neither. The rules of a
// path are named and not taken from the host, so that a Windows path is read the same way
// on a Windows host and on a POSIX one.
const windowsPath = path => /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
const rulesOf = path => (windowsPath(path) ? win32 : posix)
const platformOf = path => (windowsPath(path) ? 'win32' : process.platform)

// The data directory: the folder that holds the Anbot home, which is `<data>/bot`.
export const dataRootOf = (home, dshHome) => {
  const rules = rulesOf(home)
  const own = rules.resolve(home)
  const dsh = typeof dshHome === 'string' && dshHome !== '' ? rules.resolve(dshHome) : undefined
  if (dsh !== undefined && rules.dirname(own) === dsh) return dsh
  return own
}

// What the marker says about this data: its own directory, the one it was made in that
// is still there (a copy), or one that is gone (a move).
export const HOME_STATE = Object.freeze({ FRESH: 'fresh', OWN: 'own', MOVED: 'moved', COPIED: 'copied' })

export function classifyHome({ marked, current, originalExists, originalIsAnbot }) {
  if (marked === undefined) return HOME_STATE.FRESH
  if (marked === current) return HOME_STATE.OWN
  if (!originalExists) return HOME_STATE.MOVED
  if (!originalIsAnbot) return HOME_STATE.MOVED
  return HOME_STATE.COPIED
}

// Whether the environment lets a copied data work in the original's folders on purpose.
export const allowedByEnv = (env = process.env) => {
  const value = envValueTrimmed(ALLOW_ENV, env)
  return value !== undefined && !OFF.has(value.toLowerCase())
}

export function install(rt) {
  const { ctx } = rt
  const markerPath = join(rt.home, MARKER_NAME)
  /** @type {{state:string, root:string|undefined, original:string|undefined}} */
  const home = { state: HOME_STATE.OWN, root: undefined, original: undefined }
  const setHome = next => Object.assign(home, next)

  const realOf = async path => realpath(path).catch(() => rulesOf(path).resolve(path))
  const isDir = async path => stat(path).then(info => info.isDirectory(), () => false)

  // The marker is written once, where the data lives. A data directory that cannot hold
  // it (read-only, no permission) is left as it is: the guard then has no name to
  // compare, and says nothing.
  const remember = async root => {
    await mkdir(rt.home, { recursive: true })
    const marker = { version: 1, root, home: await realOf(rt.home) }
    await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
  }

  async function load() {
    const root = await realOf(dataRootOf(rt.home, rt.dshHome))
    let marked
    let markedHome
    try {
      const marker = JSON.parse(await readFile(markerPath, 'utf8'))
      marked = typeof marker?.root === 'string' && marker.root !== '' ? marker.root : undefined
      markedHome = typeof marker?.home === 'string' && marker.home !== '' ? marker.home : undefined
    } catch {
      marked = undefined
    }
    if (marked === undefined) {
      await remember(root).catch(() => {})
      setHome({ state: HOME_STATE.FRESH, root, original: undefined })
      return home
    }
    const state = classifyHome({
      marked,
      current: root,
      originalExists: await isDir(marked),
      originalIsAnbot: await isDir(rulesOf(marked).join(marked, 'bot')) || (markedHome !== undefined && markedHome !== marked && await isDir(markedHome)),
    })
    if (state !== HOME_STATE.COPIED) {
      // The data was moved: the old directory is gone, so the marker names this one now
      // and the guard has nothing to say.
      if (state === HOME_STATE.MOVED) await remember(root).catch(() => {})
      setHome({ state: HOME_STATE.OWN, root, original: undefined })
      return home
    }
    setHome({ state: HOME_STATE.COPIED, root, original: marked })
    if (allowedByEnv()) {
      rt.warn?.('anbot: this data was copied from %s, which is still there; %s is set, so the Sessions that still work there are left alone', marked, ALLOW_ENV)
    } else {
      rt.warn?.('anbot: this data was copied from %s, which is still there; the Sessions that work outside this copy\'s data (%s) are kept out of it', marked, root)
    }
    return home
  }

  const ready = load()

  // The folders this instance works in: the team workspace it uses by default, and the
  // one it has registered. In a copy the registered one is still the original's folder,
  // and the desktop app keeps the workspace beside the data, so it is outside this
  // copy's data: the guard names it in the refusal instead of letting the copy write
  // there.
  const teamFolders = async () => {
    const list = []
    for (const folder of [rt.defaultTeamFolder?.(), rt.teamFolder?.()]) {
      if (typeof folder === 'string' && folder !== '') list.push(await realOf(folder))
    }
    return list
  }

  // A Session of the team's own: a Bot's chat, a group Session, a background task, or
  // the group chat itself. DSH's own Sessions are none of the team's business.
  const teamSession = id => rt.isBotSession?.(id) === true
    || rt.taskOwners?.has(id) === true
    || rt.roomOf?.(id) !== undefined

  // A Session of a Bot on a local agent CLI cannot follow the move: the CLI takes its folder
  // when its own session opens (session/new { cwd }), and DSH's record of the Session's
  // folder never reaches it, so the CLI would keep working in the original's folder while
  // the log and the system prompt named the copy.
  const cliRouteOf = session => {
    const botId = rt.selfOf?.(session.id) ?? rt.taskOwners?.get?.(session.id)?.botId
    const bot = rt.botOf?.(botId)
    return rt.localAgentBadge?.(bot?.model ?? bot?.appliedModel)
  }

  // Every refusal reads the same, so the interface translates one message: where the data
  // was copied from, the folder the Session works in, and the way on. A Bot's folder can
  // only be changed from a chat turn, and a copy refuses every turn, so the way on is the
  // switch for one turn.
  const refusalReason = (here, why) => {
    const root = home.root
    const recovery = `To go on, start Anbot with ${ALLOW_ENV}=1, ask the Bot in a turn to move to a folder inside ${root}, then remove the switch and start again.`
    return `This Anbot data was copied from ${home.original}, so it must not work in the original's folders. This session works in ${here}, and it cannot be moved into this copy (${why}). Nothing ran. ${recovery}`
  }
  const refusal = (here, why) => ({ action: 'refuse', reason: refusalReason(here, why) })

  // What to do with a Session's folder: nothing, move it into this copy, or refuse.
  // `undefined` means the Session works where it is.
  async function decide(agent) {
    await ready
    if (home.state !== HOME_STATE.COPIED) return undefined
    if (allowedByEnv()) return undefined
    const session = agent?.session
    if (session === undefined || !teamSession(session.id)) return undefined
    const directories = ctx.get?.('workingDirectory')
    const recorded = directories?.get?.(session)
    // A Session with no folder of its own has none to keep out of the original.
    const current = recorded === undefined || recorded === directories?.defaultDirectory
      ? session.header?.cwd
      : recorded
    if (typeof current !== 'string' || current === '') return undefined
    const here = await realOf(current)
    const platform = platformOf(here)
    if (within(here, home.original, platform)) {
      const rules = rulesOf(here)
      const target = rules.join(home.root, rules.relative(home.original, here))
      if (await isDir(target)) {
        const route = cliRouteOf(session)
        if (route !== undefined) return refusal(here, `this Bot runs on ${route}, whose CLI keeps the folder its Session started with`)
        return { action: 'rebind', from: here, path: target }
      }
      return refusal(here, `the matching folder ${target} does not exist in this copy`)
    }
    if (within(here, home.root, platform)) return undefined
    const team = (await teamFolders()).find(folder => within(here, folder, platform))
    const teamHint = team === undefined ? '' : `; the team folder is ${team}, which is outside this copy's data as well`
    return refusal(here, `it is not inside this copy's data (${home.root})${teamHint}`)
  }

  // The refusal ends the turn before the model runs, so nothing is executed in the
  // original's folders. The reason says where the data came from, where the session
  // still points, and how to go on.
  const refuse = (agent, reason) => {
    rt.warn?.('anbot: the session %s did not run: %s', agent.id, reason)
    rt.noteFailure?.({
      level: 'error',
      source: 'turn',
      code: REFUSED_CODE,
      text: reason,
      bot: rt.botOf?.(rt.selfOf?.(agent.id))?.name,
      where: rt.roomOf?.(rt.selfOf?.(agent.id)) !== undefined ? 'group chat' : 'own chat',
      sessionId: agent.id,
    })
    throw Object.assign(new Error(reason), { code: REFUSED_CODE })
  }

  // The last listener of the system prompt, so the folder it names is the one the model
  // is told about: DSH reads the folder again after this listener returns.
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const agent = context?.agent
    if (agent === undefined) return next()
    const decision = await decide(agent)
    if (decision === undefined) return next()
    if (decision.action === 'rebind') {
      const directories = ctx.get?.('workingDirectory')
      if (directories?.set === undefined) return refuse(agent, refusalReason(decision.from, 'DSH offers no working-directory service to move it'))
      try {
        await directories.set(agent, decision.path, context.signal)
      } catch (error) {
        return refuse(agent, refusalReason(decision.from, `moving it to ${decision.path} failed: ${error?.message ?? error}`))
      }
      rt.warn?.('anbot: the session %s worked in %s, inside the data this was copied from; it now works in %s', agent.id, decision.from, decision.path)
      return next()
    }
    return refuse(agent, decision.reason)
  })

  Object.assign(rt, { homeGuard: home, checkHomeGuard: decide })
}
