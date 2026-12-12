// Anbot: a team of long-lived Bots on top of ordinary dsh root Sessions.
// Every Bot is one root Session; the roster, rooms, and the bot-to-bot exchange log live
// in one JSON file under DSH_HOME so they survive restarts without new Session event types.
import { join } from 'node:path'
import * as diagnostics from './src/features/feedback/host/diagnostics.js'
import * as store from './src/host/store.js'
import * as storageCore from './src/host/storage/index.js'
import * as storagePage from './src/features/storage/host/storage-page.js'
import * as skillLedger from './src/features/skills/host/skill-ledger.js'
import * as trustedFolders from './src/features/files/host/trusted-folders.js'
import * as professionalBot from './src/features/ownership/host/professional-bot.js'
import * as models from './src/features/models/host/models.js'
import * as modelRetry from './src/features/models/host/model-retry.js'
import * as providers from './src/features/models/host/providers.js'
import * as account from './src/features/account/host/account.js'
import * as chatgpt from './src/features/models/host/chatgpt.js'
import * as permissions from './src/features/approvals/host/permissions.js'
import * as turns from './src/host/turns.js'
import * as selfRepair from './src/features/self-repair/host/self-repair.js'
import * as steer from './src/features/composer/host/steer.js'
import * as handoffs from './src/features/dispatch/host/handoffs.js'
import * as workOrders from './src/host/work-orders.js'
import * as requests from './src/features/dispatch/host/requests.js'
import * as delivery from './src/features/dispatch/host/delivery.js'
import * as inbox from './src/features/dispatch/host/inbox.js'
import * as library from './src/features/team/host/library.js'
import * as botIdentity from './src/features/team/host/bot-identity.js'
import * as roster from './src/features/team/host/roster.js'
import * as botPresets from './src/features/bot-spec/host/bot-presets.js'
import * as botWorkflow from './src/features/workflow/host/bot-workflow.js'
import * as workflowEngineRegistry from './src/features/workflow/host/workflow-engine-registry.js'
import * as workflowRuns from './src/features/workflow/host/workflow-runs.js'
import * as workflowBudget from './src/features/workflow/host/workflow-budget.js'
import * as workflowJournal from './src/features/workflow/host/workflow-journal.js'
import * as workflowEscalate from './src/features/workflow/host/workflow-escalate.js'
import * as growthEvidence from './src/features/growth/host/growth-evidence.js'
import * as growthGrade from './src/features/growth/host/growth-grade.js'
import * as growthDex from './src/features/growth/host/growth-dex.js'
import * as folders from './src/features/files/host/folders.js'
import * as privacy from './src/features/bot-spec/host/privacy.js'
import * as agents from './src/features/local-agents/host/agents.js'
import * as prompt from './src/host/prompt.js'
import * as timeContext from './src/host/time-context.js'
import * as proposals from './src/features/proposals/host/proposals.js'
import * as tools from './src/host/tools.js'
import * as chatIndex from './src/features/search/host/chat-index.js'
import * as groups from './src/features/team/host/groups.js'
import * as ledger from './src/features/exchange/host/ledger.js'
import * as goals from './src/features/goals/host/goals.js'
import * as routes from './src/features/star-map/host/routes.js'
import * as leadSkills from './src/features/skills/host/lead-skills.js'
import * as leadAcceptance from './src/features/lead/host/lead-acceptance.js'
import * as leadGoal from './src/features/lead/host/lead-goal.js'
import * as agentCommands from './src/features/local-agents/host/agent-commands.js'
import * as tasks from './src/features/tasks/host/tasks.js'
import * as approvals from './src/features/approvals/host/approvals.js'
import * as shellApproval from './src/features/approvals/host/shell-approval.js'
import * as extraFolders from './src/features/files/host/extra-folders.js'
import * as resume from './src/features/context/host/resume.js'
import * as memory from './src/features/memory/host/memory.js'
import * as dataSource from './src/host/data-source.js'
import * as knowledge from './src/features/workbench/host/knowledge.js'
import * as memoryLibrary from './src/features/memory/host/memory-library.js'
import * as projectRecords from './src/features/tasks/host/project-records.js'
import * as siteDirectory from './src/features/workbench/host/site-directory.js'
import * as modules from './src/features/workbench/host/modules.js'
import * as overviewInsights from './src/features/workbench/host/overview-insights.js'
import * as parts from './src/features/checkpoints/host/parts.js'
import * as botTasks from './src/features/tasks/host/bot-tasks.js'
import * as changes from './src/features/checkpoints/host/changes.js'
import * as images from './src/features/models/host/images.js'
import * as avatarLibrary from './src/features/avatars/host/avatar-library.js'
import * as browser from './src/features/browser/host/browser.js'
import * as browserPlugins from './src/features/browser/host/browser-plugins.js'
import * as featurePlugins from './src/host/feature-plugins.js'
import * as insights from './src/features/insights/host.js'
import * as computer from './src/features/computer/host/computer/index.js'
import * as secrets from './src/features/secrets/host/secrets.js'
import * as connectors from './src/features/connectors/host/connectors/index.js'
import * as projectIntegrations from './src/features/connectors/host/project-integrations.js'
import * as capabilities from './src/features/skills/host/capabilities.js'
import * as plugins from './src/host/plugins/index.js'
import * as learning from './src/features/memory-tidy/host/learning.js'
import * as schedules from './src/features/schedules/host/schedules.js'
import * as plan from './src/features/plan/host/plan.js'
import * as intent from './src/features/composer/host/intent.js'
import * as advisor from './src/features/advisor/host/advisor.js'
import * as usage from './src/features/usage/host/usage.js'
import * as update from './src/features/updates/host/update.js'
import * as telemetry from './src/features/telemetry/host/telemetry.js'
import * as dshUpdate from './src/features/updates/host/dsh-update.js'
import * as thinking from './src/features/reply-view/host/thinking.js'
import * as phone from './src/features/channels/host/phone.js'
import * as channel from './src/host/channel.js'
import * as remote from './src/features/channels/host/remote.js'
import * as mobile from './src/features/channels/host/mobile.js'
import * as feed from './src/host/feed.js'
import * as im from './src/features/channels/host/im/index.js'
import * as externalApi from './src/features/api/host/api/index.js'
import * as officeSkills from './src/features/skills/host/office-skills.js'
import * as goalSkills from './src/features/skills/host/goal-skills.js'
import * as maintenanceSkills from './src/features/skills/host/maintenance-skills.js'
import * as issueReport from './src/features/feedback/host/issue-report.js'
import * as manualSkills from './src/features/skills/host/manual-skills.js'
import * as overviewSkills from './src/features/skills/host/overview-skills.js'
import * as localAgents from './src/features/local-agents/host/local-agents/index.js'
import * as webSearchGuard from './src/features/browser/host/web-search-guard.js'
import * as deepseekServices from './src/features/deepseek-services/host/deepseek-services.js'
import * as homeGuard from './src/host/home-guard.js'
import { createRuntimeNamespace } from './src/host/runtime.js'

export { COLORS } from './src/host/constants.js'
export { defineBotPlugin, defineBrowserProvider } from './src/host/plugins/sdk.js'

export { name, inject } from './src/host/entry.js'

// Each module's install(rt) registers its listeners, tools, and effects, and puts on `rt`
// the functions other modules call; they call them through `rt` at run time, never during
// install. Listeners run and tools are listed in registration order, so this order holds:
// usage meters model requests after every listener that rewrites them. privacy checks a
// call before the hooks of tools do, so a closed call never reaches a card they show.
// extraFolders answers an approval ahead of approvals, which would show it to the user.
// skillLedger hears a turn's end before turns hands the answer back, so the turn is in
// the ledger file by the time its work is judged in that same event.
// workflowRuns needs nothing but the state and the log, and sits before feed and im so
// their session/event listeners keep their place at the end of that event. The modules
// after it read its runs: the budget, the journal, the questions and holes. They follow it
// for the same reason. The questions module wraps the journal's run extras, so it comes
// after it.
// advisor watches approvals and so is installed after approvals: a listener subscribed
// before that module exists is never called.
// homeGuard listens to the system prompt without prepending, so it is the last of the
// waterfall and has the last word on the folder a Session works in: a Session that still
// points into the data this was copied from is moved or refused before the model is asked
// for anything, and DSH reads the folder again after it returns.
const MODULES = [diagnostics, store, storageCore, skillLedger, trustedFolders, professionalBot, botPresets, workflowEngineRegistry, ledger, models, modelRetry, providers, account, permissions, insights, turns, selfRepair, steer, handoffs, requests, delivery, inbox, library, botIdentity, roster, folders, privacy, agents, prompt, timeContext, proposals, tools, issueReport, deepseekServices, chatIndex, groups, goals, routes, leadSkills, leadAcceptance, leadGoal, agentCommands, tasks, approvals, extraFolders, resume, memory, dataSource, knowledge, memoryLibrary, projectRecords, siteDirectory, modules, overviewInsights, intent, advisor, homeGuard, parts, botTasks, changes, images, avatarLibrary, secrets, connectors, projectIntegrations, capabilities, plugins, learning, schedules, plan, shellApproval, browser, browserPlugins, featurePlugins, computer, usage, storagePage, update, telemetry, dshUpdate, thinking, workflowRuns, workflowBudget, workflowJournal, workflowEscalate, growthEvidence, growthGrade, growthDex, mobile, feed, phone, im, externalApi, botWorkflow, workOrders, channel, remote, officeSkills, goalSkills, maintenanceSkills, manualSkills, overviewSkills, localAgents, webSearchGuard]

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
    defaults: {
      mainName: config.mainName ?? 'Chief',
      mainRole: config.mainRole ?? 'Chief of Staff',
    },
  })
  const rt = runtime.namespace
  // False while MODULES are still installing so per-agent `tools/execute` hooks
  // (steer.js) defer until host-level privacy/secrets wrappers have registered.
  rt.installed = false
  runtime.installAll([...MODULES, chatgpt])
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
