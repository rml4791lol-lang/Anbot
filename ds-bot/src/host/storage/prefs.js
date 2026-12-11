// The storage page's own switch. It lives in the Bot home beside the other Bot files, so
// the page works before the team state is loaded and never borrows a preference that
// belongs to another page.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const STORAGE_PREFS_FILE = 'storage.json'

const DEFAULTS = { smartClean: false }

/** The saved switches; a missing or damaged file means the defaults. */
export function readStoragePrefs(home) {
  try {
    const raw = JSON.parse(readFileSync(join(home, STORAGE_PREFS_FILE), 'utf8'))
    if (raw === null || typeof raw !== 'object') return { ...DEFAULTS }
    return { smartClean: raw.smartClean === true }
  } catch {
    return { ...DEFAULTS }
  }
}

/** Saves one switch and answers the whole set, as the page then shows it. */
export function writeStoragePrefs(home, patch = {}) {
  const next = { ...readStoragePrefs(home) }
  if (patch.smartClean !== undefined) next.smartClean = patch.smartClean === true
  try {
    writeFileSync(join(home, STORAGE_PREFS_FILE), JSON.stringify(next, null, 2))
  } catch {
    // A home that cannot be written keeps the switch for this run only.
  }
  return next
}
