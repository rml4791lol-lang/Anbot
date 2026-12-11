// Context compaction: making room in a long Bot conversation in place, by an Anbot
// checkpoint that keeps every message to the Bot word for word.
//
// A Bot's conversations are long-lived, and DSH's own compaction pressure line does not
// apply to them. This module owns that layer instead: it wraps the DSH compaction engine
// so that its automatic pressure and overflow compaction do nothing on a Bot Session and
// /compact is refused, and it answers every range DSH still asks of one (the range a model
// switch needs to fit the new window) with an Anbot checkpoint.
//
// At the end of a turn past the check line the context steward decides, and this module
// condenses the older messages in place while the work is still under way. When the work
// has reached a stopping point the conversation moves on to a fresh part instead, which is
// the checkpoints module's job; the two halves stay apart so this one can be switched off
// on its own.
//
// Switched off (设置 › 插件 › 上下文压缩): no in-place condensation. A long part makes room
// the only other way it knows, by moving on to a fresh part whose handoff package carries
// the user's own messages word for word, so nothing the user said is lost. DSH's own
// compaction stays neutralized either way, so exactly one mechanism ever touches a Bot
// conversation and no native summary appears beside an Anbot checkpoint, and a model switch
// can still write the one checkpoint it needs. Tool-result pruning is not part of this
// switch: it asks no model and loses nothing (the outputs stay in the log).
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { assembleLlmStream } from '../../models/host.js'
import { CHECKPOINT_PROMPT, STEWARD_SYSTEM, checkpointCount, checkpointTail, checkpointTailNote, checkpointText, parseDecision, selectRetainedRange, stewardRequest } from '../../context/host.js'
import { HISTORY_SCAN_PAGES } from '../../../host/constants.js'
import { clip, estimateTokens, splitRef, textOf } from '../../../host/text.js'
import { appendFold, foldOf, seqRangeOf } from './star-fold.js'

export const COMPACTION_FEATURE_ID = 'anbot:context-compaction'

// What this module needs from the conversation: the runtime, the Session size and lines,
// the history reader, the parts bookkeeping, and the switch that moves a part on. They are
// passed in, so the module keeps no state of another module.
export function installCompaction(host) {
  const {
    rt, ctx, clock, placeOf, partLines, recentToolActivity, notePlan, fitHistoryForOutput,
    stripToolBlocks, CHECKPOINT_RETRY_SHORTER, CHECKPOINT_PARTIAL_MIN, NO_SUMMARY, RECENT_TOKENS,
    RECENT_LINE_MAX, TOOL_TRAIL_TOKENS, HANDOFF_READ_MS, NOTE_RETRY_MAX_TOKENS, NOTE_TIMEOUT_MS,
    STEWARD_MAX_TOKENS, STEWARD_TIMEOUT_MS, STEWARD_LINES, ORIGINAL_COMPACT, isSizeError, measureOf,
    tokensOf, sizeOf,
    localPart, contextLines, partsOf, partsOfThread, switches, freshParts, checking, partBase,
    cutOffs, noteFailures, lowerPartBase, grown, isAgentIdle, readOnly, canMakeRoom, startSwitch,
    lastTurnEnd,
  } = host

  // The switch on the plugins page. Off means no in-place condensation anywhere, never
  // that DSH condenses a Bot conversation by itself.
  const enabled = () => rt.featureEnabled?.(COMPACTION_FEATURE_ID) !== false

  // Per part on a local agent CLI: the compactions already looked at, and the parts
  // the CLI condensed without saying yet how full they are now.
  const cliCompactions = new Map()
  const condensedUnmeasured = new Set()
  // The backend's own entry points leave Bot Sessions alone, earlier parts and group
  // records included: automatic pressure and overflow compaction do nothing, and
  // /compact is refused. Only Anbot condenses a Bot Session, when the steward says so,
  // and then the summary is Anbot's checkpoint. An explicit range is different: with
  // those entry points closed, the only range DSH still asks of a Bot Session is the one
  // a model switch needs to fit the new model's window, and a refusal there ended the
  // switch itself (MODEL_SWITCH_COMPACTION_FAILED). So Anbot condenses that range as its
  // own checkpoint instead. Each preset mount has its own compaction backend. Every other
  // Session, subagents included, is as it was.
  const adoptedEngines = new Set()
  // Sessions Anbot itself is condensing right now.
  const condensing = new Set()
  // Parts whose end-of-turn check lost the part to a turn that had already started, by
  // session id like the rest of the per-part bookkeeping. The check is not dropped: the
  // part owes it, and the next step of that turn runs it there, from the check line on
  // (#246). One debt per part, and a step that runs it settles it, so a part can never
  // collect a second one.
  const owedChecks = new Set()
  // The range of a Bot Session DSH is condensing for a model switch, where the route the
  // Session used last is the one being switched away from.
  const switchRanges = new Map()
  const refuseCompaction = () => Promise.reject(new Error(
    'A Bot conversation makes room on its own, and read_own_chat searches all of it.'))
  const isBotTarget = (target) => {
    const id = target?.session?.id
    return id !== undefined && (rt.selfOf(id) !== undefined || rt.roomOf(id) !== undefined)
  }
  const ownedByBot = target => isBotTarget(target) && !condensing.has(target.session.id)
  // Condenses a range of a Bot Session the way Anbot condenses its own parts: the
  // session counts as condensing, so the summary hook writes Anbot's checkpoint rather
  // than the backend writing one of its own.
  async function condenseRange(target, run, { forSwitch = false, range } = {}) {
    const sessionId = target.session.id
    condensing.add(sessionId)
    if (forSwitch) switchRanges.set(sessionId, range)
    try {
      return await run()
    } finally {
      condensing.delete(sessionId)
      if (forSwitch) switchRanges.delete(sessionId)
    }
  }
  // The engine that serves this agent, when Anbot can condense through it.
  const engineOf = agent => [ctx.get('agentPresets')?.serviceFor(agent, 'compaction'), ctx.get('compaction')]
    .find(engine => typeof engine?.[ORIGINAL_COMPACT]?.summarize === 'function')
  // The wrapper decides per call, so it can go on before the Session is a Bot's.
  function adoptCompaction(agent) {
    adoptEngine(ctx.get('agentPresets')?.serviceFor(agent, 'compaction'))
    adoptEngine(ctx.get('compaction'))
  }
  function adoptEngine(engine) {
    // The mark lives on the engine itself, so two lookups of one engine adopt it once.
    if (engine === undefined || engine[ORIGINAL_COMPACT] !== undefined || typeof engine.compactIfNeeded !== 'function') return
    const original = engine[ORIGINAL_COMPACT] = {
      compactIfNeeded: engine.compactIfNeeded,
      compactNow: engine.compactNow,
      compactRegion: engine.compactRegion,
      // compaction-basic's one customization hook; it runs for every summary.
      ...(typeof engine.summarize === 'function' ? { summarize: engine.summarize } : {}),
    }
    engine.compactIfNeeded = function compactOutsideBots(target, trigger, signal) {
      if (ownedByBot(target)) return Promise.resolve(null)
      return original.compactIfNeeded.call(this, target, trigger, signal)
    }
    engine.compactNow = function compactNowOutsideBots(target, signal, commandId) {
      if (ownedByBot(target)) return refuseCompaction()
      return original.compactNow.call(this, target, signal, commandId)
    }
    engine.compactRegion = function compactRegionOutsideBots(start, end, target, signal) {
      if (!ownedByBot(target)) return original.compactRegion.call(this, start, end, target, signal)
      // Without the summary hook the backend would summarize a Bot conversation itself,
      // so that case keeps the refusal.
      if (original.summarize === undefined) return refuseCompaction()
      return condenseRange(target, () => original.compactRegion.call(this, start, end, target, signal), { forSwitch: true, range: { start, end } })
    }
    if (original.summarize !== undefined) {
      engine.summarize = function summarizeForBots(input, agent, signal) {
        if (isBotTarget(agent)) return writeCheckpoint(input, agent, signal)
        return original.summarize.call(this, input, agent, signal)
      }
    }
    adoptedEngines.add(engine)
  }
  ctx.effect(() => () => {
    for (const engine of adoptedEngines) {
      for (const [key, method] of Object.entries(engine[ORIGINAL_COMPACT] ?? {})) {
        delete engine[key]
        if (engine[key] !== method) engine[key] = method
      }
      delete engine[ORIGINAL_COMPACT]
    }
    adoptedEngines.clear()
  }, 'anbot: Bot compaction')
  ctx.on('agent/created', ({ agent }) => { adoptCompaction(agent) })

  // The messages to the Bot in this part, newest kept first within the budget, as a
  // checkpoint carries them. Read from the saved record, so messages an earlier
  // checkpoint condensed are there too. When `includeRecent` is true (the backend did
  // not retain a multi-message verbatim tail on the surface), half the budget keeps
  // the latest user+Bot exchanges verbatim plus a compact recent tool trail so active
  // work does not lose immediate context.
  async function checkpointContext(sessionId, { budget, group, number, includeRecent = false, tailText = '' }) {
    const recent = []
    const kept = []
    const recentBudget = includeRecent ? Math.floor(budget * 0.5) : 0
    const toolBudget = includeRecent ? Math.min(TOOL_TRAIL_TOKENS, Math.floor(budget * 0.15)) : 0
    const keptBudget = Math.max(0, budget - recentBudget - toolBudget)
    let recentUsed = 0
    let recentFull = !includeRecent
    let keptUsed = 0
    let more = false
    let skippedTail = false
    const stamp = line => (group ? `[${clock(line.time)}]` : `[part ${number} #${line.seq} · ${clock(line.time)}]`)
    const read = { continue: () => recent.length === 0 && kept.length === 0 }
    for await (const line of partLines(sessionId, AbortSignal.timeout(HANDOFF_READ_MS), { group, pages: HISTORY_SCAN_PAGES, read })) {
      // Skip duplicating the single assistant reply DSH already kept verbatim right
      // after the checkpoint on the surface.
      if (includeRecent && !skippedTail && tailText !== '' && line.who === 'you' && line.text === `You: ${tailText}`) {
        skippedTail = true
        continue
      }
      if (!recentFull) {
        const text = `${stamp(line)} ${clip(line.text, RECENT_LINE_MAX, 'read_own_chat shows all of it')}`
        const cost = estimateTokens(text)
        if (recent.length === 0 || recentUsed + cost <= recentBudget) {
          recent.push(text)
          recentUsed += cost
          if (read.capped) {
            more = true
            break
          }
          continue
        }
        recentFull = true
      }
      if (line.who === 'you') continue
      const text = `${stamp(line)} ${clip(line.text, RECENT_LINE_MAX, 'read_own_chat shows all of it')}`
      const cost = estimateTokens(text)
      if ((kept.length > 0 || recent.length > 0) && keptUsed + cost > keptBudget) {
        more = true
        break
      }
      kept.push(text)
      keptUsed += cost
      if (read.capped) {
        more = true
        break
      }
    }
    more ||= read.complete !== true
    const tools = includeRecent ? await recentToolActivity(sessionId, { maxTokens: toolBudget }) : []
    return { recent: recent.reverse(), tools, kept: kept.reverse(), more }
  }

  // The star-map section for the range this checkpoint replaces, and the row that keeps
  // it. Empty when the range cannot be lined up with the surface, when no turn in it has
  // finished, or when anything goes wrong: a description of a checkpoint never costs the
  // checkpoint itself.
  function foldSectionOf(session, messages, { part, summaryRef }) {
    if (typeof session.snapshotEvents !== 'function') return undefined
    try {
      const range = seqRangeOf(session, messages)
      if (range === undefined) return undefined
      const nodes = measureOf(session)?.nodes ?? []
      const tokensIn = nodes
        .filter(node => node.seq >= range.fromSeq && node.seq <= range.toSeq)
        .reduce((total, node) => total + (node.tokens ?? 0), 0)
      return foldOf({ rt, session, events: session.snapshotEvents(), range, part, summaryRef, tokensIn })
    } catch (error) {
      rt.warn('anbot: the star-map section for %s was left out: %s', session.id, error)
      return undefined
    }
  }

  // Anbot's summary for a Bot Session, in place of the backend's. Like the backend's
  // own, it is one request on the conversation's own prefix, so the provider serves
  // that from cache.
  async function writeCheckpoint(input, agent, signal) {
    const session = agent.session
    const route = session?.requestHeader?.()?.config
    if (!route?.provider || !route?.model) throw new Error('the Session has not called a model yet')
    // The results list grows with the work, so the checkpoint may write as much as one
    // of the Bot's own replies.
    const maxTokens = route.maxTokens
    const head = input.messages
    const forSwitch = switchRanges.has(session.id)
    // DSH compares against these selected nodes' route prices, not the attachment
    // references' structural estimates. Snapshot before the summary request runs.
    const range = switchRanges.get(session.id)
    const nodes = range === undefined ? undefined : measureOf(session)?.nodes
    const start = nodes?.findIndex(node => node.seq === range.start) ?? -1
    const end = nodes?.findIndex(node => node.seq === range.end) ?? -1
    const rangeTokens = start >= 0 && end >= start
      ? nodes.slice(start, end + 1).reduce((total, node) => total + node.tokens, 0)
      : undefined
    const tail = checkpointTail(head, session.deriveMessages())
    const prompt = tail.length === 0 ? CHECKPOINT_PROMPT : `${CHECKPOINT_PROMPT}\n\n${checkpointTailNote(tail)}`
    const written = await summaryThrough(session, route, { input, head, tail, prompt, maxTokens, signal })
    const place = placeOf(session.id)
    const lines = await contextLines(session).catch(() => undefined)
    const number = place === undefined ? 1
      : place.roomId === undefined ? partsOfThread(place.botId, session.id).length
        : partsOf(undefined, place.roomId).length
    const tailText = tail.length === 1 && tail[0]?.role === 'assistant' ? textOf(tail[0].content).trim() : ''
    const { recent, tools, kept, more } = await checkpointContext(session.id, {
      budget: Math.min(RECENT_TOKENS, Math.floor((lines?.check ?? 4 * RECENT_TOKENS) / 4)),
      group: place?.roomId !== undefined,
      number,
      includeRecent: !forSwitch && tail.length <= 1,
      tailText,
    })
    const checkpoint = (summary, kept, more, recent = [], tools = [], fold = '') => checkpointText({ number: checkpointCount(input.messages) + 1, summary, kept, more, recent, tools, fold })
    let summary = written?.summary ?? NO_SUMMARY
    let shownMore = more
    // A model switch gets the range DSH asked for, with no room to spare, so it carries no
    // section at all. Any other checkpoint describes the range it is replacing.
    const folded = forSwitch ? undefined : foldSectionOf(session, input.messages, { part: number, summaryRef: checkpointCount(input.messages) + 1 })
    let fold = folded?.section ?? ''
    let text = checkpoint(summary, kept, shownMore, recent, tools, fold)
    const meter = ctx.get('tokenMeter')
    if (typeof meter?.estimateMessage === 'function') {
      // DSH rejects any checkpoint whose framed size is not strictly smaller than the
      // replaced region (`summary is not smaller than the shadowed content`). Reserve
      // 112 tokens for its three-block checkpoint framing and headroom.
      const replacedTokens = rangeTokens ?? input.messages.filter(message => message.role !== 'system')
        .reduce((total, message) => total + meter.estimateMessage(message), 0)
      const budget = Math.floor(replacedTokens * 0.95) - 112
      const cost = value => meter.estimateMessage(createUserMessage({ content: [{ type: 'text', text: value }] }))
      // The section goes first, before the messages, the tool trail and the recent
      // exchanges: whichever it is, the checkpoint shrinks exactly as it did before.
      if (fold !== '' && cost(text) > budget) {
        fold = ''
        text = checkpoint(summary, kept, shownMore, recent, tools, '')
      }
      while (kept.length > 0 && cost(text) > budget) {
        kept.shift()
        shownMore = true
        text = checkpoint(summary, kept, shownMore, recent, tools)
      }
      while (tools.length > 0 && cost(text) > budget) {
        tools.shift()
        text = checkpoint(summary, kept, shownMore, recent, tools)
      }
      while (recent.length > 0 && cost(text) > budget) {
        recent.shift()
        shownMore = true
        text = checkpoint(summary, kept, shownMore, recent, tools)
      }
      if (forSwitch) {
        while (summary.length > 0 && cost(text) > budget) {
          summary = summary.slice(0, Math.floor(summary.length * 0.75)).trimEnd()
          text = checkpoint(summary, [], true)
        }
        if (cost(text) > budget) {
          const minimal = 'Earlier context: read_own_chat.'
          const marked = `[Checkpoint ${checkpointCount(input.messages) + 1}] ${minimal}`
          text = cost(marked) <= budget ? marked : minimal
        }
      }
    }
    // The row points at the checkpoint that carries the section, so it is written only
    // once the section is in the text for good.
    if (fold !== '' && folded?.block !== undefined) appendFold(rt, session.id, folded.block)
    return {
      summary: [{ type: 'text', text }],
      rawOutput: written?.rawOutput ?? [{ type: 'text', text: NO_SUMMARY }],
      llmStreamCall: written !== undefined,
      provider: written?.provider ?? route.provider,
      model: written?.model ?? route.model,
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(written?.usage === undefined ? {} : { usage: written.usage }),
    }
  }

  // Plain-text fallback messages used only when switching to a smaller-window model
  // whose first summary attempt overflowed on the full history.
  function compactSwitchTranscript(messages, prompt) {
    const system = messages.filter(message => message?.role === 'system')
    const body = messages.filter(message => message?.role !== 'system').slice(-24)
    const lines = []
    let chars = 0
    for (const message of [...body].reverse()) {
      const text = textOf(message?.content).replace(/\s+/g, ' ').trim()
      if (text === '') continue
      const label = message.role === 'assistant' ? 'Assistant' : message.role === 'tool' ? 'Tool' : 'User'
      const piece = `${label}: ${text.slice(0, 1_500)}`
      if (lines.length > 0 && chars + piece.length > 24_000) break
      lines.push(piece)
      chars += piece.length
    }
    const transcript = lines.reverse().join('\n')
    return [
      ...system,
      { role: 'user', content: [{ type: 'text', text: `${transcript ? `Recent conversation excerpt (oldest first):\n${transcript}\n\n` : ''}${prompt}` }] },
    ]
  }

  // The summary request itself. The Session's own route answers it, as it always has. A
  // range DSH condenses for a model switch is different: the route the Session used last
  // is the one being switched away from, and the switch can be because of that route (a
  // model out of quota, for one). So the Bot's own model is tried next, and with no route
  // left the checkpoint carries the messages without a summary rather than fail - a
  // failure there is what DSH reports as MODEL_SWITCH_COMPACTION_FAILED, and it would
  // leave the Bot on the model the user is trying to leave.
  async function summaryThrough(session, route, { input, head, tail, prompt, maxTokens, signal }) {
    const forSwitch = switchRanges.has(session.id)
    const routes = [{ ...route, sameRoute: true }]
    if (forSwitch) {
      const bot = rt.selfOf(session.id) === undefined ? undefined : rt.botOf(rt.selfOf(session.id))
      const ref = bot === undefined ? undefined : await Promise.resolve(rt.desiredModel?.(bot)).catch(() => undefined)
      const wanted = splitRef(ref)
      if (wanted !== undefined && routes.every(one => one.provider !== wanted.provider || one.model !== wanted.model)) routes.push({ ...wanted, sameRoute: false })
    }
    const callOnce = async (one, { routeMaxTokens, withoutTools = false, compactInput = false, trimmed = false, shorter = false, lowerEffort = false, plannedEffort } = {}) => {
      const dropTools = withoutTools || compactInput
      const keepPrefix = one.sameRoute === true && !dropTools && !trimmed && !shorter && !lowerEffort
      const retryPrompt = shorter ? `${prompt}\n\n${CHECKPOINT_RETRY_SHORTER}` : prompt
      const effectivePrompt = dropTools ? `${retryPrompt}\n\nOutput only the summary as plain text, without calling any tools.` : retryPrompt
      let callOptions
      if (keepPrefix) {
        const { sameRoute: _sameRoute, ...preserved } = one
        callOptions = {
          ...preserved,
          provider: one.provider,
          model: one.model,
          messages: [...head, ...tail, { role: 'user', content: [{ type: 'text', text: effectivePrompt }] }],
          toolHistory: session.toolHistory(),
          ...(input.tools ? { tools: [...input.tools] } : {}),
          ...(routeMaxTokens !== undefined ? { maxTokens: routeMaxTokens } : {}),
          sessionId: session.id,
          purpose: 'compaction',
          signal,
        }
      } else {
        const plan = await notePlan({ ...one, ...(routeMaxTokens === undefined ? {} : { maxTokens: routeMaxTokens }) })
        const effort = plannedEffort !== undefined ? plannedEffort : plan.effort
        const windowCap = Number.isInteger(plan.window) && plan.window > 0 ? Math.max(512, Math.floor(plan.window * 0.25)) : NOTE_RETRY_MAX_TOKENS
        const retryBudget = Math.min(NOTE_RETRY_MAX_TOKENS, plan.limit, windowCap)
        const callMaxTokens = shorter ? retryBudget : routeMaxTokens
        const stripped = dropTools && !trimmed ? stripToolBlocks([...head, ...tail], one) : [...head, ...tail]
        const baseHistory = compactInput && !trimmed
          ? fitHistoryForOutput(stripped, { route: one, window: plan.window, targetOutput: callMaxTokens ?? retryBudget, prompt: effectivePrompt, minimalSystem: 'You are writing a concise internal checkpoint summary for this conversation.' })
          : stripped
        const fullMessages = [...baseHistory, { role: 'user', content: [{ type: 'text', text: effectivePrompt }] }]
        callOptions = {
          provider: one.provider,
          model: one.model,
          ...(effort === undefined ? {} : { reasoningEffort: effort }),
          messages: trimmed ? compactSwitchTranscript([...head, ...tail], retryPrompt) : fullMessages,
          ...(dropTools || trimmed ? {} : { toolHistory: session.toolHistory(), ...(input.tools ? { tools: [...input.tools] } : {}) }),
          ...(callMaxTokens !== undefined ? { maxTokens: callMaxTokens } : {}),
          sessionId: session.id,
          purpose: 'compaction',
          signal,
        }
      }
      const assembler = await (rt.assembleLlm ? rt.assembleLlm(callOptions) : assembleLlmStream(ctx, callOptions, { backoff: rt.config?.llmRetryBackoff }))
      const finish = assembler.finish
      if (finish.kind === 'error' || finish.kind === 'aborted') {
        const err = new Error(finish.failure?.message ?? finish.kind)
        if (finish.failure?.code !== undefined) err.code = finish.failure.code
        if (finish.failure?.status !== undefined) err.status = finish.failure.status
        throw err
      }
      const rawOutput = assembler.blocks()
      const summary = rawOutput.filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
      return { summary, rawOutput, finish: finish.kind, usage: assembler.usage }
    }
    let last
    for (let index = 0; index < routes.length; index += 1) {
      const one = routes[index]
      const routeMaxTokens = index === 0 ? maxTokens : undefined
      let bestTruncated
      let compacted = false
      const rememberTruncated = (candidate) => {
        if (candidate?.finish !== 'max-tokens' || candidate.summary.length < CHECKPOINT_PARTIAL_MIN) return
        if (bestTruncated === undefined || candidate.summary.length > bestTruncated.summary.length) bestTruncated = candidate
      }
      try {
        let withoutTools = false
        let res = await callOnce(one, { routeMaxTokens })
        if (res.finish !== 'max-tokens' && (res.summary === '' || res.finish === 'tool-calls') && input.tools?.length > 0) {
          withoutTools = true
          res = await callOnce(one, { routeMaxTokens, withoutTools })
        }
        if (res.finish === 'max-tokens') {
          rememberTruncated(res)
          rt.warn('anbot: checkpoint summary for %s on %s/%s was cut off at output limit (output %s tokens, %d chars); retrying shorter without tools', session.id, one.provider, one.model, res.usage?.outputTokens ?? 'unknown', res.summary.length)
          withoutTools = true
          compacted = true
          res = await callOnce(one, { routeMaxTokens, withoutTools, compactInput: true, shorter: true, lowerEffort: true })
          rememberTruncated(res)
        }
        if (res.finish !== 'max-tokens' && res.summary !== '') {
          return { summary: res.summary, rawOutput: res.rawOutput, provider: one.provider, model: one.model, usage: res.usage }
        }
        if (bestTruncated !== undefined) {
          rt.warn('anbot: using truncated checkpoint summary for %s on %s/%s (%d chars) after shorter retry still hit output limit', session.id, one.provider, one.model, bestTruncated.summary.length)
          return { summary: bestTruncated.summary, rawOutput: bestTruncated.rawOutput, provider: one.provider, model: one.model, usage: bestTruncated.usage }
        }
        if (res.finish === 'max-tokens') throw new Error('the checkpoint was cut off at the output limit')
        throw new Error('the checkpoint was empty')
      } catch (error) {
        let failure = error
        if (!signal?.aborted && isSizeError(failure) && (!compacted || (forSwitch && index > 0))) {
          try {
            const res = forSwitch && index > 0
              ? await callOnce(one, { routeMaxTokens, withoutTools: true, trimmed: true })
              : await callOnce(one, { routeMaxTokens, withoutTools: true, compactInput: true, shorter: true })
            rememberTruncated(res)
            if (res.finish !== 'max-tokens' && res.summary !== '') {
              return { summary: res.summary, rawOutput: res.rawOutput, provider: one.provider, model: one.model, usage: res.usage }
            }
          } catch (trimmedError) {
            failure = trimmedError
          }
        }
        if (!signal?.aborted && bestTruncated !== undefined) {
          rt.warn('anbot: using truncated checkpoint summary for %s on %s/%s (%d chars) after retry failed: %s', session.id, one.provider, one.model, bestTruncated.summary.length, failure?.message ?? failure)
          return { summary: bestTruncated.summary, rawOutput: bestTruncated.rawOutput, provider: one.provider, model: one.model, usage: bestTruncated.usage }
        }
        // A cancelled request is the caller's own decision, not a route that cannot answer.
        if (!forSwitch || signal?.aborted) throw failure
        last = failure
        rt.warn('anbot: no checkpoint from %s/%s for %s: %s', one.provider, one.model, session.id, failure?.message ?? failure)
      }
    }
    rt.warn('anbot: the checkpoint for %s carries no summary; the switch goes ahead without one: %s', session.id, last?.message ?? last)
    return undefined
  }

  // The steward's call: the latest messages of this part, and nothing of the Bot's
  // own prefix, so it stays small. Undefined when its answer names no action.
  async function askSteward(agent, { midTurn }) {
    const session = agent.session
    const local = localPart(session)
    const own = session.requestHeader()?.config
    if (!own?.provider || !own?.model) return undefined
    const group = placeOf(agent.id)?.roomId !== undefined
    const lines = []
    // Scan up to HISTORY_SCAN_PAGES so a long tool-heavy turn still reaches the user's
    // request, while normal turns stop on page 1 as soon as STEWARD_LINES are collected.
    for await (const line of partLines(agent.id, AbortSignal.timeout(HANDOFF_READ_MS), { group, pages: HISTORY_SCAN_PAGES })) {
      lines.push({ who: line.who, text: line.who === 'you' || line.who === 'user' ? line.text.replace(/^(?:You|User): /, '') : line.text })
      if (lines.length >= STEWARD_LINES) break
    }
    // A CLI's own compactions are this part's checkpoints.
    const checkpoints = local ? rt.localAgentContext?.(agent.id)?.compactions ?? 0 : checkpointCount(session.deriveMessages())
    const request = stewardRequest({ lines, midTurn, checkpoints, group })
    // A part on a local agent CLI asks its own CLI and model, in a one-off session.
    if (local) return parseDecision(await rt.localAgentAsk(agent.id, { system: STEWARD_SYSTEM, prompt: request, signal: AbortSignal.timeout(STEWARD_TIMEOUT_MS) }))
    const route = own
    const { effort, limit } = await notePlan(route)
    // The decision needs no long thinking.
    const callOptions = {
      provider: route.provider,
      model: route.model,
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
      system: STEWARD_SYSTEM,
      messages: rt.tagUsage([{ role: 'user', content: [{ type: 'text', text: request }] }], { sessionId: agent.id, kind: 'compaction' }),
      maxTokens: Math.min(STEWARD_MAX_TOKENS, limit),
      sessionId: session.id,
      purpose: 'compaction',
      signal: AbortSignal.timeout(STEWARD_TIMEOUT_MS),
    }
    const assembler = await (rt.assembleLlm ? rt.assembleLlm(callOptions) : assembleLlmStream(ctx, callOptions, { backoff: rt.config?.llmRetryBackoff }))
    const finish = assembler.finish
    if (finish.kind === 'error' || finish.kind === 'aborted') throw new Error(finish.failure?.message ?? finish.kind)
    return parseDecision(assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('\n'))
  }

  // What the steward decides; a part that cannot be condensed, or a steward that
  // gives no answer, moves on as it always could.
  async function decide(agent, { midTurn }) {
    // Switched off, a part never condenses in place: it moves on, and the handoff carries
    // the messages word for word. No steward call is spent on a decision already made.
    // Tool-result pruning is not part of this switch: it writes no summary and loses
    // nothing (the outputs stay in the log), so it goes on either way.
    if (!enabled()) return 'switch'
    if (!localPart(agent.session) && engineOf(agent) === undefined) return 'switch'
    try {
      const action = await askSteward(agent, { midTurn })
      if (action !== undefined) return action
      rt.warn('anbot: the context steward gave no usable answer for %s; moving on to a fresh part', agent.id)
    } catch (error) {
      rt.warn('anbot: the context steward failed for %s; moving on to a fresh part: %s', agent.id, error)
    }
    return 'switch'
  }

  // Model-free tool-result pruning through DSH's documented toolResultPruner service.
  // Called only once a part crosses a pressure line so prefix cache stays intact below
  // the line. Reclaims oversized tool outputs without spending LLM tokens or losing dialogue.
  async function pruneToolResults(agent, { inTurn = false } = {}) {
    if (localPart(agent.session)) return { pruned: 0 }
    if (!inTurn && !isAgentIdle(agent)) return { busy: true, pruned: 0 }
    const pruner = ctx.get?.('agentPresets')?.serviceFor?.(agent, 'toolResultPruner') ?? ctx.get?.('toolResultPruner')
    if (typeof pruner?.pruneSession !== 'function') return { pruned: 0 }
    const run = async () => {
      const before = tokensOf(agent.session)
      const outcome = pruner.pruneSession(agent.session)
      const count = outcome?.pruned?.length ?? 0
      if (count === 0) return { pruned: 0, before, after: before }
      await ctx.sessions.flush(agent.session)
      const after = tokensOf(agent.session)
      ctx.logger.info('anbot: pruned %d oversized tool result(s) in %s (%d -> %d tokens, %d chars removed)', count, agent.id, before ?? -1, after ?? -1, outcome.charsRemoved ?? 0)
      return { pruned: count, before, after }
    }
    let entered = false
    let maintenanceSignal
    try {
      if (inTurn) return await run()
      return await agent.runMaintenance(async (signal) => {
        entered = true
        maintenanceSignal = signal
        if (signal?.aborted) return { busy: true, pruned: 0 }
        return run()
      })
    } catch (error) {
      if (!inTurn && (!entered || maintenanceSignal?.aborted || error?.code === 'busy' || error?.code === 'cancelled')) {
        return { busy: true, pruned: 0 }
      }
      rt.warn('anbot: pruning tool results for %s failed: %s', agent.id, error)
      return { pruned: 0 }
    }
  }

  // Condenses the part through its own backend. `inTurn`: before a step of a running
  // turn past the hard line, retains a balanced recent verbatim tail (~16% of the usable
  // window, capped below the check line) via compactRegion and only falls back to
  // context-overflow when still at or above the hard line; otherwise runs as an idle
  // maintenance pass whose checkpoint carries recent verbatim exchanges and tool activity.
  // True when the part ended up at or below its target line, false when it did not (it then
  // moves on), undefined when a turn got in first. The backend's own pass lands within a
  // token of the line it is given, so a part that has just made room counts as having made
  // it: sitting on the line it is not checked again until it grew by a quarter of the line
  // (parts.js `grown`), and switching it then would throw away the room it just made.
  async function condense(agent, lines, { inTurn, signal, outcome }) {
    // Nothing condenses in place while the feature is off; false means the caller moves on.
    if (!enabled()) return false
    if (localPart(agent.session)) return condenseLocal(agent, lines, signal)
    const engine = engineOf(agent)
    const before = tokensOf(agent.session)
    const sessionId = agent.session.id
    const target = inTurn ? lines.hard : lines.check
    const formatError = error => (error?.cause ? `${error} (cause: ${error.cause?.message ?? error.cause})` : error)
    condensing.add(sessionId)
    try {
      // Through the service itself, past Anbot's own wrapper: only a call on the
      // service gives the engine its own context, with the services it injects.
      let result = null
      if (inTurn) {
        const retainTokens = Math.min(Math.floor(lines.usable * 0.16), Math.floor(lines.check * 0.35))
        const range = typeof engine.compactRegion === 'function'
          ? selectRetainedRange(agent.session, measureOf(agent.session), retainTokens)
          : null
        if (range !== null) {
          let fellBack = false
          try {
            result = await engine.compactRegion(range.start, range.end, agent, signal)
          } catch (regionError) {
            if (signal?.aborted) throw regionError
            fellBack = true
            rt.warn('anbot: retained-tail condense for %s fell back to overflow compaction: %s', agent.id, formatError(regionError))
            result = await engine.compactIfNeeded(agent, 'context-overflow', signal)
          }
          const afterRetained = tokensOf(agent.session)
          if (!fellBack && result !== null && afterRetained !== undefined && afterRetained >= target) {
            await pruneToolResults(agent, { inTurn: true })
            const afterTailPrune = tokensOf(agent.session)
            if (afterTailPrune === undefined || afterTailPrune >= target) {
              try {
                result = await engine.compactIfNeeded(agent, 'context-overflow', signal) ?? result
              } catch (followUpError) {
                if (signal?.aborted) throw followUpError
                rt.warn('anbot: follow-up overflow compaction for %s failed after retained-tail commit: %s', agent.id, formatError(followUpError))
              }
            }
          }
        } else {
          result = await engine.compactIfNeeded(agent, 'context-overflow', signal)
        }
      } else {
        result = await engine.compactNow(agent, AbortSignal.timeout(NOTE_TIMEOUT_MS))
      }
      if (result === null) return false
    } catch (error) {
      if (!inTurn && (error?.code === 'busy' || error?.code === 'cancelled')) return undefined
      if (outcome !== undefined && isSizeError(error)) outcome.overflow = true
      rt.warn('anbot: condensing %s failed: %s', agent.id, formatError(error))
      return false
    } finally {
      condensing.delete(sessionId)
    }
    // The prefix cache starts over anyway, so the memory section catches up.
    rt.renewMemory(sessionId)
    const after = tokensOf(agent.session) ?? before
    partBase.set(agent.id, after)
    ctx.logger.info('anbot: %s condensed from %d to %d tokens (check line %d, hard line %d)', agent.id, before ?? -1, after ?? -1, lines.check, lines.hard)
    return after <= target
  }

  // A part on a local agent CLI condenses through the CLI's own compaction. Undefined
  // when the CLI offers no command for it: it condenses on its own near its window,
  // and the part is checked again once it grew. A CLI that reports its size only with
  // its next turn leaves the part marked, and that check moves it on if it is still
  // past the line.
  async function condenseLocal(agent, lines, signal) {
    const before = sizeOf(agent.session)
    let result
    let requested
    try {
      // Under the agent's maintenance, so no turn starts on the CLI session meanwhile.
      result = await agent.runMaintenance(held => {
        requested = AbortSignal.any([held, signal ?? AbortSignal.timeout(NOTE_TIMEOUT_MS)])
        return rt.localAgentCompact(agent.id, requested)
      })
    } catch (error) {
      if (requested === undefined || requested.aborted || ['LOCAL_AGENT_BUSY', 'busy', 'cancelled'].includes(error?.code)) return undefined
      rt.warn('anbot: the local agent of %s did not condense: %s', agent.id, error)
      return false
    } finally {
      cliCompactions.set(agent.id, rt.localAgentContext?.(agent.id)?.compactions ?? 0)
    }
    if (result === 'unsupported') {
      partBase.set(agent.id, before ?? 0)
      return undefined
    }
    rt.renewMemory(agent.id)
    const after = sizeOf(agent.session)
    partBase.set(agent.id, after ?? 0)
    if (after === undefined) condensedUnmeasured.add(agent.id)
    ctx.logger.info('anbot: %s condensed by its local agent from %d to %d tokens (check line %d, hard line %d)', agent.id, before ?? -1, after ?? -1, lines.check, lines.hard)
    return after === undefined || after <= lines.check
  }

  // The part owes this check to the turn that has already started: that turn's next step
  // runs it before its own model call, from the check line on. A check that drops here
  // instead leaves the part above its mark until the user stops. Only a switched-on part
  // owes one, so switched off the check lands exactly where it did before this existed.
  const oweCheck = (agent) => {
    if (enabled()) owedChecks.add(agent.session.id)
  }

  // At the end of a turn past the check line, the steward decides once. Either way
  // the part ends up below the line, and nothing is decided again until it grows
  // past it. A turn that started first takes the decision over to its own next step.
  async function checkContext(agent) {
    if (switches.has(agent.id) || freshParts.has(agent.id) || checking.has(agent.id) || readOnly()) return
    if (lastTurnEnd(agent)?.data?.reason?.kind === 'error') return
    if (localPart(agent.session)) return checkLocal(agent)
    // Switched off, a part that still runs a workflow is left alone: moving it on would stop
    // the workflow, and making room in place is exactly what is off.
    if (!enabled() && rt.workflowRunsActive?.(agent.id) === true) return
    // Twice in a row stopped by the route's window (nothing written, or a short answer
    // far below any real output limit): the request is over the window the route really
    // has, so the same size is not sent again. The part moves on the way an overflow
    // moves it, without a note at that size.
    if ((cutOffs.get(agent.id) ?? 0) >= 2) {
      if (await canMakeRoom(agent) && startSwitch(agent, { cutoff: true, idle: true }) !== false) {
        cutOffs.delete(agent.id)
      }
      return
    }
    const lines = await contextLines(agent.session)
    const tokens = tokensOf(agent.session)
    lowerPartBase(agent.id, tokens)
    if (lines === undefined || tokens === undefined || tokens < lines.check || !grown(agent.id, tokens, lines)) return
    const hard = tokens >= lines.hard
    if (!hard && Date.now() < (noteFailures.get(agent.id)?.until ?? 0)) return
    checking.add(agent.id)
    // This check answers for whatever an earlier one left owed.
    owedChecks.delete(agent.session.id)
    try {
      const pruned = await pruneToolResults(agent, { inTurn: false })
      if (pruned.busy === true) return oweCheck(agent)
      if (pruned.pruned > 0) {
        const afterPrune = tokensOf(agent.session)
        if (afterPrune !== undefined && afterPrune < lines.check) {
          partBase.set(agent.id, afterPrune)
          return
        }
      }
      if (!isAgentIdle(agent)) return oweCheck(agent)
      const outcome = { overflow: false }
      // A workflow still runs in this part as a job of this Session, and archiving the
      // part would stop it. So the part makes room in place; only a checkpoint that
      // cannot leaves it no choice.
      const choice = rt.workflowRunsActive?.(agent.id) === true ? 'compact' : await decide(agent, { midTurn: false })
      if (choice === 'compact') {
        const condensed = await condense(agent, lines, { inTurn: false, outcome })
        if (condensed === true) return
        // Undefined is a turn that got in first: the part is as it was, and owes the check.
        if (condensed === undefined) return oweCheck(agent)
      }
      if (switches.has(agent.id)) return
      if (!isAgentIdle(agent)) return oweCheck(agent)
      if (!await canMakeRoom(agent)) return
      startSwitch(agent, { hard: (tokensOf(agent.session) ?? tokens) >= lines.hard || outcome.overflow, ...(outcome.overflow ? { overflow: true } : {}), idle: true })
    } finally {
      checking.delete(agent.id)
    }
  }

  // A part on a local agent CLI, at the end of a turn. The CLI also condenses on its
  // own near its window, which may lie below the check line: each time it did, the
  // steward decides as well, so the part moves on at a stopping point instead of being
  // condensed again and again; the compactions so far make a fresh part likelier.
  async function checkLocal(agent) {
    const context = rt.localAgentContext?.(agent.id)
    const lines = await contextLines(agent.session).catch(() => undefined)
    if (context === undefined || lines === undefined) return
    const tokens = context.used
    lowerPartBase(agent.id, tokens)
    const condensed = context.compactions > (cliCompactions.get(agent.id) ?? 0)
    cliCompactions.set(agent.id, context.compactions)
    // Condensed past the check line and still there: a checkpoint that did not make
    // room, so the part moves on.
    if (condensedUnmeasured.has(agent.id) && tokens !== undefined) {
      if (tokens >= lines.check) {
        if (await canMakeRoom(agent) && startSwitch(agent, { hard: tokens >= lines.hard, idle: true }) !== false) {
          condensedUnmeasured.delete(agent.id)
        }
        return
      }
      condensedUnmeasured.delete(agent.id)
    }
    const past = tokens !== undefined && tokens >= lines.check && grown(agent.id, tokens, lines)
    if (!past && !condensed) return
    checking.add(agent.id)
    // A check that lost the CLI to a turn already decided to make room: it asks nothing and
    // condenses, which takes the CLI's maintenance at once, before a turn can start (#246).
    const owed = enabled() && owedChecks.has(agent.session.id)
    owedChecks.delete(agent.session.id)
    try {
      if (owed || await decide(agent, { midTurn: false }) === 'compact') {
        // The CLI has just condensed: there is nothing more to do until it grows.
        if (!past) {
          partBase.set(agent.id, tokens ?? 0)
          return
        }
        const made = await condense(agent, lines, { inTurn: false })
        if (made === true) return
        // A turn got in first again: the part still owes the check, and asks nothing next.
        if (made === undefined) return oweCheck(agent)
      }
      if (switches.has(agent.id) || !isAgentIdle(agent) || !await canMakeRoom(agent)) return
      startSwitch(agent, { hard: (sizeOf(agent.session) ?? tokens ?? 0) >= lines.hard, idle: true })
    } finally {
      checking.delete(agent.id)
    }
  }

  // A part that is gone keeps no bookkeeping here either.
  const forgetSession = (sessionId) => {
    cliCompactions.delete(sessionId)
    condensedUnmeasured.delete(sessionId)
    owedChecks.delete(sessionId)
  }
  const owesCheck = sessionId => owedChecks.has(sessionId)
  const settleCheck = sessionId => { owedChecks.delete(sessionId) }

  return { adoptCompaction, decide, condense, pruneToolResults, checkContext, checkLocal, forgetSession, owesCheck, settleCheck, isEnabled: enabled }
}
