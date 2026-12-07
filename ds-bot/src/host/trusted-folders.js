// Folders the user trusts, and the gate that keeps delegated work out of the others
// (ADR-018; superagent base §6).
//
// The record is `<Anbot data folder>/projects.json`, never a file inside a project, so a
// cloned folder cannot trust itself. A project holds the folders the user trusted, each
// with when and by whom:
//
//   { version: 1, migratedAt?: number,
//     projects: [{ id, name, folders: [{ path, trust: 'trusted', at, by }] }] }
//
// Trust comes from the user: approving a folder a Bot asked to work in, or setting a
// Bot's or a group's folder in the settings. The team workspace is the user's own choice
// and needs no record. A team from before this version named its folders with no record
// of trust; they are entered once, as a migration, so its work goes on.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, posix, resolve, win32 } from 'node:path'
import { within } from './folders.js'

export const PROJECTS_FILE = 'projects.json'

const emptyRecord = () => ({ version: 1, projects: [] })

// One spelling a folder compares by: absolute, the platform's separators, no trailing
// separator, and one case on Windows, where the disk compares folders without case and
// accepts either separator. The extended-length `\\?\` prefix names the same folder as
// its plain spelling. undefined for anything that is not an absolute path.
export function normalizeFolder(folder, { platform = process.platform } = {}) {
  if (typeof folder !== 'string' || folder.trim() === '') return undefined
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  let text = folder.trim()
  if (windows) {
    if (text.startsWith('\\\\?\\') || text.startsWith('\\\\.\\')) {
      const rest = text.slice(4)
      text = rest.toUpperCase().startsWith('UNC\\') ? `\\\\${rest.slice(4)}` : rest
    }
    text = text.replace(/\//g, '\\')
  }
  if (!path.isAbsolute(text)) return undefined
  const normalized = path.normalize(text)
  const root = path.parse(normalized).root
  const key = normalized.length > root.length ? normalized.replace(windows ? /\\+$/ : /\/+$/, '') : normalized
  return windows ? key.toLowerCase() : key
}

// A folder as the disk names it, so a link to a folder and the folder itself are one.
// A folder that does not exist yet is read from its nearest folder that does. The path
// is normalized first, and the result again, so both the recorded and the looked-up
// spelling of one folder meet on the same key.
const realKey = (folder) => {
  try {
    return realpathSync.native(folder)
  } catch {}
  const parent = dirname(folder)
  return parent === folder ? resolve(folder) : join(realKey(parent), basename(folder))
}
// undefined for anything that is not an absolute path. A path named for another
// platform is compared as written: this disk cannot say what it names.
export const folderKey = (folder, { platform = process.platform } = {}) => {
  const normalized = normalizeFolder(folder, { platform })
  if (normalized === undefined) return undefined
  return platform === process.platform ? normalizeFolder(realKey(normalized), { platform }) : normalized
}

// The record and whether the file is there. A missing file is an old team with no
// record yet; a file that does not parse is damaged and is never read as an empty one,
// so a one-time migration cannot treat it as an invitation to trust the roster.
export function readProjectsState(home) {
  let text
  try {
    text = readFileSync(join(home, PROJECTS_FILE), 'utf8')
  } catch {
    return { record: emptyRecord(), missing: true, damaged: false }
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { record: emptyRecord(), missing: false, damaged: true }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { record: emptyRecord(), missing: false, damaged: true }
  }
  return {
    missing: false,
    damaged: false,
    record: {
      version: 1,
      ...(Number.isInteger(parsed.migratedAt) ? { migratedAt: parsed.migratedAt } : {}),
      projects: (Array.isArray(parsed.projects) ? parsed.projects : [])
        .filter(project => typeof project?.id === 'string' && Array.isArray(project.folders))
        .map(project => ({
          id: project.id,
          name: typeof project.name === 'string' && project.name !== '' ? project.name : project.id,
          folders: (Array.isArray(project.folders) ? project.folders : [])
            .filter(folder => folderKey(folder?.path) !== undefined && typeof folder.trust === 'string')
            .map(folder => ({ path: folderKey(folder.path), trust: folder.trust, at: folder.at, by: folder.by })),
        })),
    },
  }
}

// The record as saved. A missing or damaged file reads as an empty one; the installed
// host keeps the difference so the migration only runs for a team with no record.
export function readProjects(home) {
  return readProjectsState(home).record
}

// The folders a record holds as trusted, as the disk names them.
export const trustedFoldersOf = (record) => (Array.isArray(record?.projects) ? record.projects : [])
  .flatMap(project => (Array.isArray(project?.folders) ? project.folders : []))
  .filter(folder => folder?.trust === 'trusted')
  .map(folder => folderKey(folder.path))
  .filter(Boolean)

// Whether a trusted folder, or the team workspace, holds this folder.
export function folderIsTrusted(folder, { trusted = [], team, platform = process.platform } = {}) {
  const key = folderKey(folder, { platform })
  if (key === undefined) return false
  const teamKey = team === undefined ? undefined : folderKey(team, { platform })
  if (teamKey !== undefined && within(key, teamKey, platform)) return true
  return trusted.some(root => within(key, root, platform))
}

  // Every folder the roster names for a Bot or a group, as the gate reads them. A
  // member's own pick in a group is `null` for the team workspace.
export function declaredFolders({ workDir, extraDirs = [], memberDirs } = {}) {
  return [workDir, ...Object.values(memberDirs ?? {}), ...(Array.isArray(extraDirs) ? extraDirs : [])]
    .filter(folder => typeof folder === 'string' && folder !== '')
}

export function install(rt) {
  const { state } = rt
  const recordPath = join(rt.home, PROJECTS_FILE)
  let record
  let loadedState
  let warnedDamaged = false
  const loaded = () => {
    if (loadedState === undefined) {
      loadedState = readProjectsState(rt.home)
      record = loadedState.record
    }
    return loadedState
  }

  const write = () => {
    if (rt.readOnly?.() !== undefined) return
    try {
      mkdirSync(dirname(recordPath), { recursive: true })
      const temp = `${recordPath}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify(record, null, 2), 'utf8')
      renameSync(temp, recordPath)
    } catch (error) {
      rt.warn('ds-bot: the trusted folders were not saved: %s', error)
    }
  }

  // A folder enters the record as a project of its own, trusted by `by`. One a trusted
  // folder already holds needs no entry.
  function enter(folder, by) {
    const key = folderKey(folder)
    if (key === undefined || folderIsTrusted(key, { trusted: trustedFoldersOf(record) })) return false
    record.projects.push({
      id: `p${createHash('sha256').update(key).digest('hex').slice(0, 16)}`,
      name: basename(key) || key,
      folders: [{ path: key, trust: 'trusted', at: Date.now(), by }],
    })
    return true
  }

  // The folders the roster named before trust was recorded. Entered the first time
  // trust is read with the team loaded, and never again: a folder that reaches the
  // roster later without the user stays untrusted. The marker is written even when no
  // folder is entered, so a later folder is not read as part of that old team. A
  // damaged record is not a fresh one: the roster is not trusted from it and no marker
  // is written over whatever the user may still recover.
  function migrate() {
    const current = loaded()
    if (current.record.migratedAt !== undefined || rt.hasLoaded?.() !== true) return
    if (current.damaged) {
      if (!warnedDamaged) {
        warnedDamaged = true
        rt.warn('ds-bot: the trusted folders record is damaged, so no folder is trusted from it: %s', recordPath)
      }
      return
    }
    current.record.migratedAt = Date.now()
    for (const bot of Object.values(state.bots ?? {})) {
      for (const folder of declaredFolders(bot)) enter(folder, 'migration')
    }
    for (const room of Object.values(state.rooms ?? {})) {
      for (const folder of declaredFolders(room)) enter(folder, 'migration')
    }
    write()
  }

  const trustedKeys = () => {
    migrate()
    return trustedFoldersOf(record)
  }
  const isTrustedFolder = (folder) => folderIsTrusted(folder, { trusted: trustedKeys(), team: rt.teamFolder?.() })

  // The folders a delegation into `botId` (in `roomId`, for a group) would work in, that
  // the user has not trusted. Empty when the work may go.
  function untrustedFoldersOf({ botId, roomId } = {}) {
    const declared = [rt.workDirOf?.({ botId, roomId }), ...(rt.extraDirsOf?.({ botId, roomId }) ?? [])]
    return [...new Set(declared.filter(folder => typeof folder === 'string' && folder !== '' && !isTrustedFolder(folder)))]
  }

  // The user trusted these folders: by approving one, or by setting them in the settings.
  function trustFolders(folders, by = 'user') {
    loaded()
    let changed = false
    for (const folder of folders) changed = enter(folder, by) || changed
    if (changed) write()
    return changed
  }

  Object.assign(rt, {
    isTrustedFolder,
    untrustedFoldersOf,
    trustFolder: (folder, by = 'user') => trustFolders([folder], by),
    trustBotFolders: bot => trustFolders(declaredFolders(bot)),
    trustRoomFolders: room => trustFolders(declaredFolders(room)),
  })
}
