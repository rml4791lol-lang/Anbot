// Generate src/host/module-registry.js from the feature manifests.
//
//   node scripts/generate-module-registry.mjs           write the registry
//   node scripts/generate-module-registry.mjs --check   fail if the registry is stale
//
// index.js installs MODULES in order. Listeners run and tools are listed in registration order,
// so that order is a contract. BASE_ORDER is the exact list and order the hand-written MODULES
// array in index.js had; a manifest's `needs` moves modules on top of it.
//
// Why this order, for anyone adding a `needs`: usage meters model requests after every listener
// that rewrites them. privacy checks a call before the hooks of tools do, so a closed call never
// reaches a card they show. extraFolders answers an approval ahead of approvals, which would
// show it to the user. skillLedger hears a turn's end before turns hands the answer back, so the
// turn is in the ledger file by the time its work is judged in that same event. workflowRuns
// needs nothing but the state and the log, and sits before feed and im so their session/event
// listeners keep their place at the end of that event. The modules after it read its runs: the
// budget, the journal, the questions and holes. They follow it for the same reason. The questions
// module wraps the journal's run extras, so it comes after it. advisor watches approvals and so
// is installed after approvals: a listener subscribed before that module exists is never called.
// homeGuard listens to the system prompt without prepending, so it is the last of the waterfall
// and has the last word on the folder a Session works in.
//
// Most manifests name a public host.js, but a feature usually installs the files under its
// host/ tree and host.js is only a re-export facade. That is why the install list cannot be the
// manifests' entry.host values yet. A manifest added later whose entry.host itself exports
// install is appended; one that installs other files has to be added to BASE_ORDER. Host entries
// that are libraries imported by other modules, not install modules, are listed in
// HOST_LIBRARIES so a change to that set is explicit.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = join(HERE, '..')
const SRC = join(PLUGIN, 'src')
const FEATURES = join(SRC, 'features')
const REGISTRY = join(SRC, 'host', 'module-registry.js')
const REGISTRY_NAME = 'src/host/module-registry.js'

// [feature id ('core' for src/host), import binding, file inside the plugin, import order]
// The import order is the one index.js had: ESM evaluates imported modules in source order, so
// the generated imports keep that order even though MODULES lists them in install order.
const BASE_ORDER = [
  ['feedback', 'diagnostics', 'src/features/feedback/host/diagnostics.js', 0],
  ['core', 'store', 'src/host/store.js', 1],
  ['core', 'storageCore', 'src/host/storage/index.js', 2],
  ['skills', 'skillLedger', 'src/features/skills/host/skill-ledger.js', 4],
  ['files', 'trustedFolders', 'src/features/files/host/trusted-folders.js', 5],
  ['ownership', 'professionalBot', 'src/features/ownership/host/professional-bot.js', 6],
  ['bot-spec', 'botPresets', 'src/features/bot-spec/host/bot-presets.js', 24],
  ['workflow', 'workflowEngineRegistry', 'src/features/workflow/host/workflow-engine-registry.js', 26],
  ['exchange', 'ledger', 'src/features/exchange/host/ledger.js', 43],
  ['models', 'models', 'src/features/models/host/models.js', 7],
  ['models', 'modelRetry', 'src/features/models/host/model-retry.js', 8],
  ['models', 'providers', 'src/features/models/host/providers.js', 9],
  ['account', 'account', 'src/features/account/host/account.js', 10],
  ['approvals', 'permissions', 'src/features/approvals/host/permissions.js', 12],
  ['insights', 'insights', 'src/features/insights/host.js', 71],
  ['core', 'turns', 'src/host/turns.js', 13],
  ['self-repair', 'selfRepair', 'src/features/self-repair/host/self-repair.js', 14],
  ['composer', 'steer', 'src/features/composer/host/steer.js', 15],
  ['dispatch', 'handoffs', 'src/features/dispatch/host/handoffs.js', 16],
  ['dispatch', 'requests', 'src/features/dispatch/host/requests.js', 18],
  ['dispatch', 'delivery', 'src/features/dispatch/host/delivery.js', 19],
  ['dispatch', 'inbox', 'src/features/dispatch/host/inbox.js', 20],
  ['team', 'library', 'src/features/team/host/library.js', 21],
  ['team', 'botIdentity', 'src/features/team/host/bot-identity.js', 22],
  ['team', 'roster', 'src/features/team/host/roster.js', 23],
  ['files', 'folders', 'src/features/files/host/folders.js', 34],
  ['bot-spec', 'privacy', 'src/features/bot-spec/host/privacy.js', 35],
  ['local-agents', 'agents', 'src/features/local-agents/host/agents.js', 36],
  ['core', 'prompt', 'src/host/prompt.js', 37],
  ['core', 'timeContext', 'src/host/time-context.js', 38],
  ['proposals', 'proposals', 'src/features/proposals/host/proposals.js', 39],
  ['core', 'tools', 'src/host/tools.js', 40],
  ['feedback', 'issueReport', 'src/features/feedback/host/issue-report.js', 98],
  ['deepseek-services', 'deepseekServices', 'src/features/deepseek-services/host/deepseek-services.js', 103],
  ['search', 'chatIndex', 'src/features/search/host/chat-index.js', 41],
  ['team', 'groups', 'src/features/team/host/groups.js', 42],
  ['goals', 'goals', 'src/features/goals/host/goals.js', 44],
  ['star-map', 'routes', 'src/features/star-map/host/routes.js', 45],
  ['skills', 'leadSkills', 'src/features/skills/host/lead-skills.js', 46],
  ['lead', 'leadAcceptance', 'src/features/lead/host/lead-acceptance.js', 47],
  ['lead', 'leadGoal', 'src/features/lead/host/lead-goal.js', 48],
  ['local-agents', 'agentCommands', 'src/features/local-agents/host/agent-commands.js', 49],
  ['tasks', 'tasks', 'src/features/tasks/host/tasks.js', 50],
  ['approvals', 'approvals', 'src/features/approvals/host/approvals.js', 51],
  ['files', 'extraFolders', 'src/features/files/host/extra-folders.js', 53],
  ['context', 'resume', 'src/features/context/host/resume.js', 54],
  ['memory', 'memory', 'src/features/memory/host/memory.js', 55],
  ['core', 'dataSource', 'src/host/data-source.js', 56],
  ['workbench', 'knowledge', 'src/features/workbench/host/knowledge.js', 57],
  ['memory', 'memoryLibrary', 'src/features/memory/host/memory-library.js', 58],
  ['tasks', 'projectRecords', 'src/features/tasks/host/project-records.js', 59],
  ['workbench', 'siteDirectory', 'src/features/workbench/host/site-directory.js', 60],
  ['workbench', 'modules', 'src/features/workbench/host/modules.js', 61],
  ['workbench', 'overviewInsights', 'src/features/workbench/host/overview-insights.js', 62],
  ['composer', 'intent', 'src/features/composer/host/intent.js', 81],
  ['advisor', 'advisor', 'src/features/advisor/host/advisor.js', 82],
  ['core', 'homeGuard', 'src/host/home-guard.js', 104],
  ['checkpoints', 'parts', 'src/features/checkpoints/host/parts.js', 63],
  ['tasks', 'botTasks', 'src/features/tasks/host/bot-tasks.js', 64],
  ['checkpoints', 'changes', 'src/features/checkpoints/host/changes.js', 65],
  ['models', 'images', 'src/features/models/host/images.js', 66],
  ['avatars', 'avatarLibrary', 'src/features/avatars/host/avatar-library.js', 67],
  ['secrets', 'secrets', 'src/features/secrets/host/secrets.js', 73],
  ['connectors', 'connectors', 'src/features/connectors/host/connectors/index.js', 74],
  ['connectors', 'projectIntegrations', 'src/features/connectors/host/project-integrations.js', 75],
  ['skills', 'capabilities', 'src/features/skills/host/capabilities.js', 76],
  ['core', 'plugins', 'src/host/plugins/index.js', 77],
  ['memory-tidy', 'learning', 'src/features/memory-tidy/host/learning.js', 78],
  ['schedules', 'schedules', 'src/features/schedules/host/schedules.js', 79],
  ['plan', 'plan', 'src/features/plan/host/plan.js', 80],
  ['approvals', 'shellApproval', 'src/features/approvals/host/shell-approval.js', 52],
  ['browser', 'browser', 'src/features/browser/host/browser.js', 68],
  ['browser', 'browserPlugins', 'src/features/browser/host/browser-plugins.js', 69],
  ['core', 'featurePlugins', 'src/host/feature-plugins.js', 70],
  ['computer', 'computer', 'src/features/computer/host/computer/index.js', 72],
  ['usage', 'usage', 'src/features/usage/host/usage.js', 83],
  ['storage', 'storagePage', 'src/features/storage/host/storage-page.js', 3],
  ['updates', 'update', 'src/features/updates/host/update.js', 84],
  ['telemetry', 'telemetry', 'src/features/telemetry/host/telemetry.js', 85],
  ['updates', 'dshUpdate', 'src/features/updates/host/dsh-update.js', 86],
  ['reply-view', 'thinking', 'src/features/reply-view/host/thinking.js', 87],
  ['workflow', 'workflowRuns', 'src/features/workflow/host/workflow-runs.js', 27],
  ['workflow', 'workflowBudget', 'src/features/workflow/host/workflow-budget.js', 28],
  ['workflow', 'workflowJournal', 'src/features/workflow/host/workflow-journal.js', 29],
  ['workflow', 'workflowEscalate', 'src/features/workflow/host/workflow-escalate.js', 30],
  ['growth', 'growthEvidence', 'src/features/growth/host/growth-evidence.js', 31],
  ['growth', 'growthGrade', 'src/features/growth/host/growth-grade.js', 32],
  ['growth', 'growthDex', 'src/features/growth/host/growth-dex.js', 33],
  ['channels', 'mobile', 'src/features/channels/host/mobile.js', 91],
  ['core', 'feed', 'src/host/feed.js', 92],
  ['channels', 'phone', 'src/features/channels/host/phone.js', 88],
  ['channels', 'im', 'src/features/channels/host/im/index.js', 93],
  ['api', 'externalApi', 'src/features/api/host/api/index.js', 94],
  ['workflow', 'botWorkflow', 'src/features/workflow/host/bot-workflow.js', 25],
  ['core', 'workOrders', 'src/host/work-orders.js', 17],
  ['core', 'channel', 'src/host/channel.js', 89],
  ['channels', 'remote', 'src/features/channels/host/remote.js', 90],
  ['skills', 'officeSkills', 'src/features/skills/host/office-skills.js', 95],
  ['skills', 'goalSkills', 'src/features/skills/host/goal-skills.js', 96],
  ['skills', 'maintenanceSkills', 'src/features/skills/host/maintenance-skills.js', 97],
  ['skills', 'manualSkills', 'src/features/skills/host/manual-skills.js', 99],
  ['skills', 'overviewSkills', 'src/features/skills/host/overview-skills.js', 100],
  ['local-agents', 'localAgents', 'src/features/local-agents/host/local-agents/index.js', 101],
  ['browser', 'webSearchGuard', 'src/features/browser/host/web-search-guard.js', 102],
  ['models', 'chatgpt', 'src/features/models/host/chatgpt.js', 11],
]

// Manifests whose host entry is a library other modules import, not a module to install.
export const HOST_LIBRARIES = ['context-compaction', 'details', 'matters', 'side-chat', 'skill-setup', 'team-board', 'xiaoxian']

const EXPORTS_INSTALL = /export\s+(?:(?:async\s+)?function\s+install\b|(?:const|let|var)\s+install\b|\{[^}]*\binstall\b[^}]*\})/

const problems = []
const fail = message => problems.push(message)
const withoutComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1')

function specifier(file) {
  const path = relative(join(SRC, 'host'), join(PLUGIN, file)).split(sep).join('/')
  return path.startsWith('.') ? path : `./${path}`
}

function bindingFor(id, file) {
  const base = file.split('/').pop().replace(/\.js$/, '')
  const words = base === 'host' ? [id] : [id, base]
  return words
    .flatMap(word => word.split(/[^a-zA-Z0-9]+/))
    .filter(Boolean)
    .map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('')
}

function readManifests() {
  const manifests = new Map()
  const folders = readdirSync(FEATURES, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
  for (const folder of folders) {
    const path = join(FEATURES, folder, 'module.json')
    if (!existsSync(path)) {
      fail(`${folder}: module.json is missing`)
      continue
    }
    let manifest
    try {
      manifest = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      fail(`${folder}: module.json is not valid JSON: ${error.message}`)
      continue
    }
    if (manifest?.id !== folder) {
      fail(`${folder}: id is ${JSON.stringify(manifest?.id)}, want ${JSON.stringify(folder)}`)
      continue
    }
    manifests.set(folder, manifest)
  }
  return manifests
}

function buildEntries(manifests) {
  const entries = []
  const bindings = new Map()
  const files = new Set()
  const add = (module, name, file, importRank) => {
    if (bindings.has(name)) {
      fail(`${module}: import binding ${name} is already used by ${bindings.get(name)}`)
      return
    }
    if (files.has(file)) {
      fail(`${module}: ${file} is already installed`)
      return
    }
    bindings.set(name, module)
    files.add(file)
    entries.push({ module, name, file, importRank, order: entries.length })
  }

  for (const [module, name, file, importRank] of BASE_ORDER) {
    if (!existsSync(join(PLUGIN, file))) {
      fail(`${module}: ${file} does not exist`)
      continue
    }
    if (module !== 'core') {
      const manifest = manifests.get(module)
      if (!manifest) {
        fail(`${module}: BASE_ORDER lists it, but src/features/${module}/module.json is missing`)
        continue
      }
      if (!manifest.entry?.host) {
        fail(`${module}: BASE_ORDER lists it, but its module.json declares no host entry`)
        continue
      }
    }
    add(module, name, file, importRank)
  }

  const installed = new Set(entries.map(entry => entry.module))
  const libraries = new Set()
  let rank = Math.max(...BASE_ORDER.map(row => row[3])) + 1
  for (const [id, manifest] of manifests) {
    if (installed.has(id)) continue
    if (HOST_LIBRARIES.includes(id)) {
      libraries.add(id)
      continue
    }
    if (!manifest.entry?.host) continue
    const file = `src/features/${id}/${manifest.entry.host}`
    const path = join(PLUGIN, file)
    if (!existsSync(path)) {
      fail(`${id}: entry.host ${manifest.entry.host} does not exist`)
      continue
    }
    if (!EXPORTS_INSTALL.test(withoutComments(readFileSync(path, 'utf8')))) {
      fail(`${id}: ${file} does not export install; add the modules it installs to BASE_ORDER in scripts/generate-module-registry.mjs`)
      continue
    }
    add(id, bindingFor(id, file), file, rank++)
  }

  for (const id of HOST_LIBRARIES) {
    const manifest = manifests.get(id)
    if (!manifest) fail(`${id}: HOST_LIBRARIES names it, but src/features/${id}/module.json is missing`)
    else if (!manifest.entry?.host) fail(`${id}: HOST_LIBRARIES names it, but its module.json declares no host entry`)
    else if (installed.has(id)) fail(`${id}: is both installed and listed in HOST_LIBRARIES`)
    else if (!libraries.has(id)) fail(`${id}: HOST_LIBRARIES names it, but it is not a manifest with a host entry`)
  }
  return entries
}

function orderEntries(entries, manifests) {
  const byModule = new Map()
  for (const [index, entry] of entries.entries()) {
    const list = byModule.get(entry.module) ?? []
    list.push(index)
    byModule.set(entry.module, list)
  }
  const before = entries.map(() => new Set())
  for (const [id, manifest] of manifests) {
    if (!('needs' in manifest)) continue
    if (!Array.isArray(manifest.needs)) {
      fail(`${id}: needs must be an array of module ids`)
      continue
    }
    const self = byModule.get(id) ?? []
    for (const need of manifest.needs) {
      if (typeof need !== 'string' || need === '') {
        fail(`${id}: needs contains ${JSON.stringify(need)}, want a module id`)
        continue
      }
      if (!manifests.has(need)) {
        fail(`${id}: needs ${JSON.stringify(need)}, which is not a module`)
        continue
      }
      for (const target of byModule.get(need) ?? []) {
        for (const entry of self) before[entry].add(target)
      }
    }
  }

  const remaining = new Set(entries.map((entry, index) => index))
  const ordered = []
  while (remaining.size > 0) {
    let pick = -1
    for (const index of remaining) {
      if ([...before[index]].every(target => !remaining.has(target))) {
        if (pick === -1 || entries[index].order < entries[pick].order) pick = index
      }
    }
    if (pick === -1) {
      fail(`needs form a cycle among ${[...new Set([...remaining].map(index => entries[index].module))].join(', ')}`)
      break
    }
    ordered.push(entries[pick])
    remaining.delete(pick)
  }
  return ordered
}

function render() {
  const manifests = readManifests()
  const entries = buildEntries(manifests)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  const ordered = orderEntries(entries, manifests)
  if (problems.length > 0) throw new Error(problems.join('\n'))

  const lines = [
    '// Generated from src/features/*/module.json by `node scripts/generate-module-registry.mjs`.',
    '// Do not edit by hand: run that command after adding, removing or moving a host module.',
    '//',
    '// MODULES is what index.js installs, in order. A manifest\'s `needs` decides where its',
    '// modules go; otherwise the order is the one the hand-written list in index.js had.',
    '// Listeners run and tools are listed in registration order, so this order is a contract.',
    '',
  ]
  for (const entry of [...entries].sort((a, b) => a.importRank - b.importRank)) {
    lines.push(`import * as ${entry.name} from '${specifier(entry.file)}'`)
  }
  lines.push('')
  lines.push('// The feature each module belongs to and the file it comes from, in install order.')
  lines.push('export const MODULE_ENTRIES = [')
  for (const [index, entry] of ordered.entries()) {
    const row = JSON.stringify([entry.module, entry.name, specifier(entry.file)])
    lines.push(`  ${row}${index === ordered.length - 1 ? '' : ','}`)
  }
  lines.push(']')
  lines.push('')
  lines.push('// What index.js installs, in order.')
  lines.push('export const MODULES = [')
  for (const entry of ordered) lines.push(`  ${entry.name},`)
  lines.push(']')
  lines.push('')
  return { text: lines.join('\n'), count: ordered.length }
}

function main(argv) {
  const check = argv.includes('--check')
  if (argv.some(arg => arg !== '--check')) {
    console.error('usage: node scripts/generate-module-registry.mjs [--check]')
    return 2
  }
  let built
  try {
    built = render()
  } catch (error) {
    for (const line of String(error.message).split('\n')) console.error(`module registry: ${line}`)
    return 1
  }
  if (check) {
    // A Windows checkout writes CRLF; the generated text is LF on every platform.
    const current = existsSync(REGISTRY) ? readFileSync(REGISTRY, 'utf8').replace(/\r\n/g, '\n') : null
    if (current === built.text) {
      console.log(`module registry: ok (${built.count} modules)`)
      return 0
    }
    console.error(`module registry: ${REGISTRY_NAME} is out of date; run node scripts/generate-module-registry.mjs`)
    return 1
  }
  writeFileSync(REGISTRY, built.text)
  console.log(`module registry: wrote ${built.count} modules to ${REGISTRY_NAME}`)
  return 0
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) process.exit(main(process.argv.slice(2)))

export { main, render }
