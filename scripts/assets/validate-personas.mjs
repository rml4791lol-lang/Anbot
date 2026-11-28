// Validates ds-bot/assets/personas/manifest.json and the files it points at.
//
//   node scripts/assets/validate-personas.mjs
//   node scripts/assets/validate-personas.mjs --json
//
// The check is deliberately dependency-free: CI and contributors only need Node.
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PERSONAS = join(ROOT, 'ds-bot', 'assets', 'personas')
const MANIFEST = join(PERSONAS, 'manifest.json')
const JSON_OUT = process.argv.includes('--json')
const LIVE_FRAMES = ['open', 'closed', 'p0', 'p1', 'p2', 'p3', 'sig']
const STATUSES = new Set(['approved', 'master-only', 'draft', 'retired'])
const KINDS = new Set(['live', 'static'])

function fail(message) {
  const error = new Error(message)
  error.code = 'ASSET_CHECK'
  throw error
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail(`${relative(ROOT, file)}: ${error.message}`)
  }
}

function assertFile(file, label) {
  let stat
  try {
    stat = statSync(file)
  } catch {
    fail(`${label}: missing ${relative(ROOT, file)}`)
  }
  if (!stat.isFile()) fail(`${label}: not a file ${relative(ROOT, file)}`)
  if (stat.size === 0) fail(`${label}: empty ${relative(ROOT, file)}`)
  return stat.size
}

function safeAssetPath(base, value, label) {
  if (typeof value !== 'string' || value.length === 0) fail(`${label}: path must be a non-empty string`)
  if (value.includes('\\')) fail(`${label}: use forward slashes in ${value}`)
  const full = resolve(base, value)
  const rel = relative(base, full)
  if (rel.startsWith('..') || rel.includes(`..${sep}`) || rel === '') fail(`${label}: path escapes ${relative(ROOT, base)}: ${value}`)
  return full
}

function webpSize(bytes, file) {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
    fail(`${file}: not a WebP file`)
  }
  const chunk = bytes.toString('ascii', 12, 16)
  if (chunk === 'VP8X') {
    return [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)]
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) fail(`${file}: bad VP8L signature`)
    const bits = bytes.readUInt32LE(21)
    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)]
  }
  if (chunk === 'VP8 ') {
    if (bytes.toString('hex', 23, 26) !== '9d012a') fail(`${file}: bad VP8 signature`)
    return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff]
  }
  fail(`${file}: unsupported WebP chunk ${chunk}`)
}

function imageSize(file) {
  const bytes = readFileSync(file)
  if (bytes[0] === 0x89 && bytes.toString('ascii', 1, 4) === 'PNG') {
    if (bytes.toString('ascii', 12, 16) !== 'IHDR') fail(`${file}: PNG has no IHDR`)
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
  }
  return webpSize(bytes, file)
}

function checkFrame(persona, frame, dir, sprites, label) {
  const entry = sprites?.[frame]
  if (!entry) fail(`${label}: sprites.json has no ${frame} entry`)
  if (entry.file !== `${frame}.webp`) fail(`${label}: sprites.json ${frame}.file must be ${frame}.webp`)
  const file = safeAssetPath(dir, entry.file, label)
  assertFile(file, label)
  const [width, height] = imageSize(file)
  if (width !== entry.w || height !== entry.h) {
    fail(`${label}: ${frame}.webp is ${width}x${height}, sprites.json says ${entry.w}x${entry.h}`)
  }
  return { file, width, height, bytes: statSync(file).size }
}

function checkPersona(persona, seen, uiSizes) {
  if (!persona || typeof persona !== 'object') fail('personas: every entry must be an object')
  if (typeof persona.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(persona.id)) fail(`personas: invalid id ${JSON.stringify(persona.id)}`)
  if (seen.has(persona.id)) fail(`personas: duplicate id ${persona.id}`)
  seen.add(persona.id)
  if (typeof persona.label !== 'string' || !persona.label) fail(`${persona.id}: label is required`)
  if (!KINDS.has(persona.kind)) fail(`${persona.id}: kind must be live or static`)
  if (!STATUSES.has(persona.status)) fail(`${persona.id}: unknown status ${persona.status}`)

  if (persona.kind === 'live') {
    if (persona.frames !== `${persona.id}/`) fail(`${persona.id}: frames must be ${persona.id}/`)
    const dir = safeAssetPath(PERSONAS, persona.frames, persona.id)
    const files = ['sprites.json', 'face-sheet.png', 'build-report.json']
    for (const file of files) assertFile(safeAssetPath(dir, file, persona.id), `${persona.id}/${file}`)
    const sprites = readJson(safeAssetPath(dir, 'sprites.json', persona.id))
    const required = Object.keys(sprites).sort()
    const expected = [...LIVE_FRAMES].sort()
    if (required.join(',') !== expected.join(',')) {
      fail(`${persona.id}: sprites.json frames must be ${LIVE_FRAMES.join(', ')}`)
    }
    let frameHeight
    for (const frame of LIVE_FRAMES) {
      const frameInfo = checkFrame(persona, frame, dir, sprites, `${persona.id}/${frame}`)
      frameHeight ??= frameInfo.height
      if (frameInfo.height !== frameHeight) fail(`${persona.id}: frame heights differ (${frameHeight} vs ${frameInfo.height})`)
      if (frameInfo.width < 100 || frameInfo.width > 600) fail(`${persona.id}/${frame}: implausible width ${frameInfo.width}`)
    }
    if (frameHeight !== 360) fail(`${persona.id}: frame height is ${frameHeight}, expected 360`)
    for (const size of uiSizes) {
      for (const frame of ['open', 'closed']) {
        const file = safeAssetPath(dir, `ui/${frame}-${size}.webp`, `${persona.id}/ui`)
        assertFile(file, `${persona.id}/ui/${frame}-${size}`)
        const [w, h] = imageSize(file)
        if (w !== size || h !== size) fail(`${persona.id}/ui/${frame}-${size}.webp is ${w}x${h}, expected ${size}x${size}`)
      }
    }
    if (typeof persona.blend !== 'number' || persona.blend < 0.1 || persona.blend > 0.8) fail(`${persona.id}: blend must be between 0.1 and 0.8`)
    for (const key of ['breath', 'sway', 'tempo', 'blinkMin', 'blinkMax', 'eventGap']) {
      if (typeof persona.motion?.[key] !== 'number') fail(`${persona.id}: motion.${key} is required`)
    }
    if (persona.motion.blinkMin > persona.motion.blinkMax) fail(`${persona.id}: blinkMin is greater than blinkMax`)
    if (persona.motion.eventGap < 1) fail(`${persona.id}: eventGap must be positive`)
    return { id: persona.id, kind: persona.kind, status: persona.status, frames: LIVE_FRAMES.length, ui: uiSizes.length * 2 }
  }

  if (persona.master !== `${persona.id}/master.png`) fail(`${persona.id}: master must be ${persona.id}/master.png`)
  const master = safeAssetPath(PERSONAS, persona.master, persona.id)
  assertFile(master, `${persona.id}/master`)
  const [width, height] = imageSize(master)
  if (width !== persona.masterSize?.[0] || height !== persona.masterSize?.[1]) fail(`${persona.id}: master is ${width}x${height}, manifest says ${persona.masterSize?.join('x')}`)
  for (const entry of persona.derivedSizes ?? []) {
    const file = safeAssetPath(PERSONAS, entry, persona.id)
    assertFile(file, `${persona.id}/derived`)
    const [w, h] = imageSize(file)
    if (w !== h) fail(`${persona.id}: derived size ${entry} is not square`)
  }
  return { id: persona.id, kind: persona.kind, status: persona.status, master: `${width}x${height}`, sizes: persona.derivedSizes?.length ?? 0 }
}

function main() {
  const manifest = readJson(MANIFEST)
  if (manifest.schemaVersion !== 1) fail('manifest: schemaVersion must be 1')
  if (!Array.isArray(manifest.personas) || manifest.personas.length === 0) fail('manifest: personas must be a non-empty array')
  if (manifest.defaults?.frameHeight !== 360) fail('manifest: defaults.frameHeight must be 360')
  if (manifest.defaults?.faceTrack?.join(',') !== 'open,p0,p1,p2,p3,sig,p3,p2,p1,p0,open') fail('manifest: defaults.faceTrack is not the v8.4 track')
  const uiSizes = manifest.defaults?.uiSizes
  if (!Array.isArray(uiSizes) || uiSizes.length === 0) fail('manifest: defaults.uiSizes must be a non-empty array')
  if (uiSizes.some(size => !Number.isInteger(size) || size < 16 || size > 1024)) fail('manifest: defaults.uiSizes must contain integers between 16 and 1024')
  if (new Set(uiSizes).size !== uiSizes.length) fail('manifest: defaults.uiSizes must be unique')
  const seen = new Set()
  const results = manifest.personas.map(persona => checkPersona(persona, seen, uiSizes))
  if (!seen.has('gpt') || !seen.has('qwen') || !seen.has('kimi') || !seen.has('claude') || !seen.has('gemini') || !seen.has('glm')) fail('manifest: the six live personas are required')
  if (!seen.has('deepseek')) fail('manifest: deepseek is required')
  const summary = {
    ok: true,
    personas: results.length,
    live: results.filter(persona => persona.kind === 'live').length,
    static: results.filter(persona => persona.kind === 'static').length,
    frames: results.reduce((total, persona) => total + (persona.frames ?? 0), 0),
    ui: results.reduce((total, persona) => total + (persona.ui ?? 0), 0),
    results,
  }
  if (JSON_OUT) console.log(JSON.stringify(summary, null, 2))
  else console.log(`ok: ${summary.personas} personas, ${summary.live} live, ${summary.static} static, ${summary.frames} live frames, ${summary.ui} UI avatars`)
}

try {
  main()
} catch (error) {
  if (JSON_OUT) console.log(JSON.stringify({ ok: false, error: error.message }, null, 2))
  else console.error(`asset check failed: ${error.message}`)
  process.exitCode = 1
}
