// The advisor: a bystander that looks at what one Bot is doing, at five moments, and leaves
// at most five notes the user can adopt. It does no work of its own and never speaks for
// the Bot it looks at. It is a layer of configuration on a Bot record, not a second Bot
// type and not a second runtime.
//
// A look is one model call outside every agent loop, on the route of the model or Bot the
// user chose. The host consumes the answer itself: a Bot that advises answers in that one
// call, so nothing is delivered to it, no chat of its own is written, and no Bot is woken.
// Every opinion is one `plugin:anbot/…` record in the session that was looked at.
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import * as dshSession from '@deepseek-ai/dsh-session'
import { assembleLlmStream } from '../../models/host/models.js'
import { readSessionEvents } from '../../star-map/host/star-events.js'
import { digestOf, placeOf } from '../../../shared/star-model.js'
import { traceOf } from '../../../shared/star-trace.js'
import { ADVISOR_ADOPTED_RECORD, ADVISOR_OPINION_RECORD, ADVISOR_SOURCE_KIND } from '../../../shared/advisor-records.js'
import { fitSideRequest, routeIsHeld, sideRequestOverflow } from '../../self-repair/host/self-repair.js'
import { splitRef } from '../../../host/text.js'
import { ADVISOR_SYSTEM } from './advisor-prompt.js'
import { ADVISOR_DELIVERIES, ADVISOR_TRIGGERS, ADVISOR_SCOPES, advisorConfig, advisorEffective, advisorTarget, dayKey, normalizeAdvisor } from './advisor-config.js'

// The prompt asks for "at most five items"; ADVISOR_MAX_ITEMS is that number in code. A
// test holds the prompt, this value and the data contract to one number.
export const ADVISOR_MAX_ITEMS = 5
// An opinion is bounded after it is parsed, whatever the model wrote.
export const ADVISOR_REASON_MAX = 240
export const ADVISOR_WHERE_MAX = 120
export const ADVISOR_DETAIL_MAX = 2_000
export const ADVISOR_TEST_OUTPUT_MAX = 4_000
// The advisor reads the star-map digest of the latest turns, within a character budget.
export const ADVISOR_DIGEST_TURNS = 8
export const ADVISOR_DIGEST_CHARS = 24_000
export const ADVISOR_INSTRUCTIONS_MAX = 1_500
export const ADVISOR_REVIEW_TIMEOUT_MS = 60_000
// An approval that waits this long is the "stuck" case: the Bot cannot go on.
export const ADVISOR_APPROVAL_STUCK_MS = 30 * 60_000
// Opinions and adoptions are indexed per opinion; the index keeps this many of each.
export const ADVISOR_KEPT = 400
const READ_PAGE_LIMIT = 100
const LEVELS = new Set(['must', 'suggest', 'optional'])
const AUTOMATIC = new Set(['plan', 'stage', 'turnEnd', 'failure'])
const OPINION_ID = /^adv:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const notFound = message => Object.assign(new Error(message), { code: 'bot/not-found' })
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const clip = (value, max) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text }
const count = value => (Number.isSafeInteger(value) && value > 0 ? value : 0)
const usageTokens = usage => count(usage?.inputTokens) + count(usage?.cacheReadTokens)
  + count(usage?.cacheWriteTokens) + count(usage?.outputTokens)

// The first balanced JSON object in an answer, so prose or a fence around it is tolerated.
function firstObject(text) {
  const start = text.indexOf('{')
  if (start === -1) return undefined
  let depth = 0
  let quoted = false
  for (let at = start; at < text.length; at += 1) {
    const char = text[at]
    if (quoted) {
      if (char === '\\') at += 1
      else if (char === '"') quoted = false
      continue
    }
    if (char === '"') quoted = true
    else if (char === '{') depth += 1
    else if (char === '}' && (depth -= 1) === 0) {
      try { return JSON.parse(text.slice(start, at + 1)) } catch { return undefined }
    }
  }
  return undefined
}

const unreadable = () => ({ items: [{ level: 'optional', reason: "The advisor's answer could not be read." }], unreadable: true })

// The advisor's answer as notes, bounded here: at most ADVISOR_MAX_ITEMS, each reason and
// place cut to its own length. An answer that is not the requested JSON, or whose items are
// all unreadable, becomes one plain note, so the card still says what happened.
export function parseAdvisorOpinion(text) {
  const raw = String(text ?? '').trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const parsed = firstObject((fenced !== null ? fenced[1] : raw).trim())
  if (!isRecord(parsed) || !Array.isArray(parsed.items)) return unreadable()
  const items = []
  for (const item of parsed.items) {
    if (items.length === ADVISOR_MAX_ITEMS) break
    if (!isRecord(item) || !LEVELS.has(item.level)) continue
    const reason = clip(item.reason, ADVISOR_REASON_MAX)
    if (reason === '') continue
    const where = clip(item.where, ADVISOR_WHERE_MAX)
    items.push({ level: item.level, reason, ...(where === '' ? {} : { where }) })
  }
  if (items.length === 0 && parsed.items.length > 0) return unreadable()
  return { items, unreadable: false }
}

// What the advisor is asked. The digest is the same text the star map shows, cut to the
// latest turns; changes are a path list, never file bodies; test output is cut to a fixed
// length. The full session is never part of this text.
export function advisorPromptOf({ bot, trigger, detail, digest, scope, changes, tests, turns }) {
  const shown = turns === undefined ? '' : turns.shown < turns.total ? ` (the last ${turns.shown} of ${turns.total} turns; the earlier ones are left out)` : ''
  const sections = [
    `Trigger: ${trigger}${detail === undefined || detail === '' ? '' : ` — ${clip(detail, ADVISOR_DETAIL_MAX)}`}`,
    `Bot: ${bot.name}${bot.role ? ` (${bot.role})` : ''}`,
    `Material: ${scope}`,
  ]
  if (scope !== 'digest') sections.push(`Changed files this turn:\n${changes.length === 0 ? '(none)' : changes.join('\n')}`)
  if (scope === 'digest-changes-tests') sections.push(`Test output (cut to ${ADVISOR_TEST_OUTPUT_MAX} characters):\n${tests === '' ? '(none)' : tests}`)
  sections.push(`Session digest${shown}:\n${digest}`)
  return sections.join('\n\n')
}

const parseArgs = raw => {
  if (isRecord(raw)) return raw
  try { const value = JSON.parse(String(raw ?? '')); return isRecord(value) ? value : {} } catch { return {} }
}

// Files the latest turn wrote or edited, as paths only.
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

// The most recent test-looking command output of the latest turn, else its last command output.
function testOutputOf(trace) {
  const turn = trace.turns.at(-1)
  if (turn === undefined) return ''
  const commands = turn.steps.flatMap(step => step.calls)
    .filter(call => call.done && placeOf(call.name, call.args).kind === 'command')
  const testLike = commands.filter(call => /(?:^|\s)(?:test|tests|spec|lint|check|verify|build)\b/i.test(parseArgs(call.args).command ?? '')
    || /(?:tests?|checks?|passed|failed|✔|✖)/i.test(String(call.result ?? '')))
  const picked = (testLike.length > 0 ? testLike : commands).slice(-1)
  const text = picked.map(call => `$ ${String(parseArgs(call.args).command ?? '').trim()}\n${String(call.result ?? '').trim()}`).join('\n\n')
  return text.length > ADVISOR_TEST_OUTPUT_MAX ? `${text.slice(0, ADVISOR_TEST_OUTPUT_MAX)}\n[cut]` : text
}

// The digest of the latest turns: whole turns, newest first, while they fit the budget.
function digestWindow(trace) {
  const blocks = trace.turns.map(turn => digestOf({ ...trace, turns: [turn] }))
  const kept = []
  let used = 0
  for (let index = blocks.length - 1; index >= 0 && kept.length < ADVISOR_DIGEST_TURNS; index -= 1) {
    if (kept.length > 0 && used + blocks[index].length > ADVISOR_DIGEST_CHARS) break
    kept.unshift(blocks[index])
    used += blocks[index].length
  }
  const digest = kept.join('\n')
  return { digest: digest.length > ADVISOR_DIGEST_CHARS ? `${digest.slice(-ADVISOR_DIGEST_CHARS)}` : digest, turns: { shown: kept.length, total: blocks.length } }
}

async function eventsOf(rt, sessionId, session) {
  const live = typeof session?.snapshotEvents === 'function' ? session : rt.ctx.get?.('sessions')?.get?.(sessionId)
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

// The route a Bot that advises answers on: its own model, else the team default. A local
// agent runs turns of its own and cannot take a one-off question, so it is no route here.
async function routeOf(rt, bot) {
  if (bot === undefined) return undefined
  const own = bot.model ?? bot.appliedModel
  const direct = splitRef(own)
  const held = routeIsHeld(rt.state?.routeHolds, own)
  if (direct !== undefined && !held) return rt.isLocalAgentRef?.(own) === true ? undefined : direct
  if (held && typeof rt.catalog === 'function') {
    const entries = await rt.catalog().catch(() => [])
    const picked = rt.fallbackRoute?.(entries, { avoid: own, now: Date.now() })
    const route = splitRef(picked)
    if (route !== undefined && rt.isLocalAgentRef?.(picked) !== true) return route
  }
  let fallback
  try { fallback = await rt.defaultBotModel?.() } catch { fallback = undefined }
  const route = splitRef(fallback)
  return route === undefined || rt.isLocalAgentRef?.(fallback) === true ? undefined : route
}

// What the team knows of a Bot that advises, so it answers in character; the JSON
// contract above it always wins.
function systemFor(bot) {
  if (bot === undefined) return ADVISOR_SYSTEM
  const who = `The team knows you as the Bot "${bot.name}"${bot.role ? ` (${bot.role})` : ''}.`
  return `${ADVISOR_SYSTEM}\n\n${who} Its instructions follow, cut to the start; the JSON contract above always wins:\n${clip(bot.instructions, ADVISOR_INSTRUCTIONS_MAX) || '(none)'}`
}

// One documented model call outside every agent loop. Thinking shares the output budget
// with the answer, so the call takes the route's own budget and asks for the least
// reasoning the model offers. The opinion is bounded after it is parsed.
async function askOnce(rt, callOptions) {
  return rt.assembleLlm ? rt.assembleLlm(callOptions) : assembleLlmStream(rt.ctx, callOptions, { backoff: rt.config?.llmRetryBackoff })
}

async function askModel(rt, { route, system, prompt, signal, sessionId }) {
  const info = await rt.ctx.llm.resolveModelInfo(route.provider, route.model).catch(() => undefined)
  const efforts = info?.reasoning?.efforts ?? []
  const effort = efforts.some(entry => entry.id === 'off') ? 'off' : efforts.at(0)?.id
  const windowTokens = info?.context?.contextWindow
  const fitted = fitSideRequest({ system, prompt, windowTokens })
  if (fitted.shrunk) {
    rt.noteFailure?.({
      level: 'warn', source: 'advisor', code: 'SIDE_REQUEST_SHRUNK', sessionId,
      text: `The advisor request was about ${fitted.before} tokens against a ${windowTokens ?? 'unknown'} token window, so it was cut to about ${fitted.estimated}.`,
    })
  }
  const plain = [{ role: 'user', content: [{ type: 'text', text: fitted.prompt }] }]
  const messages = rt.tagUsage?.(plain, { sessionId, kind: 'advisor' }) ?? plain
  const callOptions = {
    provider: route.provider,
    model: route.model,
    ...(effort === undefined ? {} : { reasoningEffort: effort }),
    ...(info?.defaultMaxTokens === undefined ? {} : { maxTokens: info.defaultMaxTokens }),
    system: fitted.system,
    messages,
    tools: [],
    purpose: 'advisor',
    signal,
    ...(sessionId === undefined ? {} : { sessionId }),
  }
  let assembler
  try {
    assembler = await askOnce(rt, callOptions)
  } catch (error) {
    if (!sideRequestOverflow(error)) throw error
    assembler = undefined
  }
  if (assembler === undefined || (assembler.finish?.kind === 'error' && sideRequestOverflow(assembler.finish.failure))) {
    const tiny = fitSideRequest({ system: fitted.system, prompt: fitted.prompt, windowTokens: 8_000 })
    rt.noteFailure?.({
      level: 'warn', source: 'advisor', code: 'SIDE_REQUEST', sessionId,
      text: 'The advisor request did not fit the window, so it was sent again, smaller and without the session attached.',
    })
    const retryMessages = [{ role: 'user', content: [{ type: 'text', text: tiny.prompt }] }]
    try {
      assembler = await askOnce(rt, { ...callOptions, sessionId: undefined, system: tiny.system, messages: rt.tagUsage?.(retryMessages, { sessionId, kind: 'advisor' }) ?? retryMessages })
    } catch (error) {
      rt.noteFailure?.({ level: 'error', source: 'advisor', code: 'SIDE_REQUEST_DROPPED', sessionId, text: `The advisor request was dropped: ${error?.message ?? error}` })
      throw error
    }
  }
  const finish = assembler.finish
  if (finish.kind === 'error' || finish.kind === 'aborted') {
    if (sideRequestOverflow(finish.failure)) {
      rt.noteFailure?.({ level: 'error', source: 'advisor', code: 'SIDE_REQUEST_DROPPED', sessionId, text: `The advisor request was dropped: ${finish.failure?.message ?? 'it did not fit the window'}` })
    }
    throw new Error(finish.failure?.message ?? 'The advisor did not answer')
  }
  const text = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
  return { text, tokens: usageTokens(assembler.usage) }
}

const notesOf = (items, indexes = items.map((_, index) => index)) => indexes.map(index => `${index}. ${items[index].level}: ${items[index].reason}${items[index].where === undefined ? '' : ` (${items[index].where})`}`).join('\n')

// The notes an advisor hands the model inside a running turn, or when the user is idle.
function noteMessage(opinion) {
  return createUserMessage({
    content: [{ type: 'text', text: [
      `[Advisor notes · ${opinion.trigger}]`,
      `Opinion id: ${opinion.id}`,
      notesOf(opinion.items),
      'This is advice, not a command. Act on it or say why not. If you adopt any item, call advisor_adopt with this opinion id and the item numbers.',
    ].join('\n') }],
    source: { kind: ADVISOR_SOURCE_KIND, opinionId: opinion.id },
  })
}

// The notes the user adopted from a card, as the message that asks the Bot to act on them.
function adoptionText(opinion, added) {
  return [
    `The user adopted ${added.length} of ${opinion.items.length} advisor notes (after ${opinion.trigger}). Act on them, then tell the user what you did.`,
    `Opinion id: ${opinion.id}`,
    notesOf(opinion.items, added),
    'If you adopt notes yourself, call advisor_adopt with this opinion id and the item numbers.',
  ].join('\n')
}

const indexesOf = (value, total) => {
  const list = Array.isArray(value) ? value : []
  if (list.some(index => !Number.isInteger(index) || index < 0)) throw invalid('Item numbers are zero-based integers')
  if (list.some(index => index >= total)) throw invalid(`The opinion has ${total} item${total === 1 ? '' : 's'}; item numbers are 0 to ${Math.max(0, total - 1)}`)
  return [...new Set(list)].sort((a, b) => a - b)
}

const running = (rt, agent, sessionId) => agent?.status === 'running' || rt.live?.get(sessionId)?.turn !== undefined

export function install(rt) {
  const { ctx, state } = rt
  const timeZone = rt.config?.timeZone
  // Automatic looks of one turn, by session and turn; a manual look is not counted.
  const turnLooks = new Map()
  const approvalTimers = new Map()
  const inFlight = new Set()
  const looking = new Set()

  const botOfSession = id => rt.botOf(rt.selfOf?.(id) ?? rt.taskOwners?.get(id)?.botId)
  const advised = (botId) => { const bot = rt.botOf(botId); return bot !== undefined && advisorEffective(bot, state) }
  const opinions = () => (isRecord(state.advisorOpinions) ? state.advisorOpinions : (state.advisorOpinions = {}))
  const adoptions = () => (isRecord(state.advisorAdoptions) ? state.advisorAdoptions : (state.advisorAdoptions = {}))
  const keepBounded = (map) => {
    const ids = Object.keys(map)
    if (ids.length > ADVISOR_KEPT) for (const id of ids.slice(0, ids.length - ADVISOR_KEPT)) delete map[id]
  }
  const save = async () => {
    try { await rt.save?.() } catch (error) { rt.warn?.('ds-bot: the advisor record was not saved: %s', error) }
  }

  function usageRecord(botId, now = Date.now()) {
    const day = dayKey(timeZone, now)
    const stored = state.advisorUsage?.[botId]
    return stored?.day === day ? { day, tokens: count(stored.tokens), reviews: count(stored.reviews) } : { day, tokens: 0, reviews: 0 }
  }

  const usageView = (bot, now = Date.now()) => {
    const usage = usageRecord(bot.id, now)
    const limit = advisorConfig(bot).limits.tokensPerDay
    return { botId: bot.id, day: usage.day, tokens: usage.tokens, reviews: usage.reviews, limit, remaining: Math.max(0, limit - usage.tokens), exhausted: usage.tokens >= limit }
  }

  const addUsage = async (botId, tokens, reviews, now) => {
    const record = usageRecord(botId, now)
    record.tokens += Math.max(0, Math.round(tokens))
    record.reviews += reviews
    ;(isRecord(state.advisorUsage) ? state.advisorUsage : (state.advisorUsage = {}))[botId] = record
    await save()
  }

  // Both lines are plugin records, which DSH marks ignorable as it writes them, so a
  // start still reads the chat back. A line that cannot be written is missed, never the turn.
  const record = (session, type, entry) => {
    if (session === undefined || typeof dshSession.appendPluginRecord !== 'function') return false
    try {
      dshSession.appendPluginRecord(session, type, entry)
      return true
    } catch (error) {
      rt.warn?.('ds-bot: the advisor record did not reach the session: %s', error?.message ?? error)
      return false
    }
  }

  function skipReason(bot, trigger) {
    if (bot === undefined) return 'unknown-bot'
    if (rt.readOnly?.() !== undefined) return 'read-only'
    const config = advisorConfig(bot)
    if (!config.on) return 'off'
    if (config.triggers[trigger] !== true) return 'disabled'
    if (advisorTarget(bot, state).target === null) return 'no-target'
    if (usageRecord(bot.id).tokens >= config.limits.tokensPerDay) return 'quota'
    return undefined
  }

  // The session to look at: the one named when it is this Bot's, else the Bot's own chat.
  const ownedSession = (bot, sessionId) => {
    if (typeof sessionId === 'string' && sessionId !== ''
      && (rt.selfOf?.(sessionId) === bot.id || rt.chatOf?.(bot.id) === sessionId
        || rt.groupOwners?.get(sessionId)?.botId === bot.id || rt.taskOwners?.get(sessionId)?.botId === bot.id)) return sessionId
    return rt.chatOf?.(bot.id)
  }

  const takeTurnLook = (bot, sessionId, turn) => {
    const key = `${sessionId}:${turn ?? 'open'}`
    const held = turnLooks.get(key) ?? 0
    if (held >= advisorConfig(bot).limits.perTurn) return false
    turnLooks.set(key, held + 1)
    if (turnLooks.size > 500) turnLooks.delete(turnLooks.keys().next().value)
    return true
  }

  async function look({ bot, sessionId, trigger, detail, turn, agent, signal }) {
    const target = advisorTarget(bot, state).target
    const route = target.kind === 'model' ? splitRef(target.id) : await routeOf(rt, rt.botOf(target.id))
    if (route === undefined) return { reviewed: false, reason: 'no-target' }
    const live = agent ?? await rt.resolveAgent?.(sessionId).catch(() => undefined)
    const { events, session } = await eventsOf(rt, sessionId, live?.session)
    const trace = traceOf(events)
    // A look without a live turn (the user asked while the Bot was idle) belongs to the
    // latest turn it read, so the card folds into that turn on the star map.
    const lookedTurn = turn ?? trace.turns.at(-1)?.n
    const config = advisorConfig(bot)
    const window = digestWindow(trace)
    const prompt = advisorPromptOf({
      bot, trigger, detail, digest: window.digest, turns: window.turns, scope: config.scope,
      changes: changesOf(trace), tests: testOutputOf(trace),
    })
    const timeout = AbortSignal.timeout(ADVISOR_REVIEW_TIMEOUT_MS)
    const system = target.kind === 'bot' ? systemFor(rt.botOf(target.id)) : ADVISOR_SYSTEM
    const answer = await askModel(rt, { route, system, prompt, signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]), sessionId })
    const parsed = parseAdvisorOpinion(answer.text)
    await addUsage(bot.id, answer.tokens, 1)
    const at = Date.now()
    const opinion = {
      version: 1,
      id: `adv:${randomUUID()}`,
      at,
      botId: bot.id,
      sessionId,
      ...(lookedTurn === undefined ? {} : { turn: lookedTurn }),
      trigger,
      advisor: { kind: target.kind, id: target.id },
      ...(parsed.unreadable ? { unreadable: true } : {}),
      ...(detail === undefined || detail === '' ? {} : { detail: clip(detail, ADVISOR_DETAIL_MAX) }),
      items: parsed.items,
      tokens: answer.tokens,
    }
    if (opinion.items.length === 0) return { reviewed: true, empty: true, usage: usageView(bot, at) }
    // `send` and `block` act on a turn that is still running; at a natural stop that is
    // this one, and the record is written before the turn closes.
    const active = running(rt, live, sessionId)
    if (config.delivery === 'block' && active && opinion.items.some(item => item.level === 'must')) {
      try {
        live.cancel({ kind: 'hook', reason: `anbot/advisor-block:${opinion.id}` }, { keepInbox: true })
        opinion.stopped = true
      } catch (error) {
        rt.warn?.('ds-bot: the advisor could not stop the turn: %s', error?.message ?? error)
      }
    }
    // `send` hands the notes to the model. The chat hides that card only after the
    // hand-off succeeds; a failed one stays, so the user can still adopt the notes.
    // `show` and `block` never set `delivered`: the card is how the user sees them.
    opinion.delivery = config.delivery
    if (config.delivery === 'send' && live !== undefined) {
      try {
        if (active) live.inject(noteMessage(opinion))
        else live.followup(noteMessage(opinion))
        opinion.delivered = true
      } catch (error) {
        opinion.delivered = false
        rt.warn?.('ds-bot: the advisor notes could not reach the model: %s', error?.message ?? error)
      }
    }
    const index = opinions()
    // The index is what the cards and the star map read: keep the same fields the
    // session record carries, so a card needs no second read of the log. The stop must
    // be set before this entry is built, or no card ever learns the turn stopped.
    index[opinion.id] = {
      id: opinion.id, botId: bot.id, sessionId, at, trigger, advisor: opinion.advisor, items: opinion.items,
      delivery: opinion.delivery,
      ...(opinion.delivered === undefined ? {} : { delivered: opinion.delivered }),
      ...(lookedTurn === undefined ? {} : { turn: lookedTurn }),
      ...(opinion.stopped ? { stopped: true } : {}),
      ...(opinion.unreadable ? { unreadable: true } : {}),
      ...(opinion.detail === undefined ? {} : { detail: opinion.detail }),
    }
    keepBounded(index)
    await save()
    record(session ?? live?.session, ADVISOR_OPINION_RECORD, { kind: 'advisor-opinion', ...opinion })
    return { reviewed: true, opinion, usage: usageView(bot, at) }
  }

  // One look. Skipped looks say why and cost nothing; a failed one is never the Bot's failure.
  async function review({ botId, sessionId, trigger = 'manual', detail, turn, agent, signal } = {}) {
    if (!ADVISOR_TRIGGERS.includes(trigger)) return { reviewed: false, reason: 'unknown-trigger' }
    await rt.load?.()
    const bot = rt.botOf(botId)
    const reason = skipReason(bot, trigger)
    if (reason !== undefined) return { reviewed: false, reason, ...(bot === undefined ? {} : { usage: usageView(bot) }) }
    const session = ownedSession(bot, sessionId)
    if (typeof session !== 'string' || session === '') return { reviewed: false, reason: 'no-session', usage: usageView(bot) }
    if (looking.has(session)) return { reviewed: false, reason: 'busy', usage: usageView(bot) }
    const turnNow = turn ?? rt.live?.get(session)?.turn
    if (AUTOMATIC.has(trigger) && !takeTurnLook(bot, session, turnNow)) return { reviewed: false, reason: 'per-turn', usage: usageView(bot) }
    looking.add(session)
    try {
      return await look({ bot, sessionId: session, trigger, detail, turn: turnNow, agent, signal })
    } catch (error) {
      rt.warn?.('ds-bot: the advisor for %s failed: %s', bot?.name ?? botId, error?.message ?? error)
      return { reviewed: false, reason: 'failed', usage: usageView(bot) }
    } finally {
      looking.delete(session)
    }
  }

  const track = (task) => {
    inFlight.add(task)
    task.catch(() => {}).finally(() => inFlight.delete(task))
    return task
  }
  // A moment the host or another tool reports. Never awaited by the caller.
  const notice = (trigger, payload = {}) => track(review({ ...payload, trigger }))

  const clearApproval = (id) => {
    const timer = approvalTimers.get(id)
    if (timer !== undefined) clearTimeout(timer)
    approvalTimers.delete(id)
  }

  // One approval that waits too long is the stuck case of "failure": the Bot cannot go on
  // until the user answers. The wait itself is the event, not a verdict of the model.
  const watchApproval = (kind, data) => {
    if (typeof data?.id !== 'string') return
    if (kind === 'settled') { clearApproval(data.id); return }
    if (kind !== 'open' || approvalTimers.has(data.id)) return
    if (typeof data.botId !== 'string' || typeof data.sessionId !== 'string') return
    const wait = Number(rt.config?.advisorApprovalStuckMs ?? ADVISOR_APPROVAL_STUCK_MS)
    if (!Number.isFinite(wait) || wait <= 0) return
    const timer = setTimeout(() => {
      approvalTimers.delete(data.id)
      void notice('failure', {
        botId: data.botId, sessionId: data.sessionId,
        detail: `An approval for ${data.tool || 'a tool'} ("${clip(data.reason, 160)}") has waited ${Math.round(wait / 60_000)} minutes without an answer.`,
      })
    }, wait)
    timer.unref?.()
    approvalTimers.set(data.id, timer)
  }

  const opinionView = (known) => {
    const adopted = adoptions()[known.id]
    return {
      id: known.id, botId: known.botId, sessionId: known.sessionId, at: known.at, trigger: known.trigger,
      items: known.items, adopted: Array.isArray(adopted?.itemIndexes) ? adopted.itemIndexes : [],
    }
  }

  // Record an adoption: `by` is the user (from a card) or the Bot (the advisor_adopt tool).
  // The choice is kept on the opinion and written next to it, so the card and the star map
  // show what was adopted. Returns the notes adopted now, not those adopted before.
  // `deliver`, when given, runs first: notes that did not reach the Bot stay unadopted,
  // so the card can send the same ones again.
  const adopt = async ({ opinionId, itemIndexes, by, session, deliver }) => {
    const id = String(opinionId ?? '').trim()
    const known = OPINION_ID.test(id) ? opinions()[id] : undefined
    if (known === undefined) throw notFound('No such advisor opinion')
    const total = known.items.length
    const before = adoptions()[id]?.itemIndexes ?? []
    const wanted = itemIndexes === undefined ? [] : indexesOf(itemIndexes, total)
    const added = wanted.filter(index => !before.includes(index))
    if (added.length === 0) return { opinion: opinionView(known), adopted: [...before], added: [] }
    if (deliver !== undefined) await deliver(added)
    const next = [...before, ...added].sort((a, b) => a - b)
    const at = Date.now()
    const map = adoptions()
    map[id] = { botId: known.botId, sessionId: known.sessionId, opinionId: id, itemIndexes: next, by, at }
    keepBounded(map)
    await save()
    record(session, ADVISOR_ADOPTED_RECORD, { version: 1, opinionId: id, itemIndexes: next, added, by, at })
    return { opinion: opinionView(known), adopted: next, added }
  }

  rt.advisorAdvised = advised
  rt.advisorUsageOf = (botId) => { const bot = rt.botOf(botId); return bot === undefined ? undefined : usageView(bot) }
  rt.advisorConfigOf = (botId) => {
    const bot = rt.botOf(botId)
    if (bot === undefined) return undefined
    const { target, source } = advisorTarget(bot, state)
    return { botId: bot.id, config: advisorConfig(bot), target, targetSource: source, effective: advisorEffective(bot, state) }
  }
  rt.advisorReview = review
  rt.advisorNotice = notice
  rt.advisorWhenIdle = () => Promise.allSettled([...inFlight]).then(() => undefined)
  // The cards and the star map read these: the opinions by id and what was adopted.
  rt.advisorView = () => ({ opinions: state.advisorOpinions ?? {}, adoptions: state.advisorAdoptions ?? {} })
  rt.advisorOpinionOf = (opinionId) => { const known = opinions()[String(opinionId ?? '')]; return known === undefined ? undefined : opinionView(known) }

  // The user's choice from a card is an instruction: the notes adopted now go to the Bot in
  // its own chat and wake it, as a message of the user's does; the reply returns to the user.
  rt.advisorAdopt = async ({ botId, opinionId, itemIndexes } = {}) => {
    await rt.load?.()
    const bot = rt.botOf(String(botId ?? ''))
    if (bot === undefined) throw notFound('Unknown Bot')
    const known = opinions()[String(opinionId ?? '').trim()]
    if (known === undefined || known.botId !== bot.id) throw notFound('No such advisor opinion')
    let session
    try { session = (await rt.resolveAgent?.(known.sessionId))?.session } catch { session = undefined }
    let result
    try {
      result = await adopt({
        opinionId, itemIndexes, by: 'user', session,
        deliver: async (added) => {
          try {
            await rt.deliver({
              toId: bot.id,
              text: adoptionText(known, added),
              role: 'request',
              audience: 'user',
              advisor: { opinionId: known.id, itemIndexes: added },
            })
          } catch (error) {
            throw Object.assign(new Error(error?.message ?? String(error)), { advisorDelivery: true })
          }
        },
      })
    } catch (error) {
      if (error?.advisorDelivery !== true) throw error
      rt.warn?.('ds-bot: the adopted advisor notes did not reach %s: %s', bot.name, error?.message ?? error)
      const before = adoptions()[known.id]?.itemIndexes ?? []
      return { opinion: opinionView(known), adopted: [...before], added: [], delivered: false, failed: true }
    }
    return { ...result, delivered: result.added.length > 0 }
  }

  rt.advisorSet = async (botId, patch = {}) => {
    await rt.load?.()
    const bot = rt.botOf(botId)
    if (bot === undefined) throw invalid('Unknown Bot')
    const next = advisorConfig(bot)
    if (patch.on !== undefined) {
      if (typeof patch.on !== 'boolean') throw invalid('The advisor is on or off')
      next.on = patch.on
    }
    if (patch.target !== undefined) {
      if (patch.target === null) next.target = null
      else {
        if (!isRecord(patch.target) || (patch.target.kind !== 'model' && patch.target.kind !== 'bot') || typeof patch.target.id !== 'string' || patch.target.id.trim() === '') {
          throw invalid('The advisor is a model or a Bot')
        }
        const id = patch.target.id.trim()
        if (patch.target.kind === 'bot') {
          const advisor = rt.botOf(id)
          if (advisor === undefined) throw invalid('Unknown advisor Bot')
          if (advisor.id === bot.id) throw invalid('A Bot cannot advise itself')
          if (await routeOf(rt, advisor) === undefined) {
            const own = advisor.model ?? advisor.appliedModel
            throw invalid(rt.isLocalAgentRef?.(own) === true
              ? 'This Bot runs a local agent, so the advisor cannot see its work; choose a model instead'
              : 'This Bot has no model route, so the advisor cannot answer; choose a model instead')
          }
          next.target = { kind: 'bot', id }
        } else {
          let ref
          try { ref = await rt.resolveModel(id) } catch (error) {
            throw invalid(`Choose a model the team can run: ${clip(error?.message ?? error, 200)}`)
          }
          if (rt.isLocalAgentRef?.(ref) === true) throw invalid('A local agent runs turns of its own; choose a model as the advisor')
          next.target = { kind: 'model', id: ref }
        }
      }
    }
    if (patch.triggers !== undefined) {
      if (!isRecord(patch.triggers)) throw invalid('The moments to look are on or off')
      for (const trigger of ADVISOR_TRIGGERS) {
        if (patch.triggers[trigger] === undefined) continue
        if (typeof patch.triggers[trigger] !== 'boolean') throw invalid(`The moment ${trigger} is on or off`)
        next.triggers[trigger] = patch.triggers[trigger]
      }
    }
    if (patch.scope !== undefined) {
      if (!ADVISOR_SCOPES.includes(patch.scope)) throw invalid(`The advisor reads one of: ${ADVISOR_SCOPES.join(', ')}`)
      next.scope = patch.scope
    }
    if (patch.delivery !== undefined) {
      if (!ADVISOR_DELIVERIES.includes(patch.delivery)) throw invalid(`The delivery is one of: ${ADVISOR_DELIVERIES.join(', ')}`)
      next.delivery = patch.delivery
    }
    if (patch.limits !== undefined) {
      if (!isRecord(patch.limits)) throw invalid('The limits are an object')
      if (patch.limits.perTurn !== undefined) {
        if (!Number.isInteger(patch.limits.perTurn) || patch.limits.perTurn < 0 || patch.limits.perTurn > 20) throw invalid('The looks a turn may take are 0 to 20')
        next.limits.perTurn = patch.limits.perTurn
      }
      if (patch.limits.tokensPerDay !== undefined) {
        if (!Number.isInteger(patch.limits.tokensPerDay) || patch.limits.tokensPerDay < 0 || patch.limits.tokensPerDay > 10_000_000) throw invalid('The tokens a day may take are 0 to 10000000')
        next.limits.tokensPerDay = patch.limits.tokensPerDay
      }
    }
    bot.advisor = normalizeAdvisor(next)
    await save()
    return rt.advisorConfigOf(bot.id)
  }

  rt.teamTools.push(defineTool({
    name: 'advisor_adopt',
    description: 'Record which items of an advisor opinion you adopted. Use it after acting on an advisor note; the note carries the opinion id and the zero-based item numbers.',
    parameters: {
      opinionId: { type: 'string', required: true, description: 'The opinion id from the advisor note' },
      itemIndexes: { type: 'array', items: { type: 'integer' }, description: 'Zero-based item numbers you adopted; empty when you adopted none' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute(args, exec) {
      await rt.load?.()
      const bot = botOfSession(exec?.agent?.id)
      if (bot === undefined) throw invalid('Only Bots on the team can record an advisor opinion')
      if (!advised(bot.id)) return 'No advisor is set for this Bot, so there is no opinion to adopt.'
      const opinionId = String(args?.opinionId ?? '').trim()
      const known = OPINION_ID.test(opinionId) ? opinions()[opinionId] : undefined
      if (known === undefined || known.botId !== bot.id) return `No advisor opinion ${opinionId || '(none)'} is in this conversation.`
      const list = Array.isArray(args?.itemIndexes) ? args.itemIndexes : []
      if (list.some(index => !Number.isInteger(index) || index < 0)) return 'Item numbers are zero-based integers from the advisor note.'
      const total = known.items.length
      if (list.some(index => index >= total)) return `The opinion has ${total} item${total === 1 ? '' : 's'}; item numbers are 0 to ${Math.max(0, total - 1)}.`
      const { adopted } = await adopt({ opinionId, itemIndexes: list, by: 'bot', session: exec?.agent?.session })
      return adopted.length === 0 ? `Recorded: no item of ${opinionId} was adopted.` : `Recorded: item ${adopted.join(', ')} of ${opinionId} adopted.`
    },
  }))

  // Before a turn ends. A look whose notes must reach the model in this turn, or must stop
  // it, waits for the answer; `show` never holds the turn up.
  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    const bot = botOfSession(agent?.id)
    if (bot === undefined) return
    const task = notice('turnEnd', { botId: bot.id, sessionId: agent.session?.id ?? agent.id, turn, agent, signal })
    if (['send', 'block'].includes(advisorConfig(bot).delivery)) await task
  })

  // A step or turn that errored is a failure the advisor should see.
  ctx.on('agent/error', ({ agent, turn, step, error }) => {
    const bot = botOfSession(agent?.id)
    if (bot === undefined) return
    void notice('failure', {
      botId: bot.id, sessionId: agent.session?.id ?? agent.id, turn, agent,
      detail: `The turn failed${Number.isInteger(step) ? ` at step ${step}` : ''}: ${clip(error?.message ?? error, 300)}`,
    })
  })

  // approvals.js is installed before this module, so the listener exists here.
  rt.onApproval?.(watchApproval)

  rt.onBotDelete?.((botId) => {
    delete state.advisorUsage?.[botId]
    for (const [id, opinion] of Object.entries(state.advisorOpinions ?? {})) if (opinion?.botId === botId) delete state.advisorOpinions[id]
    for (const [id, adoption] of Object.entries(state.advisorAdoptions ?? {})) if (adoption?.botId === botId) delete state.advisorAdoptions[id]
  })

  ctx.effect?.(() => () => {
    for (const timer of approvalTimers.values()) clearTimeout(timer)
    approvalTimers.clear()
    turnLooks.clear()
    inFlight.clear()
    looking.clear()
  }, 'ds-bot: advisor')
}
