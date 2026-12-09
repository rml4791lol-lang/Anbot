#!/usr/bin/env node
// Fail a macOS build when its package no longer leaves room under the size cap the installed app
// applies to its own next update. self-update.mjs refuses a package larger than
// MAX_SELF_UPDATE_BYTES before it writes anything, and every installation carries the cap of the
// version it runs, so the room left under that cap is what the coming releases spend. A package
// that only just fits today leaves nothing for the next one (#171).
//
// The ceiling is PACKAGE_SIZE_RATIO of the cap: 448 MiB of 512 MiB, which leaves 64 MiB under the
// cap. The v0.0.7 zips measured 481,435,024 bytes (mac-arm64) and 498,251,534 bytes (mac-x64)
// before the payload was trimmed, and 410,031,339 and 427,187,775 bytes after it, so this ceiling
// sits about 42 MiB above today's packages and still fails one that grows back towards the cap.
//
// scripts/check-update-size.mjs is the other half, in the release job: it compares the finished
// zips with the cap of each published version before anything is attached.
// Usage: node check-package-size.mjs [packages dir]
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { updateSizeCap } from './update-size.mjs'

/**
 * The share of the installed app's cap a package may use. The rest is the room the next releases
 * have: a package at this ceiling still fits for every user whose version applies the same cap.
 */
export const PACKAGE_SIZE_RATIO = 0.875

/**
 * Largest package this build accepts, from the cap the app itself declares.
 * @param {number | null} cap - MAX_SELF_UPDATE_BYTES of this version, or null without one.
 * @returns {number | null} the ceiling in bytes, or null when the app declares no cap
 */
export function packageSizeLimit(cap) {
  if (cap === null || cap === undefined) return null
  if (!Number.isFinite(cap) || cap <= 0) throw new TypeError('the update size cap has to be a positive number of bytes')
  return Math.floor(cap * PACKAGE_SIZE_RATIO)
}

/**
 * The name a macOS package of this version has (artifactName in electron-builder.yml).
 * @param {string} version - The app version.
 * @param {'arm64' | 'x64'} arch - The architecture it was built for.
 * @returns {string} the file name
 */
export function packageName(version, arch) {
  return `Anbot-${version}-mac-${arch}.zip`
}

/**
 * Read the packages of this version out of a build directory, stale ones left alone.
 * @param {string} dir - The directory electron-builder wrote to (dist-pack).
 * @param {string} version - The app version.
 * @returns {{ name: string, size: number }[]} the packages that exist, in name order
 */
export function builtPackages(dir, version) {
  const pattern = new RegExp(`^Anbot-${version.replaceAll('.', '\\.')}-mac-(arm64|x64)\\.zip$`, 'u')
  return readdirSync(dir)
    .filter(name => pattern.test(name))
    .sort()
    .map(name => ({ name, size: statSync(join(dir, name)).size }))
}

/**
 * Whether one package fits the ceiling.
 * @param {{ size: number, limit: number | null }} entry - The package size and the ceiling.
 * @returns {'ok' | 'fail' | 'none'} the verdict
 */
export function packageSizeVerdict({ size, limit }) {
  if (limit === null || limit === undefined) return 'none'
  if (!Number.isFinite(size) || size <= 0) throw new TypeError('a package size is required')
  return size > limit ? 'fail' : 'ok'
}

/**
 * Check every macOS package of this version in a build directory, printing one line for each.
 * @param {{ dir?: string, version?: string, cap?: number | null, log?: Pick<Console, 'log' | 'error'> }} [options] - Where the packages are and what the app accepts.
 * @returns {boolean} whether every package fits
 */
export function checkPackageSize({ dir = fileURLToPath(new URL('../dist-pack', import.meta.url)), version, cap, log = console } = {}) {
  const resolvedVersion = version ?? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  const declaredCap = cap === undefined
    ? updateSizeCap(readFileSync(new URL('../src/self-update.mjs', import.meta.url), 'utf8'))
    : cap
  const limit = packageSizeLimit(declaredCap)
  if (limit === null) {
    log.log('check-package-size: this version has no update size cap, so no package has to fit one.')
    return true
  }
  const packages = builtPackages(dir, resolvedVersion)
  if (packages.length === 0) {
    log.error(`check-package-size: no macOS package of ${resolvedVersion} in ${dir}. Build one first.`)
    return false
  }
  let ok = true
  for (const entry of packages) {
    const verdict = packageSizeVerdict({ size: entry.size, limit })
    const share = ((entry.size / declaredCap) * 100).toFixed(1)
    const margin = declaredCap - entry.size
    const line = `${entry.name}: ${String(entry.size)} bytes, ${share}% of the ${String(declaredCap)} bytes the app accepts, ${String(margin)} bytes under the cap`
    if (verdict === 'fail') {
      ok = false
      log.error(`${line}; it is past the ${String(limit)} byte ceiling for this build and leaves the next release no room.`)
    } else {
      log.log(`${line}; ceiling ${String(limit)} bytes`)
    }
  }
  return ok
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir] = process.argv.slice(2)
  process.exitCode = checkPackageSize(dir === undefined ? {} : { dir }) ? 0 : 1
}
