// Compare one skill file against a reference guide, sentence by sentence, and exit
// non-zero when any normalized sentence appears in both. The reference is passed as a
// path so it stays outside the repository: no third-party text or path is committed.
//
//   node dev/skill-overlap.mjs <reference.md> [skill.md]
//
// Sentences are compared after lowercasing, stripping markdown markers and collapsing
// whitespace; fenced code blocks are ignored because they are code, not prose.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const referencePath = process.argv[2]
const skillPath = process.argv[3] ?? fileURLToPath(new URL('../src/features/skills/host/skills/anbot-workflow-authoring/SKILL.md', import.meta.url))
if (referencePath === undefined) {
  console.error('usage: node dev/skill-overlap.mjs <reference.md> [skill.md]')
  process.exit(2)
}

const proseOf = (raw) => {
  const lines = String(raw).replace(/\r\n/g, '\n').split('\n')
  const out = []
  let fenced = false
  for (const line of lines) {
    if (line.startsWith('```')) { fenced = !fenced; continue }
    if (fenced) continue
    // Frontmatter is metadata, not prose.
    if (!out.length && /^(name|description|when_to_use|whenToUse):/.test(line)) continue
    out.push(line)
  }
  return out.join('\n')
}

const normalize = (sentence) => sentence
  .toLowerCase()
  .replace(/\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/[`*_>#|]/g, ' ')
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/[.!?;:,]+$/u, '')

const sentencesOf = (raw) => proseOf(raw)
  // A numbered heading's number is a list marker, not a sentence of its own.
  .replace(/^#{1,6}\s*\d+\.\s*/gm, '')
  // Markdown table rows are cells, not sentences; join them with spaces first.
  .replace(/^\|.*\|$/gm, row => row.split('|').join(' '))
  .split(/(?<=[.!?])\s+/u)
  .map(normalize)
  .filter(sentence => sentence.length > 0 && !/^(?:\d+|[ivxlc]+)$/i.test(sentence))

const reference = sentencesOf(readFileSync(referencePath, 'utf8'))
const skill = sentencesOf(readFileSync(skillPath, 'utf8'))
const seen = new Map()
for (const sentence of reference) seen.set(sentence, (seen.get(sentence) ?? 0) + 1)

const overlaps = []
for (const sentence of skill) {
  if (seen.has(sentence)) overlaps.push(sentence)
}

const unique = [...new Set(overlaps)]
console.log(`reference sentences: ${reference.length}`)
console.log(`skill sentences: ${skill.length}`)
console.log(`identical normalized sentences: ${unique.length}`)
for (const sentence of unique) console.log(`  - ${sentence}`)
process.exit(unique.length === 0 ? 0 : 1)
