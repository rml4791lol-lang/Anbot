// This module's own place on the storage page: the task records it writes under the Bot
// home. Its folder layout is this module's business alone.
import { join } from 'node:path'
import { measureTree } from '../../../host/storage/measure.js'

const RECORD_DIR = 'project-records'

/**
 * @param {{ home: string }} rt
 */
export function tasksStorageProvider(rt) {
  const records = join(rt.home, RECORD_DIR)
  return {
    id: 'tasks:task-records',
    name: 'Task records and checks',
    category: 'artifacts',
    what: 'What each task and Bot produced, with the checks it ran and the evidence it cited.',
    unit: 'file',
    noCleanBecause: 'These records are the evidence behind the matters board and every acceptance check. A task would lose the proof of its own work, so nothing here deletes them.',
    action: 'reveal',
    revealPath: records,
    async measure() {
      const tree = await measureTree(records)
      return { bytes: tree.bytes, items: tree.files }
    },
  }
}
