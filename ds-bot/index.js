// Anbot: a team of long-lived Bots on top of ordinary dsh root Sessions.
// Every Bot is one root Session; the roster, rooms, and the bot-to-bot exchange log live
// in one JSON file under DSH_HOME so they survive restarts without new Session event types.
import { join } from 'node:path'
import { MODULES } from './src/host/module-registry.js'
// Already evaluated as part of the registry's imports; this binding only reads its helper.
import * as folders from './src/features/files/host/folders.js'
import { createRuntimeNamespace } from './src/host/runtime.js'

export { COLORS } from './src/host/constants.js'
export { defineBotPlugin, defineBrowserProvider } from './src/host/plugins/sdk.js'

export { name, inject } from './src/host/entry.js'

// MODULES is generated from the feature manifests by scripts/generate-module-registry.mjs.
// Each install(rt) registers its listeners, tools, and effects, and puts on `rt` the functions
// other modules call; they call them through `rt` at run time, never during install. Listeners
// run and tools are listed in registration order, so the order is a contract: the generator's
// header and the manifests' `needs` explain which module has to come before which.

export function apply(ctx, config = {}) {
  createRuntime(ctx, config)
}

export function createRuntime(ctx, config = {}) {
  const dshHome = folders.dshHomeOf(process.env.DSH_HOME)
  const home = config.home ?? join(dshHome, 'bot')
  const runtime = createRuntimeNamespace({
    ctx,
    config,
    dshHome,
    home,
    statePath: join(home, 'state.json'),
    // The Bot-only tools each module defines; tools.js registers them in each
    // Bot Session's own scope, never globally (see shareBotTools).
    teamTools: [],
    // The main Bot is Xiao An (D-227), and the left column shows it first (D-232).
    // The name is only the default: the person can rename it in the Bot's settings.
    defaults: {
      mainName: config.mainName ?? '小安',
      mainRole: config.mainRole ?? '管家',
    },
  })
  const rt = runtime.namespace
  // False while MODULES are still installing so per-agent `tools/execute` hooks
  // (steer.js) defer until host-level privacy/secrets wrappers have registered.
  rt.installed = false
  runtime.installAll(MODULES)
  rt.installed = true
  // A live Agent can be scoped before the last module has added its tools (the memory
  // module starts a load during install): complete the scope now that every tool is in.
  rt.syncScopedTools?.()
  // dsh can load this plugin again in place, its files replaced while it runs: dsh
  // keeps the turns and child agents it had, while this runtime starts with empty
  // maps. Adopt them now, so Stop, the group view and a late child settle still see
  // the work. A fresh start has nothing to adopt.
  void rt.adoptLiveWork?.().catch(error => rt.warn?.('anbot: adopting the work still running failed: %s', error))
  return rt
}
