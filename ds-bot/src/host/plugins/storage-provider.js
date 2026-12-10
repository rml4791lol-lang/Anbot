// The plugin runtime's own place on the storage page: the data installed plugins wrote and
// the runtimes they brought. The layout is this runtime's, so this file moves with it.
import { join } from 'node:path'
import { measureTrees } from '../storage/measure.js'

/**
 * @param {{ dshHome: string }} rt
 */
export function pluginsStorageProvider(rt) {
  const data = join(rt.dshHome, 'plugins-data')
  const runtimes = join(rt.dshHome, 'dsh-runtimes')
  return {
    id: 'plugins:plugin-data',
    name: 'Plugin data and runtimes',
    category: 'runtime',
    what: 'What installed plugins store, and the runtimes they downloaded to run.',
    unit: 'folder',
    noCleanBecause: 'A plugin that loses its data stops working. Uninstall the plugin from Plugins instead, which removes what it owns in the right order.',
    action: 'manage',
    async measure() {
      const tree = await measureTrees([data, runtimes])
      return { bytes: tree.bytes, items: tree.folders }
    },
  }
}
