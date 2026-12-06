// Embed src/workflow-engine/guest.mjs as a string, as DSH embeds its own guest source:
// the confined PTC process receives the program, so the guest must travel with it and
// import nothing from this checkout.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../src/workflow-engine/guest.mjs', import.meta.url))
const output = fileURLToPath(new URL('../src/workflow-engine/guest-source.js', import.meta.url))
const check = process.argv.includes('--check')
// Git on Windows checks the files out with CRLF; the guest travels with LF on every platform.
const code = readFileSync(source, 'utf8').replace(/\r\n/g, '\n')
const content = `// Generated from src/workflow-engine/guest.mjs by scripts/build-workflow-guest.mjs. Do not edit.\nexport const WORKFLOW_GUEST_SOURCE = ${JSON.stringify(code)}\n`
const current = existsSync(output) ? readFileSync(output, 'utf8').replace(/\r\n/g, '\n') : ''
if (current === content) {
  console.log('guest-source.js is up to date')
} else if (check) {
  console.error('guest-source.js is stale: run npm run build')
  process.exit(1)
} else {
  writeFileSync(output, content)
  console.log('guest-source.js updated')
}
