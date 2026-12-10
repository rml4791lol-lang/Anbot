// The storage registry as one module: it installs the registry, adds the providers the core
// owns, and adopts the ones a module registered before this module installed. Every other
// module registers its own provider through registerStorageProvider, so this file knows no
// module's folder layout.
import { createCoreProviders } from './providers.js'
import { createStorageRegistry } from './registry.js'

export { CATEGORIES, CATEGORY_IDS, categoryOf, checkProvider, contractError, readMeasurement } from './contract.js'
export { countEntries, emptyTree, formatBytes, isInside, measureTree, measureTrees, removeTree, sizeOfFile } from './measure.js'
export { createStorageRegistry } from './registry.js'
export { STORAGE_PREFS_FILE, readStoragePrefs, writeStoragePrefs } from './prefs.js'

export function install(rt) {
  const registry = createStorageRegistry({ log: message => rt.warn?.(message) })
  rt.storage = registry
  // Providers registered while their module installed ahead of this one: a module may sit
  // anywhere in the install order and still be on the page.
  const early = rt.pendingStorageProviders ?? []
  rt.pendingStorageProviders = undefined
  for (const provider of early) registry.register(provider)
  for (const provider of createCoreProviders({ dshHome: rt.dshHome, home: rt.home })) registry.register(provider)
}

/**
 * How a module puts its own data on the storage page. Call it from the module's install():
 * the provider describes that module's folder only, and the page hands clean-ups back
 * through the provider's own clean().
 * @param {object} rt
 * @param {object} provider see ./contract.js for the fields
 */
export function registerStorageProvider(rt, provider) {
  if (rt.storage === undefined) {
    if (rt.pendingStorageProviders === undefined) rt.pendingStorageProviders = []
    rt.pendingStorageProviders.push(provider)
    return
  }
  rt.storage.register(provider)
}
