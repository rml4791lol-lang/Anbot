// Assemble the seed that ships beside the asar: the Bot team package plus the dependencies it
// runs on. `npm pack` leaves node_modules out, and Node cannot reach into the app's asar for a
// package that lives outside it, so the seed has to be a complete install, not a tarball.
//
//   node scripts/build-plugin-seed.mjs [--force]
//
// The result is app/build/plugin-seed/, which electron-builder carries to resources/ds-bot-seed.
// Source maps and type declarations are dropped from it: nothing at run time reads them, and the
// asar leaves them out for the same reason (electron-builder.yml, `!**/*.map`).
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyInstall } from '../src/plugin-source.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const SEED_DIR = join(here, '..', 'build', 'plugin-seed')

/**
 * The @deepseek-ai packages the team has to carry, at the versions the installation carries.
 *
 * DSH supplies a bundle outside the asar only the @deepseek-ai packages its manifest lists as
 * peers (dsh-app-boot/src/profile-resolution/resolver.ts, readPeerNames: the name has to appear
 * in the importing package's peerDependencies). A package the team lists as a dependency is
 * therefore not supplied, and has to travel with the team. --legacy-peer-deps leaves that
 * dependency's own peer closure out as well, so all five are named here.
 *
 * Every version is the one the app installs, which is the DSH the team runs on. Re-check them
 * after a DSH upgrade; a differing one ships a second copy of the plugin system:
 *
 *   cd app && node -e "for (const n of ['cordis-plugin-include','cordis-plugin-loader',
 *     'cordis','cosmokit','schemastery']) console.log(n,
 *     require('./node_modules/@deepseek-ai/' + n + '/package.json').version)"
 */
/**
 * What only a type checker or a debugger opens. They were 19.6 MB of the 67.8 MB seed, which is
 * copied into the user's data directory on first start and then read by Node alone.
 */
const BUILD_ONLY = /\.(?:map|d\.ts|d\.mts|d\.cts)$/u

/**
 * Remove source maps and type declarations below a directory.
 * @param {string} root
 * @returns {number} how many files were removed
 */
export function stripBuildOnlyFiles(root) {
  let removed = 0
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) { removed += stripBuildOnlyFiles(path); continue }
    if (!BUILD_ONLY.test(entry.name)) continue
    rmSync(path, { force: true })
    removed += 1
  }
  return removed
}

/**
 * Every file below a directory, as a path relative to it with forward slashes. A directory that
 * is not there has no files.
 * @param {string} root
 * @returns {string[]}
 */
function listFiles(root) {
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const files = []
  for (const entry of entries) {
    if (entry.isDirectory()) files.push(...listFiles(join(root, entry.name)).map(file => `${entry.name}/${file}`))
    else if (!BUILD_ONLY.test(entry.name)) files.push(entry.name)
  }
  return files
}

/**
 * The plugin's own feature modules, which the seed has to carry. `npm pack` follows the files
 * whitelist in ds-bot/package.json, and a directory that is not listed there is dropped without a
 * word: the seed installs, and the plugin then fails on its first import of a feature module.
 * @param {string} source the plugin's package directory in the checkout
 * @param {string} installed the plugin's package directory in the seed
 * @returns {number} how many feature files the seed carries
 */
export function verifyFeatureSources(source, installed) {
  const expected = listFiles(join(source, 'src', 'features'))
  const carried = new Set(listFiles(join(installed, 'src', 'features')))
  const missing = expected.filter(file => !carried.has(file))
  if (missing.length > 0) {
    throw new Error(`plugin seed: ${missing.length} of ${expected.length} src/features files are missing from the seed (${missing.slice(0, 3).join(', ')}); list "src/features/" in the files whitelist of ds-bot/package.json`)
  }
  return carried.size
}

export const TEAM_DEEPSEEK_DEPS = {
  // The one @deepseek-ai dependency of the team: ds-bot/package.json pins this version, and that
  // pin is the source of truth (it is what the tests compare this entry with).
  '@deepseek-ai/cordis-plugin-include': '1.1.0',
  // Peer of cordis-plugin-include: the version installed at app/node_modules/@deepseek-ai.
  '@deepseek-ai/cordis-plugin-loader': '1.1.0',
  // The plugin system itself, a peer of cordis-plugin-include and a `*` peer of the team: the
  // version installed at app/node_modules/@deepseek-ai has to match, or two copies coexist.
  '@deepseek-ai/cordis': '4.1.0',
  // Dependency of cordis, at the same range cordis itself declares.
  '@deepseek-ai/cosmokit': '^1.9.0',
  // Dependency of cordis, at the version installed at app/node_modules/@deepseek-ai.
  '@deepseek-ai/schemastery': '3.19.0',
}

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
    .update(JSON.stringify({ format: 4, name: manifest.name, version: manifest.version, dependencies: manifest.dependencies ?? {} }))
    .digest('hex')
}

/**
 * Whether the seed on disk was built from this plugin and still runs.
 * @param {string} seedDir
 * @param {{ name: string, version: string, dependencies?: Record<string, string> }} manifest
 * @param {string} source the plugin's package directory in the checkout
 * @param {{ exists?: (path: string) => boolean, readFile?: (path: string, encoding: 'utf8') => string }} [io]
 * @returns {boolean}
 */
export function seedReusable(seedDir, manifest, source, { exists = existsSync, readFile = readFileSync } = {}) {
  try {
    if (JSON.parse(readFile(join(seedDir, '.seed.json'), 'utf8'))?.digest !== seedDigest(manifest)) return false
  } catch {
    return false
  }
  try {
    const installed = join(seedDir, 'node_modules', manifest.name)
    verifyInstall(installed)
    // A seed built before the whitelist covered src/features digests the same and installs fine,
    // so it would be kept although the plugin cannot import its own modules.
    verifyFeatureSources(source, installed)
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
  if (!force && seedReusable(seedDir, manifest, source)) {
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
      dependencies: { [manifest.name]: `file:./${filename}`, ...TEAM_DEEPSEEK_DEPS },
    }, undefined, 2)}\n`)
    // --legacy-peer-deps: the @deepseek-ai peers of the team are the installation's, which DSH
    // gives it at run time; installing them would drag a second copy of DSH into the seed (and
    // their ranges conflict with each other, which npm refuses). What the team does not get from
    // the installation is its own @deepseek-ai dependency and that dependency's closure: those
    // are in TEAM_DEEPSEEK_DEPS and stay in the seed.
    run(npm.command, [...npm.lead, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--install-links', '--no-package-lock', '--legacy-peer-deps'], {
      cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    })
    const dropped = stripBuildOnlyFiles(join(project, 'node_modules'))
    const installed = verifyInstall(join(project, 'node_modules', manifest.name))
    if (installed.version !== manifest.version) throw new Error(`plugin seed: installed ${installed.version}, expected ${manifest.version}`)
    const features = verifyFeatureSources(source, join(project, 'node_modules', manifest.name))
    writeFileSync(join(project, '.seed.json'), `${JSON.stringify({ digest: seedDigest(manifest), version: manifest.version, package: manifest.name }, undefined, 2)}\n`)
    rmSync(seedDir, { recursive: true, force: true })
    renameSync(project, seedDir)
    log.info(`plugin seed: ${seedDir} (ds-bot ${installed.version}, ${String(dropped)} build-only files dropped, ${features} src/features files)`)
    return seedDir
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  buildPluginSeed({ force: process.argv.includes('--force') })
}
