// The composer's polish: one hidden call that rewrites a draft into a clearer
// prompt before the user sends it. The draft never enters the conversation, and
// nothing it returns is saved: the client puts the text back in the box and the
// user can still edit or undo it.
import { POLISH_MAX_TOKENS, POLISH_PROMPT, POLISH_TEXT_MAX, POLISH_TIMEOUT_MS } from './constants.js'
import { assembleLlmStream } from './models.js'
import { splitRef } from './text.js'

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })

// The route to ask: the Bot's own when it answers with a model, else the team
// default. A Bot on a local agent has no request to swap, and its CLI writes to a
// session the draft does not belong to.
async function polishRoute(rt, sessionId) {
  const bot = rt.botOf?.(rt.selfOf?.(sessionId) ?? sessionId)
  const own = bot === undefined ? undefined : await rt.desiredModel(bot).catch(() => undefined)
  const ref = own !== undefined && rt.isLocalAgentRef?.(own) !== true ? own : await rt.defaultModel()
  const route = splitRef(ref)
  if (route === undefined || rt.isLocalAgentRef?.(ref) === true) throw invalid('Polish needs a model, not a local agent: add one in Settings > Models.')
  return route
}

export function install(rt) {
  const { ctx } = rt

  // The rewritten draft, or a refusal. The call is tagged `polish`, so the usage
  // page files it apart from the Bot's own turns.
  async function polish({ sessionId, text, signal }) {
    const draft = String(text ?? '').trim()
    if (draft === '') throw invalid('Write something to polish first.')
    if (draft.length > POLISH_TEXT_MAX) throw invalid(`Polish takes at most ${POLISH_TEXT_MAX} characters.`)
    const route = await polishRoute(rt, sessionId)
    const messages = rt.tagUsage([{ role: 'user', content: [{ type: 'text', text: `<draft>\n${draft}\n</draft>` }] }], { sessionId, kind: 'polish' })
    const callOptions = {
      ...route,
      messages,
      system: POLISH_PROMPT,
      maxTokens: POLISH_MAX_TOKENS,
      sessionId,
      signal: signal === undefined ? AbortSignal.timeout(POLISH_TIMEOUT_MS) : AbortSignal.any([signal, AbortSignal.timeout(POLISH_TIMEOUT_MS)]),
    }
    const assembler = await (rt.assembleLlm ? rt.assembleLlm(callOptions) : assembleLlmStream(ctx, callOptions, { backoff: rt.config?.llmRetryBackoff }))
    const finish = assembler.finish
    if (finish.kind === 'error' || finish.kind === 'aborted') throw new Error(finish.failure?.message ?? finish.kind)
    const text_ = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
    if (text_ === '') throw new Error('The model returned nothing to polish with.')
    // A cut-off reply is a partial rewrite; the original is still the better text.
    if (finish.kind === 'max-tokens') throw new Error('The rewrite was too long to finish.')
    return text_
  }

  Object.assign(rt, { polish })
}
