// Anbot's Workflow engine: a port of DSH's base engine behind the same `workflowEngine`
// seam, with the seven capability switches as plugin config. A switch that is off, and every
// run with nothing handed to it, stays at parity with @deepseek-ai/dsh-workflow-ptc; #74
// gives `budget` its behavior.
// Ported from @deepseek-ai/dsh-workflow-ptc 0.2.2-rc.5 (MIT); see NOTICE.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { Script } from 'node:vm'
import { WorkflowEngine, WorkflowError, WorkflowRunId } from '@deepseek-ai/dsh-workflow'
import { AnbotWorkflowRun } from './run.js'
import { validateMeta } from './meta.js'

export const ENGINE_NAME = 'ds-bot/workflow-engine'
// The switches the engine row may carry; this slice gives them a place and a report only.
export const ENGINE_SWITCHES = Object.freeze(['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget'])
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
// The service ds-bot provides for the `budget` capability: the budget a start runs under,
// and the handle the engine hands back for continuing a run that stopped at its ceiling.
export const BUDGET_SERVICE = 'dsBotWorkflowBudget'
// The event a run emits when it reaches its ceiling and starts no new subagent.
export const BUDGET_EVENT = 'anbot-workflow/budget'

const DEFAULT_CONFIG = Object.freeze({
  provider: 'spawn',
  maxConcurrentAgents: 0,
  maxTotalAgents: 1000,
  maxItemsPerCall: 4096,
  syncTimeoutMs: 5000,
})

const META_STATEMENT = /^\s*export\s+const\s+meta\b/

const natural = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

// Normalize the row config once at activation. DSH's base engine validates these with a
// static Config schema; this does the same checks without adding a schema dependency.
export function normalizeConfig(config = {}) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('workflow-engine config must be an object')
  const provider = config.provider === undefined ? DEFAULT_CONFIG.provider : config.provider
  if (typeof provider !== 'string') throw new Error('workflow-engine provider must be a string')
  const limits = {}
  for (const key of ['maxConcurrentAgents', 'maxTotalAgents', 'maxItemsPerCall', 'syncTimeoutMs']) {
    const value = config[key] === undefined ? DEFAULT_CONFIG[key] : config[key]
    if (!natural(value)) throw new Error(`workflow-engine ${key} must be a non-negative integer`)
    if (key !== 'maxConcurrentAgents' && value < 1) throw new Error(`workflow-engine ${key} must be at least 1`)
    limits[key] = value
  }
  const capabilities = {}
  for (const name of ENGINE_SWITCHES) {
    const value = config[name] === undefined ? false : config[name]
    if (typeof value !== 'boolean') throw new Error(`workflow-engine ${name} must be a boolean`)
    capabilities[name] = value
  }
  return { ...limits, provider, capabilities }
}

// Reject invalid JavaScript synchronously before publishing a workflow run.
// The guest compiles the same async wrapper in its own process.
function assertBodyParses(body, name) {
  if (META_STATEMENT.test(body)) {
    throw new WorkflowError('workflow meta rides the `meta` request field, not the script: remove the `export const meta = {...}` statement from the body', 'SCRIPT_PARSE')
  }
  try {
    // Parse only — the script object is discarded, nothing executes.
    void new Script(`(async () => {\n${body}\n})()`, { filename: `workflow:${name}`, lineOffset: -1 })
  } catch (error) {
    throw new WorkflowError(`workflow script does not parse: ${String(error)}`, 'SCRIPT_PARSE', { cause: error })
  }
}

// Resolve one run's provider route before publishing work.
function resolveSubagentProvider(ctx, configured, override) {
  const provider = override ?? configured
  if (provider.length === 0 || provider !== provider.trim()) {
    throw new WorkflowError('workflow subagentProvider must be a non-empty normalized string', 'INVALID_ARGUMENT')
  }
  if (ctx.subagents.getProvider(provider) === undefined) {
    throw new WorkflowError(`no subagent provider registered for "${provider}"`, 'AGENT_START')
  }
  return provider
}

// Resolve one run's total-child cap against the engine deployment ceiling.
function resolveMaxTotalAgents(requested, ceiling) {
  if (requested === undefined) return ceiling
  if (!Number.isSafeInteger(requested) || requested < 1) {
    throw new WorkflowError('workflow maxTotalAgents must be a positive safe integer', 'INVALID_ARGUMENT')
  }
  if (requested > ceiling) {
    throw new WorkflowError(`workflow maxTotalAgents ${requested} exceeds the engine ceiling ${ceiling}`, 'INVALID_ARGUMENT')
  }
  return requested
}

/**
 * The PTC-backed workflow engine. `start()` validates the script up front
 * (meta + a host-side body parse) and returns a run whose `result` never rejects;
 * the `workflow/*` events fire around the run per the seam contract.
 */
export class AnbotWorkflowEngine extends WorkflowEngine {
  constructor(ctx, config) {
    super(ctx)
    if (ctx.ptcRuntime.language !== 'typescript') throw new Error('workflow-engine requires the Node TypeScript PTC runtime')
    this.config = normalizeConfig(config)
    // The runs live in this engine, by id, so ds-bot can answer a run that stopped at its
    // budget. `budgets` is ds-bot's service for that capability, when ds-bot is there.
    this.runs = new Map()
    this.budgets = undefined
    if (this.config.capabilities.budget) this.attachBudget(ctx)
  }

  // ds-bot hands a start its budget and takes back the handle for continuing a stopped run.
  // A profile without ds-bot keeps the engine at parity and registers nothing.
  attachBudget(ctx) {
    if (typeof ctx.inject !== 'function') return
    ctx.inject([BUDGET_SERVICE], (sub) => {
      this.budgets = sub[BUDGET_SERVICE]
      const stop = sub[BUDGET_SERVICE].register({ continueBudget: (runId, addition) => this.continueBudget(runId, addition) })
      sub.effect(() => () => { stop?.(); this.budgets = undefined }, 'workflow-engine budget')
    })
  }

  /**
   * Continue a live run of this engine that stopped at its budget (#74).
   * @param {string} runId
   * @param {number} addition - how many tokens the ceiling rises by
   * @returns {number | false} the new ceiling, or `false` when no such run was waiting
   */
  continueBudget(runId, addition) {
    const run = this.runs.get(runId)
    return run === undefined ? false : run.continueBudget(addition)
  }

  /**
   * Validate and execute a workflow script in a sandboxed Node process. Throws
   * WorkflowError synchronously for a request that cannot begin; once a run is
   * returned, every failure resolves through `result.stopReason` instead.
   */
  start(request) {
    const meta = validateMeta(request.meta)
    assertBodyParses(request.script, meta.name)
    const subagentProvider = resolveSubagentProvider(this.ctx, this.config.provider, request.subagentProvider)
    const maxTotalAgents = resolveMaxTotalAgents(request.maxTotalAgents, this.config.maxTotalAgents)
    const id = WorkflowRunId(randomUUID())
    const info = { id, meta }
    const limits = {
      maxConcurrentAgents: this.config.maxConcurrentAgents === 0
        ? Math.min(16, Math.max(1, availableParallelism() - 2))
        : this.config.maxConcurrentAgents,
      maxTotalAgents,
      maxItemsPerCall: this.config.maxItemsPerCall,
      syncTimeoutMs: this.config.syncTimeoutMs,
    }
    const init = {
      meta,
      body: request.script,
      ...request.args !== undefined ? { args: structuredClone(request.args) } : {},
      limits,
    }
    // Captured service handles keep a holder-owned run usable after engine unload.
    const runCtx = this.ctx
    const subagents = runCtx.subagents
    // The start's budget comes from ds-bot, keyed by the Session that starts the run and the
    // script: DSH's start request has no field for it.
    const budget = this.config.capabilities.budget
      ? this.budgets?.forStart(request.parent?.session?.id ?? request.parent?.id, request.script)
      : undefined
    const run = new AnbotWorkflowRun(
      runCtx,
      subagents,
      runCtx.ptcRuntime,
      id,
      meta,
      request.parent,
      init,
      subagentProvider,
      runCtx.sandboxPolicy.resolve({ session: request.parent.session }),
      {
        phase: (title) => { this.emitWorkflowEvent('workflow/phase', info, title) },
        log: (message) => { this.emitWorkflowEvent('workflow/log', info, message) },
        agentStart: (agent) => { this.emitWorkflowEvent('workflow/agent-start', info, agent) },
        agentEnd: (agent) => { this.emitWorkflowEvent('workflow/agent-end', info, agent) },
        budgetReached: (payload) => { this.emitWorkflowEvent(BUDGET_EVENT, info, payload) },
      },
      request.signal,
      budget,
    )
    this.runs.set(id, run)
    void run.result.then(() => { this.runs.delete(id) })

    this.emitWorkflowEvent('workflow/start', info)
    // `workflow/end` fires as the (never-rejecting) result settles, with the
    // outcome DATA only — the value stays with the run's holder.
    void run.result.then((settled) => {
      this.emitWorkflowEvent('workflow/end', info, {
        stopReason: settled.stopReason,
        ...settled.error !== undefined ? { error: settled.error } : {},
        agentsStarted: settled.agentsStarted,
      })
    })

    return run
  }
}

/**
 * Register this engine's name, version and actual switches with ds-bot when its service
 * is present. A profile without ds-bot keeps the engine at parity and registers nothing.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} capabilities
 */
function registerWithDsBot(ctx, capabilities) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['dsBotWorkflowEngine'], (sub) => {
    const stop = sub.dsBotWorkflowEngine.register({ name: ENGINE_NAME, version: VERSION, capabilities })
    sub.effect(() => () => { stop?.() }, 'workflow-engine registration')
  })
}

export const name = 'workflow-engine'
export const inject = ['subagents', 'ptcRuntime', 'sandboxPolicy', 'workingDirectory']

export function apply(ctx, config = {}) {
  const engine = new AnbotWorkflowEngine(ctx, config)
  registerWithDsBot(ctx, engine.config.capabilities)
  return engine
}

export { validateMeta }
