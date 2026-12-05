// Saved workflow definitions on disk. Three scopes hold them: `ds-bot/workflows/<preset>/`
// ships with the package (read-only), `<Bot work folder>/.anbot/workflows/` belongs to a
// project, and `<Anbot home>/workflows/` is global. Each file opens with a block comment
// holding plain JSON metadata (`name`, `description`, optional `whenToUse`, `phases`,
// `params`), followed by the workflow script itself so both users and Bots can open and
// edit it directly as JavaScript. The header's sha256 is what a mount remembers.
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replaceFile } from './files.js'

export const WORKFLOW_EXT = '.wf.js'
export const WORKFLOW_SOURCES = ['product', 'project', 'global']
const HEADER = /^\/\*\s*anbot-workflow\r?\n([\s\S]*?)\r?\n\*\/\r?\n?/
const ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u
const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i
const SCRIPT_MAX = 200_000
const PARAM_TYPES = ['string', 'number', 'boolean', 'array', 'object']

const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

// A budget is a token count: a whole positive number. A definition or Bot record without
// one has no limit at all; anything else is not a count and is read as no limit too.
export function cleanBudget(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const typeOf = value => (Array.isArray(value) ? 'array' : value === null ? undefined : typeof value)

// `params` declares each input: its JSON type, an optional default, whether it is
// required, and a short description. A hand-edited file with an unknown type keeps the
// parameter and checks only that it is present.
export function cleanParams(raw) {
  if (!plainObject(raw)) return undefined
  const out = {}
  for (const [name, spec] of Object.entries(raw)) {
    if (name === '' || !plainObject(spec)) continue
    out[name] = {
      ...(PARAM_TYPES.includes(spec.type) ? { type: spec.type } : {}),
      ...(Object.hasOwn(spec, 'default') ? { default: clone(spec.default) } : {}),
      ...(spec.required === true ? { required: true } : {}),
      ...(text(spec.description) === undefined ? {} : { description: text(spec.description) }),
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

// A definition saved before `params` declared its input as one `args` object. Each of its
// keys becomes a default, with the type its value has.
export function paramsFromArgs(args) {
  if (!plainObject(args)) return undefined
  const out = {}
  for (const [name, value] of Object.entries(args)) {
    if (name === '') continue
    out[name] = { ...(typeOf(value) === undefined ? {} : { type: typeOf(value) }), default: clone(value) }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

// The parameters a definition declares, or the defaults its old `args` stood for.
export function definitionParams(def) {
  return cleanParams(def?.params) ?? paramsFromArgs(def?.args)
}

// The values a run starts with when the caller names none.
export function defaultsOf(def) {
  const out = {}
  for (const [name, spec] of Object.entries(definitionParams(def) ?? {})) {
    if (Object.hasOwn(spec, 'default')) out[name] = clone(spec.default)
  }
  return Object.keys(out).length > 0 ? out : undefined
}

const article = type => (/^[aeiou]/.test(type) ? `an ${type}` : `a ${type}`)
const typeMatches = (type, value) => typeOf(value) === type

// Fills a run's input from the declaration and the values the caller gave, and names
// every missing required or wrongly typed item. Undeclared values pass through, so a
// script reads what a caller added beyond its declaration.
export function prepareArgs(def, given) {
  const declared = cleanParams(def?.params) ?? {}
  const supplied = plainObject(given) ? given : {}
  const out = { ...defaultsOf(def) }
  for (const [name, value] of Object.entries(supplied)) out[name] = clone(value)
  const problems = []
  for (const [name, spec] of Object.entries(declared)) {
    if (!Object.hasOwn(out, name)) {
      if (spec.required === true) problems.push(`parameter "${name}" is required`)
      continue
    }
    if (spec.type !== undefined && !typeMatches(spec.type, out[name])) {
      problems.push(`parameter "${name}" must be ${article(spec.type)}`)
    }
  }
  return { args: Object.keys(out).length > 0 ? out : undefined, problem: problems.length > 0 ? problems.join('; ') : undefined }
}

// A device name Windows reserves is no file name, extension or not.
export const validDefinitionId = id => typeof id === 'string' && ID_RE.test(id) && !WIN_RESERVED.test(id)

export function slugOf(name) {
  const raw = String(name ?? '').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (!raw || !ID_RE.test(raw)) return undefined
  return WIN_RESERVED.test(raw) ? `${raw}-wf` : raw
}

export function definitionPath(dir, id) {
  if (!validDefinitionId(id)) {
    throw Object.assign(new Error('Invalid workflow name'), { code: 'bot/invalid' })
  }
  const root = resolve(dir)
  const target = resolve(root, `${id}${WORKFLOW_EXT}`)
  if (!target.startsWith(`${root}${sep}`)) {
    throw Object.assign(new Error('Invalid workflow name'), { code: 'bot/invalid' })
  }
  return target
}

function cleanPhases(phases) {
  if (!Array.isArray(phases)) return []
  const out = []
  for (const phase of phases) {
    const title = typeof phase === 'string' ? text(phase) : text(phase?.title)
    if (title === undefined) continue
    const detail = typeof phase === 'object' ? text(phase?.detail) : undefined
    const provider = typeof phase === 'object' ? text(phase?.provider) : undefined
    const model = typeof phase === 'object' ? text(phase?.model) : undefined
    out.push({
      title,
      ...(detail === undefined ? {} : { detail }),
      ...(provider === undefined ? {} : { provider }),
      ...(model === undefined ? {} : { model }),
    })
  }
  return out
}

export function formatDefinition({ name, description, whenToUse, phases, params, args, budget, script }) {
  const declared = cleanParams(params) ?? paramsFromArgs(args)
  const meta = {
    name: text(name) ?? 'workflow',
    ...(text(description) === undefined ? {} : { description: text(description) }),
    ...(text(whenToUse) === undefined ? {} : { whenToUse: text(whenToUse) }),
    ...(cleanPhases(phases).length > 0 ? { phases: cleanPhases(phases) } : {}),
    ...(declared === undefined ? {} : { params: declared }),
    ...(cleanBudget(budget) === undefined ? {} : { budget: cleanBudget(budget) }),
  }
  // Escape any `*/` inside JSON strings so the header block comment can never break early.
  const json = JSON.stringify(meta, null, 2).replaceAll('*/', '*\\/')
  const body = String(script ?? '').replace(/\r\n/g, '\n')
  return `/* anbot-workflow\n${json}\n*/\n${body.endsWith('\n') ? body : `${body}\n`}`
}

export function parseDefinition(raw, fallbackId) {
  const source = String(raw ?? '')
  const match = source.match(HEADER)
  let meta = {}
  let script = source
  if (match !== null) {
    try {
      const parsed = JSON.parse(match[1])
      if (plainObject(parsed)) {
        meta = parsed
        script = source.slice(match[0].length)
      }
    } catch { /* fall back to raw script when header JSON was hand-edited badly */ }
  }
  return {
    id: fallbackId,
    name: text(meta.name) ?? fallbackId,
    description: text(meta.description) ?? '',
    ...(text(meta.whenToUse) === undefined ? {} : { whenToUse: text(meta.whenToUse) }),
    phases: cleanPhases(meta.phases),
    ...(cleanParams(meta.params) === undefined ? {} : { params: cleanParams(meta.params) }),
    ...(plainObject(meta.args) ? { args: meta.args } : {}),
    ...(cleanBudget(meta.budget) === undefined ? {} : { budget: cleanBudget(meta.budget) }),
    script: script.trimEnd(),
  }
}

const summaryOf = (def, updatedAt, hash) => ({
  id: def.id,
  name: def.name,
  description: def.description,
  ...(def.whenToUse === undefined ? {} : { whenToUse: def.whenToUse }),
  phases: def.phases,
  ...(definitionParams(def) === undefined ? {} : { params: definitionParams(def) }),
  ...(cleanBudget(def.budget) === undefined ? {} : { budget: cleanBudget(def.budget) }),
  hasArgs: definitionParams(def) !== undefined,
  updatedAt,
  ...(hash === undefined ? {} : { hash }),
})

export function readDefinition(dir, id) {
  if (typeof dir !== 'string' || !validDefinitionId(id)) return null
  const file = definitionPath(dir, id)
  let raw
  let updatedAt = 0
  try {
    raw = readFileSync(file)
    updatedAt = Math.round(statSync(file).mtimeMs)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  const source = raw.toString('utf8')
  const hash = createHash('sha256').update(raw).digest('hex')
  return { ...parseDefinition(source, id), updatedAt, hash }
}

export function listDefinitions(dir) {
  if (typeof dir !== 'string') return []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(WORKFLOW_EXT)) continue
    const id = entry.name.slice(0, -WORKFLOW_EXT.length)
    if (!validDefinitionId(id)) continue
    try {
      const def = readDefinition(dir, id)
      if (def !== null) out.push(summaryOf(def, def.updatedAt, def.hash))
    } catch { /* skip unreadable file rather than failing the whole list */ }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

// Saves to one file take turns: a caller's later save lands after an earlier one, since
// two replacements racing can otherwise land in either order (Windows CI saw the first
// win, #122). The map holds the tail of each file's chain and forgets it when it settles.
const saveQueues = new Map()
const inOrder = (target, task) => {
  const previous = saveQueues.get(target) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  saveQueues.set(target, next)
  const clear = () => { if (saveQueues.get(target) === next) saveQueues.delete(target) }
  next.then(clear, clear)
  return next
}

export async function saveDefinition(dir, input, { overwrite = false } = {}) {
  if (typeof dir !== 'string') {
    throw Object.assign(new Error('Workflow storage is unavailable'), { code: 'bot/unavailable' })
  }
  const name = text(input?.name)
  // A name becomes an id; an id handed in has to be a good one.
  const id = input?.id === undefined ? slugOf(name) : validDefinitionId(input.id) ? input.id : undefined
  if (id === undefined) {
    throw Object.assign(new Error(input?.id === undefined ? 'Give the workflow a name' : 'Invalid workflow name'), { code: 'bot/invalid' })
  }
  const script = typeof input?.script === 'string' && input.script.trim() !== '' ? input.script : undefined
  if (script === undefined) {
    throw Object.assign(new Error('The script is no longer available'), { code: 'bot/invalid' })
  }
  if (script.length > SCRIPT_MAX) {
    throw Object.assign(new Error('The workflow script is too large to save'), { code: 'bot/invalid' })
  }
  const target = definitionPath(dir, id)
  return inOrder(target, async () => {
    const existing = readDefinition(dir, id)
    if (existing !== null && overwrite !== true) {
      return { saved: false, exists: true, id, existing: summaryOf(existing, existing.updatedAt, existing.hash) }
    }
    mkdirSync(dir, { recursive: true })
    const content = formatDefinition({
      name: name ?? id,
      description: input.description,
      whenToUse: input.whenToUse,
      phases: input.phases,
      params: input.params,
      args: input.args,
      budget: input.budget,
      script,
    })
    // Replacing over an existing file is retried where Windows keeps a just-closed file
    // busy for a moment (files.js).
    const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      writeFileSync(tmp, content, 'utf8')
      await replaceFile(tmp, target)
    } catch (error) {
      try { unlinkSync(tmp) } catch { /* ignore */ }
      throw error
    }
    const saved = readDefinition(dir, id)
    return { saved: true, definition: summaryOf(saved, saved.updatedAt, saved.hash) }
  })
}

export function removeDefinition(dir, id) {
  if (typeof dir !== 'string') {
    throw Object.assign(new Error('Workflow storage is unavailable'), { code: 'bot/unavailable' })
  }
  const target = definitionPath(dir, id)
  try {
    unlinkSync(target)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw Object.assign(new Error('Saved workflow not found'), { code: 'bot/not-found' })
    }
    throw error
  }
  return { removed: true, id }
}

// The recipes that ship with the package, one folder per professional preset.
export const defaultProductWorkflowsDir = () => fileURLToPath(new URL('../../workflows', import.meta.url))

// The three scopes in the order a name is resolved: product first, then project, then
// global, so a project or global file can never shadow a product recipe.
export function definitionScopes({ productDir, projectDir, globalDir } = {}) {
  const scopes = []
  if (typeof productDir === 'string') {
    let entries = []
    try {
      entries = readdirSync(productDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) scopes.push({ source: 'product', preset: entry.name, dir: join(productDir, entry.name) })
    }
  }
  if (typeof projectDir === 'string') scopes.push({ source: 'project', dir: projectDir })
  if (typeof globalDir === 'string') scopes.push({ source: 'global', dir: globalDir })
  return scopes
}

export function listScopedDefinitions(scopes) {
  const out = []
  for (const scope of scopes) {
    try {
      for (const item of listDefinitions(scope.dir)) {
        out.push({ ...item, source: scope.source, ...(scope.preset === undefined ? {} : { preset: scope.preset }) })
      }
    } catch { /* a scope that cannot be read contributes nothing to the list */ }
  }
  return out
}

// The first definition with that name (or that id in that source) in scope order.
export function resolveDefinition(scopes, { name, id, source, preset } = {}) {
  const wantedName = text(name)
  const wantedId = validDefinitionId(id) ? id : undefined
  if (wantedName === undefined && wantedId === undefined) return null
  for (const scope of scopes) {
    if (source !== undefined && scope.source !== source) continue
    if (preset !== undefined && scope.preset !== preset) continue
    if (wantedId !== undefined) {
      const def = readDefinition(scope.dir, wantedId)
      if (def !== null && (wantedName === undefined || def.name === wantedName)) {
        return { ...def, source: scope.source, ...(scope.preset === undefined ? {} : { preset: scope.preset }) }
      }
      continue
    }
    let matches
    try {
      matches = listDefinitions(scope.dir).filter(item => item.name === wantedName)
    } catch { continue }
    for (const match of matches) {
      const def = readDefinition(scope.dir, match.id)
      if (def !== null) return { ...def, source: scope.source, ...(scope.preset === undefined ? {} : { preset: scope.preset }) }
    }
  }
  return null
}
