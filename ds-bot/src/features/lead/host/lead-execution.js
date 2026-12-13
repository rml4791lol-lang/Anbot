// Anbot and every 负责人 are Main Bots. A Main Bot works directly (#278, on by default
// since D-238): it keeps the tools that do the work and does the small work itself,
// while specialist work still goes to the Bot for that domain. Anbot is the person's
// only entry and hands a job to the 负责人 for that domain. A 负责人 takes it from
// Anbot, dispatches a professional Bot, and reports back to Anbot. The user may speak
// to a 负责人; that is the exception, and it is not enforced by hiding their chat.
// D-039 already keeps a professional Bot off the user's chat in the host. Switched
// off, this is the other half, held the same way: the tool list and the guard, not a
// prompt. A professional Bot always keeps the tools that do the work.
import { tierOf } from '../../../shared/left-column.js'
import { ENGINE_TOOLS, TEAM_TOOLS } from '../../../host/constants.js'

const LEAD_EXECUTES_FEATURE = 'anbot:lead-executes'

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

export const ANBOT_EXECUTION_REFUSAL = 'Anbot does not do the work. Hand it to the 负责人 for that domain. They delegate_work it to a professional Bot and report the result back to you. Tell the user only that result.'
export const LEAD_EXECUTION_REFUSAL = 'A 负责人 does not do the work. delegate_work it to a professional Bot, accept the result, and report it to Anbot. Do not tell the user.'

export const leadMayCall = name => typeof name === 'string' && COORDINATION_TOOLS.has(name)

// The per-Bot switch that lets a Main Bot do the work itself. On by default (D-238);
// switched off for a Bot, every function below keeps it to coordination.
export const leadExecutes = (rt, botId) => rt?.isMain?.(botId) === true
  && rt?.featureEnabledFor?.(botId, LEAD_EXECUTES_FEATURE) === true

export const leadToolAllowed = (rt, botId, name) => leadExecutes(rt, botId) || leadMayCall(name)

// The Bot a Session speaks for, including a background task the chat index missed.
export function botOfSession(rt, sessionId) {
  return rt.selfOf?.(sessionId) ?? rt.taskOwners?.get(sessionId)?.botId
}

export function leadExecutionRefusal(rt, sessionId, name) {
  const botId = botOfSession(rt, sessionId)
  if (rt.isMain?.(botId) !== true) return undefined
  if (leadToolAllowed(rt, botId, name)) return undefined
  return tierOf(rt.state, botId) === 'anbot' ? ANBOT_EXECUTION_REFUSAL : LEAD_EXECUTION_REFUSAL
}

export function install(rt) {
  const { ctx } = rt
  ctx.on('llm/stream', function hideLeadExecution(options, next) {
    const botId = botOfSession(rt, options?.sessionId)
    if (rt.isMain?.(botId) !== true || !Array.isArray(options.tools)) return next()
    if (!options.tools.some(tool => !leadToolAllowed(rt, botId, tool?.name))) return next()
    return ctx.llm.stream({
      ...options,
      tools: options.tools.filter(tool => leadToolAllowed(rt, botId, tool?.name)),
    })
  })
}
