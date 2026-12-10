// What the dex states about one Bot beyond its grade: where it came from, the form it
// is in, and the tags it earned. Each is derived from records the host already keeps
// (the roster, the evidence ledger, the engine adapters); nothing is stored here. The
// shapes are docs/design/data-contract.md's Dex section, and the unsourced fields stay
// empty rather than invented.
import { categoryOf } from '../../../shared/left-column.js'

// A run of this many units that passed first time earns a tag. The design note gives the
// rule ("连续一次过的次数") and no number; this is the first grade's minimum samples.
export const FIRST_PASS_MIN = 3

// Only a Bot on a local agent's route is native. Nothing on a Bot record says a Bot
// ships with the product or came from the market, so no Bot is builtin or market today;
// every other Bot is custom.
export const originOf = native => (native ? 'native' : 'custom')

const firstPassOf = (row) => {
  if (row === null || typeof row !== 'object' || !Array.isArray(row.fitItems)) return undefined
  return row.fitItems.find(item => item?.key === 'firstPass')
}

// The earned tags (design §6: "挣来的由规则从证据生成"). One rule has a source today: the
// run of units at the end of the Bot's counted evidence that passed first time. A row
// with no first-pass item (a workflow run, a hand-off that declared no check) is not a
// break; a reworked unit is. `text` is the English source the page translates, with the
// count as its parameter.
export function earnedTagsOf(rows) {
  let streak = 0
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const item = firstPassOf(rows[index])
    if (item === undefined) continue
    if (item.ok !== true) break
    streak += 1
  }
  return streak >= FIRST_PASS_MIN ? [{ kind: 'earned', text: 'First pass ×{count}', count: streak }] : []
}

// The form line, oldest first. A Bot with no evolution on record is in its first (base)
// form, named after itself; the record is derived from the roster. The forms ledger
// (design §4, §8) has no writer yet, so nothing extends the line.
export function lineageOf(bot) {
  const record = { id: `base:${bot.id}`, kind: 'base', name: bot.name }
  // A record saved before creation times were kept has no date to show.
  if (Number.isFinite(bot.createdAt)) record.at = new Date(bot.createdAt).toISOString()
  return [record]
}

export const formOf = (bot) => {
  const { at: _at, ...form } = lineageOf(bot).at(-1)
  return form
}

// A sentence of the Bot's own, taken from the newest answer its chat's tail holds
// (design §5: a quote comes from what it really said; no line, no quote). The first
// sentence is the quote; a code block is not a saying. The tail's newest line may be
// the user's, so `tail.answer` is the newest assistant line (parts.js); a bot line
// without it is an answer itself. The raw text is checked before the preview's
// whitespace is collapsed, so an indented block still shows it is code.
const QUOTE_MAX = 120
const FENCE = /^\s*(?:```|~~~)/
const INDENTED = /^(?:\t| {4})/
// The first line after the leading blank lines says whether the answer opens with
// code; a block further down is not what the quote starts with.
const firstLineOf = raw => raw.split(/\r?\n/).find(line => line.trim() !== '') ?? ''
const isCode = (raw) => {
  const first = firstLineOf(raw)
  return FENCE.test(first) || INDENTED.test(first)
}
// A quote is what the Bot said, not how it marked it up: the Markdown comes off
// and the words stay. A fenced block is code, not a saying, and goes as a whole.
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/
const stripFences = (text) => {
  const lines = []
  let fence = null
  for (const line of text.split(/\r?\n/)) {
    const marker = FENCE_OPEN.exec(line)
    if (fence === null) {
      if (marker !== null) { fence = marker[1][0]; lines.push(''); continue }
      lines.push(line)
      continue
    }
    if (marker !== null && marker[1][0] === fence) fence = null
  }
  return lines.join('\n')
}
// A line's own markers: a heading, a quoted line or a list item.
const stripLineMarkers = (line) => {
  let out = line
  for (let guard = 0; guard < 8; guard += 1) {
    const next = out
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/, '')
      .replace(/^[ \t]{0,3}>[ \t]?/, '')
      .replace(/^[ \t]*([-*+]|\d{1,9}[.)])[ \t]+/, '')
    if (next === out) break
    out = next
  }
  return out
}
const stripInline = (text) => text
  // An image is its alt text; a link is its text.
  .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
  .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
  // A reference link, and the marker it leaves behind.
  .replace(/\[([^\]\n]*)\]\[[^\]\n]*\]/g, '$1')
  .replace(/\[([^\]\n]+)\]/g, '$1')
  // Inline code keeps its text.
  .replace(/`+([^`\n]*)`+/g, '$1')
  // Bold and italic.
  .replace(/\*\*([^*\n]+)\*\*/g, '$1')
  .replace(/__([^_\n]+)__/g, '$1')
  .replace(/\*([^*\n]+)\*/g, '$1')
  .replace(/(^|[\s(（「【])_([^_\n]+)_(?=$|[\s).,!?:;。，、）」】])/g, '$1$2')
  .replace(/~~([^~\n]+)~~/g, '$1')
  // An autolink is its address; an HTML tag is nothing.
  .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
  .replace(/<\/?[A-Za-z][^>]*>/g, '')
  // A table's columns are separated, not decorated.
  .replace(/\|/g, ' ')
  // An escaped mark is the mark itself.
  .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1')
const plainOf = (raw) => stripInline(stripFences(raw).split('\n').map(stripLineMarkers).join('\n'))
export function quoteOf(tail) {
  if (tail === null || typeof tail !== 'object') return null
  const answer = tail.answer !== null && typeof tail.answer === 'object' ? tail.answer : (tail.kind === 'bot' ? tail : null)
  if (answer === null) return null
  const raw = typeof answer.text === 'string' ? answer.text : String(answer.preview ?? '')
  if (isCode(raw)) return null
  const text = plainOf(raw).replace(/\s+/g, ' ').trim()
  if (text === '') return null
  // The two punctuation sets compete at the same position: an earlier English end
  // wins over a later Chinese stop. A Chinese stop needs no space after it; an
  // English one does.
  const sentence = /^(.+?(?:[。！？]|[.!?](?=\s|$)))/.exec(text)?.[1] ?? text
  const clipped = sentence.length > QUOTE_MAX ? `${sentence.slice(0, QUOTE_MAX - 1).trimEnd()}…` : sentence
  const id = `said:${String(tail.sessionId ?? '')}:${Number.isInteger(answer.seq) ? answer.seq : Number(answer.lastAt ?? 0)}`
  return { id, text: clipped }
}

// The entry (design §6, "图鉴词条"): what the record proves about this Bot, from its
// role, grade and evidence count. It is an English source template the view fills in
// and translates, like an earned tag; a host that writes a real entry passes it through.
export const entryOf = (bot, { evidence }) => {
  const role = typeof bot.role === 'string' ? bot.role.trim() : ''
  if (role !== '') {
    return evidence > 0
      ? '{name} works as {role}. Grade {grade} on {count} evidence rows in the last {days} days.'
      : '{name} works as {role}. No evidence in the last {days} days yet.'
  }
  return evidence > 0
    ? '{name} holds grade {grade} on {count} evidence rows in the last {days} days.'
    : '{name} has no evidence in the last {days} days yet.'
}

// Fixed, earned and the remark, in the design's order. The fixed category is a
// professional Bot's; Anbot and the leads have none.
export const tagsOf = (bot, tier, rows) => {
  const tags = []
  if (tier === 'pro') tags.push({ kind: 'fixed', text: categoryOf(bot) })
  tags.push(...earnedTagsOf(rows))
  if (typeof bot.remark === 'string' && bot.remark !== '') tags.push({ kind: 'remark', text: bot.remark })
  return tags
}
