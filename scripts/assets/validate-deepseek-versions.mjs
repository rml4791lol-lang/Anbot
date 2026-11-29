// Validates the archived DeepSeek FatFish versions.
//
//   node scripts/assets/validate-deepseek-versions.mjs
//   node scripts/assets/validate-deepseek-versions.mjs --json
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEEPSEEK = join(ROOT, 'ds-bot', 'assets', 'personas', 'deepseek')
const MANIFEST = join(DEEPSEEK, 'versions.json')
const JSON_OUT = process.argv.includes('--json')
const EXPECTED = [
  'source-cutout', 'v1-blue-icon', 'v2-white-card', 'noframe-closeup', 'game-icon',
  'hero-1', 'hero-2', 'hero-3', 'candidate-a', 'candidate-b', 'candidate-c',
]

function fail(message) {
  const error = new Error(message)
  error.code = 'DEEPSEEK_VERSIONS_CHECK'
  throw error
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail(`${relative(ROOT, file)}: ${error.message}`)
  }
}

function pngSize(file) {
  const bytes = readFileSync(file)
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes.toString('ascii', 1, 4) !== 'PNG' || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    fail(`${relative(ROOT, file)}: not a PNG with IHDR`)
  }
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

function main() {
  const manifest = readJson(MANIFEST)
  if (manifest.schemaVersion !== 1) fail('deepseek versions: schemaVersion must be 1')
  if (manifest.persona !== 'deepseek') fail('deepseek versions: persona must be deepseek')
  if (manifest.count !== EXPECTED.length) fail(`deepseek versions: count must be ${EXPECTED.length}`)
  if (manifest.versions.map(version => version.id).join(',') !== EXPECTED.join(',')) fail('deepseek versions: unexpected version order')
  for (const version of manifest.versions) {
    const file = join(DEEPSEEK, version.file)
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) fail(`${version.file}: missing`)
    const [width, height] = pngSize(file)
    if (width !== version.width || height !== version.height) fail(`${version.file}: ${width}x${height} != ${version.width}x${version.height}`)
    const digest = createHash('sha256').update(readFileSync(file)).digest('hex')
    if (digest !== version.sha256) fail(`${version.file}: sha256 mismatch`)
    if (!version.label || !version.role || !version.note) fail(`${version.id}: incomplete metadata`)
  }
  if (!statSync(join(DEEPSEEK, 'master.png'), { throwIfNoEntry: false })?.isFile()) fail('deepseek/master.png: missing')
  if (!statSync(join(DEEPSEEK, 'versions-overview.png'), { throwIfNoEntry: false })?.isFile()) fail('deepseek/versions-overview.png: missing')
  const summary = { ok: true, versions: manifest.versions.length, source: manifest.source, master: manifest.runtimeMaster }
  if (JSON_OUT) console.log(JSON.stringify(summary, null, 2))
  else console.log(`ok: ${summary.versions} DeepSeek FatFish versions`)
}

try {
  main()
} catch (error) {
  if (JSON_OUT) console.log(JSON.stringify({ ok: false, error: error.message }, null, 2))
  else console.error(`deepseek versions check failed: ${error.message}`)
  process.exitCode = 1
}
