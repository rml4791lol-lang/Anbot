// The desktop app's own way out: the window can end the app, and it can start it again.
// Only the desktop app offers these; DSH Web and DSH Desktop have no quit of their own, so
// there the actions are not there at all.
export function appLifecycleActions(bridge) {
  const actions = {}
  if (typeof bridge?.quit === 'function') {
    actions.quitApp = async () => { await Promise.resolve(bridge.quit()).catch(() => {}) }
  }
  if (typeof bridge?.restart === 'function') {
    actions.restartApp = async () => { await Promise.resolve(bridge.restart()).catch(() => {}) }
  }
  return actions
}
