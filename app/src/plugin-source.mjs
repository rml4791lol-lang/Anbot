// Where the Bot team runs from: the copy in the app's data directory when it is usable and is the
// version this app ships, the seed that shipped beside the asar otherwise. Both are self-contained
// trees — the package plus the dependencies it needs beside it — because DSH resolves a profile
// bundle by path and Node then looks for that package's dependencies next to it, and inside the
// app those live in the asar, which nothing outside it can reach. DSH supplies the @deepseek-ai/*
// peers itself.
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

export const PLUGIN_NAME = 'ds-bot'
export const SEED_NAME = 'ds-bot-seed'
export const POINTERS_FILE = 'pointers.json'
const PLUGINS_DIR = 'plugins'

// The packages the team imports itself. DSH supplies the @deepseek-ai packages the team lists as
// peers; everything else comes with the plugin, and a copy that lost it would mount and then fail
// on first use. @deepseek-ai/cordis-plugin-include is a dependency, not a peer, so DSH does not
// supply it: it ships in the plugin's own node_modules, and its absence is the mistake this list
// is here to catch before the team is mounted rather than after.
export const RUNTIME_DEPS = [
  'playwright-core', 'ws', 'undici', 'mailparser', 'nodemailer', 'imapflow',
  'jpeg-js', 'pngjs', 'semver', 'js-yaml', 'deep-view',
  '@modelcontextprotocol/client',
  '@deepseek-ai/cordis-plugin-include',
]

/**
 * The seed beside the asar, or the checkout's own package while developing.
 * @param {{ resourcesPath?: string, here?: string, exists?: (path: string) => boolean }} [where]
 * @returns {string | undefined} the directory to read the seed from
 */
export function pluginSeedDir({ resourcesPath, here, exists = existsSync } = {}) {
  const candidates = []
  // Packaged: resources/ds-bot-seed.
  if (typeof resourcesPath === 'string' && resourcesPath !== '') candidates.push(join(resourcesPath, SEED_NAME))
  // The same place through this file's own location: app/src → the app's resources, in an asar
  // or beside it. A checkout instead has the package in its node_modules, dependencies hoisted
  // one level up by npm.
  if (typeof here === 'string' && here !== '') {
    candidates.push(join(here, '..', '..', SEED_NAME))
    candidates.push(join(here, '..', 'node_modules', PLUGIN_NAME))
  }
  return candidates.find(candidate => exists(candidate))
}

/**
 * The seed's own package directory. A packaged seed is an installed project
 * (node_modules/ds-bot with the dependencies beside it); a checkout's package has them hoisted
 * one level up, so it is used where it lies rather than copied.
 * @param {{ seedRoot?: string, exists?: (path: string) => boolean }} [where]
 * @returns {{ root: string, dir: string, selfContained: boolean } | undefined}
 */
export function seedPackage({ seedRoot, exists = existsSync } = {}) {
  if (seedRoot === undefined) return undefined
  const nested = join(seedRoot, 'node_modules', PLUGIN_NAME)
  if (exists(join(nested, 'package.json'))) return { root: seedRoot, dir: nested, selfContained: true }
  if (exists(join(seedRoot, 'package.json'))) return { root: seedRoot, dir: seedRoot, selfContained: false }
  return undefined
}

/** The directory holding every installed version of the team. */
export const pluginRoot = dataDir => join(dataDir, PLUGINS_DIR, PLUGIN_NAME)
/** One installed version: a full tree, so the package's dependencies sit beside it. */
export const versionRoot = (dataDir, version) => join(pluginRoot(dataDir), version)
/** The package directory of an installed version. */
export const packageDirOf = root => join(root, 'node_modules', PLUGIN_NAME)

/** The pointers file's contents; a missing or damaged one reads as "nothing installed yet". */
export function readPointers(dataDir) {
  try {
    const parsed = JSON.parse(readFileSync(join(pluginRoot(dataDir), POINTERS_FILE), 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return {
      ...(typeof parsed.current === 'string' && parsed.current !== '' ? { current: parsed.current } : {}),
      ...(typeof parsed.previous === 'string' && parsed.previous !== '' ? { previous: parsed.previous } : {}),
    }
  } catch {
    return {}
  }
}

/** Write the pointers through a temporary file, so a crash never leaves half a line. */
export function writePointers(dataDir, pointers) {
  const root = pluginRoot(dataDir)
  mkdirSync(root, { recursive: true })
  const file = join(root, POINTERS_FILE)
  const temporary = `${file}.${randomUUID()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(pointers, undefined, 2)}\n`)
  renameSync(temporary, file)
}

/**
 * Check that a directory holds the Bot team package, without importing it.
 * @param {string} dir the package directory
 * @returns {{ dir: string, version: string }}
 * @throws {Error} naming what is wrong, so a broken copy is reported rather than mounted
 */
export function verifyPackage(dir) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch (error) {
    throw new Error(`${dir} has no readable package.json (${error.code ?? error.message})`)
  }
  if (manifest?.name !== PLUGIN_NAME) throw new Error(`${dir} holds ${JSON.stringify(manifest?.name)}, not ${PLUGIN_NAME}`)
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : ''
  if (version === '') throw new Error(`${dir} names no version`)
  const main = typeof manifest.main === 'string' && manifest.main !== '' ? manifest.main : 'index.js'
  if (!existsSync(join(dir, main))) throw new Error(`${dir} has no entry ${main}`)
  // The team's browser half; a package without it would load a host with no window of its own.
  if (!existsSync(join(dir, 'client.js'))) throw new Error(`${dir} has no client.js`)
  return { dir, version }
}

/**
 * Which of {@link RUNTIME_DEPS} cannot be found from the team's package directory. The
 * @deepseek-ai peers are not in that list: DSH supplies those.
 * @param {string} dir the package directory
 * @param {string[]} [deps] the packages to look for
 * @returns {string[]} the missing ones
 */
export function missingRuntimeDeps(dir, deps = RUNTIME_DEPS) {
  const paths = createRequire(join(dir, 'package.json')).resolve.paths
  return deps.filter((name) => {
    const searched = paths(name) ?? []
    return !searched.some(searchPath => existsSync(join(searchPath, name, 'package.json')))
  })
}

/**
 * Verify a package that is about to be used: its identity, and the dependencies it runs on.
 * @param {string} dir the package directory
 * @returns {{ dir: string, version: string }}
 * @throws {Error} when it could not run
 */
export function verifyInstall(dir) {
  const verified = verifyPackage(dir)
  const missing = missingRuntimeDeps(dir)
  if (missing.length > 0) throw new Error(`${dir} cannot run without ${missing.join(', ')}`)
  return verified
}

/** A usable install at `root`, or undefined. */
export function usableInstall(root) {
  try {
    return verifyInstall(packageDirOf(root))
  } catch {
    return undefined
  }
}

/**
 * Lay the team down in the data directory from the seed, replacing an unusable copy. The copy is
 * built in a staging directory and renamed into place, so a failure leaves the previous one.
 * @param {{ dataDir: string, seedRoot?: string, log?: Console }} options
 * @returns {{ dir: string, version: string, source: 'data' | 'seed', copied: boolean, moved?: string }}
 */
export function installFromSeed({ dataDir, seedRoot, log = console }) {
  const seed = seedPackage({ seedRoot })
  if (seed === undefined) throw new Error(`the seed is missing at ${String(seedRoot)}`)
  // A checkout keeps the dependencies one level above the package, where they cannot be copied
  // with it; it is used in place, which is also what the development app runs.
  if (!seed.selfContained) return { ...verifyInstall(seed.dir), source: 'seed', copied: false }

  const { version } = verifyInstall(seed.dir)
  const target = versionRoot(dataDir, version)
  const installed = usableInstall(target)
  if (installed !== undefined) return { ...installed, source: 'data', copied: false }

  mkdirSync(pluginRoot(dataDir), { recursive: true })
  const staging = join(pluginRoot(dataDir), `.staging-${randomUUID()}`)
  let moved
  try {
    cpSync(seed.root, staging, { recursive: true, verbatimSymlinks: true })
    verifyInstall(packageDirOf(staging))
    if (existsSync(target)) {
      moved = `${target}.replaced-${String(Date.now())}`
      renameSync(target, moved)
    }
    renameSync(staging, target)
    // `previous` names the version this install replaced. Laying the same version down again
    // repairs a damaged copy: nothing was replaced, so the record keeps what it had.
    const recorded = readPointers(dataDir)
    const previous = recorded.current === undefined || recorded.current === version ? recorded.previous : recorded.current
    writePointers(dataDir, previous === undefined ? { current: version } : { current: version, previous })
    if (moved !== undefined) rmSync(moved, { recursive: true, force: true })
    log.info?.(`Anbot: the Bot team is installed in ${target}`)
    return { ...verifyInstall(packageDirOf(target)), source: 'data', copied: true }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    // The copy that was there before goes back: failing must not cost the team it had.
    if (moved !== undefined && !existsSync(target)) renameSync(moved, target)
    throw error
  }
}

/**
 * The version of the team that shipped with this app, or undefined when the seed cannot run. A
 * seed that cannot run decides nothing: the copy in the data directory is used as before, rather
 * than a start that fails with a copy that could have worked sitting right there.
 * @param {{ seedRoot?: string }} options
 * @returns {string | undefined}
 */
function seedVersion({ seedRoot }) {
  const seed = seedPackage({ seedRoot })
  if (seed === undefined) return undefined
  try {
    return verifyInstall(seed.dir).version
  } catch {
    return undefined
  }
}

/**
 * The plugin to load: the installed copy when it is usable and is the version this app ships,
 * else one laid down from the seed.
 * @param {{ dataDir: string, seedRoot?: string, log?: Console }} options
 * @returns {{ dir: string, version: string, source: 'data' | 'seed', copied?: boolean }}
 * @throws {Error} when neither copy can run
 */
export function resolvePluginSource({ dataDir, seedRoot, log = console }) {
  const { current } = readPointers(dataDir)
  const shipped = seedVersion({ seedRoot })
  if (current !== undefined) {
    const installed = usableInstall(versionRoot(dataDir, current))
    if (installed !== undefined) {
      // The app runs the team it ships. A copy of another version was left by another app version,
      // so it is replaced — and kept as `previous` — rather than run under this app's DSH.
      if (shipped === undefined || installed.version === shipped) return { ...installed, source: 'data' }
      log.info?.(`Anbot: the Bot team ${installed.version} in the data directory is not the ${shipped} this app ships; laying that down`)
    } else {
      log.warn?.(`Anbot: the Bot team in ${versionRoot(dataDir, current)} cannot run; using the copy that shipped with the app`)
    }
  }
  try {
    return installFromSeed({ dataDir, seedRoot, log })
  } catch (error) {
    const seed = seedPackage({ seedRoot })
    if (seed !== undefined) {
      try {
        return { ...verifyInstall(seed.dir), source: 'seed', copied: false }
      } catch { /* the seed cannot run either; the error below names why */ }
    }
    throw new Error(`The Bot team is not available: ${error.message}`)
  }
}

/**
 * Point the profile's node_modules at the plugin. DSH resolves a bundle from the profile's own
 * package.json after the installation's, and `existsSync` follows this link.
 * @param {{ profileDir: string, pluginDir: string, platform?: string, log?: Console }} options
 * @returns {{ link: string, moved?: string }}
 */
export function linkProfile({ profileDir, pluginDir, platform = process.platform, log = console }) {
  const modules = join(profileDir, 'node_modules')
  const link = join(modules, PLUGIN_NAME)
  const target = resolve(pluginDir)
  mkdirSync(modules, { recursive: true })
  let existing
  try {
    existing = lstatSync(link)
  } catch {
    existing = undefined
  }
  if (existing !== undefined) {
    if (existing.isSymbolicLink()) {
      let pointsAt
      try {
        pointsAt = realpathSync(link)
      } catch {
        pointsAt = undefined
      }
      if (pointsAt === realpathSync(target)) return { link }
      unlinkSync(link)
    } else {
      // A real directory here is a copy somebody installed into the profile. It is moved aside
      // rather than deleted: it is theirs, and putting it back is one rename.
      const moved = `${link}.orphan-${String(Date.now())}`
      renameSync(link, moved)
      symlinkSync(target, link, platform === 'win32' ? 'junction' : 'dir')
      log.info?.(`Anbot: moved the Bot team installed in the profile to ${moved}`)
      return { link, moved }
    }
  }
  symlinkSync(target, link, platform === 'win32' ? 'junction' : 'dir')
  return { link }
}
