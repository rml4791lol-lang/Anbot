// Workflow runs: a Bot starts a DSH workflow through DSH's `workflow` tool. The tool runs the
// script as a background job and writes the run into the Session log (`tool-workflow/*`);
// that log stays the record of what happened. This module decides whether a start may go
// ahead, keeps the team's small index of runs, reads one back for the client, and holds the
// workflows a Bot mounts and runs by name.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { evidenceFromEvents } from '../features/tasks/host/task-evidence.js'
import { usageOfSession, usageTokens } from '../shared/session-usage.js'
import { budgetView, cleanBudget } from './workflow-budget.js'
import {
  defaultProductWorkflowsDir,
  defaultsOf,
  definitionParams,
  definitionScopes,
  listScopedDefinitions,
  prepareArgs,
  removeDefinition,
  resolveDefinition,
  saveDefinition,
  WORKFLOW_SOURCES,
} from './workflow-definitions.js'

export const WORKFLOW_TOOL = 'workflow'
export const WORKFLOW_RUN_TOOL = 'workflow_run'
export const WORKFLOW_LIST_TOOL = 'workflow_list'
// Defined in workflow-journal.js; named here so this module's gates know it.
export const WORKFLOW_RESUME_TOOL = 'workflow_resume'
export const WORKFLOW_MOUNT_MODES = ['always', 'catalog']
const KEPT_RUNS = 200
const KEPT_LOG = 30
const KEPT_LIVE = 12
const KEPT_LIST = 50
const KEPT_PATHS = 100
const SCRIPT_MAX = 200_000
const APPROVED_MS = 60_000
const PENDING_ARMS_MAX = 16
const LIVE_JOBS = new Set(['running', 'stopping'])
const OUTCOME = { completed: 'completed', cancelled: 'cancelled', error: 'failed' }
const ATTENTION = new Set(['failed', 'interrupted'])
const RECORD_EVENTS = new Set(['tool-workflow/run-start', 'tool-workflow/agent-start', 'tool-workflow/agent-end', 'tool-workflow/run-end'])
const NOT_IN_BACKGROUND = 'In Anbot a workflow runs in the background so the chat stays free. Call workflow again with run_in_background: true.'
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'
const LOCAL_AGENT = 'This Bot runs on a local agent, which has no workflow tool.'
// The short calling rules every Bot that has the workflow tool gets. The long form is the
// `anbot-workflow-authoring` skill; this segment only says when to call and how to start.
const WORKFLOW_RULES = `# Working with workflows

Call \`workflow\` only when the user asks for a workflow, or when a workflow mounted on you matches the task. For one or two delegations, use plain subagent calls.

A mounted definition is a saved script with declared parameters: \`workflow_list\` shows what the user mounted on you, and \`workflow_run\` starts one by name with its arguments. The user confirms every start.

Run scripts in the background (\`run_in_background: true\`). Keep the body small and name each phase:

phase("Collect")
const notes = await parallel(args.items.map((item) => () => agent(\`Read \${item}\`, { label: item })))
phase("Report")
return { notes }

Write phases, labels and the returned report in the user's language. Load the \`anbot-workflow-authoring\` skill before writing or changing a workflow.`

const sessionOf = agent => agent?.session?.id ?? agent?.id
const text = value => typeof value === 'string' && value.trim() !== '' ? value : undefined
const atOf = (event, fallback) => (Number.isFinite(event?.time) ? event.time : fallback)
const titlesOf = meta => (Array.isArray(meta?.phases) ? meta.phases : [])
  .map(phase => text(phase?.title)).filter(title => title !== undefined)
const detailsOf = meta => new Map((Array.isArray(meta?.phases) ? meta.phases : [])
  .filter(phase => text(phase?.title) !== undefined && text(phase?.detail) !== undefined).map(phase => [phase.title, phase.detail]))
// The meta a saved definition starts a run with.
const metaOfDefinition = def => ({
  name: def.name,
  description: text(def.description) ?? def.name,
  ...(text(def.whenToUse) === undefined ? {} : { whenToUse: text(def.whenToUse) }),
  ...(def.phases.length > 0 ? { phases: def.phases } : {}),
})

// What one run looks like to the client, as plain data: a column per phase, in the order
// the script declared them and then the order they were first seen, the members under
// each, and how far the run has come. `entry` is the kept index row, `record` the live one.
export function runView(entry, record, now = Date.now()) {
  const members = [...record.members.values()].sort((a, b) => a.seq - b.seq)
  const running = entry.status === 'running'
  const stopped = entry.status === 'interrupted' || entry.status === 'cancelled'
  const name = entry.name ?? 'workflow'
  const titles = [...(entry.phases ?? [])]
  for (const member of members) {
    if (member.phase !== undefined && !titles.includes(member.phase)) titles.push(member.phase)
  }
  // A script that names no phase still has one column: the run itself.
  const columns = titles.length > 0 ? titles : (members.length > 0 ? [name] : [])
  const columnOf = member => titles.length > 0 ? member.phase : name
  const lastStarted = members.findLast(member => member.phase !== undefined)?.phase
  const current = running
    ? (record.phase !== undefined && columns.includes(record.phase) ? record.phase
      : (lastStarted ?? record.lastEntered ?? (columns.length === 1 ? columns[0] : null)))
    : null
  const brokeOff = new Set()
  for (const member of members) {
    if (stopped && member.outcome === undefined && member.phase !== undefined) brokeOff.add(member.phase)
  }
  if (stopped && record.lastEntered !== undefined) brokeOff.add(record.lastEntered)
  const phases = columns.map((title) => {
    const own = members.filter(member => columnOf(member) === title)
    const settled = own.filter(member => member.outcome !== undefined)
    const failed = settled.filter(member => member.outcome === 'failed')
    const entered = record.enteredAt.has(title) || own.length > 0
    // A pipeline moves an item on the moment it is done, so phases can overlap: one is
    // current while an earlier one still has a member going.
    const going = own.some(member => member.outcome === undefined)
    let state = 'pending'
    if (failed.length > 0) state = 'failed'
    else if (running && (title === current || going)) state = 'active'
    else if (stopped && brokeOff.has(title)) state = 'interrupted'
    else if (entered) state = 'done'
    return {
      title, state, started: own.length, settled: settled.length, failed: failed.length,
      ...(record.details.has(title) ? { detail: record.details.get(title) } : {}),
      ...(record.enteredAt.has(title) ? { at: record.enteredAt.get(title) } : {}),
      members: own.map(member => ({
        seq: member.seq, label: member.label, childId: member.childId, ...(member.phase === undefined ? {} : { phase: member.phase }),
        state: member.outcome ?? (running ? 'running' : 'interrupted'),
        ...(member.reused === true ? { reused: true } : {}),
        ...(member.at === undefined ? {} : { at: member.at }),
        ...(member.endedAt === undefined ? {} : { endedAt: member.endedAt, ms: Math.max(0, member.endedAt - (member.at ?? member.endedAt)) }),
        ...(member.tokens === undefined ? {} : { tokens: member.tokens }),
        ...(member.paths === undefined ? {} : { paths: member.paths }),
      })),
    }
  })
  const started = entry.at ?? now
  return {
    phases,
    phase: current === null ? null : { index: columns.indexOf(current), total: columns.length },
    agents: { started: members.length, settled: members.filter(member => member.outcome !== undefined).length, failed: members.filter(member => member.outcome === 'failed').length },
    ms: Math.max(0, (running ? now : (entry.endedAt ?? now)) - started),
  }
}

export function install(rt) {
  const { ctx, state } = rt
  // The live half of a run this process watches. The engine keeps phase changes and log
  // lines in memory only, so after a restart a run has its members and outcome and no more.
  // `whole` is set once the record holds the run from its start, watched or read back.
  const records = new Map()
  const metas = new Map()
  // Starts the user asked for from the interface, kept by the call that will carry them: a
  // call the model makes has another id, so it can never spend one. Each entry drops its own
  // timer, and a timer only drops the entry it was set for.
  const approved = new Map()
  const expected = new Map()
  // What a start asked for, by the Session and call that carried it, for the approval card.
  const runDetails = new Map()
  // A budget for a start the model asked for, kept until the user answers the approval.
  const pendingArms = new Map()
  let saving
  const definitionsDir = () => (typeof rt.home === 'string' ? join(rt.home, 'workflows') : undefined)
  // A script without a definition has no header to carry a budget, so it runs under the
  // Bot's own default. No default is no ceiling.
  const botBudgetOf = botId => cleanBudget(rt.botOf?.(botId)?.workflowBudget)
  // Its own segment, like `feature-packs`: what the Bot needs to call a workflow, short
  // enough that every prompt does not pay for the full authoring guide.
  ctx.systemPrompt?.section?.({
    name: 'bot-workflow',
    order: 10315,
    interpolate: false,
    text: context => workflowRulesText(context?.agent?.id, context?.agent),
  })
  const keyOf = (sessionId, callId) => JSON.stringify([sessionId, callId])
  const keepFor = (map, key, value) => {
    const previous = map.get(key)
    if (previous !== undefined) clearTimeout(previous.timer)
    map.set(key, value)
    value.timer = setTimeout(() => { if (map.get(key) === value) map.delete(key) }, APPROVED_MS)
    value.timer.unref?.()
  }
  const approveStart = (sessionId, callId, intent = {}) => {
    const value = { ...intent }
    keepFor(approved, keyOf(sessionId, callId), value)
    return value
  }
  const drop = (value) => {
    for (const map of [approved, expected]) {
      for (const [key, kept] of map) {
        if (kept !== value) continue
        clearTimeout(value.timer)
        map.delete(key)
      }
    }
  }

  const presetOf = botId => text(rt.botOf?.(botId)?.preset)
  // The three definition scopes for one Bot: the recipes in the package that belong to its
  // own professional preset, the Bot's project folder (or the team workspace), and the
  // global definitions. Product first, so a project or global file can never shadow a
  // recipe. The roster does not record a professional preset yet, so until it does no
  // product recipe takes part in a list or a mount.
  const scopesFor = (botId) => {
    const productDir = typeof rt.productWorkflowsDir === 'string' ? rt.productWorkflowsDir : defaultProductWorkflowsDir()
    const preset = presetOf(botId)
    let projectDir
    if (botId !== undefined) {
      const bot = rt.botOf?.(botId)
      let folder
      try {
        folder = rt.workDirOf?.({ botId })
          ?? (typeof rt.teamFolder === 'function' ? rt.teamFolder() : undefined)
          ?? bot?.workDir
      } catch {
        // A host without its workspace services still has the Bot's own folder.
        folder = bot?.workDir
      }
      if (typeof folder === 'string' && folder !== '') projectDir = join(folder, '.anbot', 'workflows')
    }
    return definitionScopes({ productDir, projectDir, globalDir: definitionsDir() })
      .filter(scope => scope.source !== 'product' || (preset !== undefined && scope.preset === preset))
  }
  // Why a product mount cannot be read here: the Bot records no professional preset, or
  // the mount belongs to another one. Both are limits of the mount, not a missing file.
  const productProblemOf = (mount, preset) => (mount.source !== 'product' ? undefined
    : preset === undefined ? 'no preset'
      : mount.preset !== preset ? 'preset'
        : undefined)
  const mountsOf = bot => (Array.isArray(bot?.workflowMounts) ? bot.workflowMounts : [])
  // A Bot made from a professional preset starts with that preset's recipes in its
  // catalog; the user may turn any of them always-on or remove them. The product folder
  // name is the preset id, and the record binds the file bytes like any product mount.
  const presetMounts = (preset) => {
    if (typeof preset !== 'string' || preset === '') return []
    const productDir = typeof rt.productWorkflowsDir === 'string' ? rt.productWorkflowsDir : defaultProductWorkflowsDir()
    const scope = definitionScopes({ productDir }).find(item => item.source === 'product' && item.preset === preset)
    if (scope === undefined) return []
    const mountedAt = Date.now()
    return listScopedDefinitions([scope]).map(def => ({
      name: def.name,
      definitionId: def.id,
      source: 'product',
      preset,
      mode: 'catalog',
      hash: def.hash,
      mountedAt,
    }))
  }
  const botIdOfSession = sessionId => rt.selfOf?.(sessionId) ?? rt.taskOwners?.get(sessionId)?.botId
  // Whether this Agent can see DSH's workflow tool at all: a preset without the tool
  // gets no segment, and a group Session does not see the tool either.
  const workflowToolVisible = (agent) => {
    if (agent === undefined) return false
    try { return ctx.tools?.get?.(WORKFLOW_TOOL, agent) !== undefined } catch { return false }
  }
  const sourceOfMount = mount => ({
    name: mount.name,
    definitionId: mount.definitionId,
    source: mount.source,
    ...(mount.preset === undefined ? {} : { preset: mount.preset }),
  })
  const definitionOfMount = (mount, scopes) => resolveDefinition(scopes, sourceOfMount(mount))
  // A mount is valid while the file it pinned still has the bytes it had at mount time.
  // Product recipes move with the package, so a changed file stays valid there and the
  // card and the list show the current hash, marked changed.
  const mountView = (mount, scopes, preset) => {
    const def = definitionOfMount(mount, scopes)
    const product = mount.source === 'product'
    const changed = def !== null && def.hash !== mount.hash
    const productProblem = productProblemOf(mount, preset)
    const valid = def !== null && (product ? productProblem === undefined : !changed)
    const params = def === null ? undefined : definitionParams(def)
    return {
      ...sourceOfMount(mount),
      mode: mount.mode,
      hash: mount.hash,
      ...(def === null ? {} : { currentHash: def.hash }),
      ...(product && changed ? { changed: true } : {}),
      valid,
      ...(valid ? {} : { invalidReason: productProblem ?? (def === null ? 'missing' : 'changed') }),
      mountedAt: mount.mountedAt,
      ...(valid ? {
        description: def.description,
        ...(def.whenToUse === undefined ? {} : { whenToUse: def.whenToUse }),
        ...(params === undefined ? {} : { params }),
      } : {}),
    }
  }
  const mountViews = (botId) => {
    const bot = rt.botOf?.(botId)
    if (bot === undefined) return []
    const scopes = scopesFor(botId)
    const preset = text(bot.preset)
    return mountsOf(bot).map(mount => mountView(mount, scopes, preset))
  }
  const writeCheck = () => {
    const readOnly = rt.readOnly?.()
    if (readOnly !== undefined) throw new Error(readOnly)
  }
  // A workflow a Bot may run by name: mounted, still matching its file, and ready with
  // every declared parameter. Every refusal names the item at fault.
  const readinessOf = (botId, name, given) => {
    const bot = rt.botOf?.(botId)
    const mount = mountsOf(bot).find(item => item.name === name)
    if (mount === undefined) {
      return { problem: `The workflow "${name}" is not mounted on this Bot. Ask the user to mount it, or run it from the definitions panel.` }
    }
    const productProblem = productProblemOf(mount, text(bot.preset))
    if (productProblem !== undefined) {
      return { problem: productProblem === 'no preset'
        ? `The workflow "${name}" is a product recipe, and this Bot does not record its professional preset, so it cannot run it.`
        : `The workflow "${name}" is a product recipe of another professional preset, so this Bot cannot run it.` }
    }
    const scopes = scopesFor(botId)
    const def = definitionOfMount(mount, scopes)
    if (def === null) {
      return { problem: `The definition file of "${name}" is gone. Mount it again in the definitions panel.` }
    }
    if (mount.source !== 'product' && def.hash !== mount.hash) {
      return { problem: `The definition file of "${name}" changed after it was mounted. Mount it again in the definitions panel.` }
    }
    const prepared = prepareArgs(def, given)
    if (prepared.problem !== undefined) {
      return { problem: `The workflow "${name}" did not start: ${prepared.problem}.` }
    }
    return { mount, def, args: prepared.args }
  }

  async function mountWorkflow(body = {}) {
    writeCheck()
    const botId = text(body.botId)
    const bot = botId === undefined ? undefined : rt.botOf?.(botId)
    if (bot === undefined) throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    const mode = body.mode === undefined ? 'always' : body.mode
    if (!WORKFLOW_MOUNT_MODES.includes(mode)) throw Object.assign(new Error('A workflow is mounted as always or catalog'), { code: 'bot/invalid' })
    const source = body.source === undefined ? undefined : String(body.source)
    if (source !== undefined && !WORKFLOW_SOURCES.includes(source)) throw Object.assign(new Error('Unknown workflow source'), { code: 'bot/invalid' })
    const name = text(body.name)
    const id = text(body.id)
    const preset = text(body.preset)
    if (name === undefined && id === undefined) throw Object.assign(new Error('Name the workflow to mount'), { code: 'bot/invalid' })
    const scopes = scopesFor(botId)
    const def = resolveDefinition(scopes, { name, id, source, preset })
    if (def === null) throw Object.assign(new Error('No such workflow was found'), { code: 'bot/not-found' })
    // A recipe cannot be shadowed: a project or global file with a recipe's name is not
    // mountable under that name.
    if (def.source !== 'product' && resolveDefinition(scopes.filter(scope => scope.source === 'product'), { name: def.name }) !== null) {
      throw Object.assign(new Error(`A product workflow named "${def.name}" already exists`), { code: 'bot/invalid' })
    }
    const record = {
      name: def.name,
      definitionId: def.id,
      source: def.source,
      ...(def.preset === undefined ? {} : { preset: def.preset }),
      mode,
      hash: def.hash,
      mountedAt: Date.now(),
    }
    const list = Array.isArray(bot.workflowMounts) ? bot.workflowMounts : []
    const previous = list.findIndex(item => item.name === record.name)
    if (previous === -1) list.push(record)
    else list[previous] = record
    bot.workflowMounts = list
    await rt.save()
    return mountView(record, scopes, text(bot.preset))
  }

  async function unmountWorkflow(body = {}) {
    writeCheck()
    const botId = text(body.botId)
    const bot = botId === undefined ? undefined : rt.botOf?.(botId)
    if (bot === undefined) throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    const name = text(body.name)
    if (name === undefined) throw Object.assign(new Error('Name the workflow to unmount'), { code: 'bot/invalid' })
    const list = Array.isArray(bot.workflowMounts) ? bot.workflowMounts : []
    const at = list.findIndex(item => item.name === name)
    if (at === -1) throw Object.assign(new Error(`The workflow "${name}" is not mounted on this Bot`), { code: 'bot/not-found' })
    list.splice(at, 1)
    if (list.length === 0) delete bot.workflowMounts
    else bot.workflowMounts = list
    await rt.save()
    return { removed: true, name }
  }

  const recordOf = (entry) => {
    let record = records.get(entry.id)
    if (record === undefined) {
      record = { members: new Map(), enteredAt: new Map(), details: new Map(), phase: undefined, lastEntered: undefined, log: [], whole: false, script: undefined, args: undefined, meta: undefined, ended: undefined }
      records.set(entry.id, record)
    }
    return record
  }
  const runs = () => (state.workflow?.runs ?? [])
  const byId = runId => runs().find(entry => entry.id === runId)
  // Runs outside the index that were looked at, in memory only (view()).
  const lookedAt = new Map()
  const entryOf = runId => byId(runId) ?? lookedAt.get(runId)
  const warn = (error) => rt.warn('ds-bot: workflow runs were not saved: %s', error)
  // Runs change twice (start, end), and members land in between: one write covers a burst.
  // A read-only host keeps what it sees in memory and writes nothing.
  const persist = () => {
    if (rt.readOnly?.() !== undefined) return
    clearTimeout(saving)
    saving = setTimeout(() => {
      saving = undefined
      void rt.load().then(() => rt.save()).catch(warn)
    }, 80)
  }
  // What the script declared about itself, for the lists that do not read the Session.
  const describe = (entry, meta) => {
    if (meta === null || typeof meta !== 'object') return
    entry.name ??= text(meta.name) ?? 'workflow'
    entry.description ??= text(meta.description)
    entry.whenToUse ??= text(meta.whenToUse)
    if (!(entry.phases?.length > 0)) entry.phases = titlesOf(meta)
    const record = recordOf(entry)
    if (!record.details.size) record.details = detailsOf(meta)
  }
  const open = (fields, meta) => {
    const entry = { status: 'running', by: 'model', ...fields }
    describe(entry, meta)
    const list = (state.workflow ??= { runs: [] }).runs
    list.unshift(entry)
    if (list.length > KEPT_RUNS) list.length = KEPT_RUNS
    persist()
    return entry
  }
  // A run ends exactly once. The engine ends a script that went to its end after a subagent
  // failed just like any other, but that run needs a look: the design counts any failed
  // member as "needs a look". What stopped it earlier on purpose (a restart, a part that
  // moved on, the user) is the truer reason than the cancellation the engine reports after.
  const finalStatus = (record, stopReason) => (stopReason === 'completed' && [...record.members.values()].some(member => member.outcome === 'failed')
    ? 'failed'
    : OUTCOME[stopReason] ?? 'failed')
  const settle = (entry, status, at, reason) => {
    if (entry.status !== 'running') return
    entry.status = status
    entry.endedAt = at
    if (reason !== undefined) entry.reason = reason
    // A run that ended is no longer waiting at its budget.
    delete entry.budgetAsk
    entry.agents = recordOf(entry).members.size
    // Growth evidence follows the run's end, in memory or indexed; it never waits.
    rt.noteGrowthRun?.(entry, at)
    // A run only being looked at (older than the index) is settled in memory alone.
    const keep = () => { if (runs().includes(entry)) persist() }
    keep()
    void tokensOfRun(entry).then((tokens) => {
      if (tokens === null) return
      entry.tokens = tokens
      keep()
    }, () => {})
  }
  const interrupt = (entry, reason) => {
    const record = recordOf(entry)
    // The phase the run was in is kept, so it can be shown as the one that broke off.
    record.lastEntered ??= [...record.members.values()].findLast(member => member.phase !== undefined)?.phase
    settle(entry, 'interrupted', Date.now(), reason)
  }

  // Where a Session may start a workflow: a Bot's own chat, or a background task that is
  // not in a group. A group round waits on its members, so a run there would hold it. Every
  // task Session is among its Bot's chat owners too (store.js), so the room tells them apart.
  const owned = sessionId => sessionId !== undefined && (rt.selfOf?.(sessionId) !== undefined || rt.chatOwners.has(sessionId) || rt.taskOwners?.has(sessionId) === true)
  const ownerOf = sessionId => rt.selfOf?.(sessionId) ?? rt.chatOwners.get(sessionId) ?? rt.taskOwners?.get(sessionId)?.botId
  const startable = sessionId => sessionId !== undefined
    && (rt.chatOwners.has(sessionId) || rt.taskOwners?.has(sessionId) === true)
    && rt.taskOwners?.get(sessionId)?.roomId === undefined
  // A workflow's own children are subagents of a Bot, and so is anything they spawn: none
  // of them starts a workflow, however deep the subagent settings let them nest.
  const underBot = async (agent) => {
    const seen = new Set()
    let current = agent
    while (current != null && seen.size < 16) {
      const id = sessionOf(current)
      const header = current.session?.header
      if (id === undefined || seen.has(id)) break
      seen.add(id)
      if (header?.origin !== 'subagent') break
      if (owned(header.parentSession)) return true
      current = await Promise.resolve(rt.resolveAgent?.(header.parentSession)).catch(() => undefined)
    }
    return false
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== WORKFLOW_TOOL) return next()
    const sessionId = sessionOf(exec.agent)
    if (await underBot(exec.agent)) return { kind: 'deny', reason: NESTED }
    if (!owned(sessionId)) return next()
    const decision = await next()
    if (decision !== undefined && decision?.kind !== 'allow') return decision
    if (!startable(sessionId)) return { kind: 'deny', reason: IN_GROUP }
    if (exec.arguments?.run_in_background !== true) return { kind: 'deny', reason: NOT_IN_BACKGROUND }
    const key = keyOf(sessionId, exec.callId)
    const askedFor = approved.get(key)
    if (askedFor !== undefined) {
      approved.delete(key)
      keepFor(expected, key, askedFor)
      return { kind: 'allow' }
    }
    // A resume is on its way in this Session: its own call was approved above. Any other
    // start waits, so none of them takes the registration the engine hands itself to.
    if (rt.workflowJournalPending?.(sessionId) === true) return { kind: 'deny', reason: 'A resumed workflow is starting in this chat. Try again in a moment.' }
  // A start the model asks for waits for the user in every Bot, whatever its permission:
  // the design has a run confirmed before it starts. A start the user asked for from the
  // interface was approved above, by its own call.
    // A script the model wrote itself has no definition to carry a budget, so it runs under
    // the Bot's default. The card shows it; the engine gets it once the user allows the start.
    const budget = botBudgetOf(ownerOf(sessionId))
    if (budget !== undefined && typeof exec.callId === 'string') {
      keepFor(runDetails, key, { detail: { workflow: { budget } } })
      pendingArms.set(key, { sessionId, callId: exec.callId, script: exec.arguments?.script, budget })
      while (pendingArms.size > PENDING_ARMS_MAX) pendingArms.delete(pendingArms.keys().next().value)
    }
    return { kind: 'ask', reason: `Start the workflow "${text(exec.arguments?.meta?.name) ?? 'workflow'}"` }
  })

  // A workflow run by name is checked before the card: it must be mounted here, its file
  // must still match the mount, and its input must fit the declaration. The card gets the
  // resolved definition, so it can show the name, description, parameters, source and hash.
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== WORKFLOW_RUN_TOOL) return next()
    const sessionId = sessionOf(exec.agent)
    if (await underBot(exec.agent)) return { kind: 'deny', reason: NESTED }
    if (!owned(sessionId)) return next()
    const decision = await next()
    if (decision !== undefined && decision?.kind !== 'allow') return decision
    if (!startable(sessionId)) return { kind: 'deny', reason: IN_GROUP }
    const botId = ownerOf(sessionId)
    const bot = botId === undefined ? undefined : rt.botOf(botId)
    if (bot === undefined) return { kind: 'deny', reason: 'Only Bots on the team run workflows.' }
    if (rt.isLocalAgentSession?.(sessionId) === true || rt.localAgentOf?.(bot) !== undefined) {
      return { kind: 'deny', reason: LOCAL_AGENT }
    }
    const name = text(exec.arguments?.name)
    if (name === undefined) return { kind: 'deny', reason: 'Name the workflow to run.' }
    const ready = readinessOf(botId, name, exec.arguments?.args)
    if (ready.problem !== undefined) return { kind: 'deny', reason: ready.problem }
    if (typeof exec.callId === 'string') {
      const params = definitionParams(ready.def)
      keepFor(runDetails, keyOf(sessionId, exec.callId), {
        detail: {
          text: ready.def.description,
          workflow: {
            name: ready.def.name,
            description: ready.def.description,
            args: ready.args ?? {},
            source: ready.def.source,
            ...(ready.def.preset === undefined ? {} : { preset: ready.def.preset }),
            hash: ready.def.hash,
            ...(params === undefined ? {} : { params }),
            // The confirmation card shows the ceiling the run will start under.
            ...(cleanBudget(ready.def.budget) === undefined ? {} : { budget: cleanBudget(ready.def.budget) }),
          },
        },
      })
    }
    return { kind: 'ask', reason: `Run the workflow "${ready.def.name}" (source: ${ready.def.source}, content hash: ${ready.def.hash})` }
  })

  ctx.on('tools/result', (exec, result) => {
    if (exec.name !== WORKFLOW_TOOL) return
    // The start reached the engine, which took its budget, or it never will.
    rt.workflowBudgetForget?.(sessionOf(exec.agent), exec.callId)
    pendingArms.delete(keyOf(sessionOf(exec.agent), exec.callId))
    if (result?.isError !== false) return
    const sessionId = sessionOf(exec.agent)
    const botId = ownerOf(sessionId)
    const runId = text(result.value?.runId)
    if (botId === undefined || runId === undefined || !startable(sessionId)) return
    // The run is in the log before the tool returns, so the row is usually already there.
    const entry = byId(runId) ?? open({ id: runId, botId, sessionId, at: Date.now() })
    describe(entry, exec.arguments?.meta)
    const key = keyOf(sessionId, exec.callId)
    const askedFor = expected.get(key)
    entry.jobId = text(result.value.jobId)
    entry.callId = typeof exec.callId === 'string' ? exec.callId : undefined
    if (askedFor !== undefined) {
      drop(askedFor)
      entry.by = askedFor.by === 'model' ? 'model' : 'user'
      if (askedFor.definitionId !== undefined) entry.definitionId = askedFor.definitionId
      if (askedFor.definitionSource !== undefined) entry.definitionSource = askedFor.definitionSource
      if (askedFor.definitionPreset !== undefined) entry.definitionPreset = askedFor.definitionPreset
      if (askedFor.definitionHash !== undefined) entry.definitionHash = askedFor.definitionHash
      // A run started by name keeps the input it actually started with: the definition
      // may change before it is run again.
      if (askedFor.args !== undefined) entry.args = askedFor.args
    }
    // The ceiling is the one the start resolved: the definition's header, the Bot's default
    // for a script the model wrote itself, or the budget named for this one run.
    const budget = askedFor !== undefined
      ? cleanBudget(askedFor.budget)
      : (entry.definitionId === undefined ? botBudgetOf(botId) : undefined)
    if (budget !== undefined) entry.budget = budget
    const record = recordOf(entry)
    record.script = typeof exec.arguments?.script === 'string' ? exec.arguments.script : undefined
    record.args = exec.arguments?.args
    record.meta = exec.arguments?.meta
    metas.delete(runId)
    persist()
  })

  // What the `workflow`, the `workflow_run` and the resume gates resolved, for the approval
  // card that shows it; a resume's card gets the run it continues (workflow-journal.js).
  // It is of no use once the call is over.
  ctx.on('tools/result', (exec) => {
    if (exec.name !== WORKFLOW_TOOL && exec.name !== WORKFLOW_RUN_TOOL && exec.name !== WORKFLOW_RESUME_TOOL) return
    const key = keyOf(sessionOf(exec.agent), exec.callId)
    const kept = runDetails.get(key)
    if (kept !== undefined) {
      clearTimeout(kept.timer)
      runDetails.delete(key)
    }
  })

  const memberStart = (record, data, at) => {
    const phase = text(data.phase)
    // A member seen again (a forced read-back) keeps what was already read of its Session.
    const previous = record.members.get(data.seq)
    const facts = {}
    for (const key of ['tokens', 'paths', 'read']) if (previous?.[key] !== undefined) facts[key] = previous[key]
    // A member whose work a resumed run took from the journal has no child of its own.
    const reused = previous?.reused === true || record.reused?.has(data.seq) === true
    record.members.set(data.seq, { seq: data.seq, label: text(data.label) ?? '', childId: data.childId, ...(phase === undefined ? {} : { phase }), ...(reused ? { reused: true, read: true } : {}), at, ...facts })
    if (phase !== undefined) {
      if (!record.enteredAt.has(phase)) record.enteredAt.set(phase, at)
      record.lastEntered = phase
    }
  }
  const memberEnd = (record, data, at) => {
    const member = record.members.get(data.seq)
    if (member === undefined) return undefined
    member.outcome = data.outcome
    member.endedAt = at
    return member
  }

  // The run's own events, as DSH's workflow tool writes them into the Session log.
  ctx.on('session/event', (session, event) => {
    if (event?.type === 'approval/asked') {
      // A model's start waited for the user inside its pre-execute call, so the budget it
      // asked with is armed when the answer comes back, not when the card appears.
      const pending = pendingArms.get(keyOf(session?.id, event.data?.callId))
      if (pending !== undefined && event.data?.toolName === WORKFLOW_TOOL && event.data?.id !== undefined) {
        pending.approvalId = String(event.data.id)
      }
      return
    }
    if (event?.type === 'approval/decided') {
      const id = event.data?.id === undefined ? undefined : String(event.data.id)
      if (id === undefined) return
      for (const [key, pending] of pendingArms) {
        if (pending.approvalId !== id) continue
        pendingArms.delete(key)
        if (event.data?.outcome === 'allowed-once') {
          rt.workflowBudgetArm?.(pending.sessionId, pending.callId, pending.script, pending.budget)
        }
        return
      }
      return
    }
    if (!RECORD_EVENTS.has(event?.type)) return
    const data = event.data ?? {}
    const runId = text(data.runId)
    if (runId === undefined) return
    let entry = byId(runId)
    if (entry === undefined) {
      if (event.type !== 'tool-workflow/run-start') return
      const sessionId = session?.id
      const botId = ownerOf(sessionId)
      if (botId === undefined) return
      entry = open({ id: runId, botId, sessionId, at: atOf(event, Date.now()) }, metas.get(runId))
    }
    const record = recordOf(entry)
    const at = atOf(event, Date.now())
    if (event.type === 'tool-workflow/run-start') {
      // Watched from its first event, so nothing needs reading back.
      record.whole = true
    } else if (event.type === 'tool-workflow/agent-start') {
      memberStart(record, data, at)
    } else if (event.type === 'tool-workflow/agent-end') {
      const member = memberEnd(record, data, at)
      if (member !== undefined) void memberFacts(entry, member)
    } else {
      settle(entry, finalStatus(record, data.stopReason), at)
    }
  })

  // The three below are narration only the live engine emits; they reach this context
  // unless a preset keeps its events to itself, and nothing depends on them.
  ctx.on?.('workflow/start', (info) => {
    if (typeof info?.id !== 'string') return
    metas.set(info.id, info.meta)
    setTimeout(() => { if (metas.get(info.id) === info.meta) metas.delete(info.id) }, APPROVED_MS).unref?.()
  })
  ctx.on?.('workflow/phase', (info, title) => {
    const record = records.get(info?.id)
    if (record === undefined || typeof title !== 'string') return
    record.phase = title
    if (!record.enteredAt.has(title)) record.enteredAt.set(title, Date.now())
    record.lastEntered = title
  })
  ctx.on?.('workflow/log', (info, message) => {
    const record = records.get(info?.id)
    if (record === undefined || typeof message !== 'string') return
    record.log.push({ at: Date.now(), text: message.slice(0, 500) })
    if (record.log.length > KEPT_LOG) record.log.splice(0, record.log.length - KEPT_LOG)
  })

  // A Session is archived with its work stopped (a part that moves on, a Bot that is
  // deleted): the jobs it owns go with it, so a run still going there broke off.
  ctx.on('workspace/session-stop', ({ sessionId }) => {
    if (sessionId === undefined) return
    for (const entry of runs()) {
      if (entry.status === 'running' && entry.sessionId === sessionId) interrupt(entry, 'part-moved')
    }
  })

  const eventsOf = async (sessionId) => {
    const query = ctx.get?.('sessionQuery')
    if (typeof query?.observeSession === 'function') {
      const observation = await query.observeSession(sessionId, { projectionMode: 'none' })
      try { return [...(observation.events ?? [])] } finally { observation[Symbol.dispose]?.() }
    }
    const session = ctx.get?.('sessions')?.get?.(sessionId)
    return typeof session?.snapshotEvents === 'function' ? (session.snapshotEvents() ?? []) : []
  }
  // What one member cost and left behind, read from its own Session. The engine has no
  // run-level metering, so a run's tokens are the sum over its members. A member still
  // going is read again on each look; a settled one is read once.
  async function memberFacts(entry, member) {
    if (member.childId === undefined || member.reused === true) return
    const settled = member.outcome !== undefined
    if (settled && member.read === true) return
    try {
      const usage = await usageOfSession(ctx, member.childId)
      if (usage !== undefined) member.tokens = usageTokens(usage)
      if (!settled) return
      const events = await eventsOf(member.childId)
      const paths = new Set()
      for (const item of evidenceFromEvents({ sessionId: member.childId, events })) {
        for (const path of item.diff?.paths ?? []) paths.add(path)
        if (typeof item.artifact?.path === 'string') paths.add(item.artifact.path)
      }
      if (paths.size > 0) member.paths = [...paths].sort().slice(0, KEPT_PATHS)
      member.read = true
    } catch (error) {
      rt.warn('ds-bot: the work of a workflow member of %s could not be read: %s', entry.id, error)
    }
  }
  async function tokensOfRun(entry) {
    let total = 0
    let seen = false
    for (const member of recordOf(entry).members.values()) {
      if (member.childId === undefined) continue
      if (member.tokens === undefined || member.outcome === undefined) await memberFacts(entry, member)
      if (member.tokens === undefined) continue
      total += member.tokens
      seen = true
    }
    return seen ? total : null
  }

  // The script and its input are not kept in state.json. They are read back from the call
  // that started the run: the nearest workflow call recorded before the run began. Another
  // run's start in between means that call was its own.
  async function callOf(entry, events) {
    const start = events.findIndex(event => event?.type === 'tool-workflow/run-start' && event.data?.runId === entry.id)
    for (let index = (start === -1 ? events.length : start) - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (start !== -1 && event?.type === 'tool-workflow/run-start') return undefined
      if (event?.type !== 'tool/call' || event.data?.name !== WORKFLOW_TOOL) continue
      if (entry.callId !== undefined && event.data.callId !== entry.callId) continue
      try {
        const args = JSON.parse(event.data.arguments ?? '{}')
        entry.callId ??= typeof event.data.callId === 'string' ? event.data.callId : undefined
        return { script: text(args.script), meta: args.meta, args: args.args }
      } catch { return undefined }
    }
    return undefined
  }
  // A run this process did not watch from the start: after a restart, a plugin loaded
  // again in place, or one older than the index. Its own log says what became of it. `force`
  // reads a watched run back too, for the moment the job registry says it is over and the
  // run's last event has not been heard yet.
  async function restore(entry, force = false) {
    const record = recordOf(entry)
    if (record.whole && !force) return
    const events = await eventsOf(entry.sessionId)
    if (record.whole && !force) return
    const base = entry.at ?? Date.now()
    for (const event of events) {
      if (!RECORD_EVENTS.has(event?.type) || event.data?.runId !== entry.id) continue
      const at = atOf(event, base)
      if (event.type === 'tool-workflow/agent-start') memberStart(record, event.data, at)
      else if (event.type === 'tool-workflow/agent-end') memberEnd(record, event.data, at)
      else if (event.type === 'tool-workflow/run-end') record.ended = { status: finalStatus(record, event.data.stopReason), at }
    }
    const call = await callOf(entry, events)
    if (call !== undefined) {
      record.script = call.script
      record.args = call.args
      record.meta = call.meta
      describe(entry, call.meta)
    } else if (entry.definitionId !== undefined) {
      // A start from the interface or by name wrote no tool/call into the Session log;
      // read its script back from the definition, and keep the input the run started with.
      const def = resolveDefinition(scopesFor(entry.botId), {
        id: entry.definitionId,
        ...(entry.definitionSource === undefined ? {} : { source: entry.definitionSource }),
        ...(entry.definitionPreset === undefined ? {} : { preset: entry.definitionPreset }),
      })
      if (def !== null) {
        record.script = def.script
        record.args = entry.args ?? defaultsOf(def) ?? def.args
        record.meta = metaOfDefinition(def)
        describe(entry, record.meta)
      }
    }
    record.whole = true
    // What a resumed run took from the journal is kept on its row; the members of this
    // record were read back from the log and do not know it (workflow-journal.js).
    for (const seq of entry.reusedSeqs ?? []) {
      const member = record.members.get(seq)
      if (member !== undefined) { member.reused = true; member.read = true }
    }
    if (record.ended !== undefined) settle(entry, record.ended.status, record.ended.at)
  }

  // The job registry of this process still runs a run's job: the plugin was loaded again
  // while dsh went on. The job is fenced by the Session that owns it, so it is asked for
  // in that Session's name.
  const liveJob = (entry) => {
    if (entry.jobId === undefined) return false
    try {
      const job = ctx.get?.('jobs')?.get?.(entry.jobId, entry.sessionId)
      return job !== undefined && LIVE_JOBS.has(job.status)
    } catch { return false }
  }
  // After a start every run still marked running broke off, unless its job is still live.
  async function reconcile() {
    await rt.load()
    let changed = false
    for (const entry of runs()) {
      if (entry.status !== 'running') continue
      await restore(entry).catch(error => rt.warn('ds-bot: workflow run %s could not be read back: %s', entry.id, error))
      if (entry.status !== 'running') { changed = true; continue }
      if (!liveJob(entry)) { interrupt(entry, 'restarted'); changed = true }
    }
    // A Bot that is gone takes its finished runs with it.
    const kept = runs().filter(entry => entry.status === 'running' || rt.botOf(entry.botId) !== undefined)
    if (kept.length !== runs().length) { state.workflow.runs = kept; changed = true }
    if (changed) {
      clearTimeout(saving)
      saving = undefined
      await rt.save().catch(warn)
    }
  }
  ctx.effect(() => {
    // Once every module is in: the read-back needs the roster and the job registry.
    const timer = setTimeout(() => void reconcile().catch(error => rt.warn('ds-bot: workflow runs were not reconciled: %s', error)), 0)
    timer.unref?.()
    return () => {
      clearTimeout(timer)
      if (saving === undefined) return undefined
      clearTimeout(saving)
      saving = undefined
      return rt.save().catch(warn)
    }
  }, 'ds-bot: workflow runs')

  const summaryOf = (entry, now = Date.now()) => {
    const view = runView(entry, recordOf(entry), now)
    return {
      id: entry.id, botId: entry.botId, sessionId: entry.sessionId, name: entry.name ?? 'workflow', status: entry.status,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }), at: entry.at ?? now, ...(entry.endedAt === undefined ? {} : { endedAt: entry.endedAt }),
      number: view.phase === null ? undefined : view.phase.index + 1, count: view.phases.length, agents: view.agents.started,
      ...(entry.definitionId === undefined ? {} : { definitionId: entry.definitionId }),
      ...(entry.definitionSource === undefined ? {} : { definitionSource: entry.definitionSource }),
      ...(entry.definitionHash === undefined ? {} : { definitionHash: entry.definitionHash }),
      ...(entry.tokens === undefined ? {} : { tokens: entry.tokens }),
      ...budgetView(entry, recordOf(entry).members.values()),
      ...rt.workflowRunExtras?.(entry, recordOf(entry), false),
    }
  }

  async function stop(runId) {
    const entry = byId(text(runId))
    if (entry === undefined) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    if (entry.status !== 'running') throw Object.assign(new Error('This workflow run already ended'), { code: 'bot/invalid' })
    const jobs = ctx.get?.('jobs')
    if (entry.jobId === undefined || typeof jobs?.kill !== 'function') {
      throw Object.assign(new Error('This workflow run cannot be stopped here'), { code: 'bot/unavailable' })
    }
    // The job is fenced by the Session that owns it, so it is asked in that Session's name.
    // A run stopped while it waits at its budget says that is why it stopped.
    const atBudget = entry.budgetAsk !== undefined
    if (atBudget) entry.reason = 'budget'
    let answer
    try { answer = jobs.kill(entry.jobId, entry.sessionId, atBudget ? 'Stopped at the budget' : 'Stopped by the user') } catch { answer = 'unknown' }
    if (answer === 'requested') return summaryOf(entry)
    // The job was over already, or this process no longer knows it: the log says how it
    // really ended, and a run it does not settle was stopped all the same.
    await restore(entry, true).catch(error => rt.warn('ds-bot: workflow run %s could not be read back: %s', entry.id, error))
    if (entry.status === 'running') settle(entry, 'cancelled', Date.now(), entry.reason ?? 'stopped')
    return summaryOf(entry)
  }
  function dismiss(runId) {
    const entry = byId(text(runId))
    if (entry === undefined) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    if (entry.status === 'running') throw Object.assign(new Error('Stop the workflow run before dismissing it'), { code: 'bot/invalid' })
    if (entry.dismissed !== true) { entry.dismissed = true; persist() }
    return summaryOf(entry)
  }
  async function view(runId, { sessionId } = {}) {
    const id = text(runId)
    const known = id === undefined ? undefined : byId(id)
    let entry = known ?? (id === undefined ? undefined : lookedAt.get(id))
    if (entry === undefined && id !== undefined && ownerOf(sessionId) !== undefined) {
      // Older than the index, or started before it existed: its own Session says whose it is.
      // Looking at it adds the run to nothing, so a read-only host can look too; the run is
      // kept in memory only, so a second look sees the same run and not a fresh guess.
      const events = await eventsOf(sessionId)
      // A look that waited on this same log may have kept the run meanwhile.
      entry = entryOf(id)
      if (entry === undefined) {
        const start = events.find(event => event?.type === 'tool-workflow/run-start' && event.data?.runId === id)
        if (start === undefined) return null
        entry = { id, botId: ownerOf(sessionId), sessionId, status: 'running', by: 'model', at: atOf(start, Date.now()) }
        describe(entry, metas.get(id))
        lookedAt.set(id, entry)
        while (lookedAt.size > KEPT_RUNS) {
          const oldest = lookedAt.keys().next().value
          if (oldest === id) break
          lookedAt.delete(oldest)
          records.delete(oldest)
        }
      }
    }
    if (entry === undefined) return null
    const watched = recordOf(entry).whole
    await restore(entry).catch(error => rt.warn('ds-bot: workflow run %s could not be read back: %s', entry.id, error))
    // A run that only the log knows, with no live job behind it, is not going any more.
    if (entry.status === 'running' && (entry !== known || (!watched && !liveJob(entry)))) interrupt(entry, 'restarted')
    const record = recordOf(entry)
    // Tokens and files come from the members' own Sessions, read once per settled member;
    // a member still going is read again on each look.
    const tokens = await tokensOfRun(entry).catch(() => null)
    if (tokens !== null) entry.tokens = tokens
    const shape = runView(entry, record)
    return {
      ...summaryOf(entry),
      ...(entry.description === undefined ? {} : { description: entry.description }),
      ...(entry.whenToUse === undefined ? {} : { whenToUse: entry.whenToUse }),
      ...(entry.definitionId === undefined ? {} : { definitionId: entry.definitionId }),
      ...(entry.definitionSource === undefined ? {} : { definitionSource: entry.definitionSource }),
      ...(entry.definitionPreset === undefined ? {} : { definitionPreset: entry.definitionPreset }),
      ...(entry.definitionHash === undefined ? {} : { definitionHash: entry.definitionHash }),
      ...(entry.dismissed === true ? { dismissed: true } : {}),
      ...(record.script === undefined ? {} : { script: record.script.length > SCRIPT_MAX ? `${record.script.slice(0, SCRIPT_MAX)}\n…` : record.script }),
      ...((entry.args ?? record.args) === undefined ? {} : { args: entry.args ?? record.args }),
      phase: shape.phase, phases: shape.phases, agents: shape.agents, ms: shape.ms,
      log: record.log.slice(-KEPT_LOG),
      artifacts: [...new Set([...record.members.values()].flatMap(member => member.paths ?? []))].sort().slice(0, KEPT_PATHS),
      ...rt.workflowRunExtras?.(entry, record, true),
    }
  }

  // The meta the run was started with, when the call that started it is known: it is what
  // a rerun and a saved definition reuse. The phases on screen are not the same thing, since
  // they also hold phases the script never declared.
  const startedMeta = (entry) => {
    const meta = recordOf(entry).meta
    return meta !== null && typeof meta === 'object' && text(meta.name) !== undefined && text(meta.description) !== undefined ? meta : undefined
  }
  const seenPhases = run => (run.phases ?? []).map(phase => ({ title: phase.title, ...(phase.detail === undefined ? {} : { detail: phase.detail }) }))
  const keptPhases = (kept, run) => (kept === undefined ? seenPhases(run) : (Array.isArray(kept.phases) ? kept.phases : []))

  async function saveFromRun({ runId, sessionId, name, description, whenToUse, budget, overwrite } = {}) {
    const run = await view(runId, { sessionId })
    if (run === null) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    // The definition keeps the ceiling this run had unless the save says otherwise: `null`
    // saves it without one, a number saves that one.
    if (budget !== undefined && budget !== null && cleanBudget(budget) === undefined) {
      throw Object.assign(new Error('A workflow budget is a whole number of tokens above zero'), { code: 'bot/invalid' })
    }
    const keptBudget = budget === undefined ? cleanBudget(run.budget) : cleanBudget(budget)
    const entry = entryOf(run.id)
    const kept = entry === undefined ? undefined : startedMeta(entry)
    const result = await saveDefinition(definitionsDir(), {
      name: text(name) ?? kept?.name ?? run.name,
      description: typeof description === 'string' ? description : kept?.description ?? run.description,
      whenToUse: typeof whenToUse === 'string' ? whenToUse : kept?.whenToUse ?? run.whenToUse,
      phases: keptPhases(kept, run),
      // A saved definition declares its input as parameters with these values as defaults;
      // the header never carries the old run's `args` again.
      args: run.args,
      ...(keptBudget === undefined ? {} : { budget: keptBudget }),
      script: run.script,
    }, { overwrite: overwrite === true })
    if (result.saved === true) {
      const entry = entryOf(run.id)
      if (entry !== undefined) {
        entry.definitionId = result.definition.id
        persist()
      }
    }
    return result
  }

  // One start goes through DSH's `workflow` tool, so the run stays a DSH job and its
  // events stay `tool-workflow/*`. `intent` is what the index keeps about the start: the
  // definition, its source and hash, and the input the run actually used.
  async function startRun({ botId, sessionId, agent, script, meta, args, intent }) {
    const bot = rt.botOf(botId)
    if (bot === undefined) throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    // A Bot on a local agent runs the CLI's own tools; it has no workflow tool to call.
    if (rt.isLocalAgentSession?.(sessionId) === true || rt.localAgentOf?.(bot) !== undefined) {
      throw Object.assign(new Error(LOCAL_AGENT), { code: 'bot/invalid' })
    }
    // A resume is registered for the Session just before its call goes out, and the engine
    // takes the registration at that start (workflow-journal.js). While one is on its way
    // no other start may use that Session.
    if (intent?.resume !== undefined) rt.workflowJournalRegister?.(sessionId, intent.resume)
    else if (rt.workflowJournalPending?.(sessionId) === true) {
      throw Object.assign(new Error('A resumed workflow is starting in this chat. Try again in a moment.'), { code: 'bot/busy' })
    }
    const target = agent ?? (sessionId === undefined ? undefined : await rt.resolveAgent?.(sessionId))
    if (target === undefined) {
      rt.workflowJournalRelease?.(sessionId, intent?.resume?.fromRunId)
      throw Object.assign(new Error('This Bot cannot start a workflow right now'), { code: 'bot/unavailable' })
    }
    const tools = ctx.get?.('tools')
    if (typeof tools?.execute !== 'function') {
      rt.workflowJournalRelease?.(sessionId, intent?.resume?.fromRunId)
      throw Object.assign(new Error('Workflow execution is unavailable'), { code: 'bot/unavailable' })
    }
    const callId = ['wf-start', randomUUID()].join('-')
    const permit = approveStart(sessionId, callId, intent)
    rt.workflowBudgetArm?.(sessionId, callId, script, intent?.budget)
    const payload = { script, meta, ...(args !== undefined ? { args } : {}), run_in_background: true }
    const request = {
      calls: [{ type: 'tool-call', id: callId, name: WORKFLOW_TOOL, arguments: JSON.stringify(payload) }],
      signal: new AbortController().signal,
      agent: target,
    }
    const dispatch = tools.execute.bind(tools)
    let batch
    // A start that does not reach the engine leaves no budget behind for a later one.
    const unspent = () => { drop(permit); rt.workflowBudgetForget?.(sessionId, callId) }
    try {
      batch = await dispatch(request)
    } catch (error) {
      unspent()
      rt.workflowJournalRelease?.(sessionId, intent?.resume?.fromRunId)
      throw error
    }
    const outcome = batch?.results?.[0]?.result
    if (outcome === undefined || outcome.isError === true) {
      unspent()
      rt.workflowJournalRelease?.(sessionId, intent?.resume?.fromRunId)
      throw Object.assign(new Error(outcome?.error?.message ?? 'Could not start the workflow'), { code: 'bot/invalid' })
    }
    const startedId = text(outcome.value?.runId)
    const started = startedId === undefined ? undefined : byId(startedId)
    if (started !== undefined) {
      started.by = intent?.by === 'model' ? 'model' : 'user'
      if (intent?.definitionId !== undefined) started.definitionId = intent.definitionId
      if (intent?.definitionSource !== undefined) started.definitionSource = intent.definitionSource
      if (intent?.definitionPreset !== undefined) started.definitionPreset = intent.definitionPreset
      if (intent?.definitionHash !== undefined) started.definitionHash = intent.definitionHash
      if (intent?.args !== undefined) started.args = intent.args
      if (cleanBudget(intent?.budget) !== undefined) started.budget = cleanBudget(intent.budget)
      persist()
      return summaryOf(started)
    }
    return {
      id: startedId ?? '', botId, sessionId,
      name: meta.name, status: 'running', at: Date.now(), count: meta.phases?.length ?? 0, agents: 0,
      ...(intent?.definitionId === undefined ? {} : { definitionId: intent.definitionId }),
      ...(intent?.definitionSource === undefined ? {} : { definitionSource: intent.definitionSource }),
      ...(intent?.definitionHash === undefined ? {} : { definitionHash: intent.definitionHash }),
      ...(cleanBudget(intent?.budget) === undefined ? {} : { budget: cleanBudget(intent.budget) }),
    }
  }

  async function runAgain({ runId, sessionId, definitionId, botId, args, source, preset, budget } = {}) {
    if (text(definitionId) === undefined) return startFromRun(runId, { sessionId, args, budget })
    let targetBotId = text(botId) ?? ownerOf(text(sessionId))
    const sourceEntry = text(runId) === undefined ? undefined : byId(text(runId))
    targetBotId ??= sourceEntry?.botId
    if (targetBotId === undefined || rt.botOf(targetBotId) === undefined) {
      throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    }
    const def = resolveDefinition(scopesFor(targetBotId), { id: text(definitionId), source: text(source), preset: text(preset) })
    if (def === null) throw Object.assign(new Error('Saved workflow not found'), { code: 'bot/not-found' })
    const prepared = prepareArgs(def, args)
    if (prepared.problem !== undefined) {
      throw Object.assign(new Error(`The workflow "${def.name}" did not start: ${prepared.problem}.`), { code: 'bot/invalid' })
    }
    // The header is read as the run starts, so a budget changed before it takes effect.
    const runBudget = cleanBudget(budget) ?? cleanBudget(def.budget)
    return startFrom({
      targetBotId,
      script: def.script,
      meta: metaOfDefinition(def),
      runArgs: prepared.args,
      intent: {
        definitionId: def.id,
        definitionSource: def.source,
        ...(def.preset === undefined ? {} : { definitionPreset: def.preset }),
        definitionHash: def.hash,
        ...(prepared.args === undefined ? {} : { args: prepared.args }),
        ...(runBudget === undefined ? {} : { budget: runBudget }),
        by: 'user',
      },
    })
  }

  // A start from one of a Bot's own runs: again from the script it ran (the Bot that ran it,
  // with the input it used), or resuming it (workflow-journal.js). `intent` adds what the
  // index keeps about a resume on top of the definition's facts.
  async function startFromRun(runId, { sessionId, args, budget, intent: extra } = {}) {
    // A run is run again by the Bot that ran it: its script and input belong to that Bot's
    // workspace, so a caller does not choose another Bot for them.
    const run = await view(runId, { sessionId })
    if (run === null) throw Object.assign(new Error('This workflow run is no longer kept'), { code: 'bot/stale' })
    // The script as it was called, not the view's shortened copy: a resume needs every byte.
    const whole = rt.workflowRunRecord?.(run.id)?.script
    const script = typeof whole === 'string' ? whole : run.script
    if (typeof script !== 'string' || script.trim() === '') {
      throw Object.assign(new Error('The script is no longer available'), { code: 'bot/invalid' })
    }
    // Again with the input that run used, never the definition's current defaults.
    const runArgs = args !== undefined ? args : run.args
    const entry = entryOf(run.id)
    const kept = entry === undefined ? undefined : startedMeta(entry)
    const phases = keptPhases(kept, run)
    const meta = kept ?? {
      name: text(run.name) ?? 'workflow',
      description: text(run.description) ?? text(run.name) ?? 'workflow',
      ...(text(run.whenToUse) === undefined ? {} : { whenToUse: text(run.whenToUse) }),
      ...(phases.length > 0 ? { phases } : {}),
    }
    // A run from a definition takes that definition's budget as it is now, and keeps the
    // one it had only when the definition is gone; a script without a definition takes the
    // Bot's default as it is now. A budget named for this run wins over both.
    let runBudget = cleanBudget(budget)
    if (runBudget === undefined && run.definitionId !== undefined) {
      const def = resolveDefinition(scopesFor(run.botId), {
        id: run.definitionId,
        ...(run.definitionSource === undefined ? {} : { source: run.definitionSource }),
        ...(run.definitionPreset === undefined ? {} : { preset: run.definitionPreset }),
      })
      runBudget = def === null ? cleanBudget(run.budget) : cleanBudget(def.budget)
    } else if (runBudget === undefined) runBudget = botBudgetOf(run.botId)
    const intent = {
      ...(run.definitionId === undefined ? {} : { definitionId: run.definitionId }),
      ...(run.definitionSource === undefined ? {} : { definitionSource: run.definitionSource }),
      ...(run.definitionPreset === undefined ? {} : { definitionPreset: run.definitionPreset }),
      ...(run.definitionHash === undefined ? {} : { definitionHash: run.definitionHash }),
      ...(runArgs === undefined ? {} : { args: runArgs }),
      ...(runBudget === undefined ? {} : { budget: runBudget }),
      by: 'user',
      ...extra,
    }
    return startFrom({ targetBotId: run.botId, script, meta, runArgs, intent })
  }

  async function startFrom({ targetBotId, script, meta, runArgs, intent }) {
    const bot = rt.botOf(targetBotId)
    if (bot === undefined) throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    const targetSessionId = rt.chatOf?.(targetBotId)
    if (targetSessionId === undefined) throw Object.assign(new Error('This Bot cannot start a workflow right now'), { code: 'bot/unavailable' })
    return startRun({ botId: targetBotId, sessionId: targetSessionId, script, meta, args: runArgs, intent })
  }

  // The binding a scheduled task saves: the definition it names is resolved now and its
  // input is checked against the declaration, so a task never stores a definition it
  // could not have started at that moment.
  const scheduleBinding = (botId, input = {}) => {
    const bot = botId === undefined ? undefined : rt.botOf?.(botId)
    if (bot === undefined) throw Object.assign(new Error('Bot not found'), { code: 'bot/not-found' })
    if (bot.archived === true) throw Object.assign(new Error(`${bot.name} is archived, so it takes no new work. Restore it on its card before you schedule a workflow for it.`), { code: 'bot/invalid' })
    const name = text(input?.name)
    const id = text(input?.id)
    if (name === undefined && id === undefined) throw Object.assign(new Error('Name the workflow to schedule'), { code: 'bot/invalid' })
    const source = input?.source === undefined ? undefined : String(input.source)
    if (source !== undefined && !WORKFLOW_SOURCES.includes(source)) throw Object.assign(new Error('Unknown workflow source'), { code: 'bot/invalid' })
    const preset = text(input?.preset)
    const def = resolveDefinition(scopesFor(botId), { name, id, source, preset })
    if (def === null) throw Object.assign(new Error('No such workflow was found'), { code: 'bot/not-found' })
    const prepared = prepareArgs(def, input?.args)
    if (prepared.problem !== undefined) {
      throw Object.assign(new Error(`The workflow "${def.name}" cannot run with these parameters: ${prepared.problem}.`), { code: 'bot/invalid' })
    }
    return {
      workflow: {
        name: def.name,
        ...(prepared.args === undefined ? {} : { args: prepared.args }),
      },
      definitionId: def.id,
      source: def.source,
      ...(def.preset === undefined ? {} : { preset: def.preset }),
      hash: def.hash,
    }
  }

  // A due scheduled task that is bound to a workflow starts here, with the same path the
  // interface's run-again uses, so the run stays a DSH job and its events stay
  // `tool-workflow/*`. A start the model asks for never reaches this path. `problem` is
  // what the Bot is told in the chat instead of a start.
  async function startScheduled({ botId, sessionId, agent, binding, beforeStart } = {}) {
    const bot = botId === undefined ? undefined : rt.botOf?.(botId)
    if (bot === undefined) return { problem: 'The Bot of this scheduled task no longer exists.' }
    // An archived Bot takes no new work. The listener writes the reason into the chat
    // itself, so the Bot is not woken to say it at every tick.
    if (bot.archived === true) return { archived: true, bot: bot.name }
    const saved = binding?.workflow
    const def = resolveDefinition(scopesFor(botId), {
      id: text(binding?.definitionId),
      source: text(binding?.source),
      preset: text(binding?.preset),
    })
    if (def === null) {
      return { problem: `The definition file of "${text(saved?.name) ?? 'the workflow'}" is gone.` }
    }
    const changed = typeof binding?.hash === 'string' && def.hash !== binding.hash
    // A product recipe moves with the package; a project or global file that changed no
    // longer matches what the task was saved against.
    if (changed && def.source !== 'product') {
      return { problem: `The definition file of "${def.name}" changed after this scheduled task was saved.` }
    }
    const prepared = prepareArgs(def, saved?.args)
    if (prepared.problem !== undefined) {
      return { problem: `The workflow "${def.name}" did not start: ${prepared.problem}.` }
    }
    const target = agent ?? (sessionId === undefined ? undefined : await rt.resolveAgent?.(sessionId))
    if (target === undefined) return { problem: 'This Bot cannot start a workflow right now.' }
    // The conversation says what changed before the run exists.
    if (changed && def.source === 'product' && typeof beforeStart === 'function') beforeStart(def.name)
    try {
      const started = await startRun({
        botId, sessionId, agent: target,
        script: def.script, meta: metaOfDefinition(def), args: prepared.args,
        intent: {
          definitionId: def.id,
          definitionSource: def.source,
          ...(def.preset === undefined ? {} : { definitionPreset: def.preset }),
          definitionHash: def.hash,
          ...(prepared.args === undefined ? {} : { args: prepared.args }),
          ...(cleanBudget(def.budget) === undefined ? {} : { budget: cleanBudget(def.budget) }),
          by: 'user',
        },
      })
      return {
        started,
        name: def.name,
        hash: def.hash,
        changed: changed && def.source === 'product',
      }
    } catch (error) {
      return { problem: error?.message ?? 'The workflow could not start.' }
    }
  }

  const clip = (value, max = 160) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const paramsLine = params => Object.entries(params ?? {}).map(([name, spec]) => {
    const bits = [spec.type ?? 'value']
    if (spec.required === true) bits.push('required')
    if (Object.hasOwn(spec, 'default')) bits.push(`default ${JSON.stringify(spec.default)}`)
    return `${name} (${bits.join(', ')})`
  }).join(', ')
  // One mounted workflow on one line: name, description, when to use, and its parameters.
  const viewLine = (view, { withOrigin = false } = {}) => {
    let line = `- ${view.name}${view.description === undefined || view.description === '' ? '' : ` — ${clip(view.description)}`}`
    if (view.whenToUse !== undefined) line += `. When: ${clip(view.whenToUse)}`
    if (view.params !== undefined) line += `. Parameters: ${clip(paramsLine(view.params))}`
    const shownHash = view.changed === true && view.currentHash !== undefined ? view.currentHash : view.hash
    if (withOrigin) line += `. Source: ${view.source}${view.preset === undefined ? '' : ` (${view.preset})`}. Hash: ${shownHash}`
    if (view.changed === true) line += '. File changed'
    if (view.valid !== true) {
      line += view.invalidReason === 'missing'
        ? '. File missing: mount it again'
        : view.invalidReason === 'no preset'
          ? '. Product recipe: this Bot does not record its professional preset'
          : view.invalidReason === 'preset'
            ? '. Product recipe: another professional preset'
            : `. File changed${view.currentHash === undefined ? '' : ` (now ${view.currentHash})`}: mount it again`
    }
    return `${line}.`
  }
  // The `bot-workflow` prompt segment: the calling rules and the smallest script template,
  // only for a model Bot whose Session has the workflow tool. The eight team-rule sections
  // stay as they are, and a group Session gets neither this nor `bot-workflows`.
  function workflowRulesText(sessionId, agent) {
    const botId = botIdOfSession(sessionId)
    if (botId === undefined || rt.botOf?.(botId) === undefined) return ''
    if (rt.groupOwners?.has(sessionId) || rt.taskOwners?.get(sessionId)?.roomId !== undefined) return ''
    if (rt.isLocalAgentSession?.(sessionId) === true || rt.localAgentOf?.(rt.botOf(botId)) !== undefined) return ''
    return workflowToolVisible(agent) ? WORKFLOW_RULES : ''
  }

  // The `bot-workflows` prompt segment: only a Bot that has the workflow tool and is not in
  // a group sees it, and only while something is mounted. Always-mounted workflows take one
  // line each; catalog ones are only a count, and the Bot lists them with `workflow_list`.
  function workflowSectionText(sessionId) {
    const botId = botIdOfSession(sessionId)
    if (botId === undefined) return ''
    if (rt.groupOwners?.has(sessionId) || rt.taskOwners?.get(sessionId)?.roomId !== undefined) return ''
    const bot = rt.botOf?.(botId)
    if (bot === undefined) return ''
    if (rt.isLocalAgentSession?.(sessionId) === true || rt.localAgentOf?.(bot) !== undefined) return ''
    const views = mountViews(botId)
    if (views.length === 0) return ''
    const lines = views.filter(view => view.mode === 'always' && view.valid).map(view => viewLine(view))
    const catalog = views.filter(view => view.mode === 'catalog').length
    if (catalog > 0) lines.push(`${catalog} more mounted: call workflow_list.`)
    return lines.length === 0 ? '' : ['# Workflows', ...lines].join('\n')
  }

  // The tools themselves are defined in tools.js with the rest of the team tools; these
  // are what they call, so the mask that keeps group Sessions from them stays in one place.
  async function workflowListTool(exec) {
    const sessionId = sessionOf(exec.agent)
    const botId = ownerOf(sessionId)
    const bot = botId === undefined ? undefined : rt.botOf(botId)
    if (bot === undefined) return 'Only Bots on the team can mount workflows.'
    const views = mountViews(botId)
    if (views.length === 0) return 'No workflows are mounted on this Bot.'
    return [`Workflows mounted on ${bot.name}:`, ...views.map(view => viewLine(view, { withOrigin: true }))].join('\n')
  }
  async function workflowRunTool(args, exec) {
    const sessionId = sessionOf(exec.agent)
    const botId = ownerOf(sessionId)
    const bot = botId === undefined ? undefined : rt.botOf(botId)
    if (bot === undefined) throw new Error('Only Bots on the team run workflows.')
    if (rt.isLocalAgentSession?.(sessionId) === true || rt.localAgentOf?.(bot) !== undefined) throw new Error(LOCAL_AGENT)
    const name = text(args?.name)
    if (name === undefined) throw new Error('Name the workflow to run.')
    const ready = readinessOf(botId, name, args?.args)
    if (ready.problem !== undefined) throw new Error(ready.problem)
    const started = await startRun({
      botId, sessionId, agent: exec.agent,
      script: ready.def.script, meta: metaOfDefinition(ready.def), args: ready.args,
      intent: {
        definitionId: ready.def.id,
        definitionSource: ready.def.source,
        ...(ready.def.preset === undefined ? {} : { definitionPreset: ready.def.preset }),
        definitionHash: ready.def.hash,
        ...(ready.args === undefined ? {} : { args: ready.args }),
        ...(cleanBudget(ready.def.budget) === undefined ? {} : { budget: cleanBudget(ready.def.budget) }),
        by: 'model',
      },
    })
    return `Started the workflow "${ready.def.name}" in the background; run ${started.id}. Its result comes back to this chat when it finishes.`
  }

  const definitionView = (botId, body = {}) => resolveDefinition(scopesFor(botId), {
    ...(text(body.id) === undefined ? {} : { id: text(body.id) }),
    ...(text(body.name) === undefined ? {} : { name: text(body.name) }),
    ...(body.source === undefined ? {} : { source: String(body.source) }),
    ...(text(body.preset) === undefined ? {} : { preset: text(body.preset) }),
  })
  const removeDefinitionFor = (botId, body = {}) => {
    writeCheck()
    const scopes = scopesFor(botId)
    const def = definitionView(botId, body)
    if (def === null) throw Object.assign(new Error('Saved workflow not found'), { code: 'bot/not-found' })
    if (def.source === 'product') throw Object.assign(new Error('The workflows that ship with Anbot are read-only'), { code: 'bot/invalid' })
    const scope = scopes.find(item => item.source === def.source && item.preset === def.preset)
    return removeDefinition(scope.dir, def.id)
  }

  const keptRuns = ({ botId } = {}) => runs().filter(entry => rt.botOf(entry.botId) !== undefined && (botId === undefined || entry.botId === botId))
  Object.assign(rt, {
    workflowRunsActive: sessionId => runs().some(entry => entry.status === 'running' && entry.sessionId === sessionId),
    workflowLiveView: () => keptRuns().filter(entry => entry.status === 'running' || (ATTENTION.has(entry.status) && entry.dismissed !== true)).slice(0, KEPT_LIVE).map(entry => summaryOf(entry)),
    workflowRunsView: (options) => keptRuns(options).slice(0, KEPT_LIST).map(entry => summaryOf(entry)),
    workflowRunView: view,
    workflowRunStop: stop,
    workflowRunDismiss: dismiss,
    workflowRunSave: saveFromRun,
    workflowRunAgain: runAgain,
    workflowDefinitionsView: ({ botId } = {}) => listScopedDefinitions(scopesFor(text(botId))),
    workflowDefinitionView: (id, body = {}) => definitionView(text(body?.botId), { ...body, id: text(id) ?? body?.id }),
    workflowDefinitionRemove: bodyOrId => removeDefinitionFor(
      typeof bodyOrId === 'object' && bodyOrId !== null ? bodyOrId.botId : undefined,
      typeof bodyOrId === 'object' && bodyOrId !== null ? bodyOrId : { id: bodyOrId },
    ),
    workflowMountsView: botId => mountViews(text(botId)),
    workflowMount: mountWorkflow,
    workflowUnmount: unmountWorkflow,
    workflowScheduleBinding: scheduleBinding,
    workflowScheduleStart: startScheduled,
    // A host start puts its own call id in the approved map before dispatching; a model
    // call never does. The scheduled-reminder guard reads this to let the host's start
    // through while refusing every model start in the same turn.
    workflowStartIsApproved: (sessionId, callId) => typeof callId === 'string' && approved.has(keyOf(sessionId, callId)),
    workflowListTool,
    workflowRunTool,
    workflowSectionText,
    workflowRulesText,
    workflowPresetMounts: presetMounts,
    workflowRunCallDetail: (sessionId, callId, detail) => (detail === undefined
      ? runDetails.get(keyOf(sessionId, callId))?.detail
      : keepFor(runDetails, keyOf(sessionId, callId), { detail })),
    // The subagents of the runs on record: a stopped chat turn leaves them to their job.
    workflowChildIds: () => new Set([...records.values()].flatMap(record => [...record.members.values()].map(member => member.childId)).filter(childId => typeof childId === 'string')),
    // A start asked for from the interface: the call with that id in that Session runs without asking.
    workflowApproveStart: (sessionId, callId, definitionId) => { approveStart(sessionId, callId, definitionId === undefined ? {} : { definitionId }) },
    // What the journal and the question modules need of the runs (workflow-journal.js,
    // workflow-escalate.js): the index row and the live record of a run, its save, a start
    // from a run, and the rules for where a Session may start one.
    // A run the index dropped may still be in memory because a full view looked at it.
    workflowRunEntry: entryOf,
    workflowRunRecord: (runId) => {
      const entry = entryOf(runId)
      return entry === undefined ? undefined : recordOf(entry)
    },
    // What the budget half of a run record needs from this module (workflow-budget.js).
    workflowRunEntryOf: byId,
    workflowRunPersist: persist,
    workflowStart: startRun,
    workflowRunStartFrom: startFromRun,
    workflowStartable: startable,
    workflowOwned: owned,
    workflowOwnerOf: ownerOf,
    workflowUnderBot: underBot,
  })
}
