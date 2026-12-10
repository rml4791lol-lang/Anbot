// Assemble the seed that ships beside the asar: the Bot team package plus the dependencies it
// runs on. `npm pack` leaves node_modules out, and Node cannot reach into the app's asar for a
// package that lives outside it, so the seed has to be a complete install, not a tarball.
//
//   node scripts/build-plugin-seed.mjs [--force]
//
// The result is app/build/plugin-seed/, which electron-builder carries to resources/ds-bot-seed.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyInstall } from '../src/plugin-source.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const SEED_DIR = join(here, '..', 'build', 'plugin-seed')

/** npm is npm.cmd on Windows, which a shell-less spawn cannot find. */
function npmInvocation() {
  const cli = process.env.npm_execpath
  if (cli !== undefined && cli.endsWith('.js')) return { command: process.execPath, lead: [cli] }
  return { command: process.platform === 'win32' ? 'npm.cmd' : 'npm', lead: [] }
}

/**
 * What the seed must contain, as one digest: the plugin's identity and the dependencies it asks
 * for. A change to either makes a seed from an earlier build unusable.
 * @param {{ name: string, version: string, dependencies?: Record<string, string> }} manifest
 * @returns {string} hexadecimal sha256
 */
export function seedDigest(manifest) {
  return createHash('sha256')
    // Bump format when the seed's layout changes: an older seed would still carry the old one.
    .update(JSON.stringify({ format: 2, name: manifest.name, version: manifest.version, dependencies: manifest.dependencies ?? {} }))
    .digest('hex')
}

/**
 * Whether the seed on disk was built from this plugin and still runs.
 * @param {string} seedDir
 * @param {{ name: string, version: string, dependencies?: Record<string, string> }} manifest
 * @param {{ exists?: (path: string) => boolean, readFile?: (path: string, encoding: 'utf8') => string }} [io]
 * @returns {boolean}
 */
export function seedReusable(seedDir, manifest, { exists = existsSync, readFile = readFileSync } = {}) {
  try {
    if (JSON.parse(readFile(join(seedDir, '.seed.json'), 'utf8'))?.digest !== seedDigest(manifest)) return false
  } catch {
    return false
  }
  try {
    verifyInstall(join(seedDir, 'node_modules', manifest.name))
    return true
  } catch {
    return false
  }
}

/**
 * Build the seed, or keep the one that is already right.
 * @param {{ appDir?: string, seedDir?: string, force?: boolean, run?: typeof execFileSync, log?: Console }} [options]
 * @returns {string} the seed directory
 */
export function buildPluginSeed({ appDir = join(here, '..'), seedDir = SEED_DIR, force = false, run = execFileSync, log = console } = {}) {
  const source = resolve(appDir, '..', 'ds-bot')
  const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
  if (!force && seedReusable(seedDir, manifest)) {
    log.info(`plugin seed: keeping ${seedDir} (ds-bot ${manifest.version})`)
    return seedDir
  }
  // Staged inside build/ so the finished tree can be renamed into place: a rename across file
  // systems fails, and a half-written seed must never look usable.
  const staging = join(appDir, 'build', `.plugin-seed-${randomUUID()}`)
  const packDir = join(staging, 'pack')
  const project = join(staging, 'project')
  const npm = npmInvocation()
  try {
    mkdirSync(packDir, { recursive: true })
    mkdirSync(project, { recursive: true })
    const packed = JSON.parse(run(npm.command, [...npm.lead, 'pack', '--json', '--pack-destination', packDir], {
      cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }))
    const filename = Array.isArray(packed) ? packed[0]?.filename : packed?.filename
    if (typeof filename !== 'string' || filename === '') throw new Error('plugin seed: npm pack returned no filename')
    cpSync(join(packDir, filename), join(project, filename))
    writeFileSync(join(project, 'package.json'), `${JSON.stringify({
      name: 'anbot-plugin-seed',
      private: true,
      // A file: dependency installed with --install-links is copied in, not linked, so the seed
      // is one tree that can be copied to the data directory as it is.
      dependencies: { [manifest.name]: `file:./${filename}` },
    }, undefined, 2)}\n`)
    // --legacy-peer-deps: the team's @deepseek-ai/* peers are the installation's, which DSH gives
    // it at run time; installing them here would drag a second copy of DSH into the seed (and
    // their ranges conflict with each other, which npm refuses).
    run(npm.command, [...npm.lead, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--install-links', '--no-package-lock', '--legacy-peer-deps'], {
      cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    })
    // @deepseek-ai/* belongs to the installation: DSH resolves those for the plugin from the
    // asar, so a copy here would import its own peers (which are not installed, and must not be:
    // that is a second DSH) or shadow the installation's version.
    rmSync(join(project, 'node_modules', '@deepseek-ai'), { recursive: true, force: true })
    const installed = verifyInstall(join(project, 'node_modules', manifest.name))
    if (installed.version !== manifest.version) throw new Error(`plugin seed: installed ${installed.version}, expected ${manifest.version}`)
    writeFileSync(join(project, '.seed.json'), `${JSON.stringify({ digest: seedDigest(manifest), version: manifest.version, package: manifest.name }, undefined, 2)}\n`)
    rmSync(seedDir, { recursive: true, force: true })
    renameSync(project, seedDir)
    log.info(`plugin seed: ${seedDir} (ds-bot ${installed.version})`)
    return seedDir
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  buildPluginSeed({ force: process.argv.includes('--force') })
}
