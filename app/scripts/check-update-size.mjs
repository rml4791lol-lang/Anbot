#!/usr/bin/env node
// Fail the release when a macOS package is larger than the cap that the previously released
// app applies when it downloads its own update: that app would refuse the package, and its
// users would have to download by hand.
// Usage: node check-update-size.mjs <packages dir> [previous release tag]
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { updateSizeCap, updateSizeVerdict } from './update-size.mjs'

const [dir, tagArgument] = process.argv.slice(2)
if (!dir) {
  console.error('usage: node check-update-size.mjs <packages dir> [previous release tag]')
  process.exit(2)
}

const repo = process.env.GH_REPO ?? '{owner}/{repo}'
const gh = args => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })

// The release being built is the newest published one, so the app that has to accept it is the next.
const previous = tagArgument
  || gh(['api', `repos/${repo}/releases?per_page=20`, '--jq', '[.[] | select(.draft == false)] | .[1].tag_name // ""']).trim()
if (!previous) {
  console.log('No earlier release: no installed app has a size cap to fit.')
  process.exit(0)
}

const source = Buffer.from(
  gh(['api', `repos/${repo}/contents/app/src/self-update.mjs?ref=${previous}`, '--jq', '.content']).replace(/\s+/g, ''),
  'base64',
).toString('utf8')
const cap = updateSizeCap(source)
if (cap === null) {
  console.log(`${previous} has no update size cap: nothing to fit.`)
  process.exit(0)
}

const zips = readdirSync(dir).filter(name => /^Anbot-\d+\.\d+\.\d+-mac-(arm64|x64)\.zip$/.test(name)).sort()
if (zips.length === 0) {
  console.error(`no macOS package in ${dir}`)
  process.exit(2)
}

let failed = false
for (const name of zips) {
  const size = statSync(join(dir, name)).size
  const verdict = updateSizeVerdict({ size, cap })
  const line = `${name}: ${size} bytes, ${((size / cap) * 100).toFixed(1)}% of the ${cap} bytes ${previous} accepts`
  if (verdict === 'fail') {
    failed = true
    console.error(`${line}; that app would refuse this update.`)
  } else if (verdict === 'warn') {
    console.warn(`${line}; the next package may not fit.`)
  } else {
    console.log(line)
  }
}
process.exit(failed ? 1 : 0)
