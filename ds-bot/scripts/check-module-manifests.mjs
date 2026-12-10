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
//   node scripts/check-module-manifests.mjs [--strict] [--gaps]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const plugin = resolve(import.meta.dirname, '..')
const SRC = join(plugin, 'src')
const FE = join(SRC, 'features')
const strict = process.argv.includes('--strict')
const showGaps = process.argv.includes('--gaps')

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
  const parts = relative(SRC, path).split('/')
  return parts[0] === 'features' ? parts[1] : 'core'
}
const isPublic = (path) => {
  const parts = relative(FE, path).split('/')
  return parts.length === 2 && !parts[0].startsWith('..') && ENTRY.test(parts[1])
}

// What the feature registry knows: every id, and the ones whose tools the runtime hides.
const featureLines = readFileSync(join(SRC, 'host', 'feature-plugins.js'), 'utf8').split('\n').filter(line => /^\s*\{\s*id:\s*'anbot:/.test(line))
const featureIdOf = line => line.match(/id:\s*'(anbot:[a-z0-9-]+)'/)[1]
const featureIds = new Set(featureLines.map(featureIdOf))
const toolPrefixed = new Set(featureLines.filter(line => line.includes('toolPrefixes:')).map(featureIdOf))

const modules = readdirSync(FE, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
const failures = []
const gaps = []
const fail = (id, item, message) => failures.push(`${id}: ${item}: ${message}`)
const gap = (id, kind, detail = '') => gaps.push({ id, kind, detail })

// Links first: what every file outside a module imports from it.
const importers = [...walk(SRC), ...ROOTS.map(name => join(plugin, name)).filter(existsSync)]
const viaPublic = new Map()
for (const file of importers) {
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
    const declaredIds = new Set([...(declaredSwitch === null ? [] : [declaredSwitch]), ...also])
    for (const named of found) if (!declaredIds.has(named)) fail(id, 'switch', `${named} is named by the module's own files but declared nowhere`)
    for (const named of also) if (!found.has(named)) fail(id, 'switch', `also names ${named}, which the module's files do not name`)
    if (declaredSwitch !== null && !featureIds.has(declaredSwitch)) fail(id, 'switch', `${declaredSwitch} is not a feature id in host/feature-plugins.js`)
    if (declaredSwitch === null && found.size === 0) gap(id, 'no switch')

    // off
    const off = manifest?.off
    if (!Array.isArray(off)) {
      fail(id, 'off', 'off must be an array of { file, reads, stops }')
    } else {
      gateCount = off.length
      if (declaredSwitch === null && off.length > 0) fail(id, 'off', 'off names gates but the module declares no switch')
      let enforced = declaredSwitch !== null && (found.has(declaredSwitch) || toolPrefixed.has(declaredSwitch))
      for (const [index, gate] of off.entries()) {
        const where = `off[${index}]`
        if (typeof gate?.file !== 'string' || typeof gate?.reads !== 'string' || typeof gate?.stops !== 'string') {
          fail(id, where, 'a gate needs file, reads and stops')
          continue
        }
        const path = resolve(dir, gate.file)
        if (!path.startsWith(`${plugin}/`) || !existsSync(path)) {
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
        else if (gateCount === 0 && toolPrefixed.has(declaredSwitch)) gap(id, `${declaredSwitch} hides the module's tools by prefix; its entry is still installed`)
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
console.log(`module manifests: ${modules.length} modules, ${failures.length} failed, ${gaps.length} gaps in ${kinds.size} kinds; cross-module imports through a public entry: ${via}`)
for (const line of failures.slice(0, 80)) console.log(`  FAIL ${line}`)
if (failures.length > 80) console.log(`  ... ${failures.length - 80} more failures`)
for (const [kind, entry] of kinds) console.log(`  gap  ${kind} (${entry.modules.size} modules)${showGaps ? ': ' + entry.lines.join(', ') : ''}`)
const bad = failures.length > 0 || (strict && gaps.length > 0)
console.log(bad ? 'module manifests: RED' : 'module manifests: ok')
process.exit(bad ? 1 : 0)
