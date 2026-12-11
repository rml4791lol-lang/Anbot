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
const NEED_KINDS = new Set(['samples', 'bound', 'days', 'closed'])
const FORM_KINDS = new Set(['base', 'enhanced', 'variant', 'shiny'])
const OFFER_KINDS = new Set(['enhanced', 'variant'])
const EVENTS = new Set(['greet', 'complete', 'fail', 'evolve', 'grade'])
const AUTHORS = new Set(['owner', 'library', 'bot'])
const STATES = new Set(['approved', 'pending'])

const count = value => (Number.isFinite(value) ? Math.max(0, value) : 0)
const bound = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
const list = value => (Array.isArray(value) ? value : [])
const text = value => (typeof value === 'string' ? value : '')
const strings = value => list(value).filter(item => typeof item === 'string')
// The keys of a contract shape that are optional strings; one that is absent stays absent.
const optional = (raw, keys) => Object.fromEntries(keys.filter(key => typeof raw[key] === 'string').map(key => [key, raw[key]]))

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

// An earned tag's text is an English template the page fills with `count`; a tag whose
// count is missing cannot be worded, so it is dropped rather than shown raw.
const tagOf = (raw) => {
  if (raw === null || typeof raw !== 'object' || !TAG_KINDS.has(raw.kind) || typeof raw.text !== 'string') return undefined
  if (raw.kind !== 'earned') return { kind: raw.kind, text: raw.text }
  if (!Number.isInteger(raw.count) || raw.count < 0) return undefined
  return { kind: 'earned', text: raw.text, count: raw.count }
}

const formOf = raw => (raw !== null && typeof raw === 'object' && typeof raw.id === 'string'
  ? { id: raw.id, kind: FORM_KINDS.has(raw.kind) ? raw.kind : 'base', name: text(raw.name) }
  : undefined)

// One record of the form line: the current form's shape plus how it came to be.
const formRecordOf = (raw) => {
  const form = formOf(raw)
  if (form === undefined) return undefined
  const cause = strings(raw.cause)
  return { ...form, ...optional(raw, ['parent', 'at']), ...(cause.length > 0 ? { cause } : {}) }
}

const quoteOf = raw => (raw !== null && typeof raw === 'object' && typeof raw.id === 'string'
  && EVENTS.has(raw.event) && typeof raw.text === 'string' && AUTHORS.has(raw.by) && STATES.has(raw.state)
  ? { id: raw.id, event: raw.event, text: raw.text, by: raw.by, state: raw.state, ...optional(raw, ['formId']) }
  : undefined)

// A branch's gate: a dimension's bound at a grade, or a capability pack.
const gateOf = (raw) => {
  if (raw === null || typeof raw !== 'object') return undefined
  if ((raw.dim === 'completion' || raw.dim === 'fit') && GRADES.has(raw.minGrade)) return { dim: raw.dim, minGrade: raw.minGrade }
  if (typeof raw.pack === 'string' && raw.pack !== '') return { pack: raw.pack }
  return undefined
}

const branchOf = (raw) => {
  if (raw === null || typeof raw !== 'object' || typeof raw.id !== 'string') return undefined
  const gate = gateOf(raw.gatedBy)
  return { id: raw.id, title: text(raw.title), changes: strings(raw.changes), ...optional(raw, ['name', 'shape']), ...(gate === undefined ? {} : { gatedBy: gate }) }
}

const offerOf = raw => (raw !== null && typeof raw === 'object' && typeof raw.id === 'string' && OFFER_KINDS.has(raw.kind)
  ? { id: raw.id, kind: raw.kind, at: text(raw.at), branches: list(raw.branches).map(branchOf).filter(Boolean) }
  : undefined)

// A figure's asset manifest. The host has none wired yet, so none stays null.
const figureOf = (raw) => {
  if (raw === null || typeof raw !== 'object') return null
  const sizes = list(raw.sizes).filter(size => Number.isInteger(size) && size > 0)
  const figure = { ...optional(raw, ['frames', 'layers', 'model']), ...(sizes.length > 0 ? { sizes } : {}), ...(Number.isFinite(raw.paletteSeed) ? { paletteSeed: raw.paletteSeed } : {}) }
  return Object.keys(figure).length > 0 ? figure : null
}

const needOf = raw => {
  if (raw === null || typeof raw !== 'object' || !NEED_KINDS.has(raw.kind)) return undefined
  if (raw.kind === 'closed') return { kind: 'closed' }
  if (raw.kind === 'samples') return { kind: 'samples', dim: raw.dim === 'completion' || raw.dim === 'fit' ? raw.dim : 'completion', left: count(raw.left) }
  if (raw.kind === 'days') return { kind: 'days', left: count(raw.left) }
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
    offers: list(entry.offers).map(offerOf).filter(Boolean),
    quote: text(entry.quote),
    figure: figureOf(entry.figure),
  }
}

export function detailOf(raw) {
  const entry = raw !== null && typeof raw === 'object' ? raw : {}
  const next = entry.next !== null && typeof entry.next === 'object' ? entry.next : {}
  return {
    ...entryOf(entry),
    remark: text(entry.remark),
    lineage: list(entry.lineage).map(formRecordOf).filter(Boolean),
    loadout: list(entry.loadout).filter(item => typeof item === 'string'),
    quotes: list(entry.quotes).map(quoteOf).filter(Boolean),
    entry: text(entry.entry),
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
