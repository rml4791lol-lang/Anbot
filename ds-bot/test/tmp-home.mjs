import { randomUUID } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'

// The plugin's dispose does not wait for the host's last writes: the ledger, the team file,
// inflight and api runs were all seen on the threadpool after it. On Node 22 a write that
// lands while the home is being removed makes that removal fail: rmSync reads the directory
// once more after ENOTEMPTY and then only retries rmdir, so the late file stays and every
// retry fails (#117, four test files; 20 retries only made it take ten seconds). Node 24
// moves the directory aside first. Do the same on every Node: what is removed stops
// receiving files, a late write recreates the old path or fails alone, and the next pass
// takes what it left. On Windows a directory with an open handle cannot be moved; there the
// retries are what work, since the handle closes when the write is done.
export function removeHome(dir) {
  const options = { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }
  for (let pass = 0; pass < 5; pass += 1) {
    if (!existsSync(dir)) return
    const aside = `${dir}.removing-${randomUUID()}`
    try {
      renameSync(dir, aside)
    } catch (error) {
      if (error?.code === 'ENOENT') return
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error
      rmSync(dir, options)
      return
    }
    rmSync(aside, options)
  }
}
