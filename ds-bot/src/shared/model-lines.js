// A model line for a local agent: what the CLI cannot tell us about a model it
// serves — the window it really runs with, whether it takes pictures, and the
// thinking levels it accepts. The host parses the stored form; the page formats
// the same line back into its box, so the two never drift.
//
//   <id> | <display name> | <context window> | <input kinds> | <thinking levels>
// e.g. `claude-opus-5-5 | Opus 5.5 | 400k | text,image | low,high,max`
const SIZE = /^(\d+(?:\.\d+)?)\s*([kKmM])?$/u
const INPUT_KINDS = new Set(['text', 'image'])

export function parseSize(text) {
  const match = SIZE.exec(String(text ?? '').trim())
  if (match === null) return undefined
  const value = Number(match[1]) * (match[2] === undefined ? 1 : /k/iu.test(match[2]) ? 1024 : 1024 * 1024)
  return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined
}

const splitList = text => String(text ?? '').split(/[,\s]+/u).map(item => item.trim()).filter(Boolean)

export function parseModelLine(line) {
  const [rawId, rawName, rawSize, rawInput, rawEfforts] = String(line ?? '').split('|').map(part => part.trim())
  const id = rawId ?? ''
  if (id === '' || /\s/u.test(id)) return undefined
  const model = { id }
  if (rawName !== undefined && rawName !== '') model.name = rawName.slice(0, 80)
  if (rawSize !== undefined && rawSize !== '') {
    const contextWindow = parseSize(rawSize)
    if (contextWindow === undefined) throw new Error(`${rawSize} is not a context window such as 200k or 1000000`)
    model.contextWindow = contextWindow
  }
  if (rawInput !== undefined && rawInput !== '') {
    const input = splitList(rawInput).map(kind => kind.toLowerCase()).filter(kind => INPUT_KINDS.has(kind))
    if (input.length === 0) throw new Error(`${rawInput} is not an input kind; use text and/or image`)
    model.input = [...new Set(input)]
  }
  if (rawEfforts !== undefined && rawEfforts !== '') {
    const efforts = splitList(rawEfforts).map(effort => effort.toLowerCase())
    if (efforts.length > 0) model.reasoningEfforts = [...new Set(efforts)]
  }
  return model
}

// A model as the page shows it: the same line the parser reads back.
export const formatModelLine = model => [
  model?.id ?? '',
  model?.name ?? '',
  model?.contextWindow === undefined ? '' : String(model.contextWindow),
  (model?.input ?? []).join(','),
  (model?.reasoningEfforts ?? []).join(','),
].join(' | ').replace(/(\s*\|\s*)+$/u, '')
