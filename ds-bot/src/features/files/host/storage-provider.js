// This module's own place on the storage page: the pool of project worktrees it makes for
// Bots, so a Bot works in a copy and the main project stays untouched.
import { readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { measureTree } from '../../../host/storage/measure.js'

const POOL = join('.agents', 'worktrees')

/**
 * @param {object} rt
 */
export function filesStorageProvider(rt) {
  // Every folder a Bot works in, from this module's own view of the team.
  const folders = () => {
    const seen = new Set()
    const places = []
    const add = (folder) => {
      if (typeof folder !== 'string' || folder === '' || seen.has(folder)) return
      seen.add(folder)
      places.push(folder)
    }
    for (const bot of Object.values(rt.state?.bots ?? {})) {
      add(bot.directWorkDir)
      add(bot.workDir)
    }
    for (const room of Object.values(rt.state?.rooms ?? {})) add(room.workDir)
    add(rt.config?.workspace)
    return places
  }
  const pools = () => folders().map(folder => join(folder, POOL)).filter(path => existsSync(path))
  return {
    id: 'files:worktrees',
    name: 'Project worktrees',
    category: 'worktrees',
    what: 'The copies of a project a Bot works in, one folder each, so the main project stays as it is.',
    unit: 'worktree',
    noCleanBecause: 'A worktree can hold work a Bot has not committed yet. Look at what is in one from the Bot details, then remove it there.',
    action: 'reveal',
    // The first pool that exists, known only once the team is loaded.
    revealPath: () => pools()[0],
    async measure() {
      let bytes = 0
      let worktrees = 0
      for (const pool of pools()) {
        const tree = await measureTree(pool)
        bytes += tree.bytes
        try {
          const entries = await readdir(pool, { withFileTypes: true })
          worktrees += entries.filter(entry => entry.isDirectory()).length
        } catch {
          // A pool that vanished while walking counts as nothing.
        }
      }
      return { bytes, items: worktrees }
    },
  }
}
