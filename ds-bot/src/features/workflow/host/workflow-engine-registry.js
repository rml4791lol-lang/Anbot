// The team's read-only record of the Workflow engine that started. The engine plugin
// (ds-bot/workflow-engine) registers its name, version and the capability switches it
// actually runs with through the `dsBotWorkflowEngine` service; this module keeps no
// state on disk and lets the client read the registration through `workflow-engine`.
export const WORKFLOW_ENGINE_SWITCHES = Object.freeze(['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget'])
// How the host acts on a run that is going (#69): answer a subagent's question, fill a hole.
const CONTROL_METHODS = ['answer', 'fillHole', 'live']

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

// The engine sends the seven switches; anything else is dropped and a missing one is off.
export function normalizeEngineRegistration(value) {
  if (!record(value)) return undefined
  const name = text(value.name)
  const version = text(value.version)
  if (name === undefined || version === undefined) return undefined
  const capabilities = {}
  for (const key of WORKFLOW_ENGINE_SWITCHES) capabilities[key] = value.capabilities?.[key] === true
  const control = {}
  for (const key of CONTROL_METHODS) {
    if (typeof value.control?.[key] === 'function') control[key] = value.control[key]
  }
  return { name, version, capabilities, ...Object.keys(control).length === 0 ? {} : { control } }
}

export function install(rt) {
  const { ctx } = rt
  const registrations = new Map()
  // Told whenever the engine that started changes: a module that offers a tool only while
  // its capability is on adds and removes it then (workflow-journal.js).
  const watchers = new Set()
  const changed = () => { for (const watch of watchers) watch() }
  let nextToken = 0

  // Every mount runs the same row; the newest live registration answers for the team.
  const newest = () => [...registrations.values()].at(-1)
  const view = () => {
    // The control is for the host alone; the view is what the interface reads.
    const { control, ...engine } = newest() ?? {}
    return { engine: newest() === undefined ? null : engine, instances: registrations.size }
  }

  const service = {
    register(value) {
      const entry = normalizeEngineRegistration(value)
      if (entry === undefined) return () => {}
      const token = ++nextToken
      registrations.set(token, entry)
      changed()
      return () => {
        if (registrations.delete(token)) changed()
      }
    },
    view,
  }
  if (typeof ctx.provide === 'function') ctx.provide('dsBotWorkflowEngine', service)

  rt.workflowEngineView = view
  rt.workflowEngineControl = () => newest()?.control
  rt.workflowEngineWatch = (watch) => {
    watchers.add(watch)
    return () => watchers.delete(watch)
  }
}
