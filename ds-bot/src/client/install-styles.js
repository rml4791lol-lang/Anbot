// One <style> element tagged with the plugin id. The shell installs its own sheets with
// it and frame-watch.js writes the conversation column rule through it.
//
// DSH takes a module's sheets down by the id the module registered under, and the client
// bundle registers under the package name (scripts/build-client.mjs reads it). The tag is
// that name, read from the same file, so no second name can drift from it.
import manifest from '../../package.json' with { type: 'json' }

export const PLUGIN_ID = manifest.name

export function installStyles(text, tag) {
  const style = document.createElement('style')
  style.dataset.dshBot = tag
  style.dataset.plugin = PLUGIN_ID
  style.textContent = text
  document.head.appendChild(style)
  return style
}
