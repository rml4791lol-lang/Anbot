// The dex page's read model: it shapes what the host's four dex endpoints return
// (dex-list, dex-detail, dex-evidence, dex-remark) into what the page draws.
// It never derives a grade: the host computes grades and evidence from the records
// (docs/plans/2026-12-03-evolution-and-grades.md §3 and §6).

export const DEX_GRADES = ['F', 'E', 'D', 'C', 'B', 'A']
export const DEX_DIMS = ['completion', 'fit']

const GRADES = new Set(DEX_GRADES)
const TIERS = new Set(['anbot', 'main', 'pro'])
const ORIGINS = new Set(['builtin', 'native', 'market', 'custom'])
const TAG_KINDS = new Set(['fixed', 'earned', 'remark'])
const NEED_KINDS = new Set(['samples', 'bound', 'closed'])

const count = value => (Number.isFinite(value) ? Math.max(0, value) : 0)
const bound = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
const list = value => (Array.isArray(value) ? value : [])
const text = value => (typeof value === 'string' ? value : '')

const gradeOf = raw => {
  const grade = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    letter: GRADES.has(grade.letter) ? grade.letter : 'F',
    start: GRADES.has(grade.start) ? grade.start : 'F',
    cappedBy: grade.cappedBy === 'completion' || grade.cappedBy === 'fit' ? grade.cappedBy : null,
  }
}

const dimOf = (raw, key) => ({
  key,
  lower: bound(raw?.lower),
  upper: bound(raw?.upper),
  samples: count(raw?.samples),
  passed: count(raw?.passed),
})

const tagOf = raw => (raw !== null && typeof raw === 'object' && TAG_KINDS.has(raw.kind) && typeof raw.text === 'string'
  ? { kind: raw.kind, text: raw.text }
  : undefined)

const formOf = raw => (raw !== null && typeof raw === 'object' && typeof raw.id === 'string'
  ? { id: raw.id, kind: ['base', 'enhanced', 'variant', 'shiny'].includes(raw.kind) ? raw.kind : 'base', name: text(raw.name) }
  : undefined)

const needOf = raw => {
  if (raw === null || typeof raw !== 'object' || !NEED_KINDS.has(raw.kind)) return undefined
  if (raw.kind === 'closed') return { kind: 'closed' }
  if (raw.kind === 'samples') return { kind: 'samples', dim: raw.dim === 'completion' || raw.dim === 'fit' ? raw.dim : 'completion', left: count(raw.left) }
  return { kind: 'bound', dim: raw.dim === 'completion' || raw.dim === 'fit' ? raw.dim : 'completion', lower: bound(raw.lower), line: bound(raw.line) }
}

// One card: every field the card and the roster read, with the contract's defaults for
// a host that cannot fill a field yet (empty tags, no offers, an F without samples).
export function entryOf(raw) {
  const entry = raw !== null && typeof raw === 'object' ? raw : {}
  const avatar = entry.avatar !== null && typeof entry.avatar === 'object' ? entry.avatar : {}
  const dims = list(entry.dims)
  return {
    no: count(entry.no),
    id: text(entry.id),
    name: text(entry.name),
    title: text(entry.title),
    tier: TIERS.has(entry.tier) ? entry.tier : 'pro',
    origin: ORIGINS.has(entry.origin) ? entry.origin : null,
    role: text(entry.role),
    status: entry.status === 'working' ? 'working' : 'idle',
    tags: list(entry.tags).map(tagOf).filter(Boolean),
    avatar: {
      ...(text(avatar.shape) !== '' ? { shape: text(avatar.shape) } : {}),
      ...(text(avatar.image) !== '' ? { image: text(avatar.image) } : {}),
      ...(text(avatar.persona) !== '' ? { persona: text(avatar.persona) } : {}),
    },
    grade: gradeOf(entry.grade),
    // A dimension the host did not answer still draws an empty row, never a made-up value.
    dims: DEX_DIMS.map(key => dimOf(dims.find(dim => dim?.key === key), key)),
    evidence: count(entry.evidence),
    windowDays: count(entry.windowDays) > 0 ? count(entry.windowDays) : 180,
    form: formOf(entry.form) ?? null,
    shiny: entry.shiny === true,
    offers: list(entry.offers).filter(offer => offer !== null && typeof offer === 'object'),
    quote: text(entry.quote),
  }
}

export function detailOf(raw) {
  const entry = raw !== null && typeof raw === 'object' ? raw : {}
  const next = entry.next !== null && typeof entry.next === 'object' ? entry.next : {}
  return {
    ...entryOf(entry),
    remark: text(entry.remark),
    lineage: list(entry.lineage).map(formOf).filter(Boolean),
    loadout: list(entry.loadout).filter(item => typeof item === 'string'),
    quotes: list(entry.quotes).filter(quote => quote !== null && typeof quote === 'object'),
    entry: list(entry.entry).filter(line => typeof line === 'string'),
    next: {
      letter: text(next.letter),
      need: list(next.need).map(needOf).filter(Boolean),
    },
  }
}

export const entriesOf = value => list(value).map(entryOf).filter(entry => entry.id !== '')

const SOURCES = new Set(['handoff', 'goal', 'run', 'blind', 'eval'])
const OUTCOMES = new Set(['done', 'failed', 'dropped', 'unjudged'])
const FIT_ITEMS = new Set(['firstPass', 'noCorrection', 'inScope', 'inBudget'])

const flag = value => (typeof value === 'boolean' ? value : null)

// One evidence record as the page draws it. Records the host adds later (model and
// other host-only fields) are ignored here; the page reads only the contract.
export function evidenceOf(raw) {
  const row = raw !== null && typeof raw === 'object' ? raw : {}
  const fit = row.fit !== null && typeof row.fit === 'object' ? row.fit : {}
  const predict = row.predict !== null && typeof row.predict === 'object' ? row.predict : undefined
  const ref = row.ref !== null && typeof row.ref === 'object' ? row.ref : {}
  return {
    id: text(row.id),
    at: text(row.at),
    source: SOURCES.has(row.source) ? row.source : null,
    ref: { type: text(ref.type), id: text(ref.id) },
    outcome: OUTCOMES.has(row.outcome) ? row.outcome : null,
    completion: flag(row.completion),
    fit: {
      rework: count(fit.rework),
      corrections: count(fit.corrections),
      violations: count(fit.violations),
      overBudget: flag(fit.overBudget),
      overTime: flag(fit.overTime),
      ok: flag(fit.ok),
    },
    fitItems: list(row.fitItems).filter(item => item !== null && typeof item === 'object' && FIT_ITEMS.has(item.key))
      .map(item => ({ key: item.key, ok: item.ok === true, ...(text(item.ref) !== '' ? { ref: text(item.ref) } : {}) })),
    blind: row.blind === true,
    difficulty: row.difficulty === 1 || row.difficulty === 2 || row.difficulty === 3 ? row.difficulty : null,
    predict: predict === undefined ? undefined : {
      info: bound(predict.info),
      success: bound(predict.success),
      by: text(predict.by),
      at: text(predict.at),
    },
  }
}

export const evidenceRowsOf = value => list(value).map(evidenceOf).filter(row => row.id !== '')

// The filters the view applies itself. A search text goes to dex-list, where the host
// reads names and remarks; grade, shiny and offers are cheap to narrow here as well.
export function filterRows(rows, { grade = 'all', shiny = false, evolvable = false } = {}) {
  return rows.filter(row => (grade === 'all' || row.grade.letter === grade)
    && (!shiny || row.shiny)
    && (!evolvable || row.offers.length > 0))
}

export function gradeCounts(rows) {
  return DEX_GRADES.map(letter => rows.filter(row => row.grade.letter === letter).length)
}

// The roster view: grade first, then evidence, each ascending or descending.
export function sortRoster(rows, sort = {}) {
  const rank = grade => DEX_GRADES.indexOf(grade)
  return [...rows].sort((a, b) => (rank(a.grade.letter) - rank(b.grade.letter)) * (sort.grade === 'desc' ? -1 : 1)
    || (a.evidence - b.evidence) * (sort.evidence === 'desc' ? -1 : 1))
}
