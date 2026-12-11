// How a failed or cut-off turn is described: the code and the one line kept for the repair
// card and the log, and the note an answer carries when the model's output limit cut it off.
// Kept out of turns.js so the modules that only report a failure do not import the turn
// engine, which itself reads those modules.
import { cleanText } from '../features/feedback/host.js'

// A failed turn's `LlmFailure`, kept to what can be shown and logged. Like DSH's own
// error row, an AUTH failure loses its message: providers may echo part of the key.
// DSH maps every HTTP 403 to AUTH, but an upstream also uses 403 for a content audit,
// and the body says which one it is. A rekey cannot fix an audit, so it keeps its own
// code; the audit body and request id stay for the card and the diagnostics.
const CONTENT_POLICY = /content[\s_-]?polic|content[\s_-]?violation|content[\s_-]?filter|内容审计|内容安全|风险规则/i
const REQUEST_ID = /(?:request[-_ ]?id|x-request-id)["'\s:=]+([A-Za-z0-9._:-]{6,})/i

const requestIdOf = (message) => {
  const found = REQUEST_ID.exec(message)
  return found === null ? undefined : found[1].replace(/[.,;:)+]+$/, '')
}

export function turnFailure(error) {
  const rawCode = typeof error?.code === 'string' && error.code !== '' ? error.code : 'UNKNOWN'
  const raw = typeof error?.message === 'string' ? error.message.trim() : ''
  const contentPolicy = rawCode === 'AUTH' && error?.status === 403 && CONTENT_POLICY.test(raw)
  const code = contentPolicy ? 'CONTENT_POLICY' : rawCode
  const message = code === 'AUTH' || raw === '' ? '' : cleanText(raw).slice(0, 500)
  const requestId = typeof error?.requestId === 'string' && error.requestId !== '' ? error.requestId : requestIdOf(raw)
  return {
    code,
    message,
    ...(typeof error?.status === 'number' ? { status: error.status } : {}),
    ...(requestId === undefined ? {} : { requestId }),
  }
}

export const failureLine = failure => `${failure.code}${failure.status ? ` ${failure.status}` : ''}${failure.message ? `: ${failure.message.slice(0, 200)}` : ''}`

// A turn cut off at the model's output limit is not a finish. Whoever reads its answer
// is told, so half an answer is not taken as the whole one and silence is not taken as
// a deliberate one.
export const CUT_OFF_NOTE = '[cut off at the model\'s output limit; the answer is not complete]'
const CUT_OFF_EMPTY_NOTE = '[cut off at the model\'s output limit before it wrote anything]'
// The answer a cut-off turn leaves: what it said, marked as unfinished, or the line
// that stands in for a turn that wrote nothing at all.
export const cutOffText = said => (said === '' ? CUT_OFF_EMPTY_NOTE : `${said}\n\n${CUT_OFF_NOTE}`)
