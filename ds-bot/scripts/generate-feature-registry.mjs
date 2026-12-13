// Generate src/host/feature-registry.js from the feature manifests.
//
//   node scripts/generate-feature-registry.mjs           write the registry
//   node scripts/generate-feature-registry.mjs --check   fail if the registry is stale
//
// A module states the plugin it switches in its module.json: `switch` is the feature id the
// core registers, and the fields beside it are the row the plugin list shows. A module whose
// code serves a second feature states it in `switches`. The generator owns no list of
// features: dropping a module.json with a switch into src/features makes it appear here, and
// nothing else has to be edited.
//
// FEATURES is what src/host/feature-plugins.js registers as native plugins. TOOL_OWNERS maps a
// tool name or prefix to the one feature that owns it, so a feature's switch hides exactly the
// tools its manifest names; FEATURE_TOOLS is the exact-name view for a consumer that needs the
// names themselves (src/host/tools.js asks for the subagent tools).
//
// FEATURE_ORDER is display order only, not a list of what exists: it is the order the
// hand-written feature array had, and the plugin list keeps it so the page does not reorder.
// A feature id it does not name follows, in id order.
//
// MODULES is a second view of the same manifests for the Anbot page: every module under
// src/features, whether it has a switch or not. A module with no switch is still a plugin row;
// it shows as built in. MODULES is not registered anywhere and is not a plugin category: the
// module category (control, orchestration, workflow, memory, skills, ui) groups the rows.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = join(HERE, '..')
const SRC = join(PLUGIN, 'src')

const FEATURE_ORDER = [
  'anbot:native-sidebar',
  'anbot:notify',
  'anbot:details',
  'anbot:reply-view',
  'anbot:star-map',
  'anbot:usage',
  'anbot:insights',
  'anbot:schedules',
  'anbot:workbench',
  'anbot:memory',
  'anbot:memory-auto',
  'anbot:memory-tidy',
  'anbot:context-compaction',
  'anbot:skills',
  'anbot:skill-setup',
  'anbot:self-repair',
  'anbot:files',
  'anbot:connectors',
  'anbot:team',
  'anbot:dispatch',
  'anbot:matters',
  'anbot:my-matters',
  'anbot:new-matter',
  'anbot:subagents',
  'anbot:lead-executes',
]

const DISPLAY = ['name', 'zh', 'description', 'zhDescription']
const ROW_FIELDS = ['category', 'toolPrefixes', 'perBot', 'defaultEnabled', 'tools']
const MODULE_CATEGORIES = ['control', 'orchestration', 'workflow', 'memory', 'skills', 'ui']

const fail = message => {
  throw new Error(message)
}
const nonEmpty = value => typeof value === 'string' && value !== ''
const listOf = (value, where) => {
  if (!Array.isArray(value)) fail(`${where} must be an array of strings`)
  for (const item of value) if (!nonEmpty(item)) fail(`${where} must hold non-empty strings`)
  return [...value]
}

// One row of FEATURES from a manifest: the module's own switch, or one entry of `switches`.
const rowOf = (manifest, id, fields, where) => {
  const row = { id }
  for (const name of DISPLAY) {
    if (!nonEmpty(fields[name])) fail(`${where} needs ${name}; the plugin list shows it`)
    row[name] = fields[name]
  }
  for (const name of ROW_FIELDS) if (fields[name] !== undefined) row[name] = fields[name]
  // A module's category groups it on the Anbot page; pluginCategory keeps its plugin row in the
  // plugin taxonomy it had before the module category was added.
  if (fields.pluginCategory !== undefined) {
    if (!nonEmpty(fields.pluginCategory)) fail(`${where} pluginCategory must be a string`)
    row.category = fields.pluginCategory
  }
  if (row.category !== undefined && !nonEmpty(row.category)) fail(`${where} category must be a string`)
  for (const name of ['perBot', 'defaultEnabled']) {
    if (row[name] !== undefined && typeof row[name] !== 'boolean') fail(`${where} ${name} must be a boolean`)
  }
  if (row.toolPrefixes !== undefined) row.toolPrefixes = listOf(row.toolPrefixes, `${where} toolPrefixes`)
  if (row.tools !== undefined) row.tools = listOf(row.tools, `${where} tools`)
  return row
}

// One row of MODULES: every feature module, switch or not.
const moduleRowOf = (manifest, folder, where) => {
  for (const name of ['name', 'zh', 'description']) {
    if (!nonEmpty(manifest[name])) fail(`${where} needs ${name}; the plugin list shows it`)
  }
  if (!nonEmpty(manifest.category)) fail(`${where} needs category; the Anbot page groups by it`)
  if (!MODULE_CATEGORIES.includes(manifest.category)) {
    fail(`${where} category ${JSON.stringify(manifest.category)} is not one of ${MODULE_CATEGORIES.join(', ')}`)
  }
  if (manifest.zhDescription !== undefined && typeof manifest.zhDescription !== 'string') {
    fail(`${where} zhDescription must be a string`)
  }
  if (manifest.core !== undefined && typeof manifest.core !== 'boolean') fail(`${where} core must be a boolean`)
  const switchable = typeof manifest.switch === 'string'
  return {
    id: manifest.id,
    folder,
    name: manifest.name,
    zh: manifest.zh,
    description: manifest.description,
    zhDescription: nonEmpty(manifest.zhDescription) ? manifest.zhDescription : '',
    category: manifest.category,
    core: manifest.core === true,
    switchable,
    switch: switchable ? manifest.switch : null,
    extraSwitches: Array.isArray(manifest.switches)
      ? manifest.switches.map(entry => entry?.id).filter(id => nonEmpty(id))
      : [],
  }
}

const readManifest = (dir, id) => {
  const path = join(dir, 'module.json')
  let manifest
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    fail(`src/features/${id}/module.json: ${error.message}`)
  }
  return manifest
}

// Every feature a manifest declares, in the manifest's own voice.
const rowsOfModule = (manifest, id) => {
  const where = `src/features/${id}/module.json`
  const rows = []
  if (typeof manifest.switch === 'string') rows.push(rowOf(manifest, manifest.switch, manifest, where))
  if (manifest.switches !== undefined) {
    if (!Array.isArray(manifest.switches)) fail(`${where}: switches must be an array`)
    manifest.switches.forEach((entry, index) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) fail(`${where}: switches[${index}] must be an object`)
      if (!nonEmpty(entry.id)) fail(`${where}: switches[${index}] needs an id`)
      rows.push(rowOf(entry, entry.id, entry, `${where} switches[${index}]`))
    })
  }
  return rows
}

const orderRows = rows => {
  const rank = id => {
    const at = FEATURE_ORDER.indexOf(id)
    return at === -1 ? FEATURE_ORDER.length : at
  }
  return rows.toSorted((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const quote = value => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`
const keyOf = name => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name))

const renderRow = row => {
  const parts = [`id: ${quote(row.id)}`]
  for (const name of DISPLAY) parts.push(`${name}: ${quote(row[name])}`)
  if (row.category !== undefined) parts.push(`category: ${quote(row.category)}`)
  if (row.toolPrefixes !== undefined) parts.push(`toolPrefixes: [${row.toolPrefixes.map(quote).join(', ')}]`)
  if (row.perBot !== undefined) parts.push(`perBot: ${row.perBot}`)
  if (row.defaultEnabled !== undefined) parts.push(`defaultEnabled: ${row.defaultEnabled}`)
  return `  { ${parts.join(', ')} },`
}

const renderModuleRow = row => {
  const parts = [
    `id: ${quote(row.id)}`,
    `folder: ${quote(row.folder)}`,
    `name: ${quote(row.name)}`,
    `zh: ${quote(row.zh)}`,
    `description: ${quote(row.description)}`,
    `zhDescription: ${quote(row.zhDescription)}`,
    `category: ${quote(row.category)}`,
    `core: ${row.core}`,
    `switchable: ${row.switchable}`,
    `switch: ${row.switch === null ? 'null' : quote(row.switch)}`,
    `extraSwitches: [${row.extraSwitches.map(quote).join(', ')}]`,
  ]
  return `  { ${parts.join(', ')} },`
}

// The registry text, from the manifests under one src tree.
export function render(src = SRC) {
  const featuresDir = join(src, 'features')
  if (!existsSync(featuresDir)) fail(`${relative(PLUGIN, featuresDir)}: no features directory`)
  const rows = []
  const modules = []
  for (const id of readdirSync(featuresDir).sort()) {
    const dir = join(featuresDir, id)
    if (!existsSync(join(dir, 'module.json'))) continue
    const where = `src/features/${id}/module.json`
    const manifest = readManifest(dir, id)
    if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) fail(`${where}: must be an object`)
    if (manifest.id !== id) fail(`${where} id is ${JSON.stringify(manifest.id)}, want ${JSON.stringify(id)}`)
    rows.push(...rowsOfModule(manifest, id))
    modules.push(moduleRowOf(manifest, id, where))
  }
  modules.sort((a, b) => a.id.localeCompare(b.id))
  const ordered = orderRows(rows)
  const seen = new Map()
  for (const row of ordered) {
    const owner = seen.get(row.id)
    if (owner !== undefined) fail(`${row.id} is declared twice; a feature has one module`)
    seen.set(row.id, row)
  }
  const owners = new Map()
  for (const row of ordered) {
    for (const tool of [...(row.tools ?? []), ...(row.toolPrefixes ?? [])]) {
      const owner = owners.get(tool)
      if (owner !== undefined && owner !== row.id) fail(`the tool ${tool} is owned by both ${owner} and ${row.id}`)
      owners.set(tool, row.id)
    }
  }
  const lines = [
    '// Generated by scripts/generate-feature-registry.mjs from the feature manifests.',
    '// Do not edit: run node scripts/generate-feature-registry.mjs after changing a module.json.',
    '//',
    '// FEATURES is what src/host/feature-plugins.js registers as native plugins. TOOL_OWNERS maps',
    '// a tool name or prefix to the feature that owns it; a feature switched off hides them.',
    'export const FEATURES = [',
    ...ordered.map(renderRow),
    ']',
    '',
    'export const TOOL_OWNERS = {',
    ...[...owners].map(([tool, id]) => `  ${keyOf(tool)}: ${quote(id)},`),
    '}',
    '',
    'export const FEATURE_TOOLS = {',
    ...ordered.filter(row => row.tools !== undefined).map(row => `  ${quote(row.id)}: [${row.tools.map(quote).join(', ')}],`),
    '}',
    '',
    '// Every feature module for the Anbot page, in id order. A core module cannot be switched',
    '// off; a module with a switch keeps its row in FEATURES.',
    'export const MODULES = [',
    ...modules.map(renderModuleRow),
    ']',
    '',
  ]
  return { text: lines.join('\n'), features: ordered.length, tools: owners.size, modules: modules.length }
}

function main(argv) {
  const check = argv.includes('--check')
  const rest = argv.filter(arg => arg !== '--check')
  let src = SRC
  let registry = join(SRC, 'host', 'feature-registry.js')
  if (rest.length === 2 && rest[0] === '--root') {
    src = resolve(rest[1])
    registry = join(src, 'host', 'feature-registry.js')
  } else if (rest.length !== 0) {
    console.error('usage: node scripts/generate-feature-registry.mjs [--check] [--root <src>]')
    return 2
  }
  let built
  try {
    built = render(src)
  } catch (error) {
    for (const line of String(error.message).split('\n')) console.error(`feature registry: ${line}`)
    return 1
  }
  if (check) {
    // A Windows checkout writes CRLF; the generated text is LF on every platform.
    const current = existsSync(registry) ? readFileSync(registry, 'utf8').replace(/\r\n/g, '\n') : null
    if (current === built.text) {
      console.log(`feature registry: ok (${count(built.features, 'feature')}, ${count(built.tools, 'tool')})`)
      return 0
    }
    console.error(`feature registry: ${relative(PLUGIN, registry)} is out of date; run node scripts/generate-feature-registry.mjs`)
    return 1
  }
  writeFileSync(registry, built.text)
  console.log(`feature registry: wrote ${count(built.features, 'feature')}, ${count(built.tools, 'tool')} to ${relative(PLUGIN, registry)}`)
  return 0
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) process.exit(main(process.argv.slice(2)))

export { main }
