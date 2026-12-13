// Every feature module under src/features/<id>/ carries a module.json that states what a script
// can check about it:
//   entry   its public entries: one directory entry per side it has (host.js, client.js,
//           shared.js). The thin <side>.<file>.js entries beside them only re-export.
//   switch  the feature id that turns the module off, or null, and the other anbot:* ids its
//           own files name
//   off     where that switch is read and what it stops
//   links   no file outside the module reaches into its internals
// A statement the code contradicts fails. What the code does not do yet — a module with no
// switch, a host entry that index.js installs whatever the switch says — is a gap: it is
// listed, and only --strict turns a gap into a failure. The link scan mirrors
// scripts/check-module-links.mjs, which reports the same rule for the whole tree; this one
// attributes every finding to the module it belongs to.
//
// How a module reads in the plugin list. These four are required: every module is a row on
// the Anbot page, switched on or off only from there.
//   name, zh, description
//             the row's English and Chinese text
//   category  one of the module categories (control, orchestration, workflow, memory, skills,
//             ui); the page groups the rows by it
// The remaining fields state what a module offers. A module that does not declare them yet
// stays valid:
//   zhDescription  the Chinese description; the English one is shown when it is absent
//   pluginCategory  the plugin category FEATURES keeps for a module's switch row
//   core      true when the module must not be switched off; the page shows it as built in
//   perBot    true when each Bot may switch the feature for itself
//   defaultEnabled  false when the feature starts off
//   toolPrefixes  tool name prefixes the feature owns; a Bot with the feature off loses them
//   tools     exact tool names the feature owns (the registry's TOOL_OWNERS lists them)
//   switches  extra features one module serves, each an object like { id, name, zh, description,
//             zhDescription, category, perBot, defaultEnabled }
//   trust     control-plane or capability
//   needs     the modules it needs; each id must exist and the needs must not form a cycle
//   api       handler names it offers
//   settings  a settings object
// A module that declares a switch states its display fields: the generated feature registry
// takes its plugin row from there. An unknown top-level field is a warning, not a failure.
// --root checks another tree; tests use a temporary one. The default is this plugin's src.
//
// The generated host module registry (src/host/module-registry.js) has to install every module
// that declares a host entry, install no module whose manifest declares none, and put a module
// after the modules its manifest needs. --root skips those checks because the registry is not
// generated for a temporary tree.
//
//   node scripts/check-module-manifests.mjs [--strict] [--gaps] [--root <dir>]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { HOST_LIBRARIES } from './generate-module-registry.mjs'
import { PLUGIN_CATEGORIES } from '../src/host/plugins/sdk.js'

const args = process.argv.slice(2)
const rootAt = args.indexOf('--root')
const rootArg = rootAt === -1 ? null : args[rootAt + 1]
if (rootAt !== -1 && (rootArg === undefined || rootArg.startsWith('--'))) {
  console.error('usage: node scripts/check-module-manifests.mjs [--strict] [--gaps] [--root <dir>]')
  process.exit(2)
}
const plugin = resolve(import.meta.dirname, '..')
const SRC = rootArg === null ? join(plugin, 'src') : resolve(rootArg)
const FE = join(SRC, 'features')
const strict = args.includes('--strict')
const showGaps = args.includes('--gaps')
// The module taxonomy groups the Anbot page; plugin categories are what a FEATURES row keeps
// (sdk.js), and a module's switches entry may still use one.
const MODULE_CATEGORIES = ['control', 'orchestration', 'workflow', 'memory', 'skills', 'ui']
const CATEGORIES = [...MODULE_CATEGORIES, ...PLUGIN_CATEGORIES]
const TRUSTS = ['control-plane', 'capability']
const KNOWN_FIELDS = new Set([
  'id', 'entry', 'switch', 'switches', 'also', 'off', 'note',
  'name', 'zh', 'description', 'zhDescription', 'category', 'pluginCategory', 'core',
  'perBot', 'defaultEnabled', 'toolPrefixes', 'tools', 'trust', 'needs', 'api', 'settings',
])

const SIDE = /^(host|client|shared)\.js$/
const ENTRY = /^(host|client|shared)(\.[\w.-]+)?\.js$/
const ID = /anbot:[a-z0-9-]+/g
const RE_EXPORT = /^(?:\s*export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+['"][^'"]+['"];?\s*)+$/
const IMPORT = /^(?:import|export)\s+(?!\()([^;'"]*?)\s+from\s+(['"])(\.\.?\/[^'"]+)\2/gm
const ROOTS = ['index.js', 'plugin.js', 'web-search.js', 'workflow-engine.js']

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(m?js)$/.test(name)) out.push(path)
  }
  return out
}
const withoutComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1')
const modOf = (path) => {
  const parts = relative(SRC, path).split(/[\\/]/)
  return parts[0] === 'features' ? parts[1] : 'core'
}
const isPublic = (path) => {
  const parts = relative(FE, path).split(/[\\/]/)
  return parts.length === 2 && !parts[0].startsWith('..') && ENTRY.test(parts[1])
}

// What the generated feature registry knows: every feature id, and every id that owns a tool.
// A temporary tree has no registry; there a declared switch is checked against the tree itself.
const featureRegistry = join(SRC, 'host', 'feature-registry.js')
const registry = existsSync(featureRegistry) ? await import(pathToFileURL(featureRegistry).href) : { FEATURES: [], TOOL_OWNERS: {} }
const featureIds = new Set(registry.FEATURES.map(feature => feature.id))
const toolOwned = new Set(Object.values(registry.TOOL_OWNERS))

const modules = readdirSync(FE, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
const moduleIds = new Set(modules)
const failures = []
const warnings = []
const gaps = []
const fail = (id, item, message) => failures.push(`${id}: ${item}: ${message}`)
const warn = (id, message) => warnings.push(`${id}: ${message}`)
const gap = (id, kind, detail = '') => gaps.push({ id, kind, detail })
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
// A declared feature states how it reads in the plugin list; the registry copies these fields.
const SWITCH_FIELDS = ['name', 'zh', 'description', 'zhDescription']
const checkSwitchFields = (id, prefix, fields) => {
  const declared = typeof fields.switch === 'string' || prefix !== ''
  if (!declared) return
  for (const name of SWITCH_FIELDS) {
    if (typeof fields[name] !== 'string' || fields[name] === '') fail(id, `${prefix}${name}`, 'a feature declares this; the plugin list shows it')
  }
}
const needsById = new Map()
const manifestById = new Map()
const REGISTRY = join(SRC, 'host', 'module-registry.js')

// Links first: what every file outside a module imports from it.
const importers = [...walk(SRC), ...(rootArg === null ? ROOTS.map(name => join(plugin, name)).filter(existsSync) : [])]
const viaPublic = new Map()
for (const file of importers) {
  // The generated registry is the installer; scripts/generate-module-registry.mjs owns its imports.
  if (file === REGISTRY) continue
  const from = modOf(file)
  for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
    let target = resolve(file, '..', match[3])
    if (!existsSync(target) && existsSync(target + '.js')) target += '.js'
    if (!existsSync(target)) continue
    // An import of a directory names no module; scripts/check-module-links.mjs reports it.
    if (!statSync(target).isFile()) continue
    const to = modOf(target)
    if (to === 'core' || to === from) continue
    if (isPublic(target)) {
      viaPublic.set(to, (viaPublic.get(to) ?? 0) + 1)
      continue
    }
    if (from === 'core' && !file.startsWith(SRC)) {
      gap(to, `${relative(plugin, file)} installs it through its internals`, relative(SRC, target))
      continue
    }
    fail(to, 'links', `${relative(SRC, file)} imports ${relative(SRC, target)}, which is not a public entry`)
  }
}

for (const id of modules) {
  const dir = join(FE, id)
  const manifestPath = join(dir, 'module.json')
  if (!existsSync(manifestPath)) {
    fail(id, 'manifest', 'module.json is missing')
    continue
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    fail(id, 'manifest', `module.json is not valid JSON: ${error.message}`)
    continue
  }
  if (manifest?.id !== id) fail(id, 'manifest', `id is ${JSON.stringify(manifest?.id)}, want ${JSON.stringify(id)}`)
  manifestById.set(id, manifest)

  // The optional plugin fields. Missing ones are fine while modules migrate; a stated one must
  // be true, and an unknown top-level field is a warning because old manifests may carry extras.
  if (manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest)) {
    for (const name of Object.keys(manifest)) {
      if (!KNOWN_FIELDS.has(name)) warn(id, `unknown field ${JSON.stringify(name)}`)
    }
    for (const name of ['name', 'zh', 'description']) {
      if (typeof manifest[name] !== 'string' || manifest[name] === '') fail(id, name, 'is required; the plugin list shows it')
    }
    if (typeof manifest.category !== 'string' || manifest.category === '') {
      fail(id, 'category', `is required; one of ${MODULE_CATEGORIES.join(', ')}`)
    } else if (!MODULE_CATEGORIES.includes(manifest.category)) {
      fail(id, 'category', `${JSON.stringify(manifest.category)} is not one of ${MODULE_CATEGORIES.join(', ')}`)
    }
    if ('zhDescription' in manifest && typeof manifest.zhDescription !== 'string') {
      fail(id, 'zhDescription', 'must be a string')
    }
    if ('pluginCategory' in manifest && !PLUGIN_CATEGORIES.includes(manifest.pluginCategory)) {
      fail(id, 'pluginCategory', `${JSON.stringify(manifest.pluginCategory)} is not one of ${PLUGIN_CATEGORIES.join(', ')}`)
    }
    if ('core' in manifest && typeof manifest.core !== 'boolean') fail(id, 'core', 'must be a boolean')
    if ('trust' in manifest && !TRUSTS.includes(manifest.trust)) {
      fail(id, 'trust', `${JSON.stringify(manifest.trust)} is not one of ${TRUSTS.join(', ')}`)
    }
    if ('needs' in manifest) {
      if (!Array.isArray(manifest.needs)) {
        fail(id, 'needs', 'needs must be an array of module ids')
      } else {
        const needs = []
        for (const [index, need] of manifest.needs.entries()) {
          const where = `needs[${index}]`
          if (typeof need !== 'string' || need === '') fail(id, where, 'must be a module id')
          else if (!moduleIds.has(need)) fail(id, where, `${JSON.stringify(need)} is not a module`)
          else needs.push(need)
        }
        needsById.set(id, needs)
      }
    }
    if ('api' in manifest) {
      if (!Array.isArray(manifest.api)) fail(id, 'api', 'must be an array of strings')
      else {
        for (const [index, name] of manifest.api.entries()) {
          if (typeof name !== 'string' || name === '') fail(id, `api[${index}]`, 'must be a non-empty string')
        }
      }
    }
    for (const name of ['tools', 'toolPrefixes']) {
      if (!(name in manifest)) continue
      if (!Array.isArray(manifest[name])) fail(id, name, 'must be an array of strings')
      else {
        for (const [index, tool] of manifest[name].entries()) {
          if (typeof tool !== 'string' || tool === '') fail(id, `${name}[${index}]`, 'must be a non-empty string')
        }
      }
    }
    for (const name of ['perBot', 'defaultEnabled']) {
      if (name in manifest && typeof manifest[name] !== 'boolean') fail(id, name, 'must be a boolean')
    }
    checkSwitchFields(id, '', manifest)
    if ('switches' in manifest) {
      if (!Array.isArray(manifest.switches)) fail(id, 'switches', 'must be an array of objects')
      else {
        for (const [index, extra] of manifest.switches.entries()) {
          const where = `switches[${index}]`
          if (extra === null || typeof extra !== 'object' || Array.isArray(extra)) fail(id, where, 'must be an object')
          else {
            if (typeof extra.id !== 'string' || !/^anbot:[a-z0-9-]+$/.test(extra.id)) fail(id, `${where}.id`, 'must be an anbot: feature id')
            checkSwitchFields(id, `${where}.`, extra)
            for (const name of ['category', 'perBot', 'defaultEnabled']) {
              if (name === 'category' && 'category' in extra && !CATEGORIES.includes(extra.category)) fail(id, `${where}.category`, `${JSON.stringify(extra.category)} is not one of ${CATEGORIES.join(', ')}`)
              if (name !== 'category' && name in extra && typeof extra[name] !== 'boolean') fail(id, `${where}.${name}`, 'must be a boolean')
            }
          }
        }
      }
    }
    if ('settings' in manifest) {
      const settings = manifest.settings
      if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) fail(id, 'settings', 'must be an object')
    }
  }

  // entry
  const rootFiles = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name)
  const sides = rootFiles.filter(name => SIDE.test(name)).sort()
  const declared = manifest?.entry
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
    fail(id, 'entry', 'entry must be an object like { "host": "host.js", "client": "client.js" }')
  } else {
    const declaredFiles = Object.entries(declared).map(([side, file]) => {
      if (file !== `${side}.js`) fail(id, 'entry', `entry.${side} is ${JSON.stringify(file)}, want ${JSON.stringify(`${side}.js`)}`)
      return file
    })
    if (declaredFiles.toSorted().join(',') !== sides.join(',')) {
      fail(id, 'entry', `on disk ${sides.join(', ') || '(none)'}; the manifest says ${declaredFiles.join(', ') || '(none)'}`)
    }
  }
  for (const name of rootFiles.filter(name => ENTRY.test(name) && !SIDE.test(name))) {
    if (!RE_EXPORT.test(withoutComments(readFileSync(join(dir, name), 'utf8')))) fail(id, 'entry', `the thin entry ${name} is not a pure re-export`)
  }
  for (const name of rootFiles.filter(name => !ENTRY.test(name) && name !== 'module.json' && name !== 'README.md')) {
    fail(id, 'entry', `${name} sits in the module root; only entries, module.json and README.md belong there`)
  }

  // switch
  const found = new Set()
  for (const file of walk(dir)) for (const match of readFileSync(file, 'utf8').matchAll(ID)) found.add(match[0])
  const declaredSwitch = manifest?.switch
  const also = Array.isArray(manifest?.also) ? manifest.also : []
  let gateCount = 0
  if (!('switch' in (manifest ?? {}))) {
    fail(id, 'switch', 'switch is missing; name the feature id or null')
  } else if (declaredSwitch !== null && typeof declaredSwitch !== 'string') {
    fail(id, 'switch', `switch must be a string or null, got ${JSON.stringify(declaredSwitch)}`)
  } else {
    const extraSwitches = Array.isArray(manifest?.switches) ? manifest.switches.map(extra => extra?.id).filter(extra => typeof extra === 'string') : []
    const declaredIds = new Set([...(declaredSwitch === null ? [] : [declaredSwitch]), ...extraSwitches, ...also])
    for (const named of found) if (!declaredIds.has(named)) fail(id, 'switch', `${named} is named by the module's own files but declared nowhere`)
    for (const named of also) if (!found.has(named)) fail(id, 'switch', `also names ${named}, which the module's files do not name`)
    for (const named of [declaredSwitch, ...extraSwitches].filter(feature => typeof feature === 'string')) {
      if (!featureIds.has(named)) fail(id, 'switch', `${named} is not a feature id in host/feature-registry.js; run node scripts/generate-feature-registry.mjs`)
    }
    if (declaredSwitch === null && found.size === 0) gap(id, 'no switch')

    // off
    const off = manifest?.off
    if (!Array.isArray(off)) {
      fail(id, 'off', 'off must be an array of { file, reads, stops }')
    } else {
      gateCount = off.length
      if (declaredSwitch === null && off.length > 0) fail(id, 'off', 'off names gates but the module declares no switch')
      let enforced = declaredSwitch !== null && (found.has(declaredSwitch) || toolOwned.has(declaredSwitch))
      for (const [index, gate] of off.entries()) {
        const where = `off[${index}]`
        if (typeof gate?.file !== 'string' || typeof gate?.reads !== 'string' || typeof gate?.stops !== 'string') {
          fail(id, where, 'a gate needs file, reads and stops')
          continue
        }
        const path = resolve(dir, gate.file)
        const inside = relative(plugin, path)
        if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) || !existsSync(path)) {
          fail(id, where, `${gate.file} does not exist`)
          continue
        }
        const text = readFileSync(path, 'utf8')
        if (!text.includes(gate.reads)) fail(id, where, `${gate.file} does not contain ${JSON.stringify(gate.reads)}`)
        if (!text.includes(gate.stops)) fail(id, where, `${gate.file} does not contain ${JSON.stringify(gate.stops)}`)
        if (declaredSwitch !== null) {
          if (!gate.reads.includes(declaredSwitch)) fail(id, where, `the gate does not read ${declaredSwitch}`)
          else enforced = true
        }
      }
      if (typeof declaredSwitch === 'string') {
        if (!enforced) fail(id, 'off', `${declaredSwitch} is declared, but no gate, no read in the module and no toolPrefixes enforce it`)
        else if (gateCount === 0 && toolOwned.has(declaredSwitch)) gap(id, `${declaredSwitch} hides the module's tools by name; its entry is still installed`)
      }
    }
  }
}

// A need may only point at a module that exists, so every edge here is inside the tree.
const settled = new Set()
const seenCycles = new Set()
const walkNeeds = (id, path) => {
  if (settled.has(id)) return
  const at = path.indexOf(id)
  if (at !== -1) {
    const cycle = [...path.slice(at), id]
    const key = cycle.slice(0, -1).sort().join(',')
    if (!seenCycles.has(key)) {
      seenCycles.add(key)
      fail(cycle[0], 'needs', `form a cycle: ${cycle.join(' -> ')}`)
    }
    return
  }
  for (const next of needsById.get(id) ?? []) walkNeeds(next, [...path, id])
  settled.add(id)
}
for (const id of modules) walkNeeds(id, [])

// The generated registry is what index.js installs: every module with a host entry once, in an
// order its manifest's needs allow.
if (rootArg === null) {
  const text = existsSync(REGISTRY) ? readFileSync(REGISTRY, 'utf8').replace(/\r\n/g, '\n') : null
  if (text === null) {
    fail('module-registry.js', 'registry', 'is missing; run node scripts/generate-module-registry.mjs')
  } else {
    const installed = new Map()
    for (const [index, row] of [...text.matchAll(/^\s*\["([^"]+)","([^"]+)","([^"]+)"\],?$/gm)].entries()) {
      const id = row[1]
      if (id !== 'core' && !moduleIds.has(id)) fail(id, 'registry', 'is installed, but it is not a module')
      const list = installed.get(id) ?? []
      list.push(index)
      installed.set(id, list)
    }
    for (const id of modules) {
      const times = installed.get(id)?.length ?? 0
      const host = manifestById.get(id)?.entry?.host
      if (HOST_LIBRARIES.includes(id)) {
        if (times > 0) fail(id, 'registry', 'is a host library, but the registry installs it')
      } else if (host !== undefined && times === 0) {
        fail(id, 'registry', 'declares a host entry, but the registry does not install it; run node scripts/generate-module-registry.mjs')
      } else if (host === undefined && times > 0) {
        fail(id, 'registry', 'is installed, but its manifest declares no host entry')
      }
    }
    for (const [id, needs] of needsById) {
      const self = installed.get(id) ?? []
      if (self.length === 0) continue
      for (const need of needs) {
        const target = installed.get(need) ?? []
        if (target.length === 0) continue
        if (Math.max(...target) >= Math.min(...self)) fail(id, 'registry', `needs ${need}, but the registry installs ${need} after it`)
      }
    }
  }
}

const kinds = new Map()
for (const { id, kind, detail } of gaps) {
  const entry = kinds.get(kind) ?? { modules: new Set(), lines: [] }
  entry.modules.add(id)
  entry.lines.push(detail === '' ? id : `${id} (${detail})`)
  kinds.set(kind, entry)
}
const via = modules.reduce((total, id) => total + (viaPublic.get(id) ?? 0), 0)
console.log(`module manifests: ${modules.length} modules, ${failures.length} failed, ${count(warnings.length, 'warning')}, ${gaps.length} gaps in ${kinds.size} kinds; cross-module imports through a public entry: ${via}`)
for (const line of warnings) console.log(`  WARN ${line}`)
for (const line of failures.slice(0, 80)) console.log(`  FAIL ${line}`)
if (failures.length > 80) console.log(`  ... ${failures.length - 80} more failures`)
for (const [kind, entry] of kinds) console.log(`  gap  ${kind} (${entry.modules.size} modules)${showGaps ? ': ' + entry.lines.join(', ') : ''}`)
const bad = failures.length > 0 || (strict && gaps.length > 0)
console.log(bad ? 'module manifests: RED' : 'module manifests: ok')
process.exit(bad ? 1 : 0)
