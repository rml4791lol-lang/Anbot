// Copies the technical notes a Bot can read from docs/dev into the plugin package, where
// the knowledge base registers them from at run time (src/features/workbench/host/knowledge.js). The package
// is packed from ds-bot/ alone, so a note has to be in it to reach an installed Anbot.
// One file per note, the same text.
//
//   node scripts/build-knowledge.mjs            writes knowledge/
//   node scripts/build-knowledge.mjs --check    exits 1 when a copy is stale or missing
//
// A note gets into the knowledge base by being named here, then `npm run build`. The
// release and packaging checklists and the note on the docs themselves are left out:
// they are steps for a person, not something a Bot reads to do its work.
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const NOTES = [
  'account', 'bot-card', 'dex', 'intent-reader', 'lead-capability', 'lead-page', 'left-column', 'plans', 'preset-copies',
  'skill-ledger', 'smoke', 'star-map', 'start-handoff', 'unified-data-source', 'workbench', 'workflow-authoring', 'workflow-authoring-checklist',
  'workflow-by-name', 'workflow-engine', 'workflow-run', 'workflow-schedule',
]
const clean = text => text.replace(/\r\n/g, '\n')

// The text of every copy, by file name, and the source it comes from.
export function knowledgeCopies() {
  const copies = new Map()
  for (const note of NOTES) {
    copies.set(`${note}.md`, { source: fileURLToPath(new URL(`../../docs/dev/${note}.md`, import.meta.url)), text: clean(readFileSync(new URL(`../../docs/dev/${note}.md`, import.meta.url), 'utf8')) })
  }
  return copies
}

// `{ name: text }` of the copies as they should be, for a test to compare with.
export const knowledgeBundle = () => Object.fromEntries([...knowledgeCopies()].map(([name, { text }]) => [name, text]))

// The names of the copies that differ from their source or are not there, and of the
// files in knowledge/ that no note is named for.
export function staleKnowledge() {
  const copies = knowledgeCopies()
  const folder = new URL('../knowledge/', import.meta.url)
  const present = existsSync(folder) ? readdirSync(folder) : []
  const stale = []
  for (const [name, { text }] of copies) {
    const current = present.includes(name) ? clean(readFileSync(new URL(`../knowledge/${name}`, import.meta.url), 'utf8')) : null
    if (current !== text) stale.push(name)
  }
  return { stale, extra: present.filter(name => !copies.has(name)), copies }
}

function main() {
  const check = process.argv.includes('--check')
  const { stale, extra, copies } = staleKnowledge()
  if (stale.length === 0 && extra.length === 0) {
    console.log('knowledge/ is up to date')
    return
  }
  if (!check) {
    mkdirSync(new URL('../knowledge/', import.meta.url), { recursive: true })
    for (const [name, { text }] of copies) writeFileSync(new URL(`../knowledge/${name}`, import.meta.url), text)
    for (const name of extra) unlinkSync(new URL(`../knowledge/${name}`, import.meta.url))
    console.log(`knowledge/ updated (${copies.size} notes)`)
    return
  }
  for (const name of stale) console.error(`knowledge/${name} is stale`)
  for (const name of extra) console.error(`knowledge/${name} is not a note in scripts/build-knowledge.mjs`)
  console.error('knowledge/ is stale: run npm run build')
  process.exit(1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
