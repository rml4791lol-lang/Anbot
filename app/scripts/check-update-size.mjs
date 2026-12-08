#!/usr/bin/env node
// Fail the release when a macOS package is larger than what any published app that downloads
// its own update accepts: an installation on any of those versions would refuse the package,
// and its users would have to download by hand. Comparing with the newest release alone would
// miss an older installation when a later release raised the cap.
// Usage: node check-update-size.mjs <packages dir> [--previous <tag>] [--current <tag>]
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { isMacPackage, publishedTags, updateSizeCap, updateSizeVerdict } from './update-size.mjs'

const USAGE = 'usage: node check-update-size.mjs <packages dir> [--previous <tag>] [--current <tag>]'
const [dir, ...rest] = process.argv.slice(2)
if (!dir) {
  console.error(USAGE)
  process.exit(2)
}
const option = name => {
  const at = rest.indexOf(name)
  return at >= 0 ? rest[at + 1] : undefined
}

const repo = process.env.GH_REPO ?? '{owner}/{repo}'
// stderr is piped, not inherited, so a 404 on a tag without the source stays out of the log.
const gh = args => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

// An explicit --previous checks one tag; otherwise every published release is a candidate.
const current = option('--current') ?? process.env.TAG ?? ''
const previous = option('--previous')
const tags = previous
  ? [previous]
  : publishedTags(JSON.parse(gh(['api', `repos/${repo}/releases?per_page=100`, '--paginate', '--slurp'])).flat(), current)

const caps = []
const withoutCap = []
for (const tag of tags) {
  let source
  try {
    source = Buffer.from(
      gh(['api', `repos/${repo}/contents/app/src/self-update.mjs?ref=${tag}`, '--jq', '.content']).replace(/\s+/g, ''),
      'base64',
    ).toString('utf8')
  } catch (error) {
    if (!isNotFound(error)) throw error
    withoutCap.push(tag)
    continue
  }
  const cap = updateSizeCap(source)
  if (cap === null) withoutCap.push(tag)
  else caps.push({ tag, cap })
}

if (caps.length === 0) {
  console.log(tags.length === 1
    ? `${tags[0]} has no update size cap: nothing to fit.`
    : 'No published version has an update size cap: nothing to fit.')
  process.exit(0)
}
for (const tag of withoutCap) console.log(`${tag} has no update size cap.`)

// The smallest cap of a published version is the one every installation still on that version
// applies, so the package has to fit it.
const limit = caps.reduce((smallest, entry) => (entry.cap < smallest.cap ? entry : smallest))

const zips = readdirSync(dir).filter(isMacPackage).sort()
if (zips.length === 0) {
  console.error(`no macOS package in ${dir}`)
  process.exit(2)
}

let failed = false
for (const name of zips) {
  const size = statSync(join(dir, name)).size
  const verdict = updateSizeVerdict({ size, cap: limit.cap })
  const line = `${name}: ${size} bytes, ${((size / limit.cap) * 100).toFixed(1)}% of the ${limit.cap} bytes ${limit.tag} accepts`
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

function isNotFound(error) {
  return /HTTP 404|Not Found/u.test(String(error?.stderr ?? error?.message ?? ''))
}
