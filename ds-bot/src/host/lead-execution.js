// Anbot and every other Main Bot coordinate. They talk with the user, split the
// work, hand it to a professional Bot, and accept the result. They do not execute
// it. D-039 already keeps a professional Bot off the user's chat in the host;
// this is the other half of that split, held the same way: the tool list and the
// guard, not a prompt. A name that is not coordination is refused. A professional
// Bot keeps the tools that do the work.
import { ENGINE_TOOLS, TEAM_TOOLS } from './constants.js'

// Team tools that do the work on the caller's own Session. The rest of TEAM_TOOLS
// is how a Main Bot talks, plans, dispatches and accepts.
const LEAD_EXECUTION_TOOLS = new Set([
  'read_browser', 'read_document',
  'task_start', 'task_send',
  'workflow_run',
  ...ENGINE_TOOLS,
])

// Host tools that are not the work: loading a skill, the user's memory, a
// schedule, handing the computer back, and approving a bridged call. Shell,
// files, search, browser, computer use and a Main Bot's own background task are
// absent on purpose.
const LEAD_HOST_TOOLS = new Set([
  'skill',
  'remember', 'forget', 'recall',
  'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_delete',
  'browser_handoff', 'computer_handoff', 'present_file',
  'approve_agent_action',
  'message_bot',
])

const COORDINATION_TOOLS = new Set([
  ...TEAM_TOOLS.filter(name => !LEAD_EXECUTION_TOOLS.has(name)),
  ...LEAD_HOST_TOOLS,
])

export const LEAD_EXECUTION_REFUSAL = 'A Main Bot does not do the work. Split it and delegate_work to a professional Bot, then accept the result before you tell the user. Anbot coordinates the team and does not execute either.'

export const leadMayCall = name => typeof name === 'string' && COORDINATION_TOOLS.has(name)

// The Bot a Session speaks for, including a background task the chat index missed.
export function botOfSession(rt, sessionId) {
  return rt.selfOf?.(sessionId) ?? rt.taskOwners?.get(sessionId)?.botId
}

export function leadExecutionRefusal(rt, sessionId, name) {
  if (rt.isMain?.(botOfSession(rt, sessionId)) !== true) return undefined
  if (leadMayCall(name)) return undefined
  return LEAD_EXECUTION_REFUSAL
}

export function install(rt) {
  const { ctx } = rt
  ctx.on('llm/stream', function hideLeadExecution(options, next) {
    if (rt.isMain?.(botOfSession(rt, options?.sessionId)) !== true || !Array.isArray(options.tools)) return next()
    if (!options.tools.some(tool => !leadMayCall(tool?.name))) return next()
    return ctx.llm.stream({
      ...options,
      tools: options.tools.filter(tool => leadMayCall(tool?.name)),
    })
  })
}
