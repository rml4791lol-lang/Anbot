// The optional extras a first start offers: an install that needs no agent CLI,
// and a list the user ticks before anything is installed. The choice is written
// as `extras.json` next to the plugin's own data, where the plugin reads it on its
// next load and then removes it, so the answer applies once.
//
// The list itself is plain data. It names DS Bot's own extras and any agent CLI
// the user might already have; a machine without one simply shows it unavailable,
// and nothing here is required for the team to start.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const EXTRAS_FILE = 'extras.json'

// The extras a first start offers, in the order the card shows them. `cli` names
// the program the plugin will look for; it is only ever used for the note on the
// card, never to decide whether the app can start.
export const EXTRAS_OFFER = [
  {
    id: 'library-docs',
    title: 'Library documentation',
    about: 'Bots look a library up instead of answering from memory',
    on: true,
  },
  {
    id: 'context7',
    title: 'Context7',
    about: 'The documentation server the library skill reads; needs no sign-in',
    on: true,
  },
  {
    id: 'claude-code',
    title: 'Claude Code',
    about: 'A Bot can run on the Claude Code CLI, if you use one',
    cli: 'claude',
    on: false,
  },
  {
    id: 'codex-cli',
    title: 'Codex CLI',
    about: 'A Bot can run on the Codex CLI, if you use one',
    cli: 'codex',
    on: false,
  },
]

/** What the card starts with: the extras that need nothing from the user. */
export const defaultChosen = () => EXTRAS_OFFER.filter(extra => extra.on).map(extra => extra.id)

/** The ids the card's checkboxes name, in the order shown, dropping anything unknown. */
export function normalizeChosen(chosen) {
  const known = new Set(EXTRAS_OFFER.map(extra => extra.id))
  const seen = new Set()
  return (Array.isArray(chosen) ? chosen : []).filter((id) => {
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

/**
 * Writes the answer where the plugin reads it. A write that fails half way leaves
 * no file, and the plugin then starts with its own defaults.
 * @param {string} dataDir the app's data folder (the engine's DSH_HOME)
 * @param {readonly string[]} chosen
 */
export function saveExtras(dataDir, chosen) {
  const file = join(dataDir, EXTRAS_FILE)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ chosen: normalizeChosen(chosen), at: Date.now() }, null, 2)}\n`)
  renameSync(`${file}.tmp`, file)
}
