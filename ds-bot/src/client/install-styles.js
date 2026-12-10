// One <style> element tagged with the plugin id. The shell installs its own sheets with
// it and frame-watch.js writes the conversation column rule through it.
export const PLUGIN_ID = 'ds-bot'

export function installStyles(text, tag) {
  const style = document.createElement('style')
  style.dataset.dshBot = tag
  style.dataset.plugin = PLUGIN_ID
  style.textContent = text
  document.head.appendChild(style)
  return style
}
