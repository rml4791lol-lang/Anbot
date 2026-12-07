// The budget gate of one run (#74, the engine's `budget` capability). The engine reads what
// each ended subagent measured in its own Session and adds it to the run's used count. Once
// that count reaches the ceiling, no new subagent starts: the run says so once and waits
// there until the ceiling is raised or the run is stopped. A subagent already going is left
// alone. DSH's base engine has no budget, so this file is Anbot's own; with the capability
// off, or for a run without a budget, the engine takes no part in a run.

import { usageOfSession, usageTokens } from '../shared/session-usage.js'

const whole = value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

export class RunBudget {
  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx
   * @param {number} budget - the ceiling the run starts with, in tokens
   * @param {{ emit: (payload: object) => void, signal: AbortSignal }} control
   */
  constructor(ctx, budget, { emit, signal }) {
    this.ctx = ctx
    this.budget = budget
    this.limit = budget
    this.used = 0
    this.emit = emit
    this.signal = signal
    // The wait every subagent call shares while the run is at its ceiling.
    this.gate = undefined
    // A stopped run takes the calls waiting there with it.
    this.signal.addEventListener('abort', () => {
      const gate = this.gate
      this.gate = undefined
      gate?.reject(this.signal.reason)
    }, { once: true })
  }

  // Called before a subagent starts. Under the ceiling it returns at once; at it, the call
  // waits until the run is continued, and ends with the run when that is stopped. The run
  // says where it stands once per stop, not once per waiting call.
  async admit() {
    while (this.used >= this.limit) {
      this.signal.throwIfAborted()
      if (this.gate === undefined) {
        this.gate = Promise.withResolvers()
        this.emit({ used: this.used, limit: this.limit })
      }
      await this.gate.promise
    }
  }

  // Called when a subagent ended: what it measured joins the run's used count.
  async charge(childId) {
    try {
      const usage = await usageOfSession(this.ctx, childId)
      if (usage !== undefined) this.used += usageTokens(usage)
    } catch (error) {
      // One subagent whose Session cannot be read adds nothing; the run goes on.
      this.ctx.logger?.warn?.(`workflow-engine: the usage of a subagent could not be read: ${String(error)}`)
    }
  }

  // The user continued the run. The ceiling rises by `addition`, counted from the greater of
  // the ceiling and what is already used, so a run that ran past its ceiling gets the whole
  // addition as room. Answers the new ceiling, or `false` when the run was not waiting.
  continueWith(addition) {
    if (this.gate === undefined || !whole(addition)) return false
    this.limit = Math.max(this.limit, this.used) + addition
    const gate = this.gate
    this.gate = undefined
    gate.resolve()
    return this.limit
  }
}
