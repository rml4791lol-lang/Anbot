// Checks that the browser side of the modules has no dependency cycle. A cycle in the browser
// half means two modules must each be evaluated before the other, so neither can be loaded,
// unloaded or reasoned about on its own.
//
// Files counted: the browser side of every module (src/features/<id>/client*), the shared
// core (src/shared/**) and the shell (src/client/**). The server side is checked on its own
// by check-host-cycles.mjs.
//
// A cycle is reported at both grains, so neither can hide behind the other:
//   file    one file needs another that needs the first
//   module  one module (or one shell/core node) needs another that needs the first
//
// The shell is the part of src/client that reaches a module's browser side (index.js,
// cells.js, overlays.js, widget-cell.js, header.js, team-actions.js). It is the composition
// root: it imports the modules, so a module importing it back is a cycle. The rest of
// src/client is one leaf node, and shared/ is another.
// Run: node scripts/check-client-cycles.mjs
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve, sep } from 'node:path'

const SRC = resolve(import.meta.dirname, '..', 'src')
const files = []
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(m?js)$/.test(n)) files.push(p)
  }
}
walk(SRC)

const rel = (p) => relative(SRC, p).split(sep).join('/')
// The browser half of a file, or nothing: 'client' (a module's browser side or the shell),
// 'shared' (a module's shared side or src/shared) or 'other' (the server side).
const sideOf = (p) => {
  const r = rel(p).split('/')
  if (r[0] === 'client') return 'client'
  if (r[0] === 'shared') return 'shared'
  if (r[0] !== 'features') return 'other'
  const rest = r.slice(2).join('/')
  if (/^client(\.[\w.-]+)?\.js$/.test(rest) || rest.startsWith('client/')) return 'client'
  if (/^shared(\.[\w.-]+)?\.js$/.test(rest) || rest.startsWith('shared/')) return 'shared'
  return 'other'
}
const moduleOf = (p) => { const r = rel(p).split('/'); return r[0] === 'features' ? r[1] : '@' + r[0] }

const LINK = /^(?:import|export)\s+([^;'"]*?)\s+from\s+(['"])(\.\.?\/[^'"]+)\2/gm
const resolveSpec = (from, spec) => {
  const t = resolve(dirname(from), spec)
  for (const c of [t, t + '.js', t + '.mjs', join(t, 'index.js')]) if (existsSync(c) && statSync(c).isFile()) return c
  return null
}

const nodes = files.filter((p) => sideOf(p) !== 'other')
const filesOf = new Set(nodes)
const edges = []
for (const f of nodes) {
  const text = readFileSync(f, 'utf8')
  for (const m of text.matchAll(LINK)) {
    const t = resolveSpec(f, m[3])
    if (t !== null && filesOf.has(t)) edges.push([f, t])
  }
}

// The shell: the files of src/client that reach a module's browser side, directly or through
// another shell file. Every other core file is a leaf, because no module imports it back.
const into = new Map(nodes.map((p) => [p, new Set()]))
for (const [a, b] of edges) into.get(b)?.add(a)
const shell = new Set()
const queue = nodes.filter((p) => rel(p).startsWith('features/') && sideOf(p) === 'client')
for (const p of queue) shell.add(p)
while (queue.length > 0) {
  const p = queue.pop()
  for (const u of into.get(p) ?? []) {
    if (rel(u).startsWith('client/') && !shell.has(u)) { shell.add(u); queue.push(u) }
  }
}
const nodeOf = (p) => {
  if (!rel(p).startsWith('client/')) return moduleOf(p)
  return shell.has(p) ? '@client-shell' : '@client-core'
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
const fileEdges = new Set(edges.map(([a, b]) => a + '\u0000' + b)).size
const moduleEdges = new Set(edges.map(([a, b]) => nodeOf(a) + '\u0000' + nodeOf(b)).filter((k) => k.split('\u0000')[0] !== k.split('\u0000')[1])).size

console.log('client side: ' + nodes.length + ' files, ' + moduleNodes.length + ' nodes')
console.log('edges: ' + fileEdges + ' by file, ' + moduleEdges + ' by module')
console.log('cycles: ' + fileCycles.length + ' by file, ' + moduleCycles.length + ' by module')
for (const c of moduleCycles) console.log('  module cycle: ' + c.sort().join(', '))
for (const c of fileCycles) console.log('  file cycle: ' + c.map(rel).sort().join(', '))
process.exit(fileCycles.length === 0 && moduleCycles.length === 0 ? 0 : 1)
