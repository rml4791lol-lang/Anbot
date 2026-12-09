// Checks the links between feature modules (t235). Every module under src/features/<id>/ has
// public entries: host.js (host side), shared.js (client files the host also loads) and client.js
// (client side). A host-side file reaches another module only through its host.js or shared.js.
// A client-side file may import another module's file directly (so a unit test of one client file
// does not load a whole module's UI), but only names that module lists in its client.js.
// Run: node scripts/check-module-links.mjs   (exit 1 on a link that breaks the rule)
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve } from 'node:path'
const SRC = resolve(import.meta.dirname, '..', 'src'), FE = join(SRC, 'features')
const files = []
const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : /\.(m?js)$/.test(n) && files.push(p) } }
walk(SRC)
const modOf = p => { const r = relative(SRC, p).split('/'); return r[0] === 'features' ? r[1] : 'core' }
const sideOf = p => { const r = relative(SRC, p).split('/'); return r[0] === 'features' ? (r.length > 3 ? r[2] : 'entry') : r[0] }
const isEntry = p => { const r = relative(FE, p).split('/'); return !r[0].startsWith('..') && r.length === 2 && /^(host|client|shared)\.js$/.test(r[1]) }
const declared = new Map()
for (const id of readdirSync(FE)) for (const e of ['client.js', 'shared.js', 'host.js']) {
  const E = join(FE, id, e); if (!existsSync(E)) continue
  for (const m of readFileSync(E, 'utf8').matchAll(/export\s+(\*\s+as\s+\w+|\{([^}]*)\})\s+from\s+'([^']+)'/g)) {
    const file = resolve(dirname(E), m[3]); const set = declared.get(file) ?? new Set(); declared.set(file, set)
    if (m[1].startsWith('*')) set.add('*'); else for (const s of m[2].split(',')) { const o = s.trim().split(/\s+as\s+/)[0]; if (o) set.add(o) }
  }
}
const ST = /^(import|export)\s+(?!\()([^;'"]*?)\s+from\s+(['"])(\.\.?\/[^'"]+)\3/gm
const bad = []; let viaEntry = 0, declaredDirect = 0
for (const F of files) {
  if (isEntry(F)) continue
  const a = modOf(F), text = readFileSync(F, 'utf8')
  for (const m of text.matchAll(ST)) {
    let T = resolve(dirname(F), m[4]); if (!existsSync(T) && existsSync(T + '.js')) T += '.js'
    const b = modOf(T); if (b === a || b === 'core') continue
    if (isEntry(T)) { viaEntry++; continue }
    if (sideOf(F) !== 'client') { bad.push(relative(SRC, F) + ' -> ' + relative(SRC, T) + ' (host side must use the entry)'); continue }
    const set = declared.get(T) ?? new Set(); const clause = m[2].trim()
    const names = []
    const def = clause.match(/^([\w$]+)\s*(,|$)/); if (def) names.push('default')
    if (/\*\s+as\s+/.test(clause)) names.push('*')
    const br = clause.match(/\{([^}]*)\}/); if (br) for (const s of br[1].split(',')) { const o = s.trim().split(/\s+as\s+/)[0]; if (o) names.push(o) }
    const missing = names.filter(n => !set.has(n) && !(n === 'default' && [...set].some(x => x === 'default')))
    if (missing.length) bad.push(relative(SRC, F) + ' -> ' + relative(SRC, T) + ' not declared: ' + missing.join(', '))
    else declaredDirect++
  }
}
console.log('module links: via entry ' + viaEntry + ', client direct to declared exports ' + declaredDirect + ', broken ' + bad.length)
for (const b of bad.slice(0, 40)) console.log('  ' + b)
process.exit(bad.length ? 1 : 0)
