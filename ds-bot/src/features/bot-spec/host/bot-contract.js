// The job contract of a Bot: what a professional Bot owns, hands back, and treats as
// done. The per-Session task spec is bot-spec.js; this file never touches it.

// Each field is text or a list of text values. A save over a limit is refused; a saved
// team is cleaned instead, so an old or damaged file still loads.
export const SPEC_FIELDS = ['domain', 'notResponsible', 'inputs', 'deliverables', 'dod', 'escalation', 'stopRules']
export const SPEC_FIELD_MAX = 600
export const SPEC_ITEMS_MAX = 12

// The labels a contract enters the identity section under. `inputs` and `escalation`
// are stored and edited but not injected until their behavior is decided (#9).
const PROMPT_LINES = [
  ['domain', 'Your job covers'],
  ['notResponsible', 'Outside your job'],
  ['deliverables', 'You hand back'],
  ['dod', 'Done means'],
  ['stopRules', 'Stop when'],
]

const refuse = (code, message) => Object.assign(new Error(message), { code: `bot/${code}` })

function cleanField(name, value, { lenient = false } = {}) {
  if (value === undefined || value === null) return undefined
  const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value : undefined
  if (items === undefined || items.some(item => typeof item !== 'string')) {
    if (lenient) return undefined
    throw refuse('invalid', `The job contract field "${name}" must be text or a list of text values`)
  }
  const texts = items.map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!lenient && (texts.length > SPEC_ITEMS_MAX || texts.join(' ').length > SPEC_FIELD_MAX)) {
    throw refuse('invalid', `The job contract field "${name}" holds at most ${SPEC_ITEMS_MAX} lines and ${SPEC_FIELD_MAX} characters; shorten it and save again`)
  }
  const kept = []
  let budget = SPEC_FIELD_MAX
  for (const text of texts) {
    if (kept.length >= SPEC_ITEMS_MAX || budget <= 0) break
    kept.push(text.slice(0, budget))
    budget -= kept.at(-1).length + 1
  }
  if (kept.length === 0) return undefined
  return typeof value === 'string' ? kept.join(' ') : kept
}

// The fields in a fixed order, so a saved contract never looks like a migration when it
// is loaded again. Keys this version does not know follow in their own order: a newer
// host's field is kept for it, not dropped.
export function orderedSpec(value) {
  const spec = {}
  for (const name of SPEC_FIELDS) if (value[name] !== undefined) spec[name] = value[name]
  for (const [name, field] of Object.entries(value)) if (!SPEC_FIELDS.includes(name)) spec[name] = field
  return spec
}

const canonical = value => (value === undefined
  ? ''
  : JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]))))

// Whether two saved contracts say the same thing, whatever order their keys came in.
export const sameSpec = (a, b) => canonical(a) === canonical(b)

function clean(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw refuse('invalid', 'The job contract must be an object of text fields')
  }
  const spec = {}
  for (const name of SPEC_FIELDS) {
    const field = cleanField(name, value[name])
    if (field !== undefined) spec[name] = field
  }
  return Object.keys(spec).length === 0 ? undefined : spec
}

// From a caller making a Bot: wrong shapes are refused, and `null` means no contract.
export function normalizeSpec(value) {
  return value === undefined || value === null ? undefined : clean(value)
}

// From a caller changing one: only the fields it names change; a field given as empty
// is cleared, and a field left out keeps its saved text. `undefined` is a cleared field
// in the result; `null` clears the whole contract.
export function normalizeSpecPatch(value) {
  if (value === null) return Object.fromEntries(SPEC_FIELDS.map(name => [name, undefined]))
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw refuse('invalid', 'The job contract must be an object of text fields')
  }
  const patch = {}
  for (const name of SPEC_FIELDS) {
    if (Object.hasOwn(value, name)) patch[name] = cleanField(name, value[name])
  }
  return patch
}

// From a saved team: a damaged field is dropped, over-long text is cut, and a field this
// version does not know is kept as it is, so loading and saving an older host never
// loses what a newer one wrote.
export function validateSpec(value) {
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) return undefined
  const spec = {}
  for (const [name, field] of Object.entries(value)) if (!SPEC_FIELDS.includes(name)) spec[name] = field
  for (const name of SPEC_FIELDS) {
    const field = cleanField(name, value[name], { lenient: true })
    if (field !== undefined) spec[name] = field
  }
  return Object.keys(spec).length === 0 ? undefined : orderedSpec(spec)
}

export function contractPrompt(spec) {
  if (spec === undefined || spec === null) return ''
  const lines = []
  for (const [name, label] of PROMPT_LINES) {
    const value = spec[name]
    if (value === undefined) continue
    if (Array.isArray(value)) lines.push(`${label}:`, ...value.map(item => `- ${item}`))
    else lines.push(`${label}: ${value}`)
  }
  if (lines.length === 0) return ''
  return ['## Your job contract', 'This is the job the user set for this Bot, inside the team rules.', lines.join('\n')].join('\n\n')
}
