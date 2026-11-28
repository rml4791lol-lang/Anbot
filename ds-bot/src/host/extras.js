// The optional extras: things DS Bot ships that a team can turn on. Each one is
// independent — turning it on makes its configuration live, turning it off takes
// back exactly that, and one that was never turned on leaves no trace.
//
// Two kinds exist:
//   capability  DS Bot's own skill or MCP server. It is not copied into the saved
//               library; it is merged in when the library is read, so a plugin
//               update reaches every team without writing to anyone's state, and
//               a team that never chose still carries the defaults.
//   cli         a program a Bot can run on. Installing one runs the vendor's own
//               installer, and a machine without it simply shows it unavailable.
//
// A CLI is never required for a team to start.
import { readFileSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { own } from './store.js'

const SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'skills')

function readSkill(name) {
  const locator = join(SKILLS_DIR, name, 'SKILL.md')
  const raw = readFileSync(locator, 'utf8')
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const description = frontmatter[1].split('\n')
    .map(line => /^description:\s*(.+)$/u.exec(line.trim())?.[1])
    .find(value => typeof value === 'string' && value.trim() !== '')
  if (description === undefined) throw new Error(`ds-bot: ${locator} has no description`)
  return { description: description.trim(), content: raw.slice(frontmatter[0].length).trim() }
}

let cached

export function extras() {
  if (cached !== undefined) return cached
  const skill = readSkill('library-docs')
  cached = {
    'library-docs': {
      id: 'library-docs',
      title: 'Library documentation',
      about: 'Bots look a library up instead of answering from memory',
      capability: {
        name: 'library-docs',
        kind: 'skill',
        description: skill.description,
        content: skill.content,
      },
      attach: true,
    },
    context7: {
      id: 'context7',
      title: 'Context7',
      about: 'The documentation server the library skill reads; needs no sign-in',
      capability: {
        name: 'context7',
        kind: 'mcp',
        description: 'Current library and framework documentation',
        transport: 'streamable-http',
        url: 'https://mcp.context7.com/mcp',
        headers: {},
        approved: true,
      },
      attach: true,
    },
    'claude-code': {
      id: 'claude-code',
      title: 'Claude Code',
      about: 'A Bot can run on the Claude Code CLI you already use',
      cli: { command: 'claude', install: ['npm', 'install', '-g', '@anthropic-ai/claude-code'], signedIn: ['auth', 'status'] },
    },
    'codex-cli': {
      id: 'codex-cli',
      title: 'Codex CLI',
      about: 'A Bot can run on the Codex CLI you already use',
      cli: { command: 'codex', install: ['npm', 'install', '-g', '@openai/codex'], signedIn: ['login', 'status'] },
    },
  }
  return cached
}

export const extraNames = () => Object.keys(extras())

// What a team has on unless it says otherwise: the two that need nothing from the
// user. A CLI is only ever turned on by an explicit choice.
export const DEFAULT_CHOICE = Object.freeze(['library-docs', 'context7'])

/** The extras a team has on. A team from before the list existed gets the defaults. */
export const chosenOf = state => (Array.isArray(state?.extras?.chosen)
  ? state.extras.chosen.filter(id => own(extras(), id) !== undefined)
  : [...DEFAULT_CHOICE])

/** The extras this team took off, so a later load does not bring them back. */
const removedOf = state => (Array.isArray(state?.extras?.removed) ? state.extras.removed : [])

/**
 * The capability items the team's chosen extras contribute, ready to be merged
 * under the saved library. Nothing is written: the caller's own items win, so a
 * copy the user edited or saved by hand shadows the bundled one.
 * @returns {Record<string, any>}
 */
export function bundledCapabilities(state) {
  const on = new Set(chosenOf(state))
  const removed = new Set(removedOf(state))
  const items = {}
  for (const [id, extra] of Object.entries(extras())) {
    if (extra.capability === undefined || !on.has(id) || removed.has(extra.capability.name)) continue
    items[extra.capability.name] = { ...extra.capability, source: 'bundled' }
  }
  return items
}

/**
 * A user deleting a bundled capability records it, so it does not come back on
 * the next load. Saving the name again takes the record away.
 */
export function forgetBundled(state, name) {
  if (!Object.values(extras()).some(extra => extra.capability?.name === name)) return false
  const extrasState = state.extras ??= {}
  if (!Array.isArray(extrasState.removed)) extrasState.removed = []
  if (extrasState.removed.includes(name)) return false
  extrasState.removed.push(name)
  return true
}

export function rememberBundled(state, name) {
  const removed = state?.extras?.removed
  if (!Array.isArray(removed)) return false
  const length = removed.length
  state.extras.removed = removed.filter(entry => entry !== name)
  return state.extras.removed.length !== length
}

/** Whether a name is one DS Bot itself contributes. */
export const isBundled = name => Object.values(extras()).some(extra => extra.capability?.name === name)

/**
 * What the settings page and the first run show: every extra with whether it is
 * on, and for a program whether it is on this machine.
 * @param {readonly string[]} chosen
 * @param {(name: string) => string | undefined} find resolves a program, or nothing
 * @param {{installing?: ReadonlySet<string>, canInstall?: boolean}} [more]
 */
export function extrasView(chosen, find, { installing = new Set(), canInstall = false } = {}) {
  const on = new Set(chosen)
  return Object.values(extras()).map((extra) => {
    const base = { id: extra.id, title: extra.title, about: extra.about, on: on.has(extra.id) }
    if (extra.cli === undefined) return { ...base, kind: 'capability', capability: extra.capability.name }
    const installed = find(extra.cli.command) !== undefined
    return {
      ...base,
      kind: 'cli',
      installed,
      // An installer is only offered where one exists to run it.
      ...(installed || !canInstall ? {} : { installable: true }),
      ...(installing.has(extra.id) ? { installing: true } : {}),
    }
  })
}

/**
 * The first run's answer, written by the desktop app before the engine starts.
 * Read once and removed, so a later start never re-applies an old answer.
 * @param {string} dir the DSH home the app started this engine on
 * @returns {string[] | undefined} the chosen ids, or undefined when there is no answer
 */
export function takeAppAnswer(dir) {
  if (typeof dir !== 'string' || dir === '') return undefined
  const file = join(dir, 'extras.json')
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
  // A file this version cannot read is left where it is; the next start tries again.
  if (!Array.isArray(parsed?.chosen)) return undefined
  try {
    unlinkSync(file)
  } catch { /* applied either way; a second start reads the saved state */ }
  return parsed.chosen.filter(id => own(extras(), id) !== undefined)
}
