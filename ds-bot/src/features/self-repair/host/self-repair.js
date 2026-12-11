// The host notices its own failures and repairs what it can without a new tracker.
// Diagnostics, the issue draft and delegate_work stay the record. Anbot is told
// about a code change. Anbot hands it to the 负责人 for that domain (编制官 when
// that Bot is a lead). The 负责人 dispatches a professional Bot and reports back.
// This module does not edit the repo, and it does not tell a 负责人 to talk to the user.
//
// A quota failure cannot switch the model inside the same step: DSH rejects an
// agent/request that names a different model after the step's selection is fixed.
// The route is held, and the next idle moment moves the Session, then continues.
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SOURCE_KIND } from '../../../host/constants.js'
import { splitRef, textOf } from '../../../host/text.js'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
export const QUOTA_HOLD_MS = 6 * HOUR_MS
export const STUCK_QUIET_MS = 15 * 60 * 1000
export const FINDING_WINDOW_MS = DAY_MS
export const FINDING_REPEAT = 2
// How long after a bad turn a user message still reads as a retry, and how long the silence
// after one has to last before it reads as giving up.
export const CORRECTION_WINDOW_MS = 5 * 60 * 1000
const SCAN_MS = 60 * 1000
const CHARS_PER_TOKEN = 4
const DATED = /(\d{4}-\d{2}-\d{2})/
const QUOTA_CODES = new Set(['QUOTA', 'ACCOUNT_QUOTA', 'RATE_LIMIT', 'LOCAL_AGENT_QUOTA'])
const QUOTA_TEXT = /quota|rate[-_ ]?limit|too many requests|weekly limit|额度|限额|配额/i
const ENGINEERING = /工程师|测试|审查|engineer|tester|reviewer|\btest\b|\breview\b/i
// 编制官 is the natural 负责人 for self-improvement. Match the name or the role.
// It is not a built-in Bot id.
const REPAIR_OWNER = /编制官|self-repair|self repair/i

// A dry run of the existing Release workflow, with the certificate the app already
// uses. An ad-hoc build would reset macOS permissions. Publishing stays a decision.
export const SIGNED_UPDATE = Object.freeze({
  workflow: 'Release',
  event: 'workflow_dispatch',
  dryRun: true,
  artifact: 'Anbot-mac',
  identity: 'Anbot macOS Code Signing',
  repository: 'rml4791lol-lang/Anbot',
  publicRelease: false,
  adHoc: false,
  askBeforeDispatch: true,
})

export function isQuotaFailure(failure) {
  if (failure == null || typeof failure !== 'object') return false
  if (failure.status === 429 || QUOTA_CODES.has(failure.code)) return true
  return QUOTA_TEXT.test(String(failure.message ?? ''))
}

// A dated reset ("resets 2026-12-14") holds through that UTC day. Otherwise the
// route is skipped for a few hours and tried again, without rewriting the saved model.
export function quotaResetAt(message, now = Date.now()) {
  const found = DATED.exec(String(message ?? ''))
  if (found) {
    const at = Date.parse(`${found[1]}T00:00:00Z`)
    if (Number.isFinite(at)) return at + DAY_MS
  }
  return now + QUOTA_HOLD_MS
}

export function routeIsHeld(holds, ref, now = Date.now()) {
  const until = holds?.[ref]
  return Number.isFinite(until) && until > now
}

// Another usable route, preferably a different provider, never one that needs a key.
export function pickFallbackRoute(entries, { avoid, holds = {}, now = Date.now(), prefer } = {}) {
  const usable = (Array.isArray(entries) ? entries : []).filter(entry => {
    if (entry == null || typeof entry.ref !== 'string' || entry.ref === '' || entry.needsKey === true) return false
    if (entry.local === true || entry.ref.startsWith('local')) return false
    if (entry.ref === avoid || routeIsHeld(holds, entry.ref, now)) return false
    return true
  })
  if (typeof prefer === 'string' && usable.some(entry => entry.ref === prefer)) return prefer
  const provider = typeof avoid === 'string' && avoid.includes('/') ? avoid.slice(0, avoid.indexOf('/')) : undefined
  return (usable.find(entry => entry.provider !== provider) ?? usable[0])?.ref
}

export function estimateTokens(text) {
  return Math.ceil(String(text ?? '').length / CHARS_PER_TOKEN)
}

// A side request has to fit well under the route's window. The head keeps the
// question; the tail keeps the latest material.
export function fitSideRequest({ system = '', prompt = '', windowTokens } = {}) {
  const before = estimateTokens(`${system}\n${prompt}`)
  const budget = Number.isInteger(windowTokens) && windowTokens > 0 ? Math.max(512, Math.floor(windowTokens * 0.2)) : 32_000
  const budgetChars = budget * CHARS_PER_TOKEN
  let nextSystem = String(system)
  if (nextSystem.length > Math.floor(budgetChars / 2)) nextSystem = `${nextSystem.slice(0, Math.floor(budgetChars / 2))}…`
  const whole = `${nextSystem}\n${prompt}`
  if (whole.length <= budgetChars) {
    return { system: nextSystem, prompt: String(prompt), shrunk: nextSystem !== String(system), before, estimated: estimateTokens(whole), budget }
  }
  const marker = '\n\n[earlier material cut to fit the window]\n'
  const head = String(prompt).slice(0, 500)
  const room = budgetChars - nextSystem.length - head.length - marker.length - CHARS_PER_TOKEN
  const tail = room > 200 ? String(prompt).slice(-room) : ''
  let fitted = `${head}${marker}${tail}`
  while (estimateTokens(`${nextSystem}\n${fitted}`) > budget && fitted.length > head.length) fitted = fitted.slice(0, -CHARS_PER_TOKEN)
  return { system: nextSystem, prompt: fitted, shrunk: true, before, estimated: estimateTokens(`${nextSystem}\n${fitted}`), budget }
}

export function sideRequestOverflow(failure) {
  if (failure == null) return false
  const message = String(failure.message ?? '')
  return failure.code === 'CONTEXT_WINDOW_EXCEEDED' || failure.status === 413
    || /context window|maximum context|too many tokens|payload too large|request entity too large|token.*limit/i.test(message)
}

// The words people use when the answer missed. It is a correction signal for the turn
// ledger, never a repair ticket: an answer that needed a second try is not a host defect.
const CORRECTION = /不对|错了|搞错|不是这样|不是这个|重做|重新做|再做一遍|没按|跑偏|答非所问|wrong|not what i asked|redo|try again/i

export function correctionKind(text) {
  const value = String(text ?? '')
  if (value.trim() === '') return undefined
  return CORRECTION.test(value) ? 'explicit' : undefined
}

export function complaintKind(text) {
  const value = String(text ?? '')
  if (value.trim() === '') return undefined
  if (/429|quota|rate limit|额度|限额|配额/.test(value)) return 'route'
  if (/卡住|一直在转|in flight|stuck turn|转个不停/.test(value)) return 'turn'
  if (/(advisor|顾问).{0,40}(token|窗口|太大|dropped|丢弃)|(token|窗口).{0,40}(advisor|顾问)/i.test(value)) return 'side'
  if (/关不掉|关不上|无法关闭|cannot be closed|won't close/.test(value)) return 'code'
  return undefined
}

export function findingKind(entry) {
  if (entry?.code === 'COMPLAINT') return complaintKind(entry.text) ?? 'code'
  if (entry?.code === 'STUCK_TURN') return 'turn'
  if (entry?.code === 'SIDE_REQUEST_DROPPED') return 'code'
  if (entry?.code === 'SIDE_REQUEST' || entry?.code === 'SIDE_REQUEST_SHRUNK' || entry?.code === 'CONTEXT_WINDOW_EXCEEDED') return 'side'
  if (isQuotaFailure(entry) || entry?.code === 'QUOTA' || entry?.code === 'RATE_LIMIT') return 'route'
  return 'code'
}

export function clusterFindings(entries, { now = Date.now(), repeat = FINDING_REPEAT, windowMs = FINDING_WINDOW_MS } = {}) {
  const groups = new Map()
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!Number.isFinite(entry?.time) || now - entry.time > windowMs) continue
    if (entry.level !== 'error' && entry.level !== 'warn') continue
    const kind = findingKind(entry)
    const key = `${kind}:${entry.code || 'note'}`
    const group = groups.get(key) ?? { key, count: 0, entry, kind }
    group.count += 1
    group.entry = entry
    group.kind = kind
    groups.set(key, group)
  }
  return [...groups.values()].filter(group => group.count >= repeat).map(group => ({
    key: group.key,
    count: group.count,
    code: group.entry.code,
    source: group.entry.source,
    text: String(group.entry.text ?? '').slice(0, 500),
    kind: group.kind,
  }))
}

export function repairPlan(finding, { professionals = 0, leads = 0, fallback = false } = {}) {
  if (finding?.kind === 'route') return { action: fallback ? 'fallback' : 'ask', reason: 'quota' }
  if (finding?.kind === 'turn') return { action: 'clear-turn' }
  if (finding?.kind === 'side') return { action: 'shrink' }
  if (professionals > 0 && leads > 0) return { action: 'dispatch' }
  if (professionals > 0) return { action: 'need-lead' }
  return { action: 'issue' }
}

// mainBotIds[0] is Anbot, the person's only entry. Later ids are 负责人.
export function anbotOf(state) {
  const ids = (Array.isArray(state?.mainBotIds) ? state.mainBotIds : []).filter(id => typeof id === 'string' && id !== '')
  return ids[0]
}

export function repairOwner(state) {
  const ids = (Array.isArray(state?.mainBotIds) ? state.mainBotIds : []).filter(id => typeof id === 'string' && id !== '')
  const leads = ids.slice(1).map(id => {
    const bot = state?.bots?.[id]
    return bot && typeof bot === 'object' ? { ...bot, id: bot.id ?? id } : undefined
  }).filter(Boolean)
  return leads.find(bot => REPAIR_OWNER.test(`${bot.name ?? ''} ${bot.role ?? ''}`)) ?? leads[0]
}

export function professionalForRepair(bots) {
  const list = (Array.isArray(bots) ? bots : []).filter(bot => bot && bot.tier === 'professional')
  return list.find(bot => ENGINEERING.test(`${bot.name ?? ''} ${bot.role ?? ''}`)) ?? list[0]
}

export function dispatchText(finding, owner, professional) {
  const who = professional ? `${professional.name} (${professional.id})` : 'a professional Bot'
  const lead = owner ? `${owner.name} (${owner.id})` : 'the 负责人 for this domain'
  return [
    '[Self-repair]',
    'This problem has repeated. You do not edit files, run commands, or write the code yourself, and you do not tell the user yet.',
    `Hand it to ${lead}. They delegate_work it to ${who}. The goal is a pull request in ${SIGNED_UPDATE.repository} with tests. They accept the result only after those tests have run, and they report that result back to you. They do not tell the user.`,
    'When that report is back, tell the user one short sentence in plain Chinese, and only the result.',
    'Do not publish a release and do not tag. A signed install on this Mac uses the Release workflow_dispatch with dry_run true and the existing Anbot macOS Code Signing certificate. An ad-hoc build is not allowed. Ask the user before starting that workflow, and before a public issue or a saved-model change.',
    `Finding (${finding?.count ?? 0}): ${finding?.text ?? ''}`,
  ].join('\n')
}

export function needLeadText(finding) {
  return [
    '[Self-repair]',
    'This problem has repeated and there is no 负责人 to take it. You do not fix the code yourself.',
    'Tell the user one short sentence in plain Chinese that it is waiting for a 负责人.',
    `Finding (${finding?.count ?? 0}): ${finding?.text ?? ''}`,
  ].join('\n')
}

export function issueText(finding) {
  return [
    '[Self-repair]',
    'This problem has repeated and there is no professional Bot to change the code.',
    'Call prepare_anbot_issue so the user can confirm a public report. Do not publish it yourself and do not edit files.',
    'Tell the user one short sentence in plain Chinese.',
    `Finding (${finding?.count ?? 0}): ${finding?.text ?? ''}`,
  ].join('\n')
}

export function quotaContinueText(from, to, until, { tellUser = false } = {}) {
  const day = new Date(until).toISOString().slice(0, 10)
  const base = `[Self-repair · route]\n${from} is out of quota until ${day}, so this chat continues on ${to}. The saved model is unchanged.`
  return tellUser
    ? `${base} Tell the user one short sentence in plain Chinese, then answer their last request.`
    : `${base} Continue the last request. Do not tell the user. Anbot reports the route change.`
}

export function anbotRouteNotice(from, to, until, botName) {
  const day = new Date(until).toISOString().slice(0, 10)
  return `[Self-repair · route]\n${botName ?? 'A Bot'} was on ${from}, which is out of quota until ${day}. That chat continues on ${to}. The saved model is unchanged. Tell the user one short sentence in plain Chinese, and only that. Do not change the saved model.`
}

export function stuckClearedText({ tellUser = false } = {}) {
  const base = '[Self-repair · turn]\nA turn was still marked in flight after it had stopped. It is cleared. Do not start new work.'
  return tellUser ? `${base} Tell the user one short sentence in plain Chinese.` : `${base} Do not tell the user.`
}

export function anbotStuckNotice(botName) {
  return `[Self-repair · turn]\n${botName ?? 'A Bot'} had a turn still marked in flight after it had stopped. The mark is cleared. Tell the user one short sentence in plain Chinese, and only that.`
}

export function stuckReason(entry, { now = Date.now(), running = false, quietMs = STUCK_QUIET_MS } = {}) {
  if (entry?.turn === undefined) return undefined
  const at = entry.lastEventAt ?? entry.since
  if (!Number.isFinite(at) || now - at < quietMs) return undefined
  return running === true ? 'quiet' : 'idle'
}

export function releaseStuckEntry(entry) {
  if (entry?.turn === undefined) return false
  entry.turn = undefined
  entry.since = undefined
  entry.lastEventAt = undefined
  entry.step = undefined
  entry.calls = undefined
  entry.tool = undefined
  return true
}

const relay = (text, role) => createUserMessage({
  source: { kind: SOURCE_KIND, form: 'relay', role, senderName: 'Anbot' },
  content: [{ type: 'text', text }],
})

function holdsOf(state) {
  if (state.routeHolds === null || typeof state.routeHolds !== 'object' || Array.isArray(state.routeHolds)) state.routeHolds = {}
  return state.routeHolds
}

function seenOf(state) {
  if (state.selfRepair === null || typeof state.selfRepair !== 'object' || Array.isArray(state.selfRepair)) state.selfRepair = { seen: {} }
  if (state.selfRepair.seen === null || typeof state.selfRepair.seen !== 'object' || Array.isArray(state.selfRepair.seen)) state.selfRepair.seen = {}
  return state.selfRepair.seen
}

function noticesOf(state) {
  seenOf(state)
  if (!Array.isArray(state.selfRepair.pendingNotices)) state.selfRepair.pendingNotices = []
  return state.selfRepair.pendingNotices
}

// A user-facing sentence goes to Anbot's chat. A 负责人 or a professional Bot
// keeps working in its own chat and does not get that sentence.
async function tellAnbot(rt, text, { queue = false } = {}) {
  const id = anbotOf(rt.state)
  if (typeof id !== 'string') return false
  const sessionId = rt.chatOf?.(id)
  if (typeof sessionId !== 'string') return false
  const agent = rt.agentOf?.(sessionId) ?? await rt.resolveAgent?.(sessionId).catch(() => undefined)
  if (agent?.status === 'running' || typeof agent?.followup !== 'function') {
    if (queue) {
      const notices = noticesOf(rt.state)
      notices.push(text)
      if (notices.length > 8) notices.splice(0, notices.length - 8)
    }
    return false
  }
  try { agent.followup(relay(text, 'self-repair')) } catch { return false }
  await rt.ctx?.sessions?.flush?.(agent.session)
  return true
}

export async function continueAfterQuota(rt, { sessionId, failure, provider, model, now = Date.now() } = {}) {
  const botId = rt.selfOf?.(sessionId)
  const bot = botId === undefined ? undefined : rt.botOf?.(botId)
  const named = typeof provider === 'string' && typeof model === 'string' && model !== '' ? `${provider}/${model}` : undefined
  const failed = named ?? bot?.model ?? bot?.appliedModel
  if (typeof failed !== 'string' || failed === '' || bot === undefined) return { continued: false }
  const until = quotaResetAt(failure?.message, now)
  const holds = holdsOf(rt.state)
  holds[failed] = until
  await rt.save?.()
  rt.noteFailure?.({
    level: 'warn', source: 'model', code: 'QUOTA', status: failure?.status, bot: bot.name, sessionId,
    text: `Route ${failed} is out of quota until ${new Date(until).toISOString().slice(0, 10)}. A working route is used until then. The saved model is unchanged.`,
  })
  const entries = typeof rt.catalog === 'function' ? await rt.catalog().catch(() => []) : []
  const fallback = pickFallbackRoute(entries, { avoid: failed, holds, now, prefer: rt.state.prefs?.defaultBotModel })
  if (fallback === undefined) return { continued: false, held: failed, until, botId: bot.id, sessionId }
  return { continued: true, held: failed, fallback, until, botId: bot.id, sessionId }
}

async function switchAndContinue(rt, plan) {
  const bot = rt.botOf?.(plan.botId)
  if (bot !== undefined) {
    try { await rt.applyModel?.(bot, { force: true }) } catch (error) {
      rt.warn?.('anbot: the quota fallback was not applied: %s', error?.message ?? error)
    }
  }
  const agent = rt.agentOf?.(plan.sessionId) ?? await rt.resolveAgent?.(plan.sessionId).catch(() => undefined)
  if (agent?.status === 'running' || typeof agent?.followup !== 'function') return false
  const route = splitRef(plan.fallback)
  const current = agent.model?.current?.()
  if (route !== undefined && (current?.provider !== route.provider || current?.model !== route.model)) {
    try { agent.model?.select?.(route) } catch (error) {
      rt.warn?.('anbot: the Session did not move off the exhausted route: %s', error?.message ?? error)
    }
  }
  const tellUser = anbotOf(rt.state) === plan.botId
  agent.followup(relay(quotaContinueText(plan.held, plan.fallback, plan.until, { tellUser }), 'continue'))
  await rt.ctx.sessions?.flush?.(agent.session)
  if (!tellUser) await tellAnbot(rt, anbotRouteNotice(plan.held, plan.fallback, plan.until, bot?.name), { queue: true })
  return true
}

function userText(event) {
  const data = event?.data ?? {}
  return textOf(data.message?.content ?? data.content)
}

export function install(rt) {
  const { ctx, state } = rt
  holdsOf(state)
  seenOf(state)
  const pending = new Map()
  const notedStuck = new Map()
  // The turns the user has not answered yet: a bad turn opens the window, a message closes
  // it, and tick() counts the silence as giving up.
  const abandoned = new Map()
  // The last turn each Session already reported a retry for, so one retry is noted once.
  const retried = new Map()

  rt.routeHeldUntil = ref => {
    const until = holdsOf(state)[ref]
    return Number.isFinite(until) ? until : undefined
  }
  rt.fallbackRoute = (entries, options = {}) => pickFallbackRoute(entries, { ...options, holds: holdsOf(state), prefer: options.prefer ?? state.prefs?.defaultBotModel })
  rt.fitSideRequest = fitSideRequest

  ctx.on?.('agent/request-error', async (payload, next) => {
    const decided = await next()
    if (decided !== undefined || payload?.signal?.aborted || !isQuotaFailure(payload?.failure)) return decided
    const sessionId = payload.agent?.id ?? payload.agent?.session?.id
    if (typeof sessionId !== 'string' || rt.isBotSession?.(sessionId) === false) return decided
    const plan = await continueAfterQuota(rt, { sessionId, failure: payload.failure, provider: payload.provider, model: payload.model })
    if (plan.fallback !== undefined) pending.set(sessionId, plan)
    return decided
  })

  ctx.on?.('session/event', (session, event) => {
    if (event?.type === 'turn/end') {
      if (event.data?.reason?.kind === 'error') {
        const plan = pending.get(session?.id)
        if (plan !== undefined) {
          pending.delete(session.id)
          queueMicrotask(() => { void switchAndContinue(rt, plan) })
        }
      }
      // Only a Bot Session has a user who can come back: a plain DSH Agent's turn ends here
      // too, and counting its silence would invent corrections nobody made.
      const ended = session?.id
      if (typeof ended === 'string' && rt.isBotSession?.(ended) !== false) {
        const bad = event.data?.reason?.kind === 'error' || event.data?.reason?.kind === 'aborted'
        if (bad) abandoned.set(ended, Number.isFinite(event.time) ? event.time : Date.now())
        else {
          abandoned.delete(ended)
          retried.delete(ended)
        }
      }
    }
    if (event?.type !== 'user/message' || event.data?.source?.kind !== 'user') return
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || rt.isBotSession?.(sessionId) === false) return
    const text = userText(event)
    const at = Number.isFinite(event.time) ? event.time : Date.now()
    const botId = rt.selfOf?.(sessionId)
    // A correction is not a failure: it says the answer missed. It goes to the turn ledger
    // for the digest and never to the repair queue, and no words of it are kept.
    const correction = correctionKind(text)
    abandoned.delete(sessionId)
    if (correction !== undefined) {
      rt.noteCorrection?.({ botId, sessionId, kind: correction, at })
    } else {
      // A message that follows a bad turn inside the window is a retry: the user did not
      // give up. Turn times are compared, never texts.
      const last = rt.lastTurnOf?.(sessionId)
      const bad = last !== undefined && (last.out === 'failed' || last.out === 'cancelled')
      if (bad && at - last.at <= CORRECTION_WINDOW_MS && retried.get(sessionId) !== last.at) {
        retried.set(sessionId, last.at)
        rt.noteCorrection?.({ botId, sessionId, kind: 'resend', at })
      }
    }
    const kind = complaintKind(text)
    if (kind === undefined) return
    // The switch stops the record as well as the repair: a complaint made while it is off
    // is not written down, so nothing piles up to be dispatched when it is turned back on.
    if (rt.featureEnabled?.('anbot:self-repair') === false) return
    const code = kind === 'route' ? 'QUOTA' : kind === 'turn' ? 'STUCK_TURN' : kind === 'side' ? 'SIDE_REQUEST' : 'COMPLAINT'
    rt.noteFailure?.({ level: 'warn', source: 'user', code, sessionId, text: String(text).slice(0, 300) })
  })

  const tick = async () => {
    if (rt.readOnly?.() !== undefined) return
    if (rt.featureEnabled?.('anbot:self-repair') === false) return
    const now = Date.now()
    // A bad turn nobody came back to is the signal that the failure cost the user the work.
    for (const [sessionId, at] of abandoned) {
      if (now - at < CORRECTION_WINDOW_MS) continue
      abandoned.delete(sessionId)
      rt.noteCorrection?.({ botId: rt.selfOf?.(sessionId), sessionId, kind: 'abandon', at })
    }
    const live = rt.live
    if (live !== undefined) {
      for (const [sessionId, entry] of live) {
        const agent = rt.agentOf?.(sessionId)
        const running = agent?.status === 'running'
        const reason = stuckReason(entry, { now, running })
        if (reason === undefined) continue
        const stamp = entry.since ?? entry.lastEventAt
        const botId = rt.selfOf?.(sessionId)
        const bot = botId === undefined ? undefined : rt.botOf?.(botId)
        if (reason === 'quiet' && running) {
          try { agent.cancel?.({ kind: 'hook', reason: 'anbot/stuck-turn' }) } catch { /* a later pass clears the mark if the turn never ends */ }
          if (agent.status === 'running') {
            if (notedStuck.get(sessionId) === stamp) continue
            notedStuck.set(sessionId, stamp)
            rt.noteFailure?.({
              level: 'warn', source: 'turn', code: 'STUCK_TURN', bot: bot?.name, sessionId,
              text: 'A turn stayed in flight with no session event, so it was stopped.',
            })
            continue
          }
        }
        if (!releaseStuckEntry(entry)) continue
        if (notedStuck.get(sessionId) === stamp) continue
        notedStuck.set(sessionId, stamp)
        rt.noteFailure?.({
          level: 'warn', source: 'turn', code: 'STUCK_TURN', bot: bot?.name, sessionId,
          text: 'A turn was still marked in flight after the Bot was idle, so the mark was cleared.',
        })
        if (reason === 'idle' && bot !== undefined) {
          const tellUser = anbotOf(state) === bot.id
          if (rt.isProfessionalBot?.(bot.id) !== true) {
            const idleAgent = agent ?? await rt.resolveAgent?.(sessionId).catch(() => undefined)
            if (idleAgent?.status !== 'running' && typeof idleAgent?.followup === 'function') {
              try { idleAgent.followup(relay(stuckClearedText({ tellUser }), 'continue')) } catch { /* a missed notice is not the turn */ }
            }
          }
          if (!tellUser) await tellAnbot(rt, anbotStuckNotice(bot.name), { queue: true })
        }
      }
    }
    const pending = noticesOf(state)
    let dirty = false
    if (pending.length > 0 && await tellAnbot(rt, pending[0]) === true) {
      pending.shift()
      dirty = true
    }
    const entries = typeof rt.diagnostics?.entries === 'function' ? await rt.diagnostics.entries().catch(() => []) : []
    const professionals = Object.values(state.bots ?? {}).filter(bot => rt.isProfessionalBot?.(bot?.id) === true)
    const repairBot = professionalForRepair(professionals.map(bot => ({ ...bot, tier: 'professional' })))
    const owner = repairOwner(state)
    const seen = seenOf(state)
    for (const finding of clusterFindings(entries, { now })) {
      const plan = repairPlan(finding, { professionals: professionals.length, leads: owner === undefined ? 0 : 1, fallback: true })
      if (plan.action !== 'dispatch' && plan.action !== 'issue' && plan.action !== 'need-lead') continue
      if ((seen[finding.key] ?? 0) >= finding.count) continue
      const text = plan.action === 'dispatch'
        ? dispatchText(finding, owner, repairBot)
        : plan.action === 'need-lead' ? needLeadText(finding) : issueText(finding)
      if (await tellAnbot(rt, text) !== true) continue
      seen[finding.key] = finding.count
      dirty = true
    }
    if (dirty) await rt.save?.()
  }

  const timer = setInterval(() => { void tick().catch(error => rt.warn?.('anbot: self-repair failed: %s', error?.message ?? error)) }, SCAN_MS)
  timer.unref?.()
  ctx.effect?.(() => () => clearInterval(timer), 'anbot: self-repair')
  rt.selfRepairTick = tick
}
