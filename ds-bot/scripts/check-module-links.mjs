// Checks the links between feature modules (t235). Every module under src/features/<id>/ has
// public entries:
//   host.js / client.js / shared.js  — catalogs
 //   host.<file>.js / client.<file>.js / shared.<file>.js — thin one-file entries
// A file in module A may import module B only through B's public entries (never B's
 // host/ or client/ implementation files). Thin client.<file>.js entries exist so loading
// one symbol does not evaluate the whole module (ESM evaluates every re-export of a barrel).
// Run: node scripts/check-module-links.mjs
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve } from 'node:path'
const SRC = resolve(import.meta.dirname, '..', 'src'), FE = join(SRC, 'features')
// The generated registry's job is to install feature modules from their internals.
const REGISTRY = join(SRC, 'host', 'module-registry.js')
const files = []
const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(m?js)$/.test(n)) files.push(p) } }
walk(SRC)
const modOf = p => { const r = relative(SRC, p).split('/'); return r[0] === 'features' ? r[1] : 'core' }
const isPublic = p => {
  const r = relative(FE, p).split('/')
  if (r[0].startsWith('..') || r.length !== 2) return false
  return /^(host|client|shared)(\.[\w.-]+)?\.js$/.test(r[1])
}
const ST = /^(import|export)\s+(?!\()([^;'"]*?)\s+from\s+(['"])(\.\.?\/[^'"]+)\3/gm
const bad = []; let via = 0
for (const F of files) {
  if (isPublic(F) || F === REGISTRY) continue
  const a = modOf(F), text = readFileSync(F, 'utf8')
  for (const m of text.matchAll(ST)) {
    let T = resolve(dirname(F), m[4]); if (!existsSync(T) && existsSync(T + '.js')) T += '.js'
    if (!existsSync(T)) continue
    const b = modOf(T); if (b === a || b === 'core') continue
    if (isPublic(T)) { via++; continue }
    bad.push(relative(SRC, F) + ' -> ' + relative(SRC, T))
  }
}
console.log('module links: via public entry ' + via + ', broken ' + bad.length)
for (const b of bad.slice(0, 40)) console.log('  ' + b)
process.exit(bad.length ? 1 : 0)
