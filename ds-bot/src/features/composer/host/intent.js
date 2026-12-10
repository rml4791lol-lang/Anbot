// The intent reader: one model call, outside every agent loop, that reads a user's
// message in Anbot's or a lead's private chat before the Bot's turn starts. It says
// whether the message is ordinary conversation or a task, and for a task writes the
// six fixed fields the lead will work from. The reader has no tools and never acts.
// Its result is one `plugin:anbot/intent` session record (a card for a task), a record in
// `state.intents`, and a daily token cap over the real usage of its calls.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { BlockAssembler } from '@deepseek-ai/dsh-llm'
import * as dshSession from '@deepseek-ai/dsh-session'
import { INTENT_CORRECTION_RECORD, INTENT_RECORD } from '../../../host/constants.js'
import { own } from '../../../shared/own.js'
import { headOf, splitRef, textOf } from '../../../host/text.js'

export const INTENT_VERSION = 1
// The cap a team starts with; the owner can change it in Settings. A day of ordinary
// chat stays well under it, and the reader stops before a long day costs much.
export const INTENT_DAILY_TOKENS = 50_000
export const INTENT_MAX_TOKENS = 1_024
export const INTENT_TIMEOUT_MS = 60_000
// The reader reads a message's start; a huge pasted document is not what it classifies.
export const INTENT_MESSAGE_MAX = 20_000
export const INTENT_CORRECTION_MAX = 2_000
// One daily cap bounds how many records a day can add; keep several days of cards.
export const INTENT_KEPT = 1_000

export const INTENT_PROMPT = readFileSync(new URL('./intent-prompt.md', import.meta.url), 'utf8')

// A message that is a DSH chat command, not text for a Bot to read as a task.
const COMMAND = /^\/[\w:-]+(\s|$)/

const count = value => (Number.isSafeInteger(value) && value > 0 ? value : 0)
const usageTokens = usage => count(usage?.inputTokens) + count(usage?.cacheReadTokens)
  + count(usage?.cacheWriteTokens) + count(usage?.outputTokens)

// The team's local date, so the cap clears at midnight where the owner lives.
const dayOf = (timeZone, time = Date.now()) => new Intl.DateTimeFormat('en-CA', {
  ...(timeZone ? { timeZone } : {}),
  year: 'numeric', month: '2-digit', day: '2-digit',
}).format(time)

export function intentConfigOf(state) {
  const raw = state?.intent !== null && typeof state?.intent === 'object' && !Array.isArray(state.intent) ? state.intent : {}
  return {
    on: raw.on !== false,
    tokensPerDay: Number.isSafeInteger(raw.tokensPerDay) && raw.tokensPerDay >= 0 ? raw.tokensPerDay : INTENT_DAILY_TOKENS,
    day: typeof raw.day === 'string' ? raw.day : '',
    used: Number.isSafeInteger(raw.used) && raw.used > 0 ? raw.used : 0,
  }
}

export function intentUsedToday(state, timeZone, time = Date.now()) {
  const config = intentConfigOf(state)
  return config.day === dayOf(timeZone, time) ? config.used : 0
}

const cleanStrings = value => (Array.isArray(value)
  ? value.filter(item => typeof item === 'string' && item.trim() !== '').map(item => item.trim())
  : undefined)

// The reader's answer, accepted only in the fixed shape. Anything else is readable
// JSON or not, it is reported as unreadable rather than guessed at.
export function parseIntentOutput(text) {
  let value
  try {
    value = JSON.parse(String(text ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return { error: 'The reader did not return JSON.' }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value.version !== INTENT_VERSION) {
    return { error: 'The reader returned an unknown format.' }
  }
  if (value.kind === 'chat') return { intent: { kind: 'chat' } }
  if (value.kind !== 'task') return { error: 'The reader did not say whether this is a task.' }
  if (typeof value.wants !== 'string' || value.wants.trim() === '') return { error: 'The reader gave no wants.' }
  if (typeof value.object !== 'string') return { error: 'The reader gave no object.' }
  const constraints = cleanStrings(value.constraints)
  const missing = cleanStrings(value.missing)
  const risks = cleanStrings(value.risks)
  if (constraints === undefined || missing === undefined || risks === undefined) {
    return { error: 'The reader gave a list in the wrong shape.' }
  }
  const lead = value.lead !== null && typeof value.lead === 'object' && !Array.isArray(value.lead) ? value.lead : undefined
  if (lead === undefined || (lead.botId !== null && typeof lead.botId !== 'string')) {
    return { error: 'The reader gave a lead in the wrong shape.' }
  }
  const reason = typeof lead.reason === 'string' ? lead.reason.trim() : ''
  return {
    intent: {
      kind: 'task',
      wants: value.wants.trim(),
      object: value.object.trim(),
      constraints,
      missing,
      risks,
      lead: { botId: typeof lead.botId === 'string' && lead.botId.trim() !== '' ? lead.botId.trim() : null, reason },
    },
  }
}

// A lead the reader named is kept only when it is a Main Bot on the roster; any other
// name becomes null, so a work never goes to a Bot that cannot take it.
function leadOnRoster(lead, state) {
  if (lead.botId === null) {
    return { botId: null, reason: lead.reason || 'No Main Bot fits this request.' }
  }
  const bot = own(state.bots, lead.botId)
  if (bot === undefined || !state.mainBotIds.includes(lead.botId)) {
    return {
      botId: null,
      reason: lead.reason
        ? `${lead.reason} (The named Bot is not a Main Bot on the roster.)`
        : 'The named Bot is not a Main Bot on the roster.',
    }
  }
  return { botId: lead.botId, reason: lead.reason }
}

const rosterLine = (state, botId) => {
  const bot = own(state.bots, botId)
  if (bot === undefined) return undefined
  const name = String(bot.name ?? botId).replace(/\s+/g, ' ').trim() || botId
  const role = String(bot.role ?? '').replace(/\s+/g, ' ').trim() || 'no role'
  const main = state.mainBotIds.includes(botId)
  const first = state.mainBotIds[0] === botId
  return `- ${botId} · ${name} · ${role}${main ? (first ? ' · Main Bot (Anbot itself)' : ' · Main Bot') : ' · professional Bot'}`
}

function rosterText(state) {
  const ids = Object.keys(state.bots ?? {})
  return ids.map(id => rosterLine(state, id)).filter(Boolean).join('\n') || '- (no Bots)'
}

const inputText = (state, text) => {
  const read = headOf(text, INTENT_MESSAGE_MAX)
  const cut = text.length > INTENT_MESSAGE_MAX ? '\n\n(The message continues past this point; only this start is shown.)' : ''
  return `Roster (id · name · role):\n${rosterText(state)}\n\nUser message:\n${read}${cut}`
}

const lastUserMessage = messages => [...(messages ?? [])].reverse()
  .find(message => message?.source?.kind === 'user' && textOf(message.content).trim() !== '')

const snapshotOf = intent => (intent === undefined ? undefined : {
  id: intent.id,
  kind: 'task',
  at: intent.at,
  sessionId: intent.sessionId,
  wants: intent.wants,
  object: intent.object,
  constraints: [...(intent.constraints ?? [])],
  missing: [...(intent.missing ?? [])],
  lead: { botId: intent.lead?.botId ?? null, reason: intent.lead?.reason ?? '' },
  risks: [...(intent.risks ?? [])],
  tokens: count(intent.tokens),
  corrected: (intent.corrections ?? []).length > 0,
  corrections: [...(intent.corrections ?? [])],
})

export function install(rt) {
  const { ctx, state } = rt
  const timeZone = rt.config?.timeZone

  const intents = () => {
    if (state.intents === null || typeof state.intents !== 'object' || Array.isArray(state.intents)) state.intents = {}
    return state.intents
  }
  const save = (required = false) => {
    try {
      const saved = rt.save?.(required ? { required: true } : undefined)
      if (saved !== undefined && typeof saved.then === 'function') return saved
    } catch (error) {
      rt.warn?.('ds-bot: the intent record was not saved: %s', error)
    }
    return Promise.resolve()
  }
  const keep = (record) => {
    const map = intents()
    map[record.id] = record
    const ids = Object.keys(map)
    if (ids.length > INTENT_KEPT) {
      for (const old of ids.sort((a, b) => (map[a]?.at ?? 0) - (map[b]?.at ?? 0)).slice(0, ids.length - INTENT_KEPT)) delete map[old]
    }
  }
  const addUsage = (tokens) => {
    if (tokens <= 0) return
    const today = dayOf(timeZone)
    const config = intentConfigOf(state)
    const used = config.day === today ? config.used : 0
    state.intent = {
      ...(config.on ? {} : { on: false }),
      tokensPerDay: config.tokensPerDay,
      day: today,
      used: used + tokens,
    }
  }
  // One intent per turn, also after a stopped turn resumes at its first step again.
  const readBefore = (sessionId, turn, triggerId) => Object.values(intents()).some(intent =>
    intent.sessionId === sessionId && (intent.turn === turn || (triggerId !== undefined && intent.triggerId === triggerId)))

  async function routeOf(bot) {
    const ref = bot?.model ?? bot?.appliedModel
    const direct = splitRef(ref)
    if (direct !== undefined && rt.isLocalAgentRef?.(ref) !== true) return direct
    let fallback
    try { fallback = await rt.defaultBotModel?.() } catch { fallback = undefined }
    const route = splitRef(fallback)
    if (route === undefined || rt.isLocalAgentRef?.(fallback) === true) return undefined
    return route
  }

  // Both lines are plugin records, which DSH marks ignorable as it writes them, so a start
  // still reads the chat back. A line that cannot be written is missed, never the turn.
  async function record(session, type, entry) {
    if (session === undefined || typeof dshSession.appendPluginRecord !== 'function') return
    try {
      dshSession.appendPluginRecord(session, type, entry)
    } catch (error) {
      rt.warn?.('ds-bot: the intent record did not reach the session: %s', error)
    }
  }

  // The `intent` record lands right after the user message it read: the card reads
  // below the message it reads. Appending inside a session listener is refused, hence
  // the microtask; a turn that ends without the message still keeps the line at its
  // end. A read now runs beside the turn, so it can reach this point after the message
  // has landed; `logged` says so and the record goes at once instead of at the end.
  const held = new Map()
  const release = (session, entry) => {
    queueMicrotask(() => {
      try { dshSession.appendPluginRecord?.(session, INTENT_RECORD, entry) } catch (error) {
        rt.warn?.('ds-bot: the held intent record did not reach the session: %s', error)
      }
    })
  }
  // Whether the message a read was started for is in the Session's log yet: the reader
  // used to run before DSH commits that message, and now runs beside the turn.
  const logged = (agent, messageId) => {
    if (messageId === undefined) return false
    try {
      return (agent.session?.snapshotEvents?.() ?? []).some(event =>
        event.type === 'user/message' && event.data?.id === messageId)
    } catch {
      return false
    }
  }
  ctx.on('session/event', (session, event) => {
    const id = session?.id
    if (typeof id !== 'string') return
    const waiting = held.get(id)
    if (waiting === undefined) return
    if (event.type === 'user/message') {
      const messageId = event.data?.id
      const same = waiting.triggerId !== undefined && messageId !== undefined
        ? waiting.triggerId === messageId
        : textOf(event.data?.content).trim() === waiting.text
      if (!same) return
    } else if (event.type !== 'turn/end' || event.data?.turn !== waiting.turn) {
      return
    }
    held.delete(id)
    release(session, waiting.entry)
  })

  async function readIntent({ agent, botId, turn, user, signal, triggerId }) {
    const bot = rt.botOf?.(botId)
    const route = await routeOf(bot)
    if (route === undefined) {
      rt.warn?.('ds-bot: the intent reader has no model to run on for %s', bot?.name ?? botId)
      return
    }
    const text = textOf(user.content).trim()
    const messages = [{ role: 'user', content: [{ type: 'text', text: inputText(state, text) }] }]
    rt.tagUsage?.(messages, { sessionId: agent.id, kind: 'intent' })
    const timeout = AbortSignal.timeout(INTENT_TIMEOUT_MS)
    const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    let output = ''
    let tokens = 0
    let failure
    const assembler = new BlockAssembler()
    try {
      const info = await ctx.llm.resolveModelInfo(route.provider, route.model).catch(() => undefined)
      for await (const chunk of ctx.llm.stream({
        ...route,
        system: INTENT_PROMPT,
        messages,
        tools: [],
        maxTokens: Math.min(info?.defaultMaxTokens ?? INTENT_MAX_TOKENS, INTENT_MAX_TOKENS),
        signal: combined,
      })) assembler.push(chunk)
      output = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('')
      tokens = usageTokens(assembler.usage)
    } catch (error) {
      failure = `The reader's call failed: ${String(error?.message ?? error).slice(0, 200)}`
    }
    const parsed = failure === undefined ? parseIntentOutput(output) : undefined
    const id = randomUUID()
    const at = Date.now()
    const entry = {
      version: INTENT_VERSION,
      id,
      sessionId: agent.id,
      turn,
      at,
      tokens,
      ...(triggerId === undefined ? {} : { triggerId }),
      ...(failure !== undefined ? { kind: 'unreadable', error: failure }
        : parsed.error !== undefined ? { kind: 'unreadable', error: parsed.error }
          : parsed.intent.kind === 'chat' ? { kind: 'chat' }
            : { kind: 'task', ...parsed.intent, lead: leadOnRoster(parsed.intent.lead, state) }),
    }
    keep(entry)
    addUsage(tokens)
    await save(entry.kind !== 'chat').catch(error => rt.warn?.('ds-bot: the intent record was not saved: %s', error))
    if (logged(agent, triggerId)) release(agent.session, entry)
    else held.set(agent.id, { entry, turn, triggerId, text })
  }

  async function maybeRead({ agent, turn, step, messages, signal }) {
    if (step !== 1 || typeof agent?.id !== 'string') return
    await rt.load?.()
    const botId = rt.chatOwners?.get(agent.id)
    if (botId === undefined || rt.taskOwners?.has(agent.id) === true) return
    if (rt.isMain?.(botId) !== true || rt.chatOf?.(botId) !== agent.id) return
    if (rt.readOnly?.() !== undefined) return
    const user = lastUserMessage(messages)
    if (user === undefined) return
    // Nothing a delegation could come from: a chat command is not a task, and a team
    // of one Bot has nobody to hand work to.
    if (COMMAND.test(textOf(user.content).trim())) return
    if (Object.keys(state.bots ?? {}).length < 2) return
    const config = intentConfigOf(state)
    if (!config.on) return
    if (intentUsedToday(state, timeZone) >= config.tokensPerDay) return
    if (readBefore(agent.id, turn, user.id)) return
    await readIntent({ agent, botId, turn, user, signal, triggerId: user.id })
  }

  // The read a turn started, by Session and turn: a delegation from that turn waits
  // for it (rt.intentReadyForTurn), the turn's own first step never does.
  const reading = new Map()
  const startRead = (payload) => {
    const agentId = payload?.agent?.id
    if (typeof agentId !== 'string') return
    const key = `${agentId}:${payload?.turn}`
    if (reading.has(key)) return
    const running = maybeRead(payload)
      .catch(error => rt.warn?.('ds-bot: the intent reader failed before a turn: %s', error))
      .finally(() => { if (reading.get(key) === running) reading.delete(key) })
    reading.set(key, running)
  }

  // Runs after the turn's input is fixed and before its first model step, and returns
  // without waiting: the reader runs beside the turn's own call, so a slow or failed
  // read costs the turn nothing. Only a delegation waits, and it is rare.
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision?.kind === 'reject' || payload?.signal?.aborted) return decision
    startRead(payload ?? {})
    return decision
  })

  // The id of that intent once the read has settled: a delegation from a turn carries
  // it, so a delegation is the one caller that waits for the read.
  rt.intentReadyForTurn = async (sessionId, turn) => {
    const running = reading.get(`${sessionId}:${turn}`)
    if (running !== undefined) await running
    return rt.intentForTurn(sessionId, turn)
  }
  // The id of the task intent made for a turn, which a delegation from that turn
  // carries. Only a task intent can go on a work; chat leaves nothing to carry.
  rt.intentForTurn = (sessionId, turn) => {
    if (typeof sessionId !== 'string' || !Number.isInteger(turn)) return undefined
    const found = Object.values(intents())
      .filter(intent => intent.sessionId === sessionId && intent.turn === turn && intent.kind === 'task')
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    return found[0]?.id
  }
  rt.intentWorkOf = (intentId) => {
    if (typeof intentId !== 'string' || intentId === '') return undefined
    const intent = own(intents(), intentId)
    return intent?.kind === 'task' ? snapshotOf(intent) : undefined
  }
  // A work already open (a joined request, a reused background task) takes the intent
  // it came from. Corrections made later reach the same work through `intent-correct`.
  rt.setWorkIntent = (workId, intentId) => {
    if (typeof workId !== 'string' || workId === '') return false
    const work = own(state.works, workId)
    const intent = rt.intentWorkOf(intentId)
    if (work === undefined || intent === undefined) return false
    work.intent = intent
    void save()
    return true
  }

  const intentView = intent => (intent === undefined ? undefined : {
    id: intent.id,
    kind: intent.kind,
    at: intent.at,
    sessionId: intent.sessionId,
    ...(intent.kind === 'task' ? {
      wants: intent.wants,
      object: intent.object,
      constraints: [...(intent.constraints ?? [])],
      missing: [...(intent.missing ?? [])],
      lead: { botId: intent.lead?.botId ?? null, reason: intent.lead?.reason ?? '' },
      risks: [...(intent.risks ?? [])],
      corrected: (intent.corrections ?? []).length > 0,
      corrections: [...(intent.corrections ?? [])],
    } : {}),
    ...(intent.error === undefined ? {} : { error: intent.error }),
    tokens: count(intent.tokens),
  })

  rt.intentConfig = ({ botId } = {}) => {
    const config = intentConfigOf(state)
    const bot = typeof botId === 'string' && botId !== '' ? rt.botOf?.(botId) : undefined
    return {
      on: config.on,
      tokensPerDay: config.tokensPerDay,
      day: dayOf(timeZone),
      used: intentUsedToday(state, timeZone),
      defaultTokensPerDay: INTENT_DAILY_TOKENS,
      ...(bot === undefined ? {} : {
        botId: bot.id,
        botName: bot.name,
        applies: rt.isMain?.(bot.id) === true,
      }),
    }
  }
  rt.intentUsage = () => {
    const config = intentConfigOf(state)
    const used = intentUsedToday(state, timeZone)
    return {
      on: config.on,
      day: dayOf(timeZone),
      used,
      tokensPerDay: config.tokensPerDay,
      remaining: Math.max(0, config.tokensPerDay - used),
    }
  }
  rt.intentSet = async ({ on, tokensPerDay } = {}) => {
    if (on !== undefined && on !== null && typeof on !== 'boolean') throw Object.assign(new Error('The switch is on or off'), { code: 'bot/invalid' })
    if (tokensPerDay !== undefined && tokensPerDay !== null
      && (!Number.isSafeInteger(tokensPerDay) || tokensPerDay < 0 || tokensPerDay > 10_000_000)) {
      throw Object.assign(new Error('The daily limit is a whole number of tokens from 0 to 10,000,000'), { code: 'bot/invalid' })
    }
    const config = intentConfigOf(state)
    const today = dayOf(timeZone)
    const nextOn = on === false ? false : on === true || on === null ? true : config.on
    state.intent = {
      ...(nextOn ? {} : { on: false }),
      tokensPerDay: Number.isSafeInteger(tokensPerDay) ? tokensPerDay : config.tokensPerDay,
      day: today,
      used: config.day === today ? config.used : 0,
    }
    await save(true)
    return rt.intentConfig({})
  }

  // The user's correction of a card. It is kept on the intent and applied to every
  // work made from it, so the lead works from the corrected words.
  rt.intentCorrect = async ({ intentId, text } = {}) => {
    const id = String(intentId ?? '').trim()
    const correction = String(text ?? '').trim()
    if (id === '') throw Object.assign(new Error('No intent named'), { code: 'bot/invalid' })
    if (correction === '') throw Object.assign(new Error('The correction is empty'), { code: 'bot/invalid' })
    if (correction.length > INTENT_CORRECTION_MAX) {
      throw Object.assign(new Error(`The correction is longer than ${INTENT_CORRECTION_MAX} characters`), { code: 'bot/invalid' })
    }
    if (rt.readOnly?.() !== undefined) throw Object.assign(new Error('This window cannot change the team'), { code: 'bot/read-only' })
    const intent = own(intents(), id)
    if (intent === undefined) throw Object.assign(new Error('No such intent'), { code: 'bot/not-found' })
    if (intent.kind !== 'task') throw Object.assign(new Error('Only a task card can be corrected'), { code: 'bot/invalid' })
    intent.corrections = [...(intent.corrections ?? []), correction]
    for (const work of Object.values(state.works ?? {})) {
      if (work?.intent?.id === id) work.intent = snapshotOf(intent)
    }
    for (const work of Object.values(state.closedWorks ?? {})) {
      if (work?.intent?.id === id) work.intent = snapshotOf(intent)
    }
    const at = Date.now()
    let agent
    try { agent = await rt.resolveAgent?.(intent.sessionId) } catch { agent = undefined }
    await record(agent?.session, INTENT_CORRECTION_RECORD, { intentId: id, text: correction, at })
    await save(true)
    return { intent: intentView(intent), correction: { text: correction, at } }
  }

  Object.assign(rt, { intentView })
}
