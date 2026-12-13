// Builds the approved live persona avatars into a client module.
//
//   node dev/persona-assets.mjs     writes src/client/persona-avatars.js
//
// Each persona in assets/personas/manifest.json that is live and approved inlines its
// 160px square avatar (ui/open-160.webp) as a data URL, because the client bundle has
// no image loader. The generated module is committed, like marks/anbot-assets.js.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const PERSONAS = join(PLUGIN, 'assets', 'personas')
const MANIFEST = join(PERSONAS, 'manifest.json')
const OUT = join(PLUGIN, 'src', 'client', 'persona-avatars.js')

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
const personas = (manifest.personas ?? [])
  .filter(persona => persona.kind === 'live' && persona.status === 'approved')
  .sort((a, b) => a.id.localeCompare(b.id))

if (personas.length === 0) {
  throw new Error('persona-assets: the manifest lists no live approved persona')
}

const entries = personas.map((persona) => {
  const file = join(PERSONAS, persona.id, 'ui', 'open-160.webp')
  let bytes
  try {
    bytes = readFileSync(file)
  } catch {
    throw new Error(`persona-assets: ${persona.id} has no ui/open-160.webp avatar`)
  }
  return [persona.id, `data:image/webp;base64,${bytes.toString('base64')}`]
})

const body = `// Generated from assets/personas by \`node dev/persona-assets.mjs\`. Do not edit by hand.
// Approved live personas: the 160px square avatar inlined as a data URL.
export const PERSONA_AVATARS = {
${entries.map(([id, src]) => `  ${JSON.stringify(id)}: ${JSON.stringify(src)},`).join('\n')}
}
`

writeFileSync(OUT, body)
console.log(`wrote ${OUT} (${entries.length} personas)`)
