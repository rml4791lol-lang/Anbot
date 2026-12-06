// What the dex states about one Bot beyond its grade: where it came from, the form it
// is in, and the tags it earned. Each is derived from records the host already keeps
// (the roster, the evidence ledger, the engine adapters); nothing is stored here. The
// shapes are docs/design/data-contract.md's Dex section, and the unsourced fields stay
// empty rather than invented.
import { categoryOf } from '../shared/left-column.js'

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

// Fixed, earned and the remark, in the design's order. The fixed category is a
// professional Bot's; Anbot and the leads have none.
export const tagsOf = (bot, tier, rows) => {
  const tags = []
  if (tier === 'pro') tags.push({ kind: 'fixed', text: categoryOf(bot) })
  tags.push(...earnedTagsOf(rows))
  if (typeof bot.remark === 'string' && bot.remark !== '') tags.push({ kind: 'remark', text: bot.remark })
  return tags
}
