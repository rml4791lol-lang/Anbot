// Two kinds of failure leave a module, and callers outside the team (the external API, MCP,
// the OpenAI-compatible endpoint) must be able to tell them apart.
//
// A `BotError` says the person reading it caused the failure or the team's own rules refuse
// the request: the message is written for that person, its code is stable, and showing both
// is the intended behaviour.
//
// Anything else that escapes a module is an internal fault. Its text belongs in the host log
// (it may carry a stack, a path or a fragment of a payload), and an outside caller is told
// only that the request failed.
export const BOT_ERROR = 'BotError'

export class BotError extends Error {
  // No code by default on purpose: a module's readable refusal keeps the code it already had
  // (or none), because the client channel words the answer from the code it finds. The external
  // API supplies 'bot/invalid' in its own response when the refusal names none.
  constructor(message, { code, status = 400, details } = {}) {
    super(message)
    this.name = BOT_ERROR
    if (code !== undefined) this.code = code
    this.status = status
    if (details !== undefined) this.details = details
  }
}

// A refusal a module raises with a readable message for the user and, optionally, its own
// stable code and HTTP status.
export function userError(message, options) {
  return new BotError(message, options)
}

export function isBotError(value) {
  return value instanceof BotError || value?.name === BOT_ERROR
}

// Codes the team uses between its own modules, never to describe a request's outcome.
const INTERNAL_CODES = new Set(['ELOCKLOST'])

// Whether `error` may be described to an outside caller at all.
export function isPublicError(error) {
  if (isBotError(error) || Number.isInteger(error?.status)) return true
  return typeof error?.code === 'string' && !INTERNAL_CODES.has(error.code)
}

// The body an outside caller may see for `error`. A business error keeps its code, message
// and details; an internal one collapses to a generic code and message, and the caller logs
// the original.
export function publicError(error) {
  if (!isPublicError(error)) return { code: 'api/internal-error', message: 'Internal server error', details: {} }
  return {
    code: typeof error?.code === 'string' ? error.code : isBotError(error) ? 'bot/invalid' : 'api/error',
    message: typeof error?.message === 'string' && error.message !== '' ? error.message : 'Request failed',
    details: error?.details && typeof error.details === 'object' ? error.details : {},
  }
}
