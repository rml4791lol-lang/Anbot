// Validates the chat sticker packs under ds-bot/assets/stickers.
//
//   node scripts/assets/validate-stickers.mjs
//   node scripts/assets/validate-stickers.mjs --json
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const STICKERS = join(ROOT, 'ds-bot', 'assets', 'stickers')
const MANIFEST = join(STICKERS, 'manifest.json')
const JSON_OUT = process.argv.includes('--json')
const REQUIRED = {
  anbot: { kind: 'mascot', count: 11 },
  gpt: { kind: 'persona', count: 7 },
  qwen: { kind: 'persona', count: 7 },
  kimi: { kind: 'persona', count: 7 },
  claude: { kind: 'persona', count: 7 },
  gemini: { kind: 'persona', count: 7 },
  glm: { kind: 'persona', count: 7 },
}
const ANBOT_STATES = ['open', 'half', 'closed', 'left', 'right', 'up', 'smile', 'wink', 'mouth', 'surprise', 'pout']
const PERSONA_STATES = ['open', 'closed', 'p0', 'p1', 'p2', 'p3', 'sig']

function fail(message) {
  const error = new Error(message)
  error.code = 'STICKER_CHECK'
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
  if (manifest.schemaVersion !== 1) fail('stickers manifest: schemaVersion must be 1')
  if (!Array.isArray(manifest.packs) || manifest.packs.length !== Object.keys(REQUIRED).length) fail('stickers manifest: seven packs are required')
  let total = 0
  const seen = new Set()
  for (const pack of manifest.packs) {
    if (!REQUIRED[pack.id]) fail(`stickers manifest: unknown pack ${pack.id}`)
    if (seen.has(pack.id)) fail(`stickers manifest: duplicate pack ${pack.id}`)
    seen.add(pack.id)
    if (pack.kind !== REQUIRED[pack.id].kind) fail(`${pack.id}: kind must be ${REQUIRED[pack.id].kind}`)
    if (pack.count !== REQUIRED[pack.id].count) fail(`${pack.id}: count must be ${REQUIRED[pack.id].count}`)
    if (pack.size !== 512) fail(`${pack.id}: size must be 512`)
    const expectedStates = pack.kind === 'mascot' ? ANBOT_STATES : PERSONA_STATES
    if (pack.stickers.length !== pack.count) fail(`${pack.id}: stickers length does not match count`)
    if (pack.stickers.map(sticker => sticker.id).join(',') !== expectedStates.join(',')) fail(`${pack.id}: unexpected sticker order`)
    const packDir = join(STICKERS, pack.id)
    const packJson = readJson(join(packDir, 'pack.json'))
    if (packJson.id !== pack.id || packJson.count !== pack.count) fail(`${pack.id}/pack.json does not match the root manifest`)
    const seenSticker = new Set()
    for (const sticker of pack.stickers) {
      if (seenSticker.has(sticker.id)) fail(`${pack.id}: duplicate sticker ${sticker.id}`)
      seenSticker.add(sticker.id)
      const file = join(packDir, sticker.file)
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) fail(`${pack.id}/${sticker.file}: missing`)
      const [width, height] = pngSize(file)
      if (width !== 512 || height !== 512) fail(`${pack.id}/${sticker.file}: ${width}x${height}, expected 512x512`)
      if (!sticker.label) fail(`${pack.id}/${sticker.id}: label is required`)
    }
    if (!statSync(join(packDir, 'sheet.png'), { throwIfNoEntry: false })?.isFile()) fail(`${pack.id}/sheet.png: missing`)
    total += pack.count
  }
  if (manifest.count !== total) fail(`stickers manifest: count ${manifest.count} != ${total}`)
  if (!statSync(join(STICKERS, 'overview.png'), { throwIfNoEntry: false })?.isFile()) fail('stickers/overview.png: missing')
  const summary = { ok: true, packs: manifest.packs.length, stickers: total, ids: manifest.packs.map(pack => pack.id) }
  if (JSON_OUT) console.log(JSON.stringify(summary, null, 2))
  else console.log(`ok: ${summary.packs} sticker packs, ${summary.stickers} stickers`)
}

try {
  main()
} catch (error) {
  if (JSON_OUT) console.log(JSON.stringify({ ok: false, error: error.message }, null, 2))
  else console.error(`sticker check failed: ${error.message}`)
  process.exitCode = 1
}
