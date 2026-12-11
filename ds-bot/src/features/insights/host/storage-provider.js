// This module's own place on the storage page: the turn ledger and the daily digests it
// keeps under the Bot home. Its folder layout is this module's business alone.
import { join } from 'node:path'
import { measureTree } from '../../../host/storage/measure.js'
import { INSIGHTS_DIR } from './recorder.js'

/**
 * @param {{ home: string }} rt
 */
export function insightsStorageProvider(rt) {
  const records = join(rt.home, INSIGHTS_DIR)
  return {
    id: 'insights:turn-ledger',
    name: 'Turn records',
    category: 'runtime',
    what: 'One line per finished turn and one digest per day: what failed, what was slow, what filled the context.',
    unit: 'file',
    noCleanBecause: 'These lines are the record of what went wrong, and files older than 30 days are removed by the module itself. Nothing here deletes them.',
    action: 'reveal',
    revealPath: records,
    async measure() {
      const tree = await measureTree(records)
      return { bytes: tree.bytes, items: tree.files }
    },
  }
}
