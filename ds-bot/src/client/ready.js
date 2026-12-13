// The desktop app keeps its main window hidden until the page says the team interface has
// drawn its first state, and shows its failure page when that never comes. Whichever surface
// is the one mounted — Anbot's column, the Agent-mode return button, the native sidebar —
// reports through here, so the page reports once and the switch can change surfaces without
// a second report.
import { startEntrance } from '../features/onboarding/client.entrance.js'
import { quietly } from '../features/feedback/client.diagnostics.js'

let readyReported = false

// `markOf` is asked on the start window's go, after the page has drawn, for the Main Bot's
// avatar the handed-over figure should land on.
export function reportReady(markOf) {
  if (readyReported) return
  readyReported = true
  void Promise.resolve().then(() => {
    const app = globalThis.anbotApp
    if (typeof app?.ready !== 'function') return undefined
    startEntrance(app, typeof markOf === 'function' ? markOf : () => null)
    return app.ready()
  }).catch(quietly('app ready'))
}
