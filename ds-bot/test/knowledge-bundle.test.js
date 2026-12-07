import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { knowledgeBundle, NOTES } from '../scripts/build-knowledge.mjs'

// knowledge/ holds the notes of docs/dev that the knowledge base registers from. It is
// committed, so a note edited without a new copy would ship the old words.
test('knowledge/ is the copy of the technical notes the build script names', () => {
  const wanted = knowledgeBundle()
  const folder = new URL('../knowledge/', import.meta.url)
  const present = readdirSync(folder).sort()
  assert.deepEqual(present, Object.keys(wanted).sort(), 'knowledge/ is stale: run `npm run build` and commit it')
  for (const name of Object.keys(wanted)) {
    assert.equal(readFileSync(new URL(`../knowledge/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'), wanted[name], `knowledge/${name} is stale: run \`npm run build\` and commit it`)
  }
  // Every note is a real document of docs/dev, and each is named once.
  assert.equal(new Set(NOTES).size, NOTES.length)
  for (const note of NOTES) {
    const source = readFileSync(new URL(`../../docs/dev/${note}.md`, import.meta.url), 'utf8')
    assert.match(source, /^# /m, `docs/dev/${note}.md starts with a title`)
  }
})
