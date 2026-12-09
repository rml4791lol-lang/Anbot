// The runtime: one object per installed host, and the boundary between the modules that make
// up the team. Each module's install(rt) publishes on it the functions the others call, so it
// carries both the host's identity (ctx, home, state.json) and the team's live state.
//
// Two things are fixed here rather than left to convention. The fields that decide where the
// team is read and written cannot be repointed by assignment: redirecting home mid-run would
// write the whole team somewhere else, silently. And the object is built per install, never kept
// in module scope, so two runtimes in one process (a test, a reloaded plugin) share nothing.
const FIXED = new Set(['home', 'statePath'])

export function createRuntimeNamespace(identity) {
  const namespace = {}
  for (const [key, value] of Object.entries(identity)) {
    if (FIXED.has(key)) {
      Object.defineProperty(namespace, key, { value, enumerable: true, writable: false, configurable: false })
    } else {
      namespace[key] = value
    }
  }
  const installed = []
  return {
    namespace,
    // Installs every module in the order given: listeners register and tools are listed in
    // that order, so a module that wraps another's behaviour comes after it.
    installAll(modules) {
      for (const module of modules) {
        module.install(namespace)
        installed.push(module)
      }
      return namespace
    },
    installedModules: () => installed.slice(),
  }
}
