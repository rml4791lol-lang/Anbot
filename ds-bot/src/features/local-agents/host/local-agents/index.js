// Local agents: ordinary Bots whose model route is a local agent CLI (Devin
// CLI, Claude Code, Codex, ACP agents). install() scans for the CLIs, registers
// one DSH LLM adapter for the routes it found, keeps the custom agents and the
// Session→CLI-session map in state, and serves the Settings page.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { serviceOf } from '../../../../host/services.js'
import { splitRef } from '../../../../host/text.js'
import { output } from '../../../../shared/tool-fields.js'
import { LocalAgentAdapter } from './adapter.js'
import { AcpEngine } from './acp.js'
import { CodexEngine } from './codex.js'
import { ClaudeEngine } from './claude.js'
import { ENGINES, confirmsPromptStop, customRoute, engineOf as engineOfRoute, hasSecretRefs, isLocalAgentRoute, secretNameOf, signInFor, signedInFor, validateCustom, validateOverride } from './engines.js'
import { findEngineExecutable, findExecutable, probeEnv, probeSignIn, probeVersion, refreshSearchDirs } from './discover.js'

const SIGNED_IN_TTL_MS = 60_000
const SIGNED_IN_RETRY_MS = 20_000
const VERSION_FAIL_TTL_MS = 30_000

// The preset a Session runs on: its group's, else its Bot's, else DSH's default — the one
// a Bot without a preset of its own is shown with (permissions.js keeps it applied to the
// Session). A hard-coded workspace-write made a local agent open in a stricter mode than
// the setting the user saw, so its tool calls went through the CLI's permission prompt
// instead of the mode they asked for (#1539).
export function presetOf(rt, sessionId) {
  const bot = rt.botOf(rt.selfOf(sessionId))
  const room = rt.roomOf(rt.groupOwners.get(sessionId)?.roomId ?? rt.taskOwners?.get(sessionId)?.roomId)
  // Approval review is DS Bot's own policy, not a sandbox preset: the Session
  // runs on workspace-write while the review policy does the asking.
  const permission = room?.permission ?? bot?.permission ?? rt.permissionCatalog?.()?.defaultPreset ?? 'workspace-write'
  return permission === 'review' ? 'workspace-write' : permission
}

const spawnEngine = (kind, route, spec) => (kind === 'acp' ? new AcpEngine(route, spec, { findExecutable })
  : kind === 'codex' ? new CodexEngine(route, spec, { findExecutable })
    : new ClaudeEngine(route, spec, { findExecutable }))

// A secret named in an agent's environment is written as `$DSH_SECRET_<NAME>`, as a
// Bot's own shell sees it; the host fills it in, so the value never sits in the team
// file or in anything the page shows. The Bot the session speaks for must be allowed
// to use it: a secret granted to another Bot, or one that does not exist, is reported
// the same way, so the reply never says whether a secret by that name exists.
// `envOf` is read at every start, so a grant taken away since the driver was made
// fails the next start instead of handing the old value to a new process.
export function secretEnvOf(spec, rt, sessionId) {
  if (spec === undefined || !hasSecretRefs(spec)) return { env: spec?.env ?? {}, envOf: undefined }
  return {
    env: spec.env,
    envOf: () => {
      if (sessionId === undefined) return withoutSecretRefs(spec.env)
      const botId = rt.selfOf?.(sessionId)
      return Object.fromEntries(Object.entries(spec.env ?? {}).map(([key, value]) => {
        const name = secretNameOf(value)
        if (name === undefined) return [key, value]
        if (botId === undefined || rt.canUseSecret?.(name, botId) !== true) throw new Error(`Missing secret "${name}" referenced as $DSH_SECRET_${name}`)
        return [key, rt.secretValue(name)]
      }))
    },
  }
}

// A probe serves no Bot: the variables that name secrets are left out of it
// rather than answered with one Bot's token.
export const withoutSecretRefs = env => Object.fromEntries(Object.entries(env ?? {}).filter(([, value]) => secretNameOf(value) === undefined))

export const spawnEngineWithSecrets = rt => (kind, route, spec, options) => spawnEngine(kind, route, {
  ...spec,
  ...secretEnvOf(spec, rt, options?.sessionId),
})

export function install(rt, { probeSignIn: checkSignIn = probeSignIn, probeVersion: checkVersion = probeVersion, now = Date.now } = {}) {
  const { ctx, state } = rt
  // state.localAgents is replaced by the state load after install; read it
  // each time instead of holding the pre-load object.
  const store = () => {
    const live = state.localAgents ??= { custom: [], sessions: {} }
    live.custom ??= []
    live.sessions ??= {}
    return live
  }

  const customAgents = () => store().custom
  // What the user changed about each agent, by route. Kept out of the state until
  // something is set, so a team nobody configured keeps the shape it had.
  const overrides = () => store().overrides ?? {}
  const writableOverrides = () => (store().overrides ??= {})
  const customRouteId = () => store().custom.map(agent => customRoute(agent.id))
  const allRoutes = () => [...Object.keys(ENGINES), ...customRouteId()]
  // The spec a route runs with, overrides included. A route the user pointed at a
  // command of their own counts as found even when the built-in scan misses it.
  const specOf = route => engineOfRoute(route, customAgents(), overrides())
  // The version each route last worked at, by route. Kept in the state: a CLI that was
  // upgraded while Anbot was closed still has to read as a change, not as the new normal.
  const versions = () => store().versions ?? {}
  const writableVersions = () => (store().versions ??= {})
  const saveState = () => { void Promise.resolve(rt.save?.()).catch(() => {}) }

  // Every Session a Bot speaks through, including its earlier parts and tasks.
  const sessionIdsOf = (botId) => {
    const bot = rt.botOf?.(botId)
    if (bot === undefined) return []
    return [bot.id, bot.sessionId, ...(bot.segments ?? []).map(segment => segment.sessionId), ...(bot.tasks ?? []).map(task => task.sessionId), ...(rt.groupSessionsOf?.(botId) ?? [])]
      .filter(id => typeof id === 'string')
  }

  // Only CLIs found on this machine get a route; the scan result feeds the page.
  const found = new Map()
  let nextProbeEpoch = 0
  let disposed = false
  async function scan() {
    await refreshSearchDirs()
    if (disposed) return []
    for (const route of Object.keys(ENGINES)) {
      const spec = specOf(route) ?? ENGINES[route]
      const path = findEngineExecutable(spec, findExecutable)
      if (path === undefined) found.delete(route)
      else if (found.get(route)?.path !== path) found.set(route, { route, name: spec.name, path, version: undefined, signIn: signInFor(spec, path) })
    }
    applyRoutes()
    return [...found.values()]
  }
  async function probeVersions({ force = false } = {}) {
    await Promise.all([...found.values()].map(async (entry) => {
      if (!force && entry.version !== undefined) return
      if (!force && entry.versionFailedAt !== undefined && now() - entry.versionFailedAt < VERSION_FAIL_TTL_MS) return
      if (force || entry.versionProbe === undefined) {
        const epoch = ++nextProbeEpoch
        entry.versionEpoch = epoch
        entry.versionAbort?.abort()
        const controller = new AbortController()
        entry.versionAbort = controller
        const spec = specOf(entry.route) ?? ENGINES[entry.route]
        const probe = Promise.resolve()
          .then(() => checkVersion(entry.path, spec.version ?? ['--version'], probeEnv(spec.env ?? {}), { signal: controller.signal }))
          .catch(() => undefined)
          .then((result) => {
            if (entry.versionEpoch !== epoch || entry.versionProbe !== probe || found.get(entry.route) !== entry) return
            if (result?.version !== undefined) {
              entry.version = result.version
              delete entry.versionFailedAt
            } else {
              if (force) entry.version = undefined
              entry.versionFailedAt = now()
            }
          })
          .finally(() => {
            if (entry.versionProbe === probe) {
              delete entry.versionProbe
              delete entry.versionAbort
            }
          })
        entry.versionProbe = probe
      }
      while (entry.versionProbe !== undefined) {
        await entry.versionProbe
      }
    }))
  }
  // The version a route changed from, when `--version` answers with a different one than
  // the version this route last worked at. Its sign-in prompt and output may have moved
  // with the CLI, so the route needs a recheck rather than a quiet `ok` (#44).
  function driftOf(entry) {
    const known = versions()[entry.route]
    if (known === undefined || entry.version === undefined || known.version === entry.version) return null
    return { from: known.version, to: entry.version }
  }

  // One route's health: the four states the page has always shown, plus the version change
  // this adds. A changed CLI is `version-drift` and never `ok` until a recheck accepts the
  // version it now reports (noteVersion).
  function healthOf(entry) {
    if (entry.installed === false) return 'missing'
    if (driftOf(entry) !== null) return 'version-drift'
    if (entry.signedIn === false) return 'signed-out'
    return entry.signedIn === true ? 'ok' : 'unknown'
  }
  const versionView = entry => ({ version: entry.version ?? null, versionDrift: driftOf(entry), health: healthOf(entry) })

  // Records the version a route works at. The first one met is taken as the version it works
  // at; a different one is reported as a change; and only a recheck (the page's refresh) that
  // finds the route still usable accepts the new one and clears the change. So a version that
  // drifted back needs no recheck at all. A refused probe records nothing: without a version
  // there is no dimension to compare, and the four states decide on their own.
  function noteVersion(entry, { recheck = false } = {}) {
    if (entry.version === undefined || entry.installed === false) return
    const known = versions()[entry.route]
    if (known === undefined) {
      writableVersions()[entry.route] = { version: entry.version, at: now() }
      saveState()
      return
    }
    if (known.version === entry.version) {
      if (known.changed === undefined) return
      delete known.changed
      saveState()
      return
    }
    if (known.changed?.to !== entry.version) {
      known.changed = { to: entry.version, at: now() }
      saveState()
      return
    }
    if (!recheck || entry.signedIn === false) return
    known.version = entry.version
    known.at = now()
    delete known.changed
    saveState()
  }

  // Asked only when the list of CLIs is about to show, never at start or for a menu.
  async function probeSignIns({ force = false } = {}) {
    await Promise.all([...found.values()].map(async (entry) => {
      const check = signedInFor(specOf(entry.route) ?? ENGINES[entry.route], entry.path)
      if (check === undefined) {
        entry.signedIn = null
        return
      }
      if (!force) {
        const ttl = entry.signedIn === null ? SIGNED_IN_RETRY_MS : SIGNED_IN_TTL_MS
        if (entry.signedIn !== undefined && now() - entry.signedInAt < ttl) return
      }
      if (force || entry.signInProbe === undefined) {
        const epoch = ++nextProbeEpoch
        entry.signInEpoch = epoch
        entry.signInAbort?.abort()
        const controller = new AbortController()
        entry.signInAbort = controller
        const probe = Promise.resolve()
          .then(() => checkSignIn(entry.path, check, { signal: controller.signal }))
          .catch(() => null)
          .then((result) => {
            if (entry.signInEpoch !== epoch || entry.signInProbe !== probe || found.get(entry.route) !== entry) return
            entry.signedIn = result
            entry.signedInAt = now()
          })
          .finally(() => {
            if (entry.signInProbe === probe) {
              delete entry.signInProbe
              delete entry.signInAbort
            }
          })
        entry.signInProbe = probe
      }
      while (entry.signInProbe !== undefined) {
        await entry.signInProbe
      }
    }))
  }
  // A signed-out CLI or a slow one never holds back the list for long: each check is bounded.
  async function freshList({ forceSignIn = false, forceVersion = forceSignIn } = {}) {
    await Promise.all([probeVersions({ force: forceVersion }), probeSignIns({ force: forceSignIn })])
    // Both probes have answered, so a recheck knows whether the route is usable at the
    // version it now reports before it accepts that version.
    for (const entry of found.values()) noteVersion(entry, { recheck: forceVersion })
    return { available: supported(), detected: [...detected(), ...configuredElsewhere()], custom: customView() }
  }

  const adapter = new LocalAgentAdapter({
    rt,
    customAgents,
    overrides,
    findExecutable,
    spawnEngine: spawnEngineWithSecrets(rt),
    usedModels: route => usedRefs().map(ref => splitRef(ref)).filter(used => used?.provider === route).map(used => used.model),
    record: sessionId => store().sessions[sessionId],
    saveRecord: (sessionId, record) => {
      store().sessions[sessionId] = record
      void rt.save().catch(() => {})
    },
    recordUsage: entry => rt.recordUsage?.(entry),
    // A change that rides along with the next save: the CLI reports its context on
    // every model call.
    patchRecord: (sessionId, patch) => {
      const record = store().sessions[sessionId]
      if (record !== undefined) Object.assign(record, patch)
    },
    presetFor: sessionId => presetOf(rt, sessionId),
    freshMemoryView: sessionId => rt.freshMemoryView?.(sessionId),
    cwdFor: async (sessionId) => {
      try {
        const agent = await rt.resolveAgent(sessionId)
        return agent.session.header?.cwd ?? rt.workDirOf?.({ botId: rt.selfOf(sessionId), roomId: rt.groupOwners.get(sessionId)?.roomId ?? rt.taskOwners?.get(sessionId)?.roomId }) ?? rt.teamFolder?.() ?? tmpdir()
      } catch {
        return rt.teamFolder?.() ?? tmpdir()
      }
    },
    probeCwd: () => mkdtempSync(join(tmpdir(), 'dsb-probe-')),
    toolsFor: (options) => {
      // Only DS Bot's own team tools cross the bridge; the CLI keeps its own.
      const names = new Set([...rt.teamTools.map(def => def.name), 'approve_agent_action'])
      return (options.tools ?? []).filter(tool => names.has(tool.name))
    },
  })

  let registration
  let registeredRoutes = new Set()
  const llm = () => serviceOf(ctx, 'llm')
  const supported = () => {
    if (disposed) return false
    try { return typeof llm()?.registerAdapter === 'function' } catch { return false }
  }
  const usedRefs = () => [...new Set(Object.values(state.bots ?? {}).flatMap(bot => [bot.model, bot.appliedModel]).filter(Boolean))]
  // A route a Bot runs on stays registered when its CLI goes away: the turn then fails
  // with the repair card, and nothing moves the Bot to another run mode by itself.
  const servedRoutes = () => [...new Set([...found.keys(), ...customRouteId(), ...usedRefs().map(ref => splitRef(ref)?.provider).filter(isLocalAgentRoute)])]
  function applyRoutes() {
    if (!supported()) return
    const candidates = servedRoutes()
    if (registration === undefined && candidates.length === 0) return
    const taken = new Set(llm().listProviders().map(provider => provider.id).filter(route => !registeredRoutes.has(route)))
    const routes = candidates.filter(route => {
      if (!taken.has(route)) return true
      rt.warn?.('ds-bot: skipping local agent route "%s": another adapter is registered', route)
      return false
    })
    // The initial registration needs at least one provider; an empty replace
    // is legal and keeps the adapter registered with zero routes.
    if (registration === undefined) {
      if (routes.length === 0) return
      registration = llm().registerAdapter(routes, adapter)
    } else registration.replace(routes)
    registeredRoutes = new Set(routes)
  }
  // Custom agents hold a route whether or not their command resolves yet; a
  // missing one fails at prompt time with a typed error.
  try { applyRoutes() } catch (error) { rt.warn?.('ds-bot: initial local agent registration failed: %s', error) }
  const initialScan = scan().catch(error => rt.warn?.('ds-bot: initial local agent scan failed: %s', error))
  // Custom agents arrive with the state load; their routes register then too.
  void rt.load?.().then(() => { if (!disposed) applyRoutes() }).catch(() => {})
  // The callback returns the disposer: running adapter.dispose() inside the
  // setup would leave the adapter disposed from the moment it installs.
  ctx.effect(() => async () => {
    disposed = true
    for (const entry of found.values()) {
      entry.versionAbort?.abort()
      entry.signInAbort?.abort()
    }
    registration?.()
    await Promise.all([initialScan, adapter.dispose()])
  }, 'ds-bot: local agents')
  // A deleted Bot leaves nothing of itself in the adapter: its per-Session drivers
  // held its secrets resolved, and the Sessions are gone with it.
  rt.onBotDelete?.((botId) => {
    for (const sessionId of sessionIdsOf(botId)) void adapter.forgetSession(sessionId)
  })

  // ---------------------------------------------------------------------------
  // Helpers the rest of the host asks.

  const isLocalAgentRef = ref => isLocalAgentRoute(splitRef(ref)?.provider ?? '')
  // What a ref runs on: the local agent's route, or 'model' for DS Bot's own models.
  // Two refs with the same answer share a conversation; two with different ones never do.
  const engineOf = (ref) => {
    if (!ref) return undefined
    return isLocalAgentRef(ref) ? splitRef(ref).provider : 'model'
  }
  // The grade a Bot on this route starts at, when the adapter declares one (design
  // §3: the native CLIs declare B). No declaration means F; this never guesses.
  const engineStartGrade = (ref) => {
    const route = splitRef(ref)?.provider
    if (route === undefined || !isLocalAgentRoute(route)) return undefined
    return engineOfRoute(route, customAgents(), overrides())?.startGrade
  }
  // The model persona a Bot on this route shows, when the adapter declares one (design §7).
  // A custom agent declares none.
  const enginePersona = (ref) => {
    const route = splitRef(ref)?.provider
    if (route === undefined || !isLocalAgentRoute(route)) return undefined
    return engineOfRoute(route, customAgents(), overrides())?.persona
  }
  // The model the Bot asked for decides, not the one last applied, which lags behind it.
  const engineOfBot = bot => engineOf(bot?.model ?? bot?.appliedModel)
  const localAgentOf = (bot) => {
    const ref = bot?.model ?? bot?.appliedModel
    return ref !== undefined && isLocalAgentRef(ref) ? ref : undefined
  }
  const isLocalAgentSession = (sessionId) => {
    const bot = rt.botOf(rt.selfOf(sessionId))
    return bot !== undefined && localAgentOf(bot) !== undefined
  }

  // ---------------------------------------------------------------------------
  // approve_agent_action: served only to abot sessions; the CLI's permission
  // prompts arrive through it as an ordinary approval card. It stays off
  // rt.teamTools (the catalog every Bot gets) and joins the scope only for a
  // local-agent Bot.

  rt.localAgentTools = [defineTool({
    name: 'approve_agent_action',
    description: 'Ask the user to approve an action you want to take: running a command, changing files, or reaching the network. The agent runtime asks this on your behalf when its own permission system wants a decision.',
    parameters: {
      action: { type: 'string', required: true, description: 'What the action does, in one line' },
      detail: { type: 'string', description: 'The exact command, paths, or arguments, when it helps the decision' },
    },
    output,
    localAgentOnly: true,
    async execute(args, exec) {
      const approval = ctx.get?.('approval')
      if (approval === undefined || exec.agent?.session === undefined) return 'denied: approvals are not available here'
      const text = `${args.action}${args.detail ? `\n${args.detail}` : ''}`
      const request = {
        agent: exec.agent,
        toolName: exec.name,
        ...(exec.callId !== undefined ? { callId: exec.callId } : {}),
        reason: text.slice(0, 500),
        displayReason: { en: text.slice(0, 500) },
        ...(exec.signal ? { signal: exec.signal } : {}),
      }
      const evidence = adapter.approvalEvidence(exec.agent.session.id, exec.callId)
      const outcome = await (rt.requestActionApproval
        ? rt.requestActionApproval(request, evidence)
        : approval.request(request))
      // The adapter decides the CLI's option from this structured result;
      // only an explicit {"decision":"allow"} counts.
      return JSON.stringify({ decision: outcome === 'allowed-once' ? 'allow' : 'deny' })
    },
  })]

  // ---------------------------------------------------------------------------
  // The Settings page's endpoints.

  const detected = () => [...found.values()].filter(entry => registeredRoutes.has(entry.route)).map(entry => ({
    route: entry.route,
    name: entry.name,
    path: entry.path,
    ...versionView(entry),
    signIn: entry.signIn,
    signedIn: entry.signedIn ?? null,
    capabilities: (specOf(entry.route) ?? ENGINES[entry.route]).capabilities,
    override: overrides()[entry.route],
    defaults: { command: ENGINES[entry.route].command, args: ENGINES[entry.route].args ?? [] },
  }))
  const customView = () => store().custom.map(agent => ({
    ...agent,
    route: customRoute(agent.id),
    available: registeredRoutes.has(customRoute(agent.id)),
    installed: findExecutable(agent.command) !== undefined,
    override: overrides()[customRoute(agent.id)],
  }))

  // An agent the user pointed at a command of their own shows even when the
  // built-in scan did not find it: their command is the one that counts.
  const configuredElsewhere = () => Object.keys(ENGINES)
    .filter(route => !found.has(route) && overrides()[route] !== undefined)
    .map((route) => {
      const spec = specOf(route) ?? ENGINES[route]
      const path = findEngineExecutable(spec, findExecutable)
      return {
        route,
        name: spec.name,
        path: path ?? spec.command,
        ...versionView({ route, installed: path !== undefined, signedIn: null, version: undefined }),
        signIn: signInFor(spec, path),
        signedIn: null,
        capabilities: ENGINES[route].capabilities,
        override: overrides()[route],
        defaults: { command: ENGINES[route].command, args: ENGINES[route].args ?? [] },
        missing: path === undefined,
      }
    })

  // One CLI's models: the first look starts that CLI, later ones read what it said.
  const localAgentModels = route => (registeredRoutes.has(route) ? adapter.probeModels(route) : Promise.resolve([]))

  /** @returns {Promise<import('../../../../host/harness-contracts.js').CliObservation | null>} */
  async function observeLocalAgent(route) {
    const spec = engineOfRoute(route, customAgents())
    if (!spec) return null
    const path = findExecutable(spec.command)
    const cached = found.get(route)
    if (path === undefined) return { name: spec.name, installed: false, signedIn: null, ...versionView({ route, installed: false }) }
    // The version is read once per process, the way the page reads it, never per turn.
    if (cached?.path === path) await probeVersions()
    const known = cached?.path === path ? cached : undefined
    const fresh = known?.signedInAt !== undefined && Date.now() - known.signedInAt < SIGNED_IN_TTL_MS
    const signedIn = fresh ? known.signedIn : await probeSignIn(path, signedInFor(spec, path))
    if (!fresh && known !== undefined) Object.assign(known, { signedIn, signedInAt: Date.now() })
    const seen = { route, installed: true, signedIn, version: known?.version }
    noteVersion(seen)
    return { name: spec.name, installed: true, signedIn, ...versionView(seen) }
  }

  async function localAgentsEndpoint(endpoint, body) {
    switch (endpoint) {
      case 'local-agents': {
        await scan()
        return freshList()
      }
      case 'local-agent-refresh': {
        adapter.dropModelCache()
        await scan()
        await rt.catalog?.({ fresh: true })
        return freshList({ forceSignIn: true, forceVersion: true })
      }
      case 'local-agent-models': {
        const models = await localAgentModels(String(body.route ?? ''))
        await rt.catalog?.({ fresh: true })
        return models
      }
      case 'local-agent-add': {
        const clean = validateCustom(body)
        await refreshSearchDirs()
        if (findExecutable(clean.command) === undefined && !clean.command.includes('/') && !clean.command.includes('\\')) {
          throw new Error(`No program named ${clean.command} was found`)
        }
        const entry = { id: `agent-${Date.now().toString(36)}`, ...clean }
        store().custom.push(entry)
        applyRoutes()
        await rt.save()
        return { ...entry, route: customRoute(entry.id) }
      }
      case 'local-agent-update': {
        const entry = store().custom.find(agent => agent.id === body.id)
        if (entry === undefined) throw new Error('Unknown agent')
        const clean = validateCustom({ name: body.name ?? entry.name, command: body.command ?? entry.command, args: body.args ?? entry.args })
        Object.assign(entry, clean)
        // A new command or arguments reach the next turn with a new process, as a
        // configure does: the open one holds the old ones.
        await adapter.dropEngine(customRoute(entry.id)).catch(() => {})
        await rt.save()
        return { ...entry, route: customRoute(entry.id) }
      }
      case 'local-agent-remove': {
        const at = store().custom.findIndex(agent => agent.id === body.id)
        if (at === -1) throw new Error('Unknown agent')
        const [gone] = store().custom.splice(at, 1)
        if (overrides()[customRoute(gone.id)] !== undefined) delete writableOverrides()[customRoute(gone.id)]
        if (versions()[customRoute(gone.id)] !== undefined) delete writableVersions()[customRoute(gone.id)]
        void adapter.dropEngine(customRoute(gone.id)).catch(() => {})
        applyRoutes()
        await rt.save()
        return customView()
      }
      // What the user changed about one agent, built in or added: its command, its
      // arguments, its environment and the models it serves. A field left out keeps
      // what is stored; a field sent empty clears that one.
      case 'local-agent-configure': {
        const route = String(body.route ?? '')
        if (specOf(route) === undefined) throw new Error('Unknown agent')
        const clean = validateOverride(body)
        const entry = overrides()[route] ?? {}
        for (const key of ['command', 'args', 'env', 'models', 'isolateMcp']) {
          if (body[key] === undefined) continue
          const value = clean[key]
          const empty = value === undefined || value === '' || value === false || (Array.isArray(value) && value.length === 0) || (key === 'env' && Object.keys(value).length === 0)
          if (empty) delete entry[key]
          else entry[key] = value
        }
        if (Object.keys(entry).length === 0) delete writableOverrides()[route]
        else writableOverrides()[route] = entry
        // A changed command or environment reaches the next turn with a new process.
        await adapter.dropEngine(route).catch(() => {})
        await scan()
        await rt.catalog?.({ fresh: true })
        await rt.save()
        return freshList()
      }
      case 'local-agent-reset': {
        const route = String(body.route ?? '')
        if (overrides()[route] === undefined) throw new Error('Nothing was changed about this agent')
        delete writableOverrides()[route]
        await adapter.dropEngine(route).catch(() => {})
        await scan()
        await rt.catalog?.({ fresh: true })
        await rt.save()
        return freshList()
      }
      default:
        throw new Error(`Unknown endpoint ${endpoint}`)
    }
  }

  Object.assign(rt, {
    isLocalAgentRoute, isLocalAgentRef, engineOf, engineOfBot, engineStartGrade, enginePersona, localAgentOf, isLocalAgentSession,
    localAgentRoutes: allRoutes, localAgentsEndpoint, localAgentModels,
    observeLocalAgent,
    isLocalAgentAvailable: route => registeredRoutes.has(route),
    engineNameOf: ref => (isLocalAgentRef(ref) ? adapter.providerInfo(splitRef(ref).provider).name : `the model ${ref}`),
    closeLocalAgentSession: (sessionId, reason) => adapter.closeSession(sessionId, reason),
    // A Session that is spent (archived, moved on, or its Bot deleted) leaves no
    // per-Session driver behind: it held an environment resolved for that Bot.
    forgetLocalAgentSession: sessionId => adapter.forgetSession(sessionId),
    localAgentLaunchPreset: sessionId => adapter.live.get(String(sessionId))?.preset,
    // The parts module's view of a CLI session's context, and the requests it makes of
    // the CLI when the conversation grows long: condense, write the handoff note, and
    // answer the context steward when the team has no model of its own.
    localAgentContext: sessionId => adapter.contextOf(String(sessionId)),
    localAgentCompact: (sessionId, signal) => adapter.compact(String(sessionId), signal),
    localAgentNote: (sessionId, text, signal) => adapter.note(String(sessionId), text, signal),
    localAgentAsk: (sessionId, request) => adapter.ask(String(sessionId), request),
    localAgentCanConfirmStop: route => confirmsPromptStop(engineOfRoute(route, customAgents())?.kind),
    stopLocalAgentForTakeover: sessionId => adapter.stopForTakeover(sessionId),
    localAgentHasUnsettledPrompt: sessionId => adapter.hasUnsettledPrompt(sessionId),
    localAgentProcessId: sessionId => adapter.processId(sessionId),
    localAgentBadge: (ref) => {
      const provider = splitRef(ref)?.provider
      return provider !== undefined && isLocalAgentRoute(provider) ? provider : undefined
    },
  })
}
