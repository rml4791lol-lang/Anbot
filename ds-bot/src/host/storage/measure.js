// Measuring and removing the folders a provider names. Every call answers rather than
// throws for a folder that is missing or cannot be read: a page that shows sizes must not
// fail because one subfolder belongs to another user or is being written while it walks.
import { lstat, readdir, rmdir, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'

const KIB = 1024

/** Whether `inner` is `outer` or lies inside it; removal is confined to a provider's own path. */
export function isInside(inner, outer) {
  const [at, base] = [resolve(inner), resolve(outer)]
  return at === base || at.startsWith(base.endsWith(sep) ? base : base + sep)
}

/**
 * Bytes and files under a folder, links not followed: a link counts as nothing, so a
 * provider never reports the size of what lies outside the folder it named.
 * @param {string} path
 * @param {{ depth?: number }} [options] how deep to walk (12 by default)
 */
export async function measureTree(path, { depth = 12 } = {}) {
  let bytes = 0
  let files = 0
  let folders = 0
  // Depth-first, with an explicit stack: a deep tree is not worth one promise per folder.
  const pending = [{ at: path, level: 0 }]
  while (pending.length > 0) {
    const { at, level } = pending.pop()
    let entries
    try {
      const info = await lstat(at)
      if (info.isSymbolicLink()) continue
      if (!info.isDirectory()) {
        bytes += info.size
        files += 1
        continue
      }
      folders += 1
      entries = await readdir(at, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const child = join(at, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (level + 1 <= depth) pending.push({ at: child, level: level + 1 })
        else folders += 1
        continue
      }
      if (!entry.isFile()) continue
      try {
        bytes += (await lstat(child)).size
        files += 1
      } catch {
        // Removed while walking, or unreadable: not part of the answer.
      }
    }
  }
  return { bytes, files, folders }
}

/** The same totals for several folders, each missing one counting as nothing. */
export async function measureTrees(paths) {
  const totals = { bytes: 0, files: 0, folders: 0 }
  for (const path of paths) {
    const one = await measureTree(path)
    totals.bytes += one.bytes
    totals.files += one.files
    totals.folders += one.folders
  }
  return totals
}

/** How many entries a folder holds, or 0 when it is missing. */
export async function countEntries(path) {
  try {
    return (await readdir(path)).length
  } catch {
    return 0
  }
}

/** The bytes of one file, or 0 when it is missing. */
export async function sizeOfFile(path) {
  try {
    const info = await lstat(path)
    return info.isFile() ? info.size : 0
  } catch {
    return 0
  }
}

/** Bytes as the page writes them: whole GB from 10, one decimal above 1 GB, whole MB under that. */
export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return undefined
  const gb = bytes / 2 ** 30
  if (gb >= 10) return `${String(Math.floor(gb))} GB`
  if (gb >= 1) return `${(Math.floor(gb * 10) / 10).toFixed(1)} GB`
  const mb = bytes / 2 ** 20
  if (mb >= 1) return `${String(Math.floor(mb))} MB`
  if (bytes < KIB) return `${String(Math.round(bytes))} B`
  return `${String(Math.floor(bytes / KIB))} KB`
}

/**
 * Removes what is under `path` and keeps `path` itself: a provider cleans its own contents,
 * never the folder a module needs to keep working.
 * @param {string} path
 * @param {{ keep?: string[] }} [options] names left in place
 * @returns {Promise<{ bytes: number, files: number }>} what was removed
 */
export async function emptyTree(path, { keep = [] } = {}) {
  const root = resolve(path)
  const kept = new Set(keep)
  let bytes = 0
  let files = 0
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return { bytes: 0, files: 0 }
  }
  for (const entry of entries) {
    if (kept.has(entry.name)) continue
    const child = join(root, entry.name)
    if (!isInside(child, root)) continue
    if (entry.isDirectory()) {
      const one = await measureTree(child)
      const gone = await removeTree(child)
      if (gone) {
        bytes += one.bytes
        files += one.files
      }
      continue
    }
    try {
      const info = await lstat(child)
      if (info.isSymbolicLink() || info.isFile()) {
        await unlink(child)
        bytes += info.size
        files += 1
      }
    } catch {
      // Gone already.
    }
  }
  return { bytes, files }
}

/**
 * Removes a folder with everything under it, links unlinked rather than followed.
 * @returns {Promise<boolean>} whether anything was removed
 */
export async function removeTree(path) {
  const root = resolve(path)
  let info
  try {
    info = await lstat(root)
  } catch {
    return false
  }
  if (info.isSymbolicLink() || info.isFile()) {
    try {
      await unlink(root)
      return true
    } catch {
      return false
    }
  }
  if (!info.isDirectory()) return false
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return false
  }
  for (const entry of entries) {
    const child = join(root, entry.name)
    if (!isInside(child, root)) continue
    if (entry.isDirectory()) await removeTree(child)
    else {
      try {
        await unlink(child)
      } catch {
        // Already gone, or held: the folder removal below reports it.
      }
    }
  }
  try {
    await rmdir(root)
    return true
  } catch {
    return false
  }
}
