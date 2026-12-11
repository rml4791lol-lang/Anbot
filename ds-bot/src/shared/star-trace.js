// A DSH session log (format v4: one JSON event a line) as a trace: what was asked in each turn,
// and each step the agent took there. Pure, so the same file runs in Node (to prepare a trace) and
// in the page. Only the fields the star map reads are kept; results are cut to a head.
import { ADVISOR_ADOPTED_RECORD, ADVISOR_OPINION_RECORD, ADVISOR_SOURCE_KIND } from './advisor-records.js'

const HEAD = 480
// How a command's output ends when it stopped with a non-zero status.
const STOPPED = /\[exit code:\s*([1-9]\d*)\]\s*$/

// The client's live window wraps each entry; only a durable session event is a line of the log.
export const durableEventOf = entry => (entry?.type === 'event' ? entry.event : null)

// What kind of advisor note a user message is: the notes the user adopted from a card, or
// notes an advisor handed the model. Neither is something the user asked in so many words.
const advisorMarkOf = (source) => {
  if (source?.advisor !== null && typeof source?.advisor === 'object') {
    return { kind: 'adopted', count: Array.isArray(source.advisor.itemIndexes) ? source.advisor.itemIndexes.length : 0 }
  }
  return source?.kind === ADVISOR_SOURCE_KIND ? { kind: 'opinion' } : undefined
}

// The header event carries no seq; it comes first. Everything else keeps the session's order,
// whichever way the tail and the full read arrived.
const orderOf = event => (event?.type === 'session' ? -1 : (event?.seq ?? event?.index ?? 0))
const keyOf = event => (event?.seq !== undefined ? `s${event.seq}` : event?.index !== undefined ? `i${event.index}` : `${event?.type}:${event?.time}`)
export function mergeEvents(base = [], extra = []) {
  const seen = new Map()
  for (const event of base) seen.set(keyOf(event), event)
  for (const event of extra) if (!seen.has(keyOf(event))) seen.set(keyOf(event), event)
  return [...seen.values()].sort((a, b) => orderOf(a) - orderOf(b))
}

export function traceOf(events) {
  const trace = { id: null, title: '', createdAt: null, model: '', turns: [], calls: 0, failed: 0, unfinished: 0, replaced: 0 }
  let turn = null
  let step = null
  let contextWindow = null
  // Opinions by id: an adoption may be recorded in a later turn than the opinion.
  const opinions = new Map()
  const text = content => (Array.isArray(content) ? content : [])
    .filter(block => block && block.type === 'text').map(block => block.text ?? '').join('\n').trim()
  const cut = value => (value.length > HEAD ? `${value.slice(0, HEAD)}…` : value)
  const seat = () => step ?? turn.steps.at(-1) ?? null
  const callIn = (list, id) => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const found = list[index].calls.find(call => call.callId === id && !call.done)
      if (found) return found
    }
    return null
  }

  for (const event of events) {
    const { type, time, data = {} } = event
    if (type === 'session') { trace.id = data.id ?? null; trace.createdAt = data.createdAt ?? null; continue }
    if (type === 'session/title') { if (data.title) trace.title = String(data.title); continue }
    if (type === 'model/selection') { if (data.model) trace.model = String(data.model); continue }
    if (type === 'request/context') {
      if (data.contextWindow) contextWindow = Number(data.contextWindow)
      if (!trace.model && data.model) trace.model = String(data.model)
      continue
    }
    if (type === 'turn/start') {
      turn = { n: Number(data.turn), start: time ?? null, end: null, done: false, endReason: null, prompt: null, notes: [], steps: [], opinions: [] }
      trace.turns.push(turn)
      step = null
      continue
    }
    if (!turn) continue
    if (type === ADVISOR_OPINION_RECORD) {
      // An opinion belongs to the turn it looked at, also when it was written after a later
      // turn had begun (a look that did not hold the turn up).
      const owner = trace.turns.find(entry => entry.n === Number(data.turn)) ?? turn
      const opinion = {
        id: String(data.id ?? ''), trigger: data.trigger ?? '', count: Array.isArray(data.items) ? data.items.length : 0,
        adopted: [], stopped: data.stopped === true, unreadable: data.unreadable === true,
      }
      opinions.set(opinion.id, opinion)
      owner.opinions.push(opinion)
      continue
    }
    if (type === ADVISOR_ADOPTED_RECORD) {
      const opinion = opinions.get(String(data.opinionId ?? ''))
      if (opinion !== undefined && Array.isArray(data.itemIndexes)) {
        opinion.adopted = [...new Set([...opinion.adopted, ...data.itemIndexes.filter(index => Number.isInteger(index))])].sort((a, b) => a - b)
      }
      continue
    }
    if (type === 'user/message') {
      // A compaction summary replaces older messages on the surface; it is not something the person said.
      if (event.surfaceOp && event.surfaceOp !== 'append') { trace.replaced += 1; continue }
      const said = text(data.content)
      if (!said) continue
      const line = { text: said, time: time ?? null }
      const advisor = advisorMarkOf(data.source)
      if (advisor !== undefined) {
        line.advisor = advisor.kind
        if (advisor.count !== undefined) line.advisorCount = advisor.count
      }
      if (!turn.prompt) turn.prompt = line
      else turn.notes.push(line)
      continue
    }
    if (type === 'step/start') {
      step = { n: Number(data.step), start: time ?? null, end: null, done: false, thinking: '', text: '', usage: null, contextWindow, calls: [] }
      turn.steps.push(step)
      continue
    }
    if (type === 'assistant/message') {
      const target = seat()
      if (!target) continue
      const blocks = Array.isArray(data.message?.content) ? data.message.content : []
      const thought = blocks
        .filter(block => /thinking|reasoning/.test(block?.type ?? ''))
        .map(block => block.thinking ?? block.text ?? block.reasoning ?? '')
        .filter(Boolean).join('\n').trim()
      if (thought) target.thinking = target.thinking ? `${target.thinking}\n${thought}` : thought
      const said = text(blocks)
      if (said) target.text = target.text ? `${target.text}\n${said}` : said
      if (data.usage) {
        target.usage = {
          input: Number(data.usage.inputTokens ?? 0),
          output: Number(data.usage.outputTokens ?? 0),
          cacheRead: Number(data.usage.cacheReadTokens ?? 0),
        }
      }
      continue
    }
    if (type === 'tool/call') {
      const target = seat()
      if (!target) continue
      target.calls.push({ callId: data.callId, name: String(data.name ?? ''), args: data.arguments ?? '', start: time ?? null, end: null, done: false, isError: null, result: '' })
      trace.calls += 1
      continue
    }
    if (type === 'tool/result') {
      // A replacement the compaction pruner appends for an old result is a note about that
      // result, not something the agent did now. A plain result carries surfaceOp "append".
      if (event.surfaceOp && event.surfaceOp !== 'append') { trace.replaced += 1; continue }
      const id = data.message?.toolCallId ?? data.message?.source?.callId
      const call = id ? callIn(turn.steps, id) : null
      if (!call) continue
      call.end = time ?? null
      call.done = true
      const full = text(data.message?.content)
      // A command that stopped with a non-zero status failed, even though the tool reports no error;
      // so did a page that answered with an error status.
      const stopped = full.match(STOPPED)
      const answered = full.match(/\(HTTP (\d{3})\)/)
      call.status = answered ? Number(answered[1]) : null
      call.isError = data.message?.isError === true || Boolean(stopped) || (call.status !== null && call.status >= 400)
      call.result = stopped && full.length > HEAD ? `${full.slice(0, HEAD)}…\n${stopped[0].trim()}` : cut(full)
      if (call.isError) trace.failed += 1
      continue
    }
    if (type === 'step/end') { if (step && step.n === Number(data.step)) { step.end = time ?? null; step.done = true } continue }
    if (type === 'turn/end') {
      turn.end = time ?? null
      turn.done = true
      turn.endReason = data.reason?.kind ?? null
      for (const item of turn.steps) for (const call of item.calls) if (!call.done) { call.isError = false; trace.unfinished += 1 }
      step = null
    }
  }
  if (turn && !turn.done) for (const item of turn.steps) for (const call of item.calls) if (!call.done) trace.unfinished += 1
  return trace
}
