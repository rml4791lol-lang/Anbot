// Delivering what a Bot turn answers: the reply a sender waits for goes up to the Bot that
// asked, closing the work it was for, and one failure is never sent twice. Kept out of
// turns.js so the modules that answer a sender do not import the turn engine, which itself
// reads those modules.
import { randomUUID } from 'node:crypto'
import { LATE_ANSWER } from './constants.js'
import { sameConversation, threadCurrentOfPart } from './threads.js'
import { failureLine, turnFailure } from './turn-failure.js'

const MAX_REPLY_GUARDS = 1000
const replyGuards = new WeakMap()

const guardsOf = (rt) => {
  let guards = replyGuards.get(rt)
  if (guards === undefined) {
    guards = { exchanges: new Set(), failureRequests: [], turnFailures: [] }
    replyGuards.set(rt, guards)
  }
  return guards
}

const pushLimited = (list, item) => {
  list.push(item)
  if (list.length > MAX_REPLY_GUARDS) list.shift()
}

const removeItem = (list, item) => {
  const at = list.indexOf(item)
  if (at !== -1) list.splice(at, 1)
}

// The live parent work a child work hangs under, matching closeWork's lookup.
const liveParentOf = (rt, exchangeId) => {
  if (typeof exchangeId !== 'string' || exchangeId === '') return undefined
  const works = rt.state?.works
  const parent = works?.[exchangeId]?.parent
  return parent !== undefined && parent !== exchangeId && works?.[parent] !== undefined ? parent : undefined
}

// Coalescing a second child's failure into an earlier delivery for the same parent work
// is safe only while that earlier delivery is still pending in parent.open; once the
// caller has already consumed it and parked the parent, suppressing this child would
// leave the parent idle with no continuation.
const parentCoveredBy = (rt, parentWork, primaryExchangeId) => {
  if (parentWork === undefined) return true
  if (typeof primaryExchangeId !== 'string' || primaryExchangeId === '') return false
  return rt.state?.works?.[parentWork]?.open?.includes(primaryExchangeId) === true
}

function dropSuppressedWork(rt, exchangeId, name, text) {
  if (typeof exchangeId !== 'string' || exchangeId === '') return
  if (typeof rt.dropWork === 'function') {
    rt.dropWork(exchangeId)
    return
  }
  const parent = rt.closeWork?.(exchangeId, name, text)
  if (parent !== undefined) rt.takenWork?.(parent, exchangeId)
}

// The reply a sender waits for, sent the way a finished turn sends it: the work it was
// for closes, and the answer goes up to the Bot that asked. `id` is the Session the
// answer comes from; `source` is the trigger the turn answered. `options.silent` marks
// an answer the sender reads at its next turn: it is kept, and no turn is opened for it.
// `options.rejectAcceptance` says the turn did not finish, so the checks it declared
// cannot count as proven. The failure/dedup keys keep one failure from being sent twice.
export function answerSender(rt, id, source, text, long, options = {}) {
  const back = rt.roomOf(source.senderRoomId)?.sessions?.[source.senderSessionId]
  // The asking Bot may have written from a background part of its own chat: its reply
  // goes back to that part's thread, not to the part the user is reading. When the part
  // is gone, or no part was recorded, the reply goes to the Bot's current chat, as before.
  const asker = source.senderPart === undefined ? undefined : rt.botOf(source.senderSessionId)
  const part = back === undefined && asker !== undefined ? threadCurrentOfPart(asker, source.senderPart) : undefined
  const target = back ?? part
  const fromId = rt.selfOf(id)
  const toId = source.senderSessionId
  const targetSessionId = target ?? rt.chatOf?.(toId) ?? toId
  const name = rt.botOf(fromId)?.name ?? 'The other Bot'
  const silent = options.silent === true
  const guards = guardsOf(rt)
  const exchangeKey = typeof source.exchangeId === 'string' && source.exchangeId !== ''
    ? `${fromId ?? ''}\0${toId ?? ''}\0${source.exchangeId}`
    : undefined
  const deliveredReply = rt.deliveredReplyOf?.(fromId, toId, source.exchangeId)
  const alreadySent = deliveredReply !== undefined
    || (rt.deliveredReplyOf === undefined && rt.wasReplyDelivered?.(fromId, toId, source.exchangeId) === true)
  if ((exchangeKey !== undefined && guards.exchanges.has(exchangeKey)) || alreadySent) {
    if (typeof source.exchangeId === 'string' && source.exchangeId !== '') {
      rt.closeWork?.(source.exchangeId, name, deliveredReply?.text || text)
    }
    return false
  }
  const failureRequestId = typeof options?.failure?.requestId === 'string' && options.failure.requestId !== ''
    ? options.failure.requestId
    : undefined
  const dedupKey = typeof options?.dedupKey === 'string' && options.dedupKey !== '' ? options.dedupKey : undefined
  const ownParent = liveParentOf(rt, source.exchangeId)
  const matchSameScope = entry => entry.fromId === fromId && entry.toId === toId
    && entry.work === ownParent
    && sameConversation(rt.state, toId, entry.targetSessionId, targetSessionId)
    && parentCoveredBy(rt, ownParent, entry.exchangeId)
  const matchedReq = failureRequestId === undefined ? undefined
    : guards.failureRequests.findLast(entry => entry.requestId === failureRequestId && matchSameScope(entry))
  const matchedTurn = dedupKey === undefined ? undefined
    : guards.turnFailures.findLast(entry => entry.dedupKey === dedupKey && matchSameScope(entry))
  const matchedInMemory = matchedReq !== undefined || matchedTurn !== undefined
  const matchedLedger = matchedInMemory || failureRequestId === undefined ? undefined
    : (rt.deliveredFailuresOf?.(fromId, toId, failureRequestId, targetSessionId, ownParent) ?? [])
        .findLast(entry => parentCoveredBy(rt, ownParent, entry.replyTo))
  if (matchedInMemory || matchedLedger !== undefined) {
    dropSuppressedWork(rt, source.exchangeId, name, text)
    return false
  }
  if (typeof source.exchangeId === 'string' && source.exchangeId !== '' && rt.closedWorkOf?.(source.exchangeId)?.status === 'cancelled') {
    return false
  }
  const workBeforeClose = typeof source.exchangeId === 'string' && Object.hasOwn(rt.state?.works ?? {}, source.exchangeId) ? rt.state.works[source.exchangeId] : undefined
  const workRef = source.workRef ?? workBeforeClose?.ref ?? rt.workRefOf?.(source.exchangeId)
  const workWorked = workBeforeClose?.worked === true || options.worked === true
  const replyImOrigin = rt.workImOrigin?.(source.exchangeId)
  if (replyImOrigin !== undefined) rt.rememberImReplyOrigin?.(source.exchangeId, replyImOrigin)
  // The typed checks the work declared are judged before the work closes: a failed one
  // sends the work back as rework instead of accepting a prose claim.
  const acceptance = options.rejectAcceptance === true
    ? rt.rejectWorkAcceptance?.(source.exchangeId, options.rejectReason ?? 'The worker did not finish, so its declared acceptance checks were not verified.') ?? { kind: 'legacy' }
    : rt.reviewWorkAcceptance?.(source.exchangeId) ?? { kind: 'legacy' }
  if (acceptance.kind === 'rework') {
    void acceptance.persist().catch(error => rt.warn('ds-bot: acceptance rework for work %s did not start: %s', source.exchangeId, error))
    return false
  }
  let finalText = text
  let finalLong = long
  let verification
  if (acceptance.kind === 'verified') {
    verification = acceptance.verification
    const checks = Array.isArray(verification.checks) ? verification.checks : []
    const passed = checks.filter(check => check?.status === 'verified').length
    const reworks = acceptance.reworks > 0 ? `; ${acceptance.reworks} rework${acceptance.reworks === 1 ? '' : 's'}` : ''
    const note = `[Acceptance verified: ${passed}/${checks.length} checks${reworks}]`
    finalText = finalText === '' ? note : `${finalText}\n\n${note}`
    if (finalLong !== undefined) finalLong = { ...finalLong, text: `${finalLong.text}\n\n${note}`, length: (finalLong.length ?? finalLong.text.length) + note.length + 2 }
  } else if (acceptance.kind === 'needs-review') {
    verification = acceptance.verification
    const note = `[Acceptance not verified]\n${acceptance.text}`
    finalText = finalText === '' ? note : `${finalText}\n\n${note}`
    if (finalLong !== undefined) finalLong = { ...finalLong, text: `${finalLong.text}\n\n${note}`, length: (finalLong.length ?? finalLong.text.length) + note.length + 2 }
  }
  // How the worker's turn ended goes up with the close: a turn that failed or was
  // stopped closed its ticket as `failed` or `dropped`, never as a ready.
  const ended = options.failure !== undefined
    ? { failed: true, reason: options.rejectReason }
    : options.aborted === true ? { stopped: true, reason: options.rejectReason, by: 'user' } : {}
  const work = rt.closeWork?.(source.exchangeId, name, finalText, {
    ...ended,
    ...(verification === undefined ? {} : { verification }),
    ...(workWorked ? { worked: true } : {}),
  })
  if (workBeforeClose !== undefined && options.failure === undefined && options.aborted !== true) {
    rt.noteWorkCompleted?.(workBeforeClose.from, workBeforeClose.to, { worked: workWorked, id: source.exchangeId, text: finalText })
  }
  if (exchangeKey !== undefined) {
    guards.exchanges.add(exchangeKey)
    if (guards.exchanges.size > MAX_REPLY_GUARDS) guards.exchanges.delete(guards.exchanges.values().next().value)
  }
  const failureEntry = failureRequestId === undefined ? undefined
    : { fromId, toId, targetSessionId, requestId: failureRequestId, work, exchangeId: source.exchangeId }
  if (failureEntry !== undefined) pushLimited(guards.failureRequests, failureEntry)
  const turnEntry = dedupKey === undefined ? undefined
    : { fromId, toId, targetSessionId, dedupKey, work, exchangeId: source.exchangeId }
  if (turnEntry !== undefined) pushLimited(guards.turnFailures, turnEntry)
  // A reply that arrives after the user gave up the wait is a late answer: it closes
  // nothing, opens nothing, and says on it that the wait was already over.
  // A Bot that handed work on (a 负责人) often cannot run the typed checks on its own
  // ticket. When what came back from below meets them, say so on the reply, so it hands
  // the result up instead of asking the caller to change the checks.
  if (work !== undefined && acceptance.kind === 'verified' && rt.handedDownMeetsChecks?.(work) === true) {
    const aboveRef = rt.state?.works?.[work]?.ref
    const note = `[Acceptance of your own work${aboveRef ? ` #${aboveRef}` : ''} is met: the typed checks on it match the executed evidence of the work handed back above. You do not need to run them yourself or ask for them to be changed; hand the result back to the Bot that asked you.]`
    finalText = finalText === '' ? note : `${finalText}\n\n${note}`
    if (finalLong !== undefined) finalLong = { ...finalLong, text: `${finalLong.text}\n\n${note}`, length: (finalLong.length ?? finalLong.text.length) + note.length + 2 }
  }
  const late = work === undefined ? rt.abandonedWork?.(source.exchangeId) : undefined
  const marker = late === undefined ? '' : LATE_ANSWER
  const body = marker === '' ? (finalLong?.text ?? finalText) : `${marker}${finalLong?.text ?? finalText}`
  const length = finalLong === undefined ? undefined : late === undefined ? finalLong.length : (finalLong.length ?? finalText.length) + marker.length
  // An answer with nothing in it wakes the asker for nothing: the work above is already
  // closed with what came back, and the asker reads it at its next turn. Only punctuation
  // or space is nothing; one letter, digit or CJK character is an answer. A late answer
  // and one that went as a file still go out.
  if (late === undefined && finalLong === undefined && !/[\p{L}\p{N}]/u.test(body)) return
  const exchangeId = randomUUID()
  void rt.deliver({
    fromId,
    toId,
    ...(target ? { sessionId: target } : {}),
    text: body,
    ...(length === undefined ? {} : { files: finalLong.files, length }),
    role: 'reply',
    replyTo: source.exchangeId,
    exchangeId,
    ...(work ? { work } : {}),
    ...(workRef ? { workRef } : {}),
    ...(failureRequestId === undefined ? {} : { failureRequestId }),
    ...(silent ? { silent: true } : {}),
  }).catch((error) => {
    rt.warn('ds-bot: reply delivery failed: %s', error)
    // The reply never reached the asker: its note goes — the notice below carries
    // what it answered — the result kept with the work is marked, and the failure
    // reaches the asker the way the reply would have, so the work goes on and its
    // answer names it.
    rt.forgetDelivery?.(exchangeId)
    rt.answerMissed?.(source.exchangeId)
    const said = `${name} could not send its reply to you (${failureLine(turnFailure(error))}); what it had answered:\n`
    void rt.deliver({
      fromId,
      toId,
      ...(target ? { sessionId: target } : {}),
      text: `${said}${long?.text ?? text}`,
      ...(long?.length === undefined ? {} : { files: long.files, length: said.length + long.length }),
      role: 'reply',
      replyTo: source.exchangeId,
      ...(work ? { work } : {}),
      ...(silent ? { silent: true } : {}),
      ...(failureRequestId === undefined ? {} : { failureRequestId }),
    }).catch((again) => {
      rt.warn('ds-bot: reply failure notice not delivered: %s', again)
      if (exchangeKey !== undefined) guards.exchanges.delete(exchangeKey)
      if (failureEntry !== undefined) removeItem(guards.failureRequests, failureEntry)
      if (turnEntry !== undefined) removeItem(guards.turnFailures, turnEntry)
    })
  })
  return true
}
