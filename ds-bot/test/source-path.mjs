// Where a source file lives after the t235 split: the shared core keeps src/client and src/host,
// and every feature module keeps its own files in src/features/<id>/client and src/features/<id>/host.
// Tests that read or bundle a source file by its name find it here instead of assuming src/client.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const PLUGIN = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SRC = join(PLUGIN, 'src')
export function sideDirs(side) {
  const out = [join(SRC, side)]
  for (const id of readdirSync(join(SRC, 'features')).sort()) {
    const dir = join(SRC, 'features', id, side)
    if (existsSync(dir) && statSync(dir).isDirectory()) out.push(dir)
  }
  return out
}
export function sourcePath(side, name) {
  for (const dir of sideDirs(side)) { const path = join(dir, name); if (existsSync(path)) return path }
  return join(SRC, side, name)
}
export const clientPath = name => sourcePath('client', name)
export const hostPath = name => sourcePath('host', name)
// Every .js file of one side (core and all modules), as absolute paths.
export function sideFiles(side) {
  return sideDirs(side).flatMap(dir => readdirSync(dir).filter(name => name.endsWith('.js')).map(name => join(dir, name)))
}
