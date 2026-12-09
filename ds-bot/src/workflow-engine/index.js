// Anbot's Workflow engine: a port of DSH's base engine behind the same `workflowEngine`
// seam, with the seven capability switches as plugin config. The port stays at parity with
// @deepseek-ai/dsh-workflow-ptc; a capability adds behavior only where its switch is on and
// ds-bot's services are there to receive it (#68, #69, #74).
// Ported from @deepseek-ai/dsh-workflow-ptc 0.2.2-rc.5 (MIT); see NOTICE.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { Script } from 'node:vm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { WorkflowEngine, WorkflowError, WorkflowRunId } from '@deepseek-ai/dsh-workflow'
import { RunJournal, isRunId, readJournal, reusePlan, sha256 } from './journal.js'
import { AnbotWorkflowRun } from './run.js'
import { validateMeta } from './meta.js'
import { literalHoles } from './holes.js'

export const ENGINE_NAME = 'ds-bot/workflow-engine'
// The switches the engine row may carry. `journal`, `resume`, `escalate` and `holes` have
// their behavior (#68, #69); `budget` does (#74); `world` and `report` only have their place.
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
 * (meta + a host-side body parse) and throws WorkflowError synchronously for a request that
 * cannot begin; once a run is returned, every failure resolves through `result.stopReason`
 * instead. The `workflow/*` events fire around the run per the seam contract.
 */
export class AnbotWorkflowEngine extends WorkflowEngine {
  constructor(ctx, config) {
    super(ctx)
    if (ctx.ptcRuntime.language !== 'typescript') throw new Error('workflow-engine requires the Node TypeScript PTC runtime')
    this.config = normalizeConfig(config)
    // #69: the runs that are going, and the child Sessions that belong to them, so a
    // subagent's `escalate` call finds its run and ds-bot can answer and fill. Process
    // memory only: a run follows the Session that started it.
    this.live = new Map()
    this.childRuns = new Map()
    // Handed to ds-bot through its registry; `answer` is false for a question that is no
    // longer open, and `fillHole` throws for anything that is not a hole waiting to be filled.
    this.control = {
      answer: (runId, questionId, answer) => {
        const run = this.live.get(runId)
        if (run === undefined) throw new Error('This workflow run is not live in this engine')
        return run.answerQuestion(questionId, answer)
      },
      fillHole: (runId, name, code) => {
        const run = this.live.get(runId)
        if (run === undefined) throw new Error('This workflow run is not live in this engine')
        return run.fillHole(name, code)
      },
      live: runId => this.live.has(runId),
    }
    // The runs live in this engine, by id, so ds-bot can answer a run that stopped at its
    // budget. `budgets` is ds-bot's service for that capability, when ds-bot is there.
    this.runs = new Map()
    this.budgets = undefined
    if (this.config.capabilities.budget) this.attachBudget(ctx)
  }

  /** The run a child Session belongs to, walking up through subagents it started itself. */
  runForChild(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    const sessions = this.ctx.get?.('sessions')
    let current = sessionId
    for (let depth = 0; depth < 16 && typeof current === 'string' && current !== ''; depth += 1) {
      const run = this.childRuns.get(current)
      if (run !== undefined) return { run, childId: current }
      current = sessions?.get?.(current)?.header?.parentSession
    }
    return undefined
  }

  // The run a Session was set to continue. ds-bot registers it before it makes the call, and
  // the registration is handed over once, to the next start in that Session.
  continuationOf(request) {
    const service = this.ctx.get?.('dsBotWorkflowJournal')
    const sessionId = request.parent?.session?.id
    if (this.config.capabilities.resume !== true || typeof sessionId !== 'string' || typeof service?.takeResume !== 'function') return undefined
    const registration = service.takeResume(sessionId)
    if (registration === undefined || registration?.fromRunId === undefined) return undefined
    if (!isRunId(registration.fromRunId)) {
      throw new WorkflowError(`The run "${String(registration.fromRunId)}" is not one this engine started, so it cannot be resumed`, 'INVALID_ARGUMENT')
    }
    return registration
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
      capabilities: this.config.capabilities,
      // The call sites the user confirmed with the script; only they may wait for a fill.
      ...this.config.capabilities.holes ? { holes: literalHoles(request.script) } : {},
    }
    // The journal lives with ds-bot's data, behind a service ds-bot provides: a profile
    // without ds-bot keeps the engine at parity and records nothing.
    const journal = this.config.capabilities.journal ? this.ctx.get?.('dsBotWorkflowJournal') : undefined
    const dir = typeof journal?.dir === 'string' && journal.dir !== '' ? journal.dir : undefined
    const registration = dir === undefined ? undefined : this.continuationOf(request)
    const scriptHash = sha256(request.script)
    // A resume that cannot be honored fails here, before any subagent starts; it never
    // turns into a fresh run of the same script.
    const plan = registration === undefined ? undefined : reusePlan(readJournal(dir, registration.fromRunId), {
      fromRunId: registration.fromRunId,
      mode: registration.mode === 'rerun' ? 'rerun' : 'resume',
      scriptHash,
    })
    if (plan !== undefined && !plan.ok) throw plan.problem
    const record = dir === undefined ? undefined : new RunJournal({ dir, runId: id, ...(Number.isSafeInteger(journal.limit) ? { limit: journal.limit } : {}) })
    record?.append('run', {
      meta,
      scriptHash,
      argsHash: sha256(JSON.stringify(init.args ?? null)),
      ...(registration === undefined ? {} : { resumedFrom: registration.fromRunId, mode: plan.mode, by: registration.by === 'model' ? 'model' : 'user' }),
    })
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
        event: (name, payload) => { this.emitWorkflowEvent(name, info, payload) },
        childStart: (childId) => { this.childRuns.set(childId, run) },
        budgetReached: (payload) => { this.emitWorkflowEvent(BUDGET_EVENT, info, payload) },
      },
      request.signal,
      budget,
    )
    run.journal = record
    run.plan = plan
    this.live.set(id, run)
    this.runs.set(id, run)
    void run.result.then(() => {
      this.live.delete(id)
      this.runs.delete(id)
      for (const [childId, owner] of this.childRuns) if (owner === run) this.childRuns.delete(childId)
    })

    this.emitWorkflowEvent('workflow/start', info)
    if (plan !== undefined) {
      this.emitWorkflowEvent('anbot-workflow/resume', info, {
        resumedFrom: plan.fromRunId,
        mode: plan.mode,
        by: registration.by === 'model' ? 'model' : 'user',
        step: plan.step,
        ...(plan.stopped === undefined ? {} : { stopped: plan.stopped }),
      })
    }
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
 * is present, with the control of its live runs when a capability needs one. A profile
 * without ds-bot keeps the engine at parity and registers nothing.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {AnbotWorkflowEngine} engine
 */
function registerWithDsBot(ctx, engine) {
  if (typeof ctx.inject !== 'function') return
  const { capabilities } = engine.config
  const info = { name: ENGINE_NAME, version: VERSION, capabilities, ...(capabilities.escalate || capabilities.holes ? { control: engine.control } : {}) }
  ctx.inject(['dsBotWorkflowEngine'], (sub) => {
    const stop = sub.dsBotWorkflowEngine.register(info)
    sub.effect(() => () => { stop?.() }, 'workflow-engine registration')
  })
}

/**
 * The tool a workflow's subagent asks its Bot with (#69). The engine registers it in the
 * preset's tool table, as the `workflow` tool is: DSH's subagent seam cannot give one child a
 * tool of its own, so every Session of the preset sees it. Only a subagent of a live run with
 * the capability on gets an answer; any other call gets a sentence that says so.
 * @param {AnbotWorkflowEngine} engine
 */
function escalateToolFor(engine) {
  return defineTool({
    name: 'escalate',
    description: 'Ask the Bot that runs this workflow when you are stuck. Give the question and the evidence you have; its answer is the result, and you go on.',
    parameters: {
      question: { type: 'string', required: true, description: 'What you need to know or to have decided' },
      evidence: { type: 'string', required: true, description: 'What you found so far that the answer depends on' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute(args, exec) {
      const found = engine.runForChild(exec.agent?.session?.id ?? exec.agent?.id)
      if (found === undefined) return 'Only a subagent of a running workflow can escalate, and this Session is not one.'
      const question = typeof args.question === 'string' ? args.question.trim() : ''
      const evidence = typeof args.evidence === 'string' ? args.evidence.trim() : ''
      if (question === '' || evidence === '') return 'Give the question and the evidence you have, as text.'
      return found.run.escalate(found.childId, question, evidence, exec.signal)
    },
  })
}

export const name = 'workflow-engine'
export const inject = ['subagents', 'ptcRuntime', 'sandboxPolicy', 'workingDirectory']

export function apply(ctx, config = {}) {
  const engine = new AnbotWorkflowEngine(ctx, config)
  registerWithDsBot(ctx, engine)
  if (engine.config.capabilities.escalate && typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (sub) => { sub.tools.register(escalateToolFor(engine)) })
  }
  return engine
}

export { validateMeta }
