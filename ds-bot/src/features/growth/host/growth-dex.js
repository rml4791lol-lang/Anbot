// The dex: a read model over the roster and the growth evidence. Nothing here is
// stored; every call derives the cards, the grade and the drill-down from state.json
// and ledger/evidence-*.jsonl. The shapes are docs/design/data-contract.md's DexEntry,
// BotDetail and Evidence; fields the host has no source for stay empty or null, and
// the ones a record already answers are derived in dex-detail.js.
import { evaluateGrade, isGrade, WINDOW_DAYS, WINDOW_MS } from './growth-grade.js'
import { entryOf as entryTextOf, formOf, lineageOf, originOf, quoteOf, tagsOf } from './dex-detail.js'
import { agentAvatar } from '../../local-agents/shared.js'

const DEFAULT_PAGE = 20
const PAGE_MAX = 100
const REMARK_MAX = 200
const WORKING = new Set(['thinking', 'searching', 'working', 'sending', 'orbit', 'alert'])

const notFound = () => Object.assign(new Error('Unknown Bot'), { code: 'bot/not-found' })

const modelOf = bot => bot?.model ?? bot?.appliedModel ?? ''
const pageIndex = (value) => (Number.isInteger(value) && value >= 0 ? value : 0)
const pageSize = (value) => (Number.isInteger(value) && value >= 1 ? Math.min(value, PAGE_MAX) : DEFAULT_PAGE)

export function install(rt) {
  const botOf = id => rt.state?.bots?.[id]

  const tierOf = (botId) => {
    const mains = Array.isArray(rt.state?.mainBotIds) ? rt.state.mainBotIds : []
    if (mains[0] === botId) return 'anbot'
    if (mains.includes(botId)) return 'main'
    return 'pro'
  }

  const startOf = (bot) => {
    const declared = rt.engineStartGrade?.(modelOf(bot))
    return isGrade(declared) ? declared : 'F'
  }

  const statusOf = (botId, activity, work) => (work[botId] !== undefined || WORKING.has(activity[botId]) ? 'working' : 'idle')

  // The avatar a dex entry shows. A native engine's badge and the mark it stands in
  // for are the default look, not a choice, so the client gets the persona alone and
  // draws it instead.
  const avatarOf = (bot) => {
    const avatar = {}
    const engine = rt.localAgentBadge?.(modelOf(bot))
    const badged = engine !== undefined && typeof bot?.avatar?.image === 'string'
      && bot.avatar.image === agentAvatar(engine)?.image
    if (!badged && typeof bot?.avatar?.shape === 'string') avatar.shape = bot.avatar.shape
    if (!badged && typeof bot?.avatar?.image === 'string') avatar.image = bot.avatar.image
    const persona = rt.enginePersona?.(modelOf(bot))
    if (typeof persona === 'string' && persona !== '') avatar.persona = persona
    return avatar
  }

  // The evidence this configuration is judged on: the current model, from the moment this
  // Bot first ran on it, up to now. The grade and the earned tags read the same rows.
  //
  // A model change re-evaluates the configuration the Bot runs now; it is not a wipe. A model
  // the Bot already earned evidence on keeps that evidence when it is chosen again, and a
  // model no unit has run on yet starts at zero — which is the whole of "re-judged after a
  // model change" for a configuration with no history. `bot.modelSince` holds the first use of
  // each model. A team saved before that field existed counts the whole history of the model
  // it runs on, so a Bot emptied by an earlier switch comes back whole.
  const sinceOf = (bot) => {
    const since = bot?.modelSince?.[modelOf(bot)]
    return Number.isFinite(since) ? since : 0
  }

  const countedOf = (bot, rows, now) => {
    const current = modelOf(bot)
    const since = sinceOf(bot)
    return rows.filter(row => row.model === current && row.atMs >= since && row.atMs <= now)
  }

  const gradeOf = (bot, rows, now) => {
    // Replay the whole history up to now (the model reset is a lower bound), not just
    // the window: the expiry inside replayGrade is what takes a grade down when old
    // evidence leaves; feeding only window rows would restart the replay from F.
    const points = countedOf(bot, rows, now)
      .filter(row => row.completion !== null || (row.fit?.ok ?? null) !== null)
      .map(row => ({ at: row.atMs, completion: row.completion, fit: row.fit?.ok ?? null }))
    return evaluateGrade({ start: startOf(bot), points, now })
  }

  const windowOf = now => ({ since: now - WINDOW_MS, until: now })
  // One ledger pass per view, grouped by Bot: the old per-Bot rowsForBot listed and
  // stat'ed every evidence file once for each Bot.
  const rowsThrough = now => (rt.growthEvidence?.listAll({ since: 0, until: now }) ?? [])
  const byBot = rows => {
    const map = new Map()
    for (const row of rows) {
      const list = map.get(row.botId)
      if (list === undefined) map.set(row.botId, [row])
      else list.push(row)
    }
    return map
  }
  const rowsOf = (bot, now) => (rt.growthEvidence?.rowsForBot(bot.id, windowOf(now)) ?? [])
  const rowsAllOf = (bot, now) => (rt.growthEvidence?.rowsForBot(bot.id, { since: 0, until: now }) ?? [])

  // The newest line of the Bot's own chat, when the host has read one. Only an
  // assistant line is the Bot's own answer; a user line gives no quote.
  const saidOf = bot => quoteOf(rt.chatTail?.(rt.chatOf(bot.id)))

  const entryOf = (bot, now, activity, work, evidence) => {
    const rows = evidence?.rows ?? rowsOf(bot, now)
    const grade = evidence?.grade ?? gradeOf(bot, rows, now)
    // The card counts the window; the grade replay above reads all history.
    const inWindow = rows.filter(row => row.atMs >= now - WINDOW_MS)
    const tier = tierOf(bot.id)
    const said = saidOf(bot)
    return {
      no: Number.isInteger(bot.dexNo) && bot.dexNo > 0 ? bot.dexNo : 0,
      id: bot.id,
      name: bot.name,
      title: '',
      tier,
      origin: originOf(rt.localAgentBadge?.(modelOf(bot)) !== undefined),
      role: bot.role ?? '',
      status: statusOf(bot.id, activity, work),
      tags: tagsOf(bot, tier, countedOf(bot, inWindow, now)),
      avatar: avatarOf(bot),
      figure: null,
      grade: { letter: grade.letter, start: grade.start, cappedBy: grade.cappedBy },
      dims: grade.dims,
      evidence: inWindow.length,
      windowDays: WINDOW_DAYS,
      form: formOf(bot),
      shiny: false,
      offers: [],
      quote: said?.text ?? null,
    }
  }

  const detailOf = (bot, now, activity, work) => {
    const rows = rowsAllOf(bot, now)
    const grade = gradeOf(bot, rows, now)
    const entry = entryOf(bot, now, activity, work, { rows, grade })
    const said = saidOf(bot)
    const loadout = [...new Set([
      ...(Array.isArray(bot.skillShortlist) ? bot.skillShortlist.map(skill => skill?.name).filter(name => typeof name === 'string' && name !== '') : []),
      ...(Array.isArray(bot.packs) ? bot.packs.filter(name => typeof name === 'string') : []),
      ...(Array.isArray(bot.capabilities) ? bot.capabilities.filter(name => typeof name === 'string') : []),
    ])]
    return {
      ...entry,
      remark: typeof bot.remark === 'string' ? bot.remark : '',
      lineage: lineageOf(bot),
      loadout,
      // The newest answer is a completed turn; the design's occasions have no
      // "said in chat", so it is listed as that completion rather than guessed.
      quotes: said === null ? [] : [{ id: said.id, event: 'complete', text: said.text, by: 'bot', state: 'approved' }],
      entry: entryTextOf(bot, { evidence: entry.evidence }),
      next: grade.next,
    }
  }

  const liveViews = () => ({
    activity: rt.activityView?.() ?? {},
    work: rt.workView?.() ?? {},
  })

  const list = (body = {}) => {
    const now = Date.now()
    const { activity, work } = liveViews()
    const wanted = typeof body.grade === 'string' && isGrade(body.grade.toUpperCase()) ? body.grade.toUpperCase() : undefined
    const evolvable = body.evolvable === true
    const search = typeof body.search === 'string' ? body.search.trim().toLowerCase() : ''
    const grouped = byBot(rowsThrough(now))
    const entries = []
    for (const bot of Object.values(rt.state?.bots ?? {})) {
      if (bot === null || typeof bot !== 'object' || typeof bot.id !== 'string') continue
      const entry = entryOf(bot, now, activity, work, { rows: grouped.get(bot.id) ?? [] })
      if (wanted !== undefined && entry.grade.letter !== wanted) continue
      if (evolvable && entry.offers.length === 0) continue
      if (search !== '') {
        // Name, title, every tag (the fixed category, the earned ones and the remark) and the remark.
        const haystack = `${entry.name} ${entry.title} ${entry.tags.map(tag => tag.text).join(' ')}`.toLowerCase()
        if (!haystack.includes(search)) continue
      }
      entries.push(entry)
    }
    return entries.sort((a, b) => a.no - b.no)
  }

  const detail = (id) => {
    const bot = botOf(String(id ?? ''))
    if (bot === undefined) throw notFound()
    const now = Date.now()
    const { activity, work } = liveViews()
    return detailOf(bot, now, activity, work)
  }

  // Newest first; the page is 0-based. The page size is fixed unless the caller
  // names one, and a page past the end is an empty list.
  const evidencePage = (id, page, size) => {
    const bot = botOf(String(id ?? ''))
    if (bot === undefined) throw notFound()
    const rows = rowsOf(bot, Date.now()).slice().sort((a, b) => b.atMs - a.atMs)
    const from = pageIndex(page) * pageSize(size)
    return rows.slice(from, from + pageSize(size)).map(({ atMs: _atMs, model: _model, ...row }) => row)
  }

  const setRemark = async (id, text) => {
    const bot = botOf(String(id ?? ''))
    if (bot === undefined) throw notFound()
    const value = String(text ?? '').trim()
    if (value.length > REMARK_MAX) throw Object.assign(new Error(`A remark is at most ${REMARK_MAX} characters`), { code: 'bot/invalid' })
    const before = bot.remark
    if (value === '') delete bot.remark
    else bot.remark = value
    try {
      await rt.save()
    } catch (error) {
      if (before === undefined) delete bot.remark
      else bot.remark = before
      throw error
    }
    return null
  }

  // The current grade letters for the state payload, the column's rings and the live
  // poll: one ledger pass grouped by Bot, the same read model the page uses, computed
  // here and never stored. A Bot whose dimensions have no applicable samples has no
  // grade to show. The answer is cached by the evidence files' signature and the next
  // expiry in the window; a roster change that touches a model or its start is part of
  // the key too. While both stand, an unchanged poll reads no evidence at all.
  let gradeCache = null
  const gradesFor = (at = Date.now()) => {
    const signature = rt.growthEvidence?.signature?.() ?? ''
    const rosterKey = Object.values(rt.state?.bots ?? {})
      .filter(bot => bot !== null && typeof bot === 'object' && typeof bot.id === 'string')
      .map(bot => `${bot.id}:${modelOf(bot)}:${startOf(bot)}:${sinceOf(bot)}`)
      .join('|')
    if (gradeCache !== null && gradeCache.signature === signature && gradeCache.rosterKey === rosterKey
      && (gradeCache.expiresAt === null || at < gradeCache.expiresAt)) return gradeCache.grades
    const grouped = byBot(rowsThrough(at))
    let expiresAt = null
    for (const rows of grouped.values()) {
      for (const row of rows) {
        const expiry = row.atMs + WINDOW_MS
        if (expiry > at && (expiresAt === null || expiry < expiresAt)) expiresAt = expiry
      }
    }
    const grades = {}
    for (const bot of Object.values(rt.state?.bots ?? {})) {
      if (bot === null || typeof bot !== 'object' || typeof bot.id !== 'string') continue
      const grade = gradeOf(bot, grouped.get(bot.id) ?? [], at)
      if (grade.dims.some(dim => dim.samples > 0)) grades[bot.id] = grade.letter
    }
    gradeCache = { signature, rosterKey, expiresAt, grades }
    return grades
  }

  rt.growthDex = Object.freeze({ list, detail, evidencePage, setRemark, gradesFor })
}
