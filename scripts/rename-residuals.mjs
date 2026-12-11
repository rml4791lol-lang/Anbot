#!/usr/bin/env node
// Counts every line that still names the project's former names, and says which of the reasons
// below it falls under. The rename (docs/plans/2026-12-06-rename-to-anbot.md) keeps some names
// on purpose; a line that fits none of the buckets is a miss.
//
//   node scripts/rename-residuals.mjs          buckets, total, and the lines nothing explains
//
// Scans the files Git tracks, so it says the same thing in every checkout.
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const NUL = String.fromCharCode(0)
const NL = String.fromCharCode(10)
// 'ds bot' with a space would also match "reads both"; the product name is matched as written.
const FORMER = /ds[-_]?bot|dsbot/i
const names = line => FORMER.test(line) || line.includes('DS Bot')

// This file names the patterns it looks for, the way scripts/scan.mjs does.
const SELF = 'scripts/rename-residuals.mjs'
const MIGRATION_TABLE = 'docs/plans/2026-12-06-rename-to-anbot.md'
const CHANGELOG = 'CHANGELOG.md'

// First match wins; the order puts the narrow reasons before the folders they sit in.
function reason(line, file) {
  if (file === MIGRATION_TABLE) return 'the migration table'
  if (file === CHANGELOG) return 'the changelog'
  if (line.includes('dsbot.app') || line.includes('fei2411.dsbot')) return 'published hosts and the phone app id'
  if (/DS_BOT_|DSBOT_/.test(line)) return 'legacy environment variables'
  if (/dsBot|ds_bot/.test(line)) return 'the deployed telemetry field and column'
  if (line.includes('Fei2411/DS-Bot') || line.includes('DS-Bot contributors')) return 'upstream links and credit'
  if (line.includes('.ds-bot-local')) return 'the dev data folder'
  if (/ds-bot-[a-z]|dsbot-|"ds-bot"\s*:|'ds-bot'\s*:|ds-bot@/.test(line)) return 'the package name'
  if (/ds-bot|ds_bot|dsbot/i.test(line)) return 'paths that keep their name'
  if (/DS Bot|DS-Bot/.test(line)) return 'the product name in history or as a legacy identity'
  return 'UNEXPLAINED'
}

const files = execSync('git ls-files -z', { maxBuffer: 1 << 28 }).toString().split(NUL).filter(Boolean)
const counts = new Map()
const unexplained = []
let total = 0
let filesWithOne = 0
for (const file of files) {
  if (file === SELF) continue
  let data
  try { data = readFileSync(file) } catch { continue }
  if (data.includes(0)) continue
  let here = 0
  data.toString('utf8').split(NL).forEach((line, index) => {
    if (!names(line)) return
    const why = reason(line, file)
    counts.set(why, (counts.get(why) || 0) + 1)
    total += 1
    here += 1
    if (why === 'UNEXPLAINED') unexplained.push(file + ':' + (index + 1) + ': ' + line.trim().slice(0, 160))
  })
  if (here > 0) filesWithOne += 1
}

for (const [why, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) console.log(String(count).padStart(6), why)
console.log(String(total).padStart(6), 'lines in ' + filesWithOne + ' tracked files')
if (unexplained.length > 0) {
  console.error(NL + unexplained.length + ' line(s) name a former name for no reason listed above:')
  for (const line of unexplained) console.error(line)
  process.exit(1)
}