// What the app knows about the update it last tried to install. The step that installs runs while
// the app is closed—the NSIS installer, the swap script of self-update.mjs—so a failure there has
// no window to show. The intent is written before the app quits and the outcome when the step
// ends; the next start then has something to tell the user instead of a window that never comes
// back (issue #36).
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Beside the app's own data, not in the download folder that a finished update clears. */
export const updateJournalDir = userData => join(userData, 'update-journal')

const VERSION = /^[0-9A-Za-z.+-]{1,64}$/u
const REASON = /^[a-z][a-z-]{0,31}$/u

function read(path) {
  try { return readFileSync(path, 'utf8') } catch { return undefined }
}

function line(path) {
  const text = read(path)
  return text === undefined ? undefined : text.split('\n')[0].trim()
}

/**
 * An update is about to install. Written before the app quits, so that a start which does not
 * find this version knows the install did not take. The result of the attempt before goes: it
 * must not be read as this one's.
 * @returns {boolean} whether the journal could be written; the install goes on either way
 */
export function beginUpdate({ dir, version, via = 'installer' }) {
  if (typeof dir !== 'string' || !VERSION.test(String(version))) return false
  try {
    mkdirSync(dir, { recursive: true })
    for (const name of ['result', 'reason', 'detail']) rmSync(join(dir, name), { force: true })
    const path = join(dir, 'pending.json')
    const temporary = `${path}.tmp`
    writeFileSync(temporary, `${JSON.stringify({ version: String(version), via, at: new Date().toISOString() }, null, 2)}\n`)
    renameSync(temporary, path)
    return true
  } catch {
    return false
  }
}

/**
 * The outcome of an install that no shell script recorded itself: the Windows installer, and the
 * tests of the paths around it.
 * @param {{ dir: string, outcome: 'installed' | 'failed', reason?: string, detail?: string }} result
 */
export function recordUpdateResult({ dir, outcome, reason = 'unknown', detail = '' }) {
  if (typeof dir !== 'string') return false
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'result'), `${outcome === 'installed' ? 'installed' : 'failed'}\n`)
    writeFileSync(join(dir, 'reason'), `${REASON.test(reason) ? reason : 'unknown'}\n`)
    writeFileSync(join(dir, 'detail'), `${String(detail).replaceAll('\n', ' ').slice(0, 400)}\n`)
    return true
  } catch {
    return false
  }
}

/**
 * The journal on disk. A missing or unreadable pending file is no update at all; a result is
 * only read beside it, because the script writes the two without a version of their own.
 * @returns {{ pending?: { version: string, via?: string, at?: string }, result?: { outcome: 'installed' | 'failed', reason: string, detail: string } }}
 */
export function readUpdateJournal({ dir }) {
  if (typeof dir !== 'string') return {}
  const text = read(join(dir, 'pending.json'))
  if (text === undefined) return {}
  let pending
  try {
    pending = JSON.parse(text)
  } catch {
    return {}
  }
  if (pending === null || typeof pending !== 'object' || typeof pending.version !== 'string' || !VERSION.test(pending.version)) return {}
  const outcome = line(join(dir, 'result'))
  const reason = line(join(dir, 'reason'))
  return {
    pending: {
      version: String(pending.version),
      via: typeof pending.via === 'string' ? pending.via : undefined,
      at: typeof pending.at === 'string' ? pending.at : undefined,
    },
    result: outcome === undefined ? undefined : {
      outcome: outcome === 'installed' ? 'installed' : 'failed',
      reason: reason !== undefined && REASON.test(reason) ? reason : 'unknown',
      detail: (read(join(dir, 'detail')) ?? '').trim(),
    },
  }
}

/**
 * What this start should say about the last attempt, or undefined when there is nothing to say.
 *
 * The version the app now runs decides it: this is the version that was to be installed, so the
 * install took; any other version still running is the install that did not. A start that finds
 * the old version and no result at all (a killed installer, a Windows install that never ran)
 * still reports, with a reason it cannot name.
 * @returns {{ outcome: 'installed', version: string } | { outcome: 'failed', version: string, reason: string } | undefined}
 */
export function updateVerdict({ dir, version }) {
  const { pending, result } = readUpdateJournal({ dir })
  if (pending === undefined) return undefined
  if (pending.version === version) return { outcome: 'installed', version }
  if (result?.outcome === 'installed') return { outcome: 'failed', version: pending.version, reason: 'unknown' }
  return { outcome: 'failed', version: pending.version, reason: result?.reason ?? 'unknown' }
}

/** Forget the attempt: the notice was shown, or the version it installed is the one running. */
export function clearUpdateJournal({ dir }) {
  if (typeof dir !== 'string') return
  rmSync(dir, { recursive: true, force: true })
}
