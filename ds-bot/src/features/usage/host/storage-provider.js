// This module's own place on the storage page: the usage database it keeps. The folder
// layout is this module's business, so a change here changes only this file.
import { join } from 'node:path'
import { sizeOfFile } from '../../../host/storage/measure.js'

/**
 * @param {{ home: string }} rt
 */
export function usageStorageProvider(rt) {
  const database = join(rt.home, 'usage.sqlite')
  return {
    id: 'usage:usage-db',
    name: 'Usage history',
    category: 'cache',
    what: 'The token and cost rows behind the Usage page, one row per billed request.',
    unit: 'file',
    noCleanBecause: 'This is your usage history, not a cache: emptying it would blank the Usage page. Nothing here deletes it for you.',
    action: 'manage',
    async measure() {
      // The write-ahead log and the shared-memory file belong to the same database.
      const bytes = await sizeOfFile(database) + await sizeOfFile(database + '-wal') + await sizeOfFile(database + '-shm')
      return { bytes, items: bytes > 0 ? 1 : 0 }
    },
  }
}
