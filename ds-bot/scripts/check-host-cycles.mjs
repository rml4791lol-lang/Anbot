// Checks that the host side of the modules has no dependency cycle (t237). A cycle in the
// host means a plugin cannot be loaded, unloaded or reasoned about on its own: two modules
// would each need the other to be evaluated first.
//
// Files counted: the server side of every module (src/features/<id>/host*/**) and the shared
// core (src/host/** and src/shared/**). The browser side is checked on its own.
//
// A cycle is reported at both grains, so neither can hide behind the other:
//   file    one file needs another that needs the first
//   module  one module (or one core file) needs another that needs the first
// Run: node scripts/check-host-cycles.mjs
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve, sep } from 'node:path'

const SRC = resolve(import.meta.dirname, '..', 'src')
const files = []
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(m?js)$/.test(n)) files.push(p) } }
walk(SRC)

const rel = (p) => relative(SRC, p).split(sep).join('/')
const isHostSide = (p) => {
  const r = rel(p).split('/')
  if (r[0] === 'host' || r[0] === 'shared') return true
  if (r[0] !== 'features') return false
  const rest = r.slice(2).join('/')
  return /^host(\.[\w.-]+)?\.js$/.test(rest) || /^shared(\.[\w.-]+)?\.js$/.test(rest) || rest.startsWith('host/') || rest.startsWith('shared/')
}
// A module node is the feature folder; the shared core is one node per file, so a cycle
// between two core files is named by the files themselves.
const nodeOf = (p) => { const r = rel(p).split('/'); return r[0] === 'features' ? 'features/' + r[1] : rel(p) }

const LINK = /^(?:import|export)\s+([^;'"]*?)\s+from\s+(['"])(\.\.?\/[^'"]+)\2/gm
const resolveSpec = (from, spec) => {
  const t = resolve(dirname(from), spec)
  for (const c of [t, t + '.js', t + '.mjs', join(t, 'index.js')]) if (existsSync(c) && statSync(c).isFile()) return c
  return null
}

const nodes = files.filter(isHostSide)
const edges = []
for (const f of nodes) {
  const text = readFileSync(f, 'utf8')
  for (const m of text.matchAll(LINK)) {
    const t = resolveSpec(f, m[3])
    if (t !== null && isHostSide(t)) edges.push([f, t])
  }
}

// Tarjan: every cycle is one strongly connected component of more than one node.
function cycles(list, keyOf) {
  const adj = new Map(list.map((n) => [n, new Set()]))
  for (const [a, b] of edges) {
    const from = keyOf(a), to = keyOf(b)
    if (from !== to) adj.get(from)?.add(to)
  }
  let index = 0
  const stack = [], onStack = new Set(), at = new Map(), low = new Map(), found = []
  const visit = (v) => {
    at.set(v, index); low.set(v, index); index += 1
    stack.push(v); onStack.add(v)
    for (const w of adj.get(v) ?? []) {
      if (!at.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))) }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), at.get(w)))
    }
    if (low.get(v) !== at.get(v)) return
    const component = []
    let w
    do { w = stack.pop(); onStack.delete(w); component.push(w) } while (w !== v)
    if (component.length > 1) found.push(component)
  }
  for (const n of adj.keys()) if (!at.has(n)) visit(n)
  return found
}

const fileCycles = cycles(nodes, (p) => p)
const moduleNodes = [...new Set(nodes.map(nodeOf))]
const moduleCycles = cycles(moduleNodes, nodeOf)

console.log('host side: ' + nodes.length + ' files, ' + moduleNodes.length + ' nodes')
console.log('cycles: ' + fileCycles.length + ' by file, ' + moduleCycles.length + ' by module')
for (const c of moduleCycles) console.log('  module cycle: ' + c.sort().join(', '))
for (const c of fileCycles) console.log('  file cycle: ' + c.map(rel).sort().join(', '))
process.exit(fileCycles.length === 0 && moduleCycles.length === 0 ? 0 : 1)
