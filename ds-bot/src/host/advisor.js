// Advisor: one extra model or Bot looks at the evidence a Bot left in a session and
// returns a fixed-format opinion. It is a configuration layer on a Bot record, not a
// second Bot type and not a second runtime: a model target is one documented
// `ctx.llm.stream()` call outside the agent loop, and a Bot target is the existing
// Bot-to-Bot delivery path. Every opinion is a plugin record in the reviewed session.
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import { assembleLlmStream } from './models.js'
import { readSessionEvents } from './star-events.js'
import { digestOf, placeOf } from '../shared/star-model.js'
import { traceOf } from '../shared/star-trace.js'
import { splitRef } from './text.js'
import { ADVISOR_SYSTEM } from './advisor-prompt.js'
import { ADVISOR_DELIVERIES, ADVISOR_TRIGGERS, ADVISOR_SCOPES, advisorConfig, advisorEffective, advisorTarget, dayKey, normalizeAdvisor } from './advisor-config.js'

export const ADVISOR_OPINION_TYPE = 'plugin:ds-bot/advisor-opinion'
export const ADVISOR_ADOPTED_TYPE = 'plugin:ds-bot/advisor-adopted'
export const ADVISOR_ADOPT_TOOL = 'advisor_adopt'
// A message the advisor leaves for the subject's model carries this source; it is filtered
// out of later digests so the advisor never reviews its own advice.
export const ADVISOR_SOURCE = 'ds-bot-advisor'
export const ADVISOR_REVIEW_TIMEOUT_MS = 60_000
export const ADVISOR_BOT_TIMEOUT_MS = 120_000
export const ADVISOR_APPROVAL_STUCK_MS = 30 * 60_000
export const ADVISOR_MAX_OUTPUT_TOKENS = 1_500
export const ADVISOR_TEST_OUTPUT_MAX = 4_000
const LEVELS = new Set(['must', 'suggest', 'optional'])
const MAX_ITEMS = 8
const MAX_OPINIONS_KEPT = 400
const READ_PAGE_LIMIT = 100

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const sleep = ms => new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.() })

// The advisor's answer as items. An answer that is not the requested JSON, or one whose
// items are all unreadable, becomes one optional item with a reason the user can see.
export function parseAdvisorOpinion(text) {
  const raw = String(text ?? '').trim()
  let body = raw
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  if (fenced !== null) body = fenced[1].trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  let parsed
  if (start !== -1 && end > start) {
    try { parsed = JSON.parse(body.slice(start, end + 1)) } catch { parsed = undefined }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.items)) return unreadable()
  const items = []
  for (const item of parsed.items.slice(0, MAX_ITEMS)) {
    if (!isRecord(item) || !LEVELS.has(item.level)) continue
    const reason = typeof item.reason === 'string' ? item.reason.trim() : ''
    if (reason === '') continue
    const where = typeof item.where === 'string' && item.where.trim() !== '' ? item.where.trim() : undefined
    items.push({ level: item.level, reason, ...(where === undefined ? {} : { where }) })
  }
  if (items.length === 0 && parsed.items.length > 0) return unreadable()
  return items
}

const unreadable = () => [{ level: 'optional', reason: "The advisor's answer could not be read." }]

// What the advisor is asked. The digest is the same text the star map shows; changes are a
// path list, never file bodies; test output is cut to a fixed length. The full session is
// never part of this text.
function promptOf({ bot, trigger, detail, digest, scope, changes, tests }) {
  const sections = [
    `Trigger: ${trigger}${detail === undefined || detail === '' ? '' : ` — ${detail}`}`,
    `Bot: ${bot.name}`,
    `Material: ${scope}`,
  ]
  if (scope !== 'digest') sections.push(`Changed files this turn:\n${changes.length === 0 ? '(none)' : changes.join('\n')}`)
  if (scope === 'digest-changes-tests') sections.push(`Test output (cut to ${ADVISOR_TEST_OUTPUT_MAX} characters):\n${tests === '' ? '(none)' : tests}`)
  sections.push(`Session digest:\n${digest}`)
  return sections.join('\n\n')
}

const parseArgs = raw => {
  if (isRecord(raw)) return raw
  try { const value = JSON.parse(String(raw ?? '')); return isRecord(value) ? value : {} } catch { return {} }
}

// Files this turn wrote or edited, as paths only.
function changesOf(trace) {
  const turn = trace.turns.at(-1)
  if (turn === undefined) return []
  const paths = []
  for (const step of turn.steps) {
    for (const call of step.calls) {
      const place = placeOf(call.name, call.args)
      if (place.kind === 'file' && place.action === 'write' && place.title && !paths.includes(place.title)) paths.push(place.title)
    }
  }
  return paths.slice(0, 40)
}

// The most recent test-looking command output of this turn, else the last command output.
function testOutputOf(trace) {
  const turn = trace.turns.at(-1)
  if (turn === undefined) return ''
  const commands = turn.steps.flatMap(step => step.calls)
    .filter(call => call.done && placeOf(call.name, call.args).kind === 'command')
  const testLike = commands.filter(call => /(?:^|\s)(?:test|tests|spec|lint|check|verify|build)\b/i.test(parseArgs(call.args).command ?? '')
    || /(?:tests?|checks?|passed|failed|✔|✖)/i.test(String(call.result ?? '')))
  const picked = (testLike.length > 0 ? testLike : commands).slice(-1)
  if (picked.length === 0) return ''
  const text = picked.map((call) => {
    const command = String(parseArgs(call.args).command ?? '').trim()
    return `$ ${command}\n${String(call.result ?? '').trim()}`
  }).join('\n\n')
  return text.length > ADVISOR_TEST_OUTPUT_MAX ? `${text.slice(0, ADVISOR_TEST_OUTPUT_MAX)}\n[cut]` : text
}

function modelEvents(events) {
  return events.filter(event => !(event?.type === 'user/message' && event?.data?.source?.kind === ADVISOR_SOURCE))
}

async function eventsOf(rt, sessionId, session) {
  const live = session ?? rt.ctx.get?.('sessions')?.get?.(sessionId)
  if (typeof live?.snapshotEvents === 'function') return { events: [...live.snapshotEvents()], session: live }
  const events = []
  let cursor = 0
  for (let page = 0; page < READ_PAGE_LIMIT; page += 1) {
    const read = await readSessionEvents(rt, sessionId, cursor)
    events.push(...read.events)
    if (read.hasMore !== true) break
    cursor = read.cursor
  }
  return { events, session: undefined }
}

function tokensIn(assembler) {
  const usage = assembler.usage
  if (usage === undefined) return 0
  return Number(usage.inputTokens ?? 0) + Number(usage.outputTokens ?? 0) + Number(usage.cacheReadTokens ?? 0)
}

function tokensOfTurn(trace) {
  const turn = trace.turns.at(-1)
  if (turn === undefined) return 0
  let total = 0
  for (const step of turn.steps) {
    if (step.usage === null || step.usage === undefined) continue
    total += Number(step.usage.input ?? 0) + Number(step.usage.output ?? 0) + Number(step.usage.cacheRead ?? 0)
  }
  return total
}

async function oneShot(rt, target, prompt, { signal, sessionId }) {
  const route = splitRef(target.id)
  if (route === undefined) throw new Error(`Advisor model ${target.id} is not a provider/model ref`)
  const options = {
    provider: route.provider,
    model: route.model,
    system: ADVISOR_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    purpose: 'advisor',
    maxTokens: ADVISOR_MAX_OUTPUT_TOKENS,
    signal,
    ...(sessionId === undefined ? {} : { sessionId }),
  }
  const assembler = await (rt.assembleLlm
    ? rt.assembleLlm(options)
    : assembleLlmStream(rt.ctx, options, { backoff: rt.config?.llmRetryBackoff }))
  const finish = assembler.finish
  if (finish.kind === 'error' || finish.kind === 'aborted') throw new Error(finish.failure?.message ?? 'The advisor did not answer')
  const text = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
  return { text, tokens: tokensIn(assembler) }
}

// A Bot advisor answers through the normal Bot-to-Bot path, in its own chat. Its reply is
// the same fixed format; its own turn records the tokens it really used.
async function askBot(rt, subject, advisor, prompt, exchangeId, timeoutMs) {
  await rt.deliver({ fromId: subject.id, toId: advisor.id, text: prompt, role: 'request', exchangeId })
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const reply = rt.deliveredReplyOf?.(advisor.id, subject.id, exchangeId)
    if (reply !== undefined) {
      const sessionId = rt.chatOf(advisor.id)
      let tokens = 0
      try {
        const { events } = await eventsOf(rt, sessionId)
        tokens = tokensOfTurn(traceOf(events))
      } catch { tokens = 0 }
      return { text: String(reply.text ?? ''), tokens }
    }
    await sleep(250)
  }
  throw new Error('The advisor Bot did not answer in time')
}

function usageRecord(rt, botId, now) {
  const stored = rt.state?.advisorUsage?.[botId]
  const day = dayKey(now)
  return stored?.day === day ? { day, tokens: Number(stored.tokens ?? 0), reviews: Number(stored.reviews ?? 0) } : { day, tokens: 0, reviews: 0 }
}

function usageView(rt, bot, now = Date.now()) {
  const config = advisorConfig(bot)
  const usage = usageRecord(rt, bot.id, now)
  const limit = config.limits.tokensPerDay
  return {
    botId: bot.id,
    date: usage.day,
    tokens: usage.tokens,
    reviews: usage.reviews,
    limit,
    remaining: Math.max(0, limit - usage.tokens),
    exhausted: usage.tokens >= limit,
  }
}

async function addUsage(rt, bot, tokens, now) {
  const record = usageRecord(rt, bot.id, now)
  record.tokens += Math.max(0, Math.round(tokens))
  record.reviews += 1
  ;(rt.state.advisorUsage ??= {})[bot.id] = record
  await rt.save()
  return usageView(rt, bot, now)
}

function opinionText(opinion) {
  const items = opinion.items.map((item, index) => `${index}. ${item.level}: ${item.reason}${item.where === undefined ? '' : ` (${item.where})`}`)
  return [
    `[Advisor opinion · ${opinion.trigger}]`,
    `Opinion id: ${opinion.id}`,
    ...items,
    'This is advice, not a command. Use it or say why not. If you adopt any item, call advisor_adopt with this opinion id and the item numbers.',
  ].join('\n')
}

function injectOpinion(agent, opinion) {
  if (typeof agent?.inject !== 'function') return false
  agent.inject(createUserMessage({
    content: [{ type: 'text', text: opinionText(opinion) }],
    source: { kind: ADVISOR_SOURCE, opinionId: opinion.id },
  }))
  return true
}

function stopTurn(agent, opinion) {
  if (typeof agent?.cancel !== 'function') return false
  agent.cancel({ kind: 'hook', reason: `ds-bot/advisor-block:${opinion.id}` }, { keepInbox: true })
  return true
}

function appendRecord(rt, session, type, data) {
  if (typeof rt.appendAdvisorRecord === 'function') return rt.appendAdvisorRecord(session, type, data)
  if (session === undefined) throw new Error('The reviewed session is not live')
  return appendPluginRecord(session, type, data)
}

function rememberOpinion(rt, opinion) {
  const all = (rt.state.advisorOpinions ??= {})
  all[opinion.id] = { botId: opinion.botId, sessionId: opinion.sessionId, itemCount: opinion.items.length, at: opinion.at }
  const ids = Object.keys(all)
  if (ids.length > MAX_OPINIONS_KEPT) for (const id of ids.slice(0, ids.length - MAX_OPINIONS_KEPT)) delete all[id]
}

function opinionOfSession(session, id) {
  if (typeof session?.snapshotEvents !== 'function') return undefined
  return session.snapshotEvents().findLast(event => event?.type === ADVISOR_OPINION_TYPE && event?.data?.id === id)
}

export function install(rt) {
  const { ctx, state } = rt
  const turnReviews = new Map()
  const approvalTimers = new Map()
  const inFlight = new Set()

  const botOfSession = id => rt.botOf(rt.selfOf?.(id))
  const advised = (botId) => {
    const bot = rt.botOf(botId)
    return bot !== undefined && advisorEffective(bot, state)
  }

  function skipReason(bot, trigger) {
    if (bot === undefined) return 'unknown-bot'
    if (rt.readOnly?.() !== undefined) return 'read-only'
    const config = advisorConfig(bot)
    if (!config.on) return 'off'
    if (!config.triggers[trigger]) return 'disabled'
    if (advisorTarget(bot, state).target === null) return 'no-target'
    const usage = usageRecord(rt, bot.id, Date.now())
    if (usage.tokens >= config.limits.tokensPerDay) return 'quota'
    return undefined
  }

  function ownedSession(bot, sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    if (rt.selfOf?.(sessionId) === bot.id) return sessionId
    if (rt.chatOf?.(bot.id) === sessionId) return sessionId
    if (rt.groupOwners?.get(sessionId)?.botId === bot.id) return sessionId
    if (rt.taskOwners?.get(sessionId)?.botId === bot.id) return sessionId
    return undefined
  }

  async function reviewNow({ bot, target, trigger, detail, sessionId, agent }) {
    const resolvedSession = sessionId !== undefined && sessionId !== ''
      ? ownedSession(bot, sessionId)
      : ownedSession(bot, rt.chatOf?.(bot.id))
    if (resolvedSession === undefined) throw new Error('No session of this Bot to review')
    const liveAgent = agent ?? (rt.resolveAgent === undefined ? undefined : await rt.resolveAgent(resolvedSession).catch(() => undefined))
    const { events, session } = await eventsOf(rt, resolvedSession, liveAgent?.session)
    const trace = traceOf(modelEvents(events))
    const config = advisorConfig(bot)
    const digest = digestOf(trace)
    const changes = changesOf(trace)
    const tests = testOutputOf(trace)
    const prompt = promptOf({ bot, trigger, detail, digest, scope: config.scope, changes, tests })
    let answer
    if (target.kind === 'model') {
      answer = await oneShot(rt, target, prompt, { signal: AbortSignal.timeout(ADVISOR_REVIEW_TIMEOUT_MS), sessionId: resolvedSession })
    } else {
      const advisor = rt.botOf(target.id)
      if (advisor === undefined) throw new Error(`The advisor Bot ${target.id} is gone`)
      answer = await askBot(rt, bot, advisor, prompt, `advisor-${randomUUID()}`, ADVISOR_BOT_TIMEOUT_MS)
    }
    const items = parseAdvisorOpinion(answer.text)
    const opinion = {
      id: `adv:${randomUUID()}`,
      version: 1,
      at: Date.now(),
      botId: bot.id,
      sessionId: resolvedSession,
      trigger,
      advisor: { kind: target.kind, id: target.id },
      scope: config.scope,
      items,
      tokens: answer.tokens,
      delivery: config.delivery,
      ...(detail === undefined || detail === '' ? {} : { detail }),
      digest,
    }
    const blocking = config.delivery === 'block' && items.some(item => item.level === 'must') && typeof liveAgent?.cancel === 'function'
    if (blocking) opinion.stopped = true
    const usage = await addUsage(rt, bot, answer.tokens, opinion.at)
    rememberOpinion(rt, opinion)
    try {
      appendRecord(rt, session ?? liveAgent?.session, ADVISOR_OPINION_TYPE, { kind: 'advisor-opinion', ...opinion })
    } catch (error) {
      rt.warn?.('ds-bot: the advisor opinion for %s could not be recorded: %s', bot.name, error?.message ?? error)
    }
    if (blocking) {
      try { opinion.stopped = stopTurn(liveAgent, opinion) } catch (error) {
        opinion.stopped = false
        rt.warn?.('ds-bot: the advisor could not stop the turn: %s', error?.message ?? error)
      }
    }
    if (config.delivery === 'send') {
      try { injectOpinion(liveAgent, opinion) } catch (error) {
        rt.warn?.('ds-bot: the advisor opinion could not reach the model: %s', error?.message ?? error)
      }
    }
    return { opinion, usage }
  }

  async function reviewRequest({ botId, sessionId, trigger = 'manual', detail, agent }) {
    const bot = rt.botOf(botId)
    const reason = skipReason(bot, trigger)
    if (reason !== undefined) return { reviewed: false, reason, usage: bot === undefined ? undefined : usageView(rt, bot) }
    const { target } = advisorTarget(bot, state)
    if (target === null) return { reviewed: false, reason: 'no-target', usage: usageView(rt, bot) }
    try {
      const result = await reviewNow({ bot, target, trigger, detail, sessionId, agent })
      return { reviewed: true, ...result }
    } catch (error) {
      rt.warn?.('ds-bot: the advisor for %s failed: %s', bot.name, error?.message ?? error)
      return { reviewed: false, reason: 'failed', usage: usageView(rt, bot) }
    }
  }

  function notice(trigger, payload = {}) {
    if (!ADVISOR_TRIGGERS.includes(trigger)) return Promise.resolve({ reviewed: false, reason: 'unknown-trigger' })
    const bot = rt.botOf(payload.botId)
    const reason = skipReason(bot, trigger)
    if (reason !== undefined) return Promise.resolve({ reviewed: false, reason })
    if (trigger === 'turnEnd') {
      const turn = payload.turn ?? payload.agent?.turn
      const key = `${payload.sessionId}:${turn}`
      const held = turnReviews.get(key) ?? 0
      if (held >= advisorConfig(bot).limits.perTurn) return Promise.resolve({ reviewed: false, reason: 'per-turn' })
      turnReviews.set(key, held + 1)
      if (turnReviews.size > 200) turnReviews.delete(turnReviews.keys().next().value)
    }
    const task = reviewRequest({ ...payload, botId: bot.id, trigger })
      .catch(error => {
        rt.warn?.('ds-bot: the advisor for %s failed: %s', bot.name, error?.message ?? error)
        return { reviewed: false, reason: 'failed' }
      })
    inFlight.add(task)
    task.finally(() => inFlight.delete(task))
    return task
  }

  function clearApproval(id) {
    const timer = approvalTimers.get(id)
    if (timer !== undefined) clearTimeout(timer)
    approvalTimers.delete(id)
  }

  // One approval that waits too long is the stuck case for "failure": the Bot cannot go
  // on until the user answers. The wait itself is the event, not a model verdict.
  const watchApproval = (kind, data) => {
    if (typeof data?.id !== 'string') return
    if (kind === 'settled') { clearApproval(data.id); return }
    if (kind !== 'open' || approvalTimers.has(data.id)) return
    if (typeof data.botId !== 'string' || typeof data.sessionId !== 'string') return
    const wait = Number(rt.config?.advisorApprovalStuckMs ?? ADVISOR_APPROVAL_STUCK_MS)
    if (!Number.isFinite(wait) || wait <= 0) return
    const timer = setTimeout(() => {
      approvalTimers.delete(data.id)
      void notice('failure', { botId: data.botId, sessionId: data.sessionId, detail: `An approval (${data.tool ?? 'a tool'}) waited ${Math.round(wait / 60_000)} minutes without an answer.` })
    }, wait)
    timer.unref?.()
    approvalTimers.set(data.id, timer)
  }

  rt.advisorAdvised = advised
  rt.advisorUsageOf = botId => {
    const bot = rt.botOf(botId)
    return bot === undefined ? undefined : usageView(rt, bot)
  }
  rt.advisorConfigOf = (botId) => {
    const bot = rt.botOf(botId)
    if (bot === undefined) return undefined
    const { target, source } = advisorTarget(bot, state)
    return { botId: bot.id, config: advisorConfig(bot), target, targetSource: source, effective: advisorEffective(bot, state) }
  }
  rt.advisorReview = reviewRequest
  rt.advisorNotice = notice
  rt.advisorWhenIdle = () => Promise.allSettled(inFlight)

  rt.advisorSet = async (botId, patch = {}) => {
    const bot = rt.botOf(botId)
    if (bot === undefined) throw invalid('Unknown Bot')
    const next = advisorConfig(bot)
    if (patch.on !== undefined) {
      if (typeof patch.on !== 'boolean') throw invalid('Advisor on/off must be true or false')
      next.on = patch.on
    }
    if (patch.target !== undefined) {
      if (patch.target === null) next.target = null
      else {
        if (!isRecord(patch.target) || (patch.target.kind !== 'model' && patch.target.kind !== 'bot') || typeof patch.target.id !== 'string' || patch.target.id.trim() === '') {
          throw invalid('The advisor target is a model or Bot id')
        }
        const id = patch.target.id.trim()
        if (patch.target.kind === 'bot') {
          const advisor = rt.botOf(id)
          if (advisor === undefined) throw invalid('Unknown advisor Bot')
          if (advisor.id === bot.id) throw invalid('A Bot cannot advise itself')
          next.target = { kind: 'bot', id }
        } else {
          const ref = await rt.resolveModel(id)
          if (rt.isLocalAgentRef?.(ref)) throw invalid('A local agent runs turns of its own; choose a model for the advisor')
          next.target = { kind: 'model', id: ref }
        }
      }
    }
    if (patch.triggers !== undefined) {
      if (!isRecord(patch.triggers)) throw invalid('Advisor triggers must be an object')
      for (const trigger of ADVISOR_TRIGGERS) {
        if (patch.triggers[trigger] === undefined) continue
        if (typeof patch.triggers[trigger] !== 'boolean') throw invalid(`Advisor trigger ${trigger} must be true or false`)
        next.triggers[trigger] = patch.triggers[trigger]
      }
    }
    if (patch.scope !== undefined) {
      if (!ADVISOR_SCOPES.includes(patch.scope)) throw invalid(`Advisor scope must be one of ${ADVISOR_SCOPES.join(', ')}`)
      next.scope = patch.scope
    }
    if (patch.delivery !== undefined) {
      if (!ADVISOR_DELIVERIES.includes(patch.delivery)) throw invalid(`Advisor delivery must be one of ${ADVISOR_DELIVERIES.join(', ')}`)
      next.delivery = patch.delivery
    }
    if (patch.limits !== undefined) {
      if (!isRecord(patch.limits)) throw invalid('Advisor limits must be an object')
      if (patch.limits.perTurn !== undefined) {
        if (!Number.isInteger(patch.limits.perTurn) || patch.limits.perTurn < 0 || patch.limits.perTurn > 20) throw invalid('Advisor per-turn limit is 0 to 20')
        next.limits.perTurn = patch.limits.perTurn
      }
      if (patch.limits.tokensPerDay !== undefined) {
        if (!Number.isInteger(patch.limits.tokensPerDay) || patch.limits.tokensPerDay < 0 || patch.limits.tokensPerDay > 10_000_000) throw invalid('Advisor daily token limit is 0 to 10000000')
        next.limits.tokensPerDay = patch.limits.tokensPerDay
      }
    }
    bot.advisor = normalizeAdvisor(next)
    await rt.save()
    return rt.advisorConfigOf(bot.id)
  }

  rt.advisorAdopt = async (args, exec) => {
    const caller = botOfSession(exec?.agent?.id)
    if (caller === undefined) throw invalid('Only Bots on the team can record an advisor opinion')
    if (!advised(caller.id)) return 'No advisor is set for this Bot, so there is no opinion to adopt.'
    const opinionId = String(args?.opinionId ?? '').trim()
    if (!/^adv:[0-9a-f-]{36}$/.test(opinionId)) return 'Name the opinion id from the advisor note.'
    const indexes = Array.isArray(args?.itemIndexes) ? args.itemIndexes : []
    if (indexes.some(index => !Number.isInteger(index) || index < 0)) return 'Item numbers are zero-based integers from the advisor note.'
    const known = state.advisorOpinions?.[opinionId]
    if (known !== undefined && known.botId !== caller.id) return 'That opinion belongs to another Bot.'
    const session = exec?.agent?.session
    const part = opinionOfSession(session, opinionId)
    if (known === undefined && part === undefined) return `No advisor opinion ${opinionId} is in this conversation.`
    const count = known?.itemCount ?? (Array.isArray(part?.data?.items) ? part.data.items.length : 0)
    if (indexes.some(index => index >= count)) return `The opinion has ${count} item${count === 1 ? '' : 's'}; item numbers are 0 to ${Math.max(0, count - 1)}.`
    const itemIndexes = [...new Set(indexes)]
    const record = { botId: caller.id, sessionId: exec?.agent?.id, opinionId, itemIndexes, at: Date.now() }
    ;(rt.state.advisorAdoptions ??= {})[opinionId] = record
    const ids = Object.keys(rt.state.advisorAdoptions)
    if (ids.length > MAX_OPINIONS_KEPT) for (const id of ids.slice(0, ids.length - MAX_OPINIONS_KEPT)) delete rt.state.advisorAdoptions[id]
    try {
      appendRecord(rt, session, ADVISOR_ADOPTED_TYPE, { kind: 'advisor-adopted', ...record })
    } catch {
      // The state index still records the adoption; a session that cannot append keeps its log.
    }
    await rt.save()
    return itemIndexes.length === 0 ? `Recorded: no item of ${opinionId} was adopted.` : `Recorded: item ${itemIndexes.join(', ')} of ${opinionId} adopted.`
  }

  rt.teamTools.push(defineTool({
    name: ADVISOR_ADOPT_TOOL,
    description: 'Record which items of an advisor opinion you adopted. Use it after acting on an advisor note; the note carries the opinion id and the zero-based item numbers.',
    parameters: {
      opinionId: { type: 'string', required: true, description: 'The opinion id from the advisor note' },
      itemIndexes: { type: 'array', items: { type: 'integer' }, description: 'Zero-based item numbers you adopted; empty when you adopted none' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute(args, exec) { return rt.advisorAdopt(args, exec) },
  }))

  // A natural stop reaches turn-stopping before the turn is written. The advisor reads
  // the evidence here, and a `send` opinion lands in the next step of the same turn.
  ctx.on('agent/turn-stopping', async ({ agent, turn }) => {
    const bot = botOfSession(agent?.id)
    if (bot === undefined) return
    await notice('turnEnd', { botId: bot.id, sessionId: agent.session.id, agent, turn })
  })

  // A step or turn that errored is the failure the advisor needs to see; it does not
  // depend on the turn ending naturally.
  ctx.on('agent/error', ({ agent, turn }) => {
    const bot = botOfSession(agent?.id)
    if (bot === undefined) return
    void notice('failure', { botId: bot.id, sessionId: agent.session.id, agent, turn, detail: 'The turn failed while running.' })
  })

  if (typeof rt.onApproval === 'function') rt.onApproval(watchApproval)

  rt.onBotDelete?.((botId) => {
    delete state.advisorUsage?.[botId]
    for (const [id, opinion] of Object.entries(state.advisorOpinions ?? {})) if (opinion?.botId === botId) delete state.advisorOpinions[id]
    for (const [id, adoption] of Object.entries(state.advisorAdoptions ?? {})) if (adoption?.botId === botId) delete state.advisorAdoptions[id]
  })

  ctx.effect?.(() => () => {
    for (const timer of approvalTimers.values()) clearTimeout(timer)
    approvalTimers.clear()
    turnReviews.clear()
    inFlight.clear()
  }, 'ds-bot: advisor')
}
