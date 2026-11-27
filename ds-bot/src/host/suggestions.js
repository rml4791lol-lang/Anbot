// Reply suggestions: a few lines the user might send next, shown under the
// composer when a turn ends. The Bot's answer is already written by then, so these
// come from one small call of their own; nothing it returns enters the conversation.
//
// The host caches per Session and turn, so a re-render, a reopen or a second window
// never asks twice, and a chat nobody looks at costs nothing.
import { POLISH_TIMEOUT_MS } from './constants.js'
import { assembleLlmStream } from './models.js'
import { splitRef, textOf } from './text.js'

const MAX_LINES = 4
const VIEW_RECENT_MESSAGES = 8
const VIEW_TEXT_MAX = 6_000
const SUGGEST_MAX_TOKENS = 300

// What the model reads: the tail of the conversation, cut to a size a cheap model
// takes. Roles are named so the tail reads as a transcript, not one request.
function transcript(messages) {
  const lines = []
  let used = 0
  for (const message of [...(messages ?? [])].reverse()) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const text = textOf(message.content).replace(/\s+/g, ' ').trim()
    if (text === '') continue
    const line = `${message.role === 'user' ? 'User' : 'Bot'}: ${text}`
    if (used + line.length > VIEW_TEXT_MAX || lines.length >= VIEW_RECENT_MESSAGES) break
    lines.unshift(line)
    used += line.length
  }
  return lines.join('\n')
}

export const SUGGEST_PROMPT = [
  'You suggest what a person might send next to the assistant above.',
  'Answer with between two and four short lines they could send, one per line, with no numbering, no quotes and no preamble.',
  'Each is written in their voice, in the language they write in, and is at most about 20 characters or 10 words.',
  'Offer different directions: going ahead with what the assistant proposed, changing course, or asking about something it raised.',
  'Never describe what the assistant did and never answer as the assistant.',
  'When nothing sensible follows, answer with nothing at all.',
].join(' ')

const MARKER = /^\s*(?:[-*•]\s*|\d+[.)]\s+)/
const cleanLine = line => {
  let text = String(line ?? '')
  // A list a model writes often nests its numbering inside a bullet.
  while (MARKER.test(text)) text = text.replace(MARKER, '')
  return text.replace(/^["'“”「」](.*)["'“”「」]$/u, '$1').trim()
}

export function parseSuggestions(text) {
  const lines = []
  for (const raw of String(text ?? '').split('\n')) {
    const line = cleanLine(raw)
    if (line === '' || line.length > 200 || lines.includes(line)) continue
    lines.push(line)
    if (lines.length >= MAX_LINES) break
  }
  return lines
}

// The route to ask: the Bot's own when it answers with a model, else the team
// default. A Bot on a local agent has no request to swap, and its CLI writes into
// the conversation the suggestions are about.
async function suggestionRoute(rt, sessionId) {
  const bot = rt.botOf?.(rt.selfOf?.(sessionId) ?? sessionId)
  const own = bot === undefined ? undefined : await rt.desiredModel(bot).catch(() => undefined)
  const ref = own !== undefined && rt.isLocalAgentRef?.(own) !== true ? own : await rt.defaultModel()
  const route = splitRef(ref)
  return route === undefined || rt.isLocalAgentRef?.(ref) === true ? undefined : route
}

export function install(rt) {
  const { ctx } = rt
  // sessionId -> { turn, lines }. Process-local, like `activity`: these describe one
  // turn and are worth nothing once the next one starts.
  const cached = new Map()
  // sessionId -> the answer already on its way, so a second look joins it.
  const asking = new Map()

  async function generate(sessionId, messages, signal) {
    const route = await suggestionRoute(rt, sessionId)
    if (route === undefined) return []
    const callOptions = {
      ...route,
      messages: rt.tagUsage([
        { role: 'system', content: [{ type: 'text', text: SUGGEST_PROMPT }] },
        { role: 'user', content: [{ type: 'text', text: transcript(messages) }] },
      ], { sessionId, kind: 'suggestion' }),
      maxTokens: SUGGEST_MAX_TOKENS,
      sessionId,
      signal: signal === undefined ? AbortSignal.timeout(POLISH_TIMEOUT_MS) : AbortSignal.any([signal, AbortSignal.timeout(POLISH_TIMEOUT_MS)]),
    }
    const assembler = await (rt.assembleLlm ? rt.assembleLlm(callOptions) : assembleLlmStream(ctx, callOptions, { backoff: rt.config?.llmRetryBackoff }))
    const finish = assembler.finish
    if (finish.kind === 'error' || finish.kind === 'aborted') return []
    return parseSuggestions(assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('\n'))
  }

  // The suggestions for one Session's turn: the cached ones, the ones already being
  // written, or a fresh question. A failure answers with none and is not kept, so the
  // next look tries again.
  async function suggestionsFor({ sessionId, turn, messages, signal }) {
    if (typeof sessionId !== 'string' || sessionId === '') return []
    const key = String(turn ?? '')
    const known = cached.get(sessionId)
    if (known !== undefined && known.turn === key) return known.lines
    const pending = asking.get(sessionId)
    if (pending !== undefined && pending.turn === key) return pending.promise
    const promise = generate(sessionId, messages, signal)
      .then((lines) => {
        // A newer turn started while this ran: its own question wins, and this answer
        // describes a turn the user already left.
        const after = cached.get(sessionId)
        if (after === undefined || after.turn !== key) cached.set(sessionId, { turn: key, lines })
        return lines
      }, () => [])
      .finally(() => { if (asking.get(sessionId)?.promise === promise) asking.delete(sessionId) })
    asking.set(sessionId, { turn: key, promise })
    return promise
  }

  function forgetSuggestions(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return
    cached.delete(sessionId)
  }

  Object.assign(rt, { suggestionsFor, forgetSuggestions })
}
