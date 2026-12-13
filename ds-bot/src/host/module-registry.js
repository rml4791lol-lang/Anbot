// Generated from src/features/*/module.json by `node scripts/generate-module-registry.mjs`.
// Do not edit by hand: run that command after adding, removing or moving a host module.
//
// MODULES is what index.js installs, in order. A manifest's `needs` decides where its
// modules go; otherwise the order is the one the hand-written list in index.js had.
// Listeners run and tools are listed in registration order, so this order is a contract.

import * as diagnostics from '../features/feedback/host/diagnostics.js'
import * as store from './store.js'
import * as storageCore from './storage/index.js'
import * as storagePage from '../features/storage/host/storage-page.js'
import * as skillLedger from '../features/skills/host/skill-ledger.js'
import * as trustedFolders from '../features/files/host/trusted-folders.js'
import * as professionalBot from '../features/ownership/host/professional-bot.js'
import * as models from '../features/models/host/models.js'
import * as modelRetry from '../features/models/host/model-retry.js'
import * as providers from '../features/models/host/providers.js'
import * as account from '../features/account/host/account.js'
import * as chatgpt from '../features/models/host/chatgpt.js'
import * as permissions from '../features/approvals/host/permissions.js'
import * as turns from './turns.js'
import * as selfRepair from '../features/self-repair/host/self-repair.js'
import * as steer from '../features/composer/host/steer.js'
import * as handoffs from '../features/dispatch/host/handoffs.js'
import * as workOrders from './work-orders.js'
import * as requests from '../features/dispatch/host/requests.js'
import * as delivery from '../features/dispatch/host/delivery.js'
import * as inbox from '../features/dispatch/host/inbox.js'
import * as library from '../features/team/host/library.js'
import * as botIdentity from '../features/team/host/bot-identity.js'
import * as roster from '../features/team/host/roster.js'
import * as botPresets from '../features/bot-spec/host/bot-presets.js'
import * as botWorkflow from '../features/workflow/host/bot-workflow.js'
import * as workflowEngineRegistry from '../features/workflow/host/workflow-engine-registry.js'
import * as workflowRuns from '../features/workflow/host/workflow-runs.js'
import * as workflowBudget from '../features/workflow/host/workflow-budget.js'
import * as workflowJournal from '../features/workflow/host/workflow-journal.js'
import * as workflowEscalate from '../features/workflow/host/workflow-escalate.js'
import * as growthEvidence from '../features/growth/host/growth-evidence.js'
import * as growthGrade from '../features/growth/host/growth-grade.js'
import * as growthDex from '../features/growth/host/growth-dex.js'
import * as folders from '../features/files/host/folders.js'
import * as privacy from '../features/bot-spec/host/privacy.js'
import * as agents from '../features/local-agents/host/agents.js'
import * as prompt from './prompt.js'
import * as timeContext from './time-context.js'
import * as proposals from '../features/proposals/host/proposals.js'
import * as tools from './tools.js'
import * as chatIndex from '../features/search/host/chat-index.js'
import * as groups from '../features/team/host/groups.js'
import * as ledger from '../features/exchange/host/ledger.js'
import * as goals from '../features/goals/host/goals.js'
import * as routes from '../features/star-map/host/routes.js'
import * as leadSkills from '../features/skills/host/lead-skills.js'
import * as leadAcceptance from '../features/lead/host/lead-acceptance.js'
import * as leadGoal from '../features/lead/host/lead-goal.js'
import * as agentCommands from '../features/local-agents/host/agent-commands.js'
import * as tasks from '../features/tasks/host/tasks.js'
import * as approvals from '../features/approvals/host/approvals.js'
import * as shellApproval from '../features/approvals/host/shell-approval.js'
import * as extraFolders from '../features/files/host/extra-folders.js'
import * as resume from '../features/context/host/resume.js'
import * as memory from '../features/memory/host/memory.js'
import * as dataSource from './data-source.js'
import * as knowledge from '../features/workbench/host/knowledge.js'
import * as memoryLibrary from '../features/memory/host/memory-library.js'
import * as projectRecords from '../features/tasks/host/project-records.js'
import * as siteDirectory from '../features/workbench/host/site-directory.js'
import * as modules from '../features/workbench/host/modules.js'
import * as overviewInsights from '../features/workbench/host/overview-insights.js'
import * as parts from '../features/checkpoints/host/parts.js'
import * as botTasks from '../features/tasks/host/bot-tasks.js'
import * as changes from '../features/checkpoints/host/changes.js'
import * as images from '../features/models/host/images.js'
import * as avatarLibrary from '../features/avatars/host/avatar-library.js'
import * as browser from '../features/browser/host/browser.js'
import * as browserPlugins from '../features/browser/host/browser-plugins.js'
import * as featurePlugins from './feature-plugins.js'
import * as insights from '../features/insights/host.js'
import * as computer from '../features/computer/host/computer/index.js'
import * as secrets from '../features/secrets/host/secrets.js'
import * as connectors from '../features/connectors/host/connectors/index.js'
import * as projectIntegrations from '../features/connectors/host/project-integrations.js'
import * as capabilities from '../features/skills/host/capabilities.js'
import * as plugins from './plugins/index.js'
import * as learning from '../features/memory-tidy/host/learning.js'
import * as schedules from '../features/schedules/host/schedules.js'
import * as plan from '../features/plan/host/plan.js'
import * as intent from '../features/composer/host/intent.js'
import * as advisor from '../features/advisor/host/advisor.js'
import * as usage from '../features/usage/host/usage.js'
import * as update from '../features/updates/host/update.js'
import * as telemetry from '../features/telemetry/host/telemetry.js'
import * as dshUpdate from '../features/updates/host/dsh-update.js'
import * as thinking from '../features/reply-view/host/thinking.js'
import * as phone from '../features/channels/host/phone.js'
import * as channel from './channel.js'
import * as remote from '../features/channels/host/remote.js'
import * as mobile from '../features/channels/host/mobile.js'
import * as feed from './feed.js'
import * as im from '../features/channels/host/im/index.js'
import * as externalApi from '../features/api/host/api/index.js'
import * as officeSkills from '../features/skills/host/office-skills.js'
import * as goalSkills from '../features/skills/host/goal-skills.js'
import * as maintenanceSkills from '../features/skills/host/maintenance-skills.js'
import * as issueReport from '../features/feedback/host/issue-report.js'
import * as manualSkills from '../features/skills/host/manual-skills.js'
import * as overviewSkills from '../features/skills/host/overview-skills.js'
import * as localAgents from '../features/local-agents/host/local-agents/index.js'
import * as webSearchGuard from '../features/browser/host/web-search-guard.js'
import * as deepseekServices from '../features/deepseek-services/host/deepseek-services.js'
import * as homeGuard from './home-guard.js'

// The feature each module belongs to and the file it comes from, in install order.
export const MODULE_ENTRIES = [
  ["feedback","diagnostics","../features/feedback/host/diagnostics.js"],
  ["core","store","./store.js"],
  ["core","storageCore","./storage/index.js"],
  ["skills","skillLedger","../features/skills/host/skill-ledger.js"],
  ["files","trustedFolders","../features/files/host/trusted-folders.js"],
  ["ownership","professionalBot","../features/ownership/host/professional-bot.js"],
  ["bot-spec","botPresets","../features/bot-spec/host/bot-presets.js"],
  ["workflow","workflowEngineRegistry","../features/workflow/host/workflow-engine-registry.js"],
  ["exchange","ledger","../features/exchange/host/ledger.js"],
  ["models","models","../features/models/host/models.js"],
  ["models","modelRetry","../features/models/host/model-retry.js"],
  ["models","providers","../features/models/host/providers.js"],
  ["account","account","../features/account/host/account.js"],
  ["approvals","permissions","../features/approvals/host/permissions.js"],
  ["insights","insights","../features/insights/host.js"],
  ["core","turns","./turns.js"],
  ["self-repair","selfRepair","../features/self-repair/host/self-repair.js"],
  ["composer","steer","../features/composer/host/steer.js"],
  ["dispatch","handoffs","../features/dispatch/host/handoffs.js"],
  ["dispatch","requests","../features/dispatch/host/requests.js"],
  ["dispatch","delivery","../features/dispatch/host/delivery.js"],
  ["dispatch","inbox","../features/dispatch/host/inbox.js"],
  ["team","library","../features/team/host/library.js"],
  ["team","botIdentity","../features/team/host/bot-identity.js"],
  ["team","roster","../features/team/host/roster.js"],
  ["files","folders","../features/files/host/folders.js"],
  ["bot-spec","privacy","../features/bot-spec/host/privacy.js"],
  ["local-agents","agents","../features/local-agents/host/agents.js"],
  ["core","prompt","./prompt.js"],
  ["core","timeContext","./time-context.js"],
  ["proposals","proposals","../features/proposals/host/proposals.js"],
  ["core","tools","./tools.js"],
  ["feedback","issueReport","../features/feedback/host/issue-report.js"],
  ["deepseek-services","deepseekServices","../features/deepseek-services/host/deepseek-services.js"],
  ["search","chatIndex","../features/search/host/chat-index.js"],
  ["team","groups","../features/team/host/groups.js"],
  ["goals","goals","../features/goals/host/goals.js"],
  ["star-map","routes","../features/star-map/host/routes.js"],
  ["skills","leadSkills","../features/skills/host/lead-skills.js"],
  ["lead","leadAcceptance","../features/lead/host/lead-acceptance.js"],
  ["lead","leadGoal","../features/lead/host/lead-goal.js"],
  ["local-agents","agentCommands","../features/local-agents/host/agent-commands.js"],
  ["tasks","tasks","../features/tasks/host/tasks.js"],
  ["approvals","approvals","../features/approvals/host/approvals.js"],
  ["files","extraFolders","../features/files/host/extra-folders.js"],
  ["context","resume","../features/context/host/resume.js"],
  ["memory","memory","../features/memory/host/memory.js"],
  ["core","dataSource","./data-source.js"],
  ["workbench","knowledge","../features/workbench/host/knowledge.js"],
  ["memory","memoryLibrary","../features/memory/host/memory-library.js"],
  ["tasks","projectRecords","../features/tasks/host/project-records.js"],
  ["workbench","siteDirectory","../features/workbench/host/site-directory.js"],
  ["workbench","modules","../features/workbench/host/modules.js"],
  ["workbench","overviewInsights","../features/workbench/host/overview-insights.js"],
  ["composer","intent","../features/composer/host/intent.js"],
  ["advisor","advisor","../features/advisor/host/advisor.js"],
  ["core","homeGuard","./home-guard.js"],
  ["checkpoints","parts","../features/checkpoints/host/parts.js"],
  ["tasks","botTasks","../features/tasks/host/bot-tasks.js"],
  ["checkpoints","changes","../features/checkpoints/host/changes.js"],
  ["models","images","../features/models/host/images.js"],
  ["avatars","avatarLibrary","../features/avatars/host/avatar-library.js"],
  ["secrets","secrets","../features/secrets/host/secrets.js"],
  ["connectors","connectors","../features/connectors/host/connectors/index.js"],
  ["connectors","projectIntegrations","../features/connectors/host/project-integrations.js"],
  ["skills","capabilities","../features/skills/host/capabilities.js"],
  ["core","plugins","./plugins/index.js"],
  ["memory-tidy","learning","../features/memory-tidy/host/learning.js"],
  ["schedules","schedules","../features/schedules/host/schedules.js"],
  ["plan","plan","../features/plan/host/plan.js"],
  ["approvals","shellApproval","../features/approvals/host/shell-approval.js"],
  ["browser","browser","../features/browser/host/browser.js"],
  ["browser","browserPlugins","../features/browser/host/browser-plugins.js"],
  ["core","featurePlugins","./feature-plugins.js"],
  ["computer","computer","../features/computer/host/computer/index.js"],
  ["usage","usage","../features/usage/host/usage.js"],
  ["storage","storagePage","../features/storage/host/storage-page.js"],
  ["updates","update","../features/updates/host/update.js"],
  ["telemetry","telemetry","../features/telemetry/host/telemetry.js"],
  ["updates","dshUpdate","../features/updates/host/dsh-update.js"],
  ["reply-view","thinking","../features/reply-view/host/thinking.js"],
  ["workflow","workflowRuns","../features/workflow/host/workflow-runs.js"],
  ["workflow","workflowBudget","../features/workflow/host/workflow-budget.js"],
  ["workflow","workflowJournal","../features/workflow/host/workflow-journal.js"],
  ["workflow","workflowEscalate","../features/workflow/host/workflow-escalate.js"],
  ["growth","growthEvidence","../features/growth/host/growth-evidence.js"],
  ["growth","growthGrade","../features/growth/host/growth-grade.js"],
  ["growth","growthDex","../features/growth/host/growth-dex.js"],
  ["channels","mobile","../features/channels/host/mobile.js"],
  ["core","feed","./feed.js"],
  ["channels","phone","../features/channels/host/phone.js"],
  ["channels","im","../features/channels/host/im/index.js"],
  ["api","externalApi","../features/api/host/api/index.js"],
  ["workflow","botWorkflow","../features/workflow/host/bot-workflow.js"],
  ["core","workOrders","./work-orders.js"],
  ["core","channel","./channel.js"],
  ["channels","remote","../features/channels/host/remote.js"],
  ["skills","officeSkills","../features/skills/host/office-skills.js"],
  ["skills","goalSkills","../features/skills/host/goal-skills.js"],
  ["skills","maintenanceSkills","../features/skills/host/maintenance-skills.js"],
  ["skills","manualSkills","../features/skills/host/manual-skills.js"],
  ["skills","overviewSkills","../features/skills/host/overview-skills.js"],
  ["local-agents","localAgents","../features/local-agents/host/local-agents/index.js"],
  ["browser","webSearchGuard","../features/browser/host/web-search-guard.js"],
  ["models","chatgpt","../features/models/host/chatgpt.js"]
]

// What index.js installs, in order.
export const MODULES = [
  diagnostics,
  store,
  storageCore,
  skillLedger,
  trustedFolders,
  professionalBot,
  botPresets,
  workflowEngineRegistry,
  ledger,
  models,
  modelRetry,
  providers,
  account,
  permissions,
  insights,
  turns,
  selfRepair,
  steer,
  handoffs,
  requests,
  delivery,
  inbox,
  library,
  botIdentity,
  roster,
  folders,
  privacy,
  agents,
  prompt,
  timeContext,
  proposals,
  tools,
  issueReport,
  deepseekServices,
  chatIndex,
  groups,
  goals,
  routes,
  leadSkills,
  leadAcceptance,
  leadGoal,
  agentCommands,
  tasks,
  approvals,
  extraFolders,
  resume,
  memory,
  dataSource,
  knowledge,
  memoryLibrary,
  projectRecords,
  siteDirectory,
  modules,
  overviewInsights,
  intent,
  advisor,
  homeGuard,
  parts,
  botTasks,
  changes,
  images,
  avatarLibrary,
  secrets,
  connectors,
  projectIntegrations,
  capabilities,
  plugins,
  learning,
  schedules,
  plan,
  shellApproval,
  browser,
  browserPlugins,
  featurePlugins,
  computer,
  usage,
  storagePage,
  update,
  telemetry,
  dshUpdate,
  thinking,
  workflowRuns,
  workflowBudget,
  workflowJournal,
  workflowEscalate,
  growthEvidence,
  growthGrade,
  growthDex,
  mobile,
  feed,
  phone,
  im,
  externalApi,
  botWorkflow,
  workOrders,
  channel,
  remote,
  officeSkills,
  goalSkills,
  maintenanceSkills,
  manualSkills,
  overviewSkills,
  localAgents,
  webSearchGuard,
  chatgpt,
]
