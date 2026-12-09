// The professional Bot library: the built-in entries under presets/ plus the user's own
// entries, kept in state.json. A Bot made from an entry records which one, and every
// created professional Bot leaves a user entry with its name, role, instructions and
// skills. No chat, memory or working folder is copied into the library.
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { botLibrary, isBuiltinPresetId } from '../../../shared/bot-library.js'
import { DICTIONARY } from '../../../client/i18n.js'
import { LIBRARY_INSTRUCTIONS_MAX } from '../../../host/constants.js'

const USER_PREFIX = 'user-'
const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }

const firstLine = text => String(text ?? '').split('\n')[0].trim()

// Built-in entries store interface keys; the user's own entries store the words they
// were made with. Without a browser locale the interface is Chinese.
const localeKey = tag => {
  const lower = String(tag ?? '').toLowerCase()
  if (lower === '') return 'zh'
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo' || lower.startsWith('zh-hant')) return 'zh-TW'
  if (lower.startsWith('zh')) return 'zh'
  const primary = lower.split('-')[0]
  return Object.hasOwn(DICTIONARY, primary) ? primary : 'en'
}

const entryWord = (entry, field, locale) => {
  const word = String(entry[field] ?? '')
  if (!isBuiltinPresetId(entry.id)) return word
  const translated = DICTIONARY[localeKey(locale)]?.[word]
  return typeof translated === 'string' && translated !== '' ? translated : word
}

export function install(rt) {
  const { state } = rt

  const userEntries = () => Object.values(state.library ?? {})

  const entryOf = id => {
    if (typeof id !== 'string' || id === '') return undefined
    if (isBuiltinPresetId(id)) return botLibrary.find(entry => entry.id === id)
    return state.library?.[id]
  }

  // The library's view of an entry, as the Create Bot form and the Main Bot's list read it.
  const viewOf = entry => ({
    id: entry.id,
    name: entry.name,
    role: entry.role,
    ...(entry.summary === undefined ? {} : { summary: entry.summary }),
    instructions: entry.instructions ?? '',
    skills: entry.skills ?? [],
    ...(entry.avatar === undefined ? {} : { avatar: entry.avatar }),
    ...(entry.presetId === undefined ? {} : { presetId: entry.presetId }),
    ...(isBuiltinPresetId(entry.id) ? { builtin: true } : { createdAt: entry.createdAt }),
  })

  const libraryView = () => ({
    builtin: botLibrary.map(viewOf),
    yours: userEntries().map(viewOf),
  })

  const libraryEntry = id => {
    const entry = entryOf(id)
    return entry === undefined ? undefined : viewOf(entry)
  }

  // The words a Bot made from this entry starts with: the name and role label in the
  // user's interface language, Chinese when no browser has named one.
  const libraryDefaults = id => {
    const entry = entryOf(id)
    if (entry === undefined) return undefined
    return {
      name: entryWord(entry, 'name', rt.uiLocale?.()),
      role: entryWord(entry, 'role', rt.uiLocale?.()),
      instructions: entry.instructions ?? '',
      skills: entry.skills ?? [],
    }
  }

  // A user entry is written from the Bot that was created, never from its Session.
  const recordBot = bot => {
    if (bot === undefined || rt.isMain?.(bot.id) === true) return undefined
    const id = `${USER_PREFIX}${randomUUID()}`
    const entry = {
      id,
      name: bot.name,
      role: bot.role ?? '',
      // The create paths have no limit of their own, so the library keeps the entry
      // inside the limit its own load check applies.
      instructions: String(bot.instructions ?? '').slice(0, LIBRARY_INSTRUCTIONS_MAX),
      skills: bot.skillShortlist ?? [],
      ...(bot.presetId === undefined ? {} : { presetId: bot.presetId }),
      ...(bot.avatar?.shape === undefined ? {} : { avatar: bot.avatar.shape }),
      createdAt: bot.createdAt ?? Date.now(),
    }
    ;(state.library ??= {})[id] = entry
    return entry
  }

  const deleteEntry = id => {
    if (typeof id !== 'string' || isBuiltinPresetId(id)) throw new Error('Built-in entries cannot be deleted')
    const entry = state.library?.[id]
    if (entry === undefined) throw new Error('No library entry with that id')
    delete state.library[id]
    return true
  }

  rt.libraryEntry = libraryEntry
  rt.libraryDefaults = libraryDefaults
  rt.libraryView = libraryView
  rt.recordBotLibraryEntry = recordBot
  rt.deleteBotLibraryEntry = deleteEntry

  rt.teamTools.push(defineTool({
    name: 'list_professional_bots',
    description: 'List the professional Bot library: the built-in entries and the entries the user\'s own Bots left. Each entry has an id, a name, a role label and a one-line summary. Pass an entry id as create_bot\'s preset to make a Bot from it.',
    parameters: {},
    output,
    async execute() {
      await rt.load()
      if (state.library === undefined) state.library = {}
      const builtin = botLibrary.map(entry => `- ${entry.id} · ${entry.name} (${entry.role}): ${entry.summary}`)
      const yours = userEntries().map(entry => `- ${entry.id} · ${entry.name}${entry.role ? ` (${entry.role})` : ''}: ${firstLine(entry.instructions) || 'no instructions'}`)
      return [
        'Built-in entries:',
        ...builtin,
        '',
        yours.length === 0 ? 'Your entries: none yet.' : 'Your entries:',
        ...yours,
      ].join('\n')
    },
  }))
}
