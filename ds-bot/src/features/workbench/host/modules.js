// The workbench's modules: what each one is and the one record the team keeps for it
// (on, bots). A module is a whole visual tool a person acts in while Bots work on it
// (docs/plans/2026-12-03-evolution-and-grades.md §11); it never adds a row to the column.
// The host serves no display text: the client owns the names and descriptions, keyed by id.
import { own } from '../../../shared/own.js'

// `plugin` names what provides the module's tool, or null while nothing does. The
// publishing desk and the file library are real pages: the desk is empty until an
// account is connected, and the file library lists the folders the team already
// names. Video, board, circle and home are not built. The memory library is not a
// tool anyone turns on or staffs: every Bot keeps a memory, so it is on while
// memory is (`FIXED`) and leaves the wall when memory is turned off.
export const MODULES = [
  { id: 'desk', plugin: 'builtin:desk' },
  { id: 'files', plugin: 'builtin:files' },
  { id: 'notes', plugin: 'builtin:notes' },
  { id: 'sites', plugin: 'builtin:sites' },
  { id: 'video', plugin: null },
  { id: 'board', plugin: null },
  { id: 'circle', plugin: null },
  { id: 'home', plugin: null },
  { id: 'memory', plugin: 'builtin:memory' },
]

const FIXED = new Set(['builtin:memory'])

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })

// A saved record; absent or corrupt reads as off with no Bots.
const readRecord = (state, id) => {
  const value = own(state.modules, id)
  return {
    on: value?.on === true,
    bots: Array.isArray(value?.bots) ? [...new Set(value.bots.filter(botId => typeof botId === 'string' && botId !== ''))] : [],
  }
}

// A module's line is a fact from data the host already has, with no network request; the
// client turns it into words. Nothing to say is null.
// Folders the roster already names. The card says how many; it does not read the disk.
const namedFolders = (rt) => {
  const known = new Set()
  for (const entry of [...Object.values(rt.state.bots ?? {}), ...Object.values(rt.state.rooms ?? {})]) {
    if (typeof entry?.workDir === 'string' && entry.workDir !== '') known.add(entry.workDir)
    for (const dir of entry?.extraDirs ?? []) {
      if (typeof dir === 'string' && dir !== '') known.add(dir)
    }
  }
  return known.size
}

const LINES = {
  'builtin:desk': async () => null,
  'builtin:files': async (rt) => {
    const folders = namedFolders(rt)
    return folders === 0 ? null : { kind: 'files', folders }
  },
  'builtin:sites': async (rt) => {
    const directory = await rt.siteDirectoryView?.()
    const counts = directory?.counts ?? {}
    if ((counts.total ?? 0) === 0) return null
    return { kind: 'sites', online: counts.online ?? 0 }
  },
  'builtin:notes': async (rt) => {
    // The first read is what registers the notes Anbot ships with (knowledge.js).
    await rt.knowledgeReady?.()
    const notes = rt.dataSource === undefined ? [] : await rt.dataSource.list('anbot', { type: 'knowledge' })
    return notes.length === 0 ? null : { kind: 'knowledge', count: notes.length }
  },
  'builtin:memory': async (rt) => {
    // One unreadable memory file must not take the wall down with it.
    const library = await rt.memoryLibraryView?.().catch(() => null)
    if (library === null || library === undefined) return null
    return { kind: 'memory', entries: library.total }
  },
}

const crewOf = (rt, bots) => bots
  .map(id => rt.botOf(id))
  .filter(bot => bot !== undefined && bot.id !== undefined)
  .map(bot => ({ id: bot.id, name: bot.name, ...(bot.avatar === undefined ? {} : { avatar: bot.avatar }), ...(bot.color === undefined ? {} : { color: bot.color }) }))

export async function modulesView(rt) {
  const { state } = rt
  return Promise.all(MODULES
    .filter(module => !FIXED.has(module.plugin) || rt.memoryEnabled !== false)
    .map(async (module) => {
      const record = readRecord(state, module.id)
      const fixed = FIXED.has(module.plugin)
      const line = module.plugin === null ? null : await LINES[module.plugin]?.(rt) ?? null
      return {
        id: module.id,
        plugin: module.plugin,
        // A module without a tool cannot be on, even if an older record says so; a fixed one is on by what the host keeps.
        on: fixed || (record.on === true && module.plugin !== null),
        bots: fixed ? [] : crewOf(rt, record.bots),
        line,
      }
    }))
}

export async function setModule(rt, body = {}) {
  const { state } = rt
  const id = body.id
  const declaration = MODULES.find(module => module.id === id)
  if (typeof id !== 'string' || declaration === undefined) throw invalid('No such module')
  if (FIXED.has(declaration.plugin)) throw invalid('This module is on for as long as the host keeps its tool; it has no switch and no crew')
  if (body.on !== undefined) {
    if (typeof body.on !== 'boolean') throw invalid('A module is on or off')
    if (body.on === true && declaration.plugin === null) throw invalid('This module has no tool yet')
  }
  let bots
  if (body.bots !== undefined) {
    if (!Array.isArray(body.bots)) throw invalid('The Bots of a module are a list')
    bots = []
    for (const botId of body.bots) {
      if (typeof botId !== 'string' || rt.botOf(botId) === undefined) throw invalid('No such Bot')
      if (!bots.includes(botId)) bots.push(botId)
    }
  }
  const current = readRecord(state, id)
  if (state.modules === null || typeof state.modules !== 'object' || Array.isArray(state.modules)) state.modules = {}
  state.modules[id] = { on: body.on ?? current.on, bots: bots ?? current.bots }
  await rt.save()
  return modulesView(rt)
}

export function install(rt) {
  Object.assign(rt, {
    modulesEndpoint: (endpoint, body) => endpoint === 'module-set' ? setModule(rt, body ?? {}) : modulesView(rt),
  })
}
