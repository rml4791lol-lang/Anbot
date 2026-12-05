// The team's read-only record of the Workflow engine that started. The engine plugin
// (ds-bot/workflow-engine) registers its name, version and the capability switches it
// actually runs with through the `dsBotWorkflowEngine` service; this module keeps no
// state on disk and lets the client read the registration through `workflow-engine`.
export const WORKFLOW_ENGINE_SWITCHES = Object.freeze(['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget'])

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

// The engine sends the seven switches; anything else is dropped and a missing one is off.
export function normalizeEngineRegistration(value) {
  if (!record(value)) return undefined
  const name = text(value.name)
  const version = text(value.version)
  if (name === undefined || version === undefined) return undefined
  const capabilities = {}
  for (const name of WORKFLOW_ENGINE_SWITCHES) capabilities[name] = value.capabilities?.[name] === true
  return { name, version, capabilities }
}

export function install(rt) {
  const { ctx } = rt
  const registrations = new Map()
  let nextToken = 0

  const view = () => {
    // Every mount runs the same row; the newest live registration answers for the team.
    const engine = [...registrations.values()].at(-1) ?? null
    return { engine, instances: registrations.size }
  }

  const service = {
    register(value) {
      const entry = normalizeEngineRegistration(value)
      if (entry === undefined) return () => {}
      const token = ++nextToken
      registrations.set(token, entry)
      return () => { registrations.delete(token) }
    },
    view,
  }
  if (typeof ctx.provide === 'function') ctx.provide('dsBotWorkflowEngine', service)

  rt.workflowEngineView = view
}
