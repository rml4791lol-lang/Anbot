// Ported from @deepseek-ai/dsh-workflow-ptc 0.2.2-rc.5 (MIT), src/host.ts; see NOTICE.
// Workflow child ownership and progress over DSH's shared sandboxed PTC executor.
import { SessionId } from '@deepseek-ai/dsh-session'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { assertNever, snapshotJsonValue } from '@deepseek-ai/dsh-util-values'
import { RunBudget } from './budget.js'
import { WORKFLOW_GUEST_SOURCE } from './guest-source.js'
import { reusableAt } from './journal.js'
import { ANSWER_TIMEOUT_MS, QUESTIONS_PER_CHILD, QUESTIONS_PER_RUN, waitText } from './ask.js'

const GUEST_URL = `data:text/javascript,${encodeURIComponent(WORKFLOW_GUEST_SOURCE)}`
const PROGRAM = `const { runWorkflowGuest } = await import(${JSON.stringify(GUEST_URL)}); return await runWorkflowGuest(workflowHost)`

function object(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('workflow binding requires an object')
  return value
}

function text(value, name) {
  if (typeof value !== 'string') throw new Error(`workflow ${name} must be a string`)
  return value
}

function json(value) {
  const result = snapshotJsonValue(value)
  if (result === undefined) throw new Error('workflow binding value must be lossless JSON')
  return result
}

function childRequest(value) {
  const request = object(value)
  if (!Number.isSafeInteger(request.seq) || request.seq < 1) throw new Error('workflow agent sequence must be a positive integer')
  const label = text(request.label, 'agent label')
  const phase = request.phase === undefined ? undefined : text(request.phase, 'agent phase')
  const prompt = text(request.prompt, 'prompt')
  const provider = request.provider === undefined ? undefined : text(request.provider, 'provider')
  const model = request.model === undefined ? undefined : text(request.model, 'model')
  let schema
  if (request.schema !== undefined) {
    const candidate = object(request.schema)
    assertObjectJsonSchema(candidate)
    schema = candidate
  }
  return {
    seq: request.seq,
    label,
    ...phase === undefined ? {} : { phase },
    prompt,
    ...provider === undefined ? {} : { provider },
    ...model === undefined ? {} : { model },
    ...schema === undefined ? {} : { schema },
  }
}

function agentInfo(value) {
  const info = object(value)
  if (!Number.isSafeInteger(info.seq) || info.seq < 1) throw new Error('workflow agent sequence must be a positive integer')
  return {
    seq: info.seq,
    label: text(info.label, 'agent label'),
    childId: SessionId(text(info.childId, 'child id')),
    ...info.phase === undefined ? {} : { phase: text(info.phase, 'agent phase') },
  }
}

// What the guest asks of the host when the script calls `hole()` (#69).
function holeCall(value) {
  const request = object(value)
  const site = object(request.site)
  if (!Number.isSafeInteger(site.line) || site.line < 1 || !Number.isSafeInteger(site.column) || site.column < 1) throw new Error('workflow hole site must name a line and a column')
  return {
    name: text(request.name, 'hole name'),
    prompt: text(request.prompt, 'hole prompt'),
    scope: json(request.scope ?? {}),
    line: site.line,
    column: site.column,
  }
}

function progressEvent(value) {
  const event = object(value)
  switch (event.type) {
    case 'phase': return { type: 'phase', title: text(event.title, 'phase') }
    case 'log': return { type: 'log', message: text(event.message, 'log') }
    case 'agent-start': return { type: 'agent-start', info: agentInfo(event.info) }
    case 'agent-end': {
      const info = object(event.info)
      if (info.outcome !== 'completed' && info.outcome !== 'failed' && info.outcome !== 'cancelled') throw new Error('invalid workflow agent outcome')
      return { type: 'agent-end', info: { ...agentInfo(info), outcome: info.outcome } }
    }
    default: throw new Error('invalid workflow progress event')
  }
}

function progressBatch(value) {
  if (!Array.isArray(value)) throw new Error('workflow progress requires an array of events')
  return value.map(progressEvent)
}

function workflowResult(value) {
  const result = object(value)
  if (result.stopReason !== 'completed' && result.stopReason !== 'error' && result.stopReason !== 'cancelled') throw new Error('invalid workflow stop reason')
  if (!Number.isSafeInteger(result.agentsStarted) || result.agentsStarted < 0) throw new Error('invalid workflow agent count')
  if (!Object.hasOwn(result, 'value')) throw new Error('workflow result is missing its value')
  return {
    value: result.value,
    stopReason: result.stopReason,
    agentsStarted: result.agentsStarted,
    ...result.error === undefined ? {} : { error: text(result.error, 'error') },
  }
}

function renderThrown(error) {
  try {
    const stack = error?.stack
    if (typeof stack === 'string' && stack.length > 0) return stack
    const message = error?.message
    if (typeof message === 'string' && message.length > 0) return message
    return String(error)
  } catch {
    return '[unrenderable thrown value]'
  }
}

/**
 * Holder-owned workflow. Cancellation stops the program immediately; settlement waits for
 * its managed process and every admitted child startup/disposal. Engine unload does not
 * invalidate the captured runtime or subagent handles.
 */
export class AnbotWorkflowRun {
  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx
   * @param {import('@deepseek-ai/dsh-subagent').default} subagents
   * @param {import('@deepseek-ai/dsh-ptc-runtime').PtcRuntime} runtime
   * @param {string} id
   * @param {object} meta
   * @param {object} parent
   * @param {object} init
   * @param {string} provider
   * @param {object} policy
   * @param {object} observer
   * @param {AbortSignal} [signal]
   * @param {number} [budget] - the ceiling in tokens the run starts with (#74); none is no gate
   */
  constructor(ctx, subagents, runtime, id, meta, parent, init, provider, policy, observer, signal, budget) {
    this.ctx = ctx
    this.subagents = subagents
    this.runtime = runtime
    this.id = id
    this.meta = meta
    this.parent = parent
    this.init = init
    this.provider = provider
    this.policy = policy
    this.observer = observer
    this.signal = signal

    this.controller = new AbortController()
    this.children = new Map()
    this.pending = new Set()
    this.liveAgents = new Map()
    this.started = 0
    this.terminal = false
    this.cancelReason = undefined
    this.disposed = undefined
    // `journal` records what the run did, for a later resume; `plan` is what this run takes
    // from the journal of the run it continues. start() sets both; a profile without ds-bot
    // has neither.
    this.journal = undefined
    this.plan = undefined
    this.calls = new Map()
    // #69: what a subagent may ask its Bot, and where the script waits for the Bot to fill
    // a hole. Both wait on the Bot; neither outlives the run.
    this.capabilities = init.capabilities ?? {}
    this.holes = Array.isArray(init.holes) ? init.holes : []
    this.asking = { answerTimeoutMs: ANSWER_TIMEOUT_MS, questionsPerChild: QUESTIONS_PER_CHILD, questionsPerRun: QUESTIONS_PER_RUN }
    this.questions = new Map()
    this.questionsAsked = 0
    this.questionsByChild = new Map()
    this.questionSeq = 0
    this.holesWaiting = new Map()

    this.externalAbort = () => { this.cancel('workflow signal aborted') }
    if (signal?.aborted) this.externalAbort()
    else signal?.addEventListener('abort', this.externalAbort, { once: true })
    this.controller.signal.addEventListener('abort', () => this.voidWaits(this.controller.signal.reason), { once: true })
    // The budget gate is Anbot's own (#74): nothing of it when the run has no budget.
    this.budget = typeof budget === 'number' && Number.isSafeInteger(budget) && budget > 0
      ? new RunBudget(ctx, budget, { emit: payload => this.observer.budgetReached(payload), signal: this.controller.signal })
      : undefined
    this.cwd = ctx.workingDirectory.ensure(parent, this.controller.signal)
    // Consumers attach durable run recording after start() returns.
    this.result = Promise.resolve().then(() => this.drive())
  }

  /**
   * Stop the script and abort pending and published children.
   * @param {string} [reason] - Human-readable cancellation cause; the first request wins.
   */
  cancel(reason = 'workflow cancelled') {
    if (this.terminal || this.cancelReason !== undefined) return
    this.cancelReason = reason
    this.controller.abort(reason)
    for (const record of this.children.values()) void this.disposeChild(record)
  }

  /**
   * The user continued a run that stopped at its budget (#74).
   * @param {number} addition - how many tokens the ceiling rises by
   * @returns {number | false} the new ceiling, or `false` when the run was not waiting
   */
  continueBudget(addition) {
    return this.budget?.continueWith(addition) ?? false
  }

  /**
   * Cancel unfinished work and await the program and child cleanup.
   * @returns {Promise<void>} One shared completion promise for repeated disposal calls.
   */
  dispose() {
    this.cancel('workflow disposed')
    this.disposed ??= this.result.then(() => {})
    return this.disposed
  }

  requireActive() {
    this.controller.signal.throwIfAborted()
  }

  track(task) {
    this.pending.add(task)
    void task.then(() => { this.pending.delete(task) }, () => { this.pending.delete(task) })
    return task
  }

  bindings() {
    return {
      begin: () => { this.requireActive(); return Promise.resolve(json(this.init)) },
      startChild: value => this.track(this.startChild(childRequest(value))),
      childResult: value => this.track(this.childResult(this.child(value))),
      disposeChild: async (value) => { await this.disposeChild(this.child(value)); return null },
      progress: (value) => {
        for (const event of progressBatch(value)) this.onProgress(event)
        return Promise.resolve(null)
      },
      ...this.capabilities.holes === true ? { hole: value => this.track(this.holeRequest(holeCall(value))) } : {},
    }
  }

  child(value) {
    this.requireActive()
    const callId = object(value).callId
    if (!Number.isSafeInteger(callId)) throw new Error('workflow child call id must be an integer')
    const record = this.children.get(callId)
    if (record === undefined) throw new Error('workflow child call is not active')
    return record
  }

  // What the journal keeps of one `agent()` call: its place in the run, its task and its options.
  callOf(request) {
    return {
      seq: request.seq,
      label: request.label,
      ...request.phase === undefined ? {} : { phase: request.phase },
      prompt: request.prompt,
      options: {
        ...request.provider === undefined ? {} : { provider: request.provider },
        ...request.model === undefined ? {} : { model: request.model },
        ...request.schema === undefined ? {} : { schema: request.schema },
      },
    }
  }

  // #69: a child's model asks its Bot through the `escalate` tool. The run announces the
  // question and waits; the answer, a timeout or a cap is an ordinary result.
  async escalate(childId, question, evidence, signal) {
    if (this.capabilities.escalate !== true) return 'This workflow run does not ask: the escalate capability is off.'
    if (this.questionsAsked >= this.asking.questionsPerRun) return `This run has already asked its limit of ${this.asking.questionsPerRun} questions; go on with what you have.`
    const asked = this.questionsByChild.get(childId) ?? 0
    if (asked >= this.asking.questionsPerChild) return `This subagent task has already asked its limit of ${this.asking.questionsPerChild} questions; go on with what you have.`
    this.requireActive()
    const call = [...this.calls.entries()].find(([, entry]) => entry.childId === childId)
    const questionId = `${this.id}:q${++this.questionSeq}`
    const deferred = Promise.withResolvers()
    const askedNow = { questionId, childId, ...call === undefined ? {} : { seq: call[0], label: call[1].label }, question, evidence }
    let timeout
    let offAbort
    // The one way a question ends; a second end for the same question changes nothing.
    const settle = (outcome, answer, error) => {
      if (this.questions.get(questionId)?.settle !== settle) return
      this.questions.delete(questionId)
      clearTimeout(timeout)
      offAbort?.()
      this.journal?.append('escalate-settled', { questionId, ...askedNow.seq === undefined ? {} : { seq: askedNow.seq }, outcome, ...answer === undefined ? {} : { answer } })
      this.observer.event?.('anbot-workflow/escalate-settled', { questionId, outcome })
      if (outcome === 'answered') deferred.resolve(answer)
      else if (outcome === 'timeout') deferred.resolve(waitText(this.asking.answerTimeoutMs))
      else deferred.reject(error ?? new Error('The question was cancelled'))
    }
    this.questions.set(questionId, { settle })
    this.questionsAsked += 1
    this.questionsByChild.set(childId, asked + 1)
    this.journal?.append('escalate', askedNow)
    this.observer.event?.('anbot-workflow/escalate', askedNow)
    // The timeout is ref'd: it is the only thing that ends this wait when nothing else runs.
    // Unref'd, a process whose last work is a waiting question resolves its event loop with
    // the promise still pending, and the wait never settles (Node 22's test runner cancels it).
    timeout = setTimeout(() => { settle('timeout') }, this.asking.answerTimeoutMs)
    const onAbort = () => { settle('cancelled', undefined, new Error('The subagent task was cancelled while its question waited')) }
    offAbort = () => { signal?.removeEventListener('abort', onAbort) }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    return deferred.promise
  }

  /** Answer a question that waits; false when it is no longer open. */
  answerQuestion(questionId, answer) {
    const entry = this.questions.get(questionId)
    if (entry === undefined) return false
    entry.settle('answered', answer)
    return true
  }

  // The guest asked for a hole at the call site it read. The same list of confirmed sites
  // is checked here again, so a guest that skipped its own check waits for nothing.
  async holeRequest(call) {
    this.requireActive()
    const listed = this.holes.find(hole => hole.line === call.line && hole.column === call.column)
    if (listed === undefined || listed.name !== call.name) throw new Error(`hole("${call.name}") at line ${call.line} is not a confirmed hole`)
    const { name, prompt, scope } = call
    const at = { line: call.line, column: call.column }
    // A fill the journal of the run this one continues already holds is run again from
    // there: the Bot is not asked twice for the same hole.
    const replayed = this.plan?.spent === false ? this.plan.fills.get(name) : undefined
    if (replayed !== undefined) {
      const reusedFrom = { runId: this.plan.fromRunId }
      this.journal?.append('hole', { name, prompt, scope, ...at, reusedFrom })
      this.observer.event?.('anbot-workflow/hole', { name, prompt, scope, ...at, reused: true })
      this.journal?.append('hole-filled', { name, code: replayed.code, reusedFrom })
      this.observer.event?.('anbot-workflow/hole-filled', { name, reused: true })
      return replayed.code
    }
    if (this.holesWaiting.has(name)) throw new Error(`hole("${name}") is already waiting in this run`)
    const deferred = Promise.withResolvers()
    this.holesWaiting.set(name, deferred)
    this.journal?.append('hole', { name, prompt, scope, ...at })
    this.observer.event?.('anbot-workflow/hole', { name, prompt, scope, ...at })
    try {
      const code = await deferred.promise
      this.journal?.append('hole-filled', { name, code })
      this.observer.event?.('anbot-workflow/hole-filled', { name })
      return code
    } finally {
      this.holesWaiting.delete(name)
    }
  }

  /** Fill a hole that waits, with the code to run in its place; only a confirmed name. */
  fillHole(name, code) {
    if (this.capabilities.holes !== true) throw new Error('This workflow run fills no holes: the holes capability is off.')
    if (typeof name !== 'string' || name.trim() === '') throw new Error('Name the hole to fill.')
    if (!this.holes.some(hole => hole.name === name)) throw new Error(`"${name}" is not a hole of this run's script.`)
    if (typeof code !== 'string' || code.trim() === '') throw new Error('Give the code to run for the hole.')
    const waiting = this.holesWaiting.get(name)
    if (waiting === undefined) throw new Error(`hole "${name}" is not waiting in this run.`)
    // Taken off the list now: a second fill for the same hole finds nothing waiting.
    this.holesWaiting.delete(name)
    waiting.resolve(code)
    return true
  }

  // The run stopped: every question and every hole that waits on the Bot fails now, so no
  // wait keeps the run from settling.
  voidWaits(reason) {
    const stopped = `The workflow run stopped while it waited: ${typeof reason?.message === 'string' ? reason.message : String(reason)}`
    // Copies: settling and deleting change both maps while they are walked.
    for (const entry of Array.from(this.questions.values())) entry.settle('cancelled', undefined, new Error(stopped))
    for (const [name, waiting] of Array.from(this.holesWaiting)) {
      this.holesWaiting.delete(name)
      waiting.reject(new Error(`hole("${name}" was not filled: ${stopped}`))
    }
  }

  async startChild(request) {
    this.requireActive()
    // At its ceiling a run starts nothing new until the run is continued.
    await this.budget?.admit()
    this.requireActive()
    const callId = ++this.started
    this.calls.set(request.seq, { childId: undefined, result: undefined, label: request.label })
    // The journal keeps a call with its options nested; the guest sends them at the top.
    const end = this.plan === undefined ? undefined : reusableAt(this.plan, this.callOf(request))
    if (end !== undefined) {
      // The journal already holds this subagent's work: no child starts, and the script gets
      // the very result it got the first time.
      this.journal?.append('agent', { ...this.callOf(request), reusedFrom: { runId: this.plan.fromRunId, seq: request.seq } })
      Object.assign(this.calls.get(request.seq), { childId: end.childId, result: end.result })
      this.children.set(callId, { callId, seq: request.seq, reused: true, result: end.result })
      this.observer.event?.('anbot-workflow/reuse', { seq: request.seq, childId: end.childId, fromRunId: this.plan.fromRunId })
      return { callId, childId: end.childId }
    }
    // Written before the child starts, so a crash in between leaves a call that has no end.
    this.journal?.append('agent', this.callOf(request))
    const run = await this.subagents.startActivation({
      provider: this.provider,
      label: `${this.meta.name} child ${callId}`,
      delivery: 'caller',
      signal: this.controller.signal,
      cwd: await this.cwd,
      prompt: [{ type: 'text', text: request.prompt }],
      parent: this.parent,
      ...request.schema === undefined ? {} : { outputSchema: request.schema },
      ...request.provider === undefined && request.model === undefined ? {} : {
        agentOptions: {
          ...request.provider === undefined ? {} : { provider: request.provider },
          ...request.model === undefined ? {} : { model: request.model },
        },
      },
    })
    const record = { callId, seq: request.seq, run }
    this.children.set(callId, record)
    this.calls.get(request.seq).childId = run.childId
    this.observer.childStart?.(run.childId)
    // A provider can publish after the signal fired while startup was pending.
    if (this.controller.signal.aborted) {
      await this.disposeChild(record)
      throw new Error('workflow child started after cancellation')
    }
    return { callId, childId: run.childId }
  }

  async childResult(record) {
    if (record.reused === true) return record.result
    const signal = this.controller.signal
    signal.throwIfAborted()
    const aborted = Promise.withResolvers()
    const onAbort = () => { aborted.reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const result = await Promise.race([record.run.result, aborted.promise])
      // What the subagent measured joins the run before its result reaches the script, so
      // the next start is judged on it.
      await this.budget?.charge(record.run.childId)
      const value = json({
        output: result.output,
        stopReason: result.stopReason,
        ...result.structured === undefined ? {} : { structured: result.structured },
      })
      this.calls.get(record.seq).result = value
      return value
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  disposeChild(record) {
    if (record.reused === true) {
      this.children.delete(record.callId)
      return Promise.resolve()
    }
    record.disposal ??= Promise.resolve().then(() => record.run.dispose()).catch((error) => {
      this.ctx.logger.warn(`workflow-engine: child dispose failed: ${renderThrown(error)}`)
    }).finally(() => {
      this.children.delete(record.callId)
    })
    return record.disposal
  }

  onProgress(event) {
    this.requireActive()
    switch (event.type) {
      case 'phase': this.journal?.append('phase', { title: event.title }); this.observer.phase(event.title); break
      case 'log': this.journal?.append('log', { message: event.message }); this.observer.log(event.message); break
      case 'agent-start':
        this.liveAgents.set(event.info.seq, event.info)
        this.observer.agentStart(event.info)
        break
      case 'agent-end': this.endAgent(event.info); break
      default: assertNever(event, 'workflow progress')
    }
  }

  endAgent(info) {
    if (!this.liveAgents.delete(info.seq)) return
    const call = this.calls.get(info.seq) ?? {}
    this.journal?.append('agent-end', { seq: info.seq, ...call.childId === undefined ? {} : { childId: call.childId }, outcome: info.outcome, ...call.result === undefined ? {} : { result: call.result } })
    this.observer.agentEnd(info)
  }

  // Why the run stopped before its end, for the run that continues it (#74's budget stop).
  noteStop(reason, data = {}) {
    return this.journal?.append('stop', { reason, ...data })
  }

  cancelled() {
    return { value: null, stopReason: 'cancelled', error: `workflow run cancelled: ${this.cancelReason}`, agentsStarted: this.started }
  }

  async drive() {
    let result
    try {
      const cwd = await this.cwd
      this.requireActive()
      if (this.runtime.sandboxMode === undefined && this.policy.mode !== 'danger-full-access') {
        throw new Error(`workflow runtime cannot enforce the ${this.policy.mode} file policy`)
      }
      const outcome = await this.runtime.run(this.runtime.resolve({
        program: {
          'function-body': PROGRAM,
          repl: `await (async () => {\n${PROGRAM}\n})()`,
          script: `(async () => {\n${PROGRAM}\n})()`,
        }[this.runtime.programFormat],
        bindings: [{ global: 'workflowHost', functions: this.bindings() }],
        cwd,
        ...this.runtime.sandboxMode === undefined ? {} : { sandboxPolicy: this.policy },
        timeoutMs: null,
        signal: this.controller.signal,
      }))
      this.terminal = true
      if (this.cancelReason !== undefined) result = this.cancelled()
      else if (outcome.error !== undefined) result = { value: null, stopReason: 'error', error: `workflow execution failed (${outcome.error.kind}): ${outcome.error.message}`, agentsStarted: this.started }
      else result = workflowResult(outcome.value)
    } catch (error) {
      this.terminal = true
      result = this.cancelReason === undefined
        ? { value: null, stopReason: 'error', error: renderThrown(error), agentsStarted: this.started }
        : this.cancelled()
    } finally {
      this.terminal = true
      this.signal?.removeEventListener('abort', this.externalAbort)
      this.controller.abort('workflow settled')
      // Disposing published children releases binding waits; pending starts may publish more.
      for (const record of this.children.values()) void this.disposeChild(record)
      while (this.pending.size > 0) await Promise.allSettled([...this.pending])
      await Promise.all([...this.children.values()].map(record => this.disposeChild(record)))
      this.children.clear()
      for (const info of this.liveAgents.values()) this.endAgent({ ...info, outcome: 'cancelled' })
    }
    this.journal?.append('end', {
      stopReason: result.stopReason,
      agentsStarted: result.agentsStarted,
      ...result.error === undefined ? {} : { error: result.error },
      ...result.stopReason === 'completed' ? { value: result.value } : {},
    })
    return result
  }
}
