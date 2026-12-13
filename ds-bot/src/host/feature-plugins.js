// Anbot's own features as plugins in the one Bot plugin runtime (t232).
// Each feature is a native plugin with an id, a Chinese name and a one-line description. It shows
// on the 插件 page as its own entry and can be switched off there; code that belongs to the
// feature asks `rt.featureEnabled(id)` (host) or `roster.plugins.features[id]` (client).
// Features that own tools list them in `toolPrefixes`, so the runtime's per-Bot off switch hides them.
// The list is generated from src/features/*/module.json: a module states its feature there and
// nothing here has to be edited to add one.
import { FEATURES } from './feature-registry.js'

export { FEATURES }

export function install(rt, features = FEATURES) {
  for (const feature of features) {
    rt.plugins?.registerNative?.({
      id: feature.id,
      name: feature.name,
      description: feature.description,
      category: feature.category,
      author: 'Anbot',
      supportsPerBot: feature.perBot === true,
      defaultEnabled: feature.defaultEnabled !== false,
      toolPrefixes: feature.toolPrefixes ?? [],
      locales: { zh: { name: feature.zh, description: feature.zhDescription } },
      mount: () => ({ dispose: () => {} }),
    })
  }
  rt.featureEnabled = id => rt.plugins?.featureEnabled?.(id) !== false
  rt.featureEnabledFor = (botId, id) => rt.plugins?.featureEnabledFor?.(botId, id) === true
}
