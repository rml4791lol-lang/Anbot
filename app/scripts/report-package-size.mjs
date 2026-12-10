#!/usr/bin/env node
// Report the room a macOS build leaves under the size cap an installed app applies to its own next
// update, and warn when that room gets thin. This is a report, not a pass or fail criterion.
//
// What decides whether a package may ship is the cap itself: MAX_SELF_UPDATE_BYTES in
// src/self-update.mjs, which every installed Anbot carries and applies before it writes an update.
// scripts/check-update-size.mjs is the check that fails a release, comparing each finished macOS
// zip with the smallest cap of the versions already published (the release job's "Check the macOS
// packages against the previous release's update size cap" step). This script only says how much
// of that cap a build used, so a release that has nearly spent its room is visible while it is
// still building rather than when the packages are already attached.
//
// The line it warns at is PACKAGE_SIZE_RATIO of the cap: 448 MiB of 512 MiB. Nothing in the app
// depends on that share; it is the headroom the coming releases spend, chosen from measurement.
// v0.0.7 measured 481,435,024 bytes (mac-arm64) and 498,251,534 bytes (mac-x64), 89.7% and 92.8% of
// the cap; after the payload was trimmed this branch measures 410,031,339 and 427,187,775 bytes,
// 76.4% and 79.6%, which puts the larger zip about 41 MiB below the line.
//
// Reserved out of that room, not yet in this branch's numbers: dsh-auto-memory@1.13.0, 504,104
// bytes unpacked (MIT, npm dist.unpackedSize; its lib is about 460 KB, plain Markdown storage, no
// service). It enters the package as a DSH dependency of app/package.json, which the memory-module
// work adds together with the lockfile; this branch does not. The larger zip would then measure
// about 427,691,879 bytes, 79.7% of the cap, still 104.1 MiB of room under it.
// Usage: node report-package-size.mjs [packages dir]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { updateSizeCap } from './update-size.mjs'

/**
 * The share of the installed app's cap that a build may use before the report warns. A release at
 * this share still fits every installed app; the warning is about the room the next one needs.
 */
export const PACKAGE_SIZE_RATIO = 0.875

/**
 * The share of the cap a build may use before the report warns about it.
 * @param {number | null} cap - MAX_SELF_UPDATE_BYTES of this version, or null without one.
 * @returns {number | null} that share in bytes, or null when the app declares no cap
 */
export function packageSizeLine(cap) {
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
 * How much of the cap one package used.
 * @param {{ size: number, line: number | null }} entry - The package size and the warning line.
 * @returns {'ok' | 'thin' | 'none'} 'thin' at or past the line, which is a warning and not a stop
 */
export function headroomVerdict({ size, line }) {
  if (line === null || line === undefined) return 'none'
  if (!Number.isFinite(size) || size <= 0) throw new TypeError('a package size is required')
  return size >= line ? 'thin' : 'ok'
}

/**
 * Print one line for each macOS package of this version: its size, its share of the cap and the
 * room left. Nothing here fails a build.
 * @param {{ dir?: string, version?: string, cap?: number | null, log?: Pick<Console, 'log' | 'warn'> }} [options] - Where the packages are and what the app accepts.
 * @returns {{ name: string, size: number, verdict: 'ok' | 'thin' | 'none' }[]} what it reported
 */
export function reportPackageSize({ dir = fileURLToPath(new URL('../dist-pack', import.meta.url)), version, cap, log = console } = {}) {
  const resolvedVersion = version ?? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  const declaredCap = cap === undefined
    ? updateSizeCap(readFileSync(new URL('../src/self-update.mjs', import.meta.url), 'utf8'))
    : cap
  const line = packageSizeLine(declaredCap)
  if (line === null) {
    log.log('report-package-size: this version declares no update size cap, so there is no room to report.')
    return []
  }
  const packages = existsSync(dir) ? builtPackages(dir, resolvedVersion) : []
  if (packages.length === 0) {
    log.log(`report-package-size: no macOS package of ${resolvedVersion} in ${dir}; nothing to report.`)
    return []
  }
  return packages.map(entry => {
    const verdict = headroomVerdict({ size: entry.size, line })
    const share = ((entry.size / declaredCap) * 100).toFixed(1)
    const room = declaredCap - entry.size
    const report = `${entry.name}: ${String(entry.size)} bytes, ${share}% of the ${String(declaredCap)} bytes the app accepts, ${String(room)} bytes of room under it`
    if (verdict === 'thin') {
      log.warn(`${report}; past the ${String(line)} byte headroom line. This warns only: check-update-size.mjs is what fails a release.`)
    } else {
      log.log(`${report}; headroom line ${String(line)} bytes`)
    }
    return { name: entry.name, size: entry.size, verdict }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir] = process.argv.slice(2)
  reportPackageSize(dir === undefined ? {} : { dir })
}
