// The job contract of a Bot: what a professional Bot owns, hands back, and treats as
// done. The per-Session task spec is bot-spec.js; this file never touches it.

// Each field is text or a list of text values. Text is cut to the limit rather than
// refused, so a long note never blocks a save; unknown fields are dropped.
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

function cleanField(name, value, lenient) {
  if (value === undefined || value === null) return undefined
  const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value : undefined
  if (items === undefined || items.some(item => typeof item !== 'string')) {
    if (lenient) return undefined
    throw refuse('invalid', `The job contract field "${name}" must be text or a list of text values`)
  }
  const kept = []
  let budget = SPEC_FIELD_MAX
  for (const raw of items) {
    if (kept.length >= SPEC_ITEMS_MAX || budget <= 0) break
    const text = raw.replace(/\s+/g, ' ').trim()
    if (text === '') continue
    kept.push(text.slice(0, budget))
    budget -= kept.at(-1).length + 1
  }
  if (kept.length === 0) return undefined
  return typeof value === 'string' ? kept.join(' ') : kept
}

function clean(value, lenient) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    if (lenient) return undefined
    throw refuse('invalid', 'The job contract must be an object of text fields')
  }
  const spec = {}
  for (const name of SPEC_FIELDS) {
    const field = cleanField(name, value[name], lenient)
    if (field !== undefined) spec[name] = field
  }
  return Object.keys(spec).length === 0 ? undefined : spec
}

// From a caller making a Bot: wrong shapes are refused, and `null` means no contract.
export function normalizeSpec(value) {
  return value === undefined || value === null ? undefined : clean(value, false)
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
    if (Object.hasOwn(value, name)) patch[name] = cleanField(name, value[name], false)
  }
  return patch
}

// From a saved team: a damaged field is dropped instead of keeping the team from loading.
export function validateSpec(value) {
  return value === null || value === undefined ? undefined : clean(value, true)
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
