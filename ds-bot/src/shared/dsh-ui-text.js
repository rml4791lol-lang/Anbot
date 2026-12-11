// The text twin of a dsh-ui card: the fence a Bot writes in a layered reply (#162). Where
// no renderer draws the card (a build without it, IM), and while the card is still
// arriving, the fence reads as these blocks: Markdown lines, or lines kept verbatim (a
// code block). The chat (src/features/reply-view/client/layered-reply.js) and IM (src/features/channels/host/im/format.js) each
// render the same blocks their own way.

// The way the renderer recognizes its own fence language: lowercase, with stray
// punctuation after the word tolerated.
const GENUI_LANGUAGE = /^dsh-ui[>`"'.,;:)\]】」』]*$/i
export const isDshUi = lang => GENUI_LANGUAGE.test(String(lang ?? '').trim())

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const list = values => (Array.isArray(values) ? values : [])
const parse = text => {
  try { return JSON.parse(text) } catch { return null }
}
// A value as one line: a number as written, a string with its line breaks and runs of
// blanks collapsed. Anything else (a computed reference, a missing value) is nothing.
const one = value => (typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '')
  : typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')
const bold = value => { const text = one(value); return text === '' ? '' : `**${text}**` }
const entry = (title, rest) => (rest === '' ? `- **${title}**` : `- **${title}**: ${rest}`)
const lines = values => ({ lines: values.filter(line => line !== '') })

const stat = node => [one(node.label), bold(node.value), one(node.delta)].filter(Boolean).join(' ')

// grid, row, col, card, stack: what they hold, one after another. Stats laid side by
// side share one line.
function box(node) {
  const items = list(node.items)
  const head = one(node.title) === '' ? [] : [lines([bold(node.title)])]
  if (items.length > 1 && items.every(child => record(child) && child.type === 'stat')) {
    return [...head, lines([items.map(stat).join(' · ')])]
  }
  return [...head, ...items.flatMap(project)]
}

const cell = value => one(value).replace(/\|/g, '\\|')

// One table row; an empty cell sits between its pipes as `| |`.
const row = cells => `|${cells.map(text => (text === '' ? ' |' : ` ${text} |`)).join('')}`

// What a row opens on a click: under the row's first cell. A single line of detail joins
// the row's own line.
function detail(label, nodes) {
  const inner = merge(list(nodes).flatMap(project))
  const single = inner.length === 1 && inner[0].lines?.length === 1 ? inner[0].lines[0].slice(2) : undefined
  if (single === undefined) return [`- **${label}**`, ...inner.flatMap(block => (block.lines ?? block.code ?? []).map(line => `  ${line}`))]
  // A line that already names the row needs no second name.
  return [single.startsWith(`**${label}**: `) ? `- ${single}` : `- **${label}**: ${single}`]
}

function table(node) {
  const columns = list(node.columns).map(cell)
  const rows = list(node.rows).filter(Array.isArray)
  const out = []
  if (columns.length > 0 && rows.length > 0) {
    out.push(lines([
      row(columns),
      row(columns.map(() => '---')),
      ...rows.map(cells => row(columns.map((_, at) => cell(cells[at])))),
    ]))
  }
  const opened = rows.map((row, at) => ({ label: one(row[0]) || String(at + 1), nodes: node.details?.[at] }))
  if (opened.some(({ nodes }) => Array.isArray(nodes))) {
    out.push(lines(opened.flatMap(({ label, nodes }) => (Array.isArray(nodes) ? detail(label, nodes) : []))))
  }
  return out
}

// A line of code as inline code, unless it carries a backtick of its own.
const code = value => { const text = one(value); return text === '' || text.includes('`') ? text : `\`${text}\`` }

// One file's change: what was there, what is there now, or both with an arrow between.
function change(oldText, newText) {
  const before = code(oldText)
  const after = code(newText)
  if (before === '') return after === '' ? '' : `+ ${after}`
  return after === '' ? `− ${before}` : `${before} → ${after}`
}

const diff = node => lines(list(node.diffs).map(file => record(file) ? entry(one(file.path), change(file.oldText, file.newText)) : ''))

function accordion(node) {
  return list(node.items).flatMap(item => (record(item)
    ? [...(one(item.title) === '' ? [] : [lines([bold(item.title)])]), ...project(list(item.items))]
    : project([item])))
}

function text(node) {
  const content = typeof node.content === 'string' ? node.content.trim() : ''
  if (content === '') return []
  return [node.mono === true ? { code: content.split('\n') } : { lines: content.split('\n') }]
}

// A chart as a table: a row for each point, a column for each series.
function chart(node) {
  const points = data => new Map(list(data).map(point => [one(point?.label), one(point?.value)]))
  const series = list(node.series).map(item => ({ label: one(item?.label), points: points(item?.data) }))
  const columns = series.length > 0 ? series : [{ label: '', points: points(node.data) }]
  const labels = [...new Set(columns.flatMap(column => [...column.points.keys()]))].filter(label => label !== '')
  if (labels.length === 0) return []
  return [lines([
    row(['', ...columns.map(column => column.label)]),
    row(['---', ...columns.map(() => '---')]),
    ...labels.map(label => row([label, ...columns.map(column => column.points.get(label) ?? '')])),
  ])]
}

const keyvalue = node => lines(list(node.pairs).map(pair => record(pair) ? entry(one(pair.key), one(pair.value)) : ''))

// A list holds plain strings, entries with a title and a line under it, or nodes.
function bulletList(node) {
  return [lines(list(node.items).map(item => {
    if (typeof item === 'string') return `- ${one(item)}`
    if (record(item) && item.type === undefined) return item.title === undefined ? '' : entry(one(item.title), one(item.desc))
    return `- ${stringsOf(item).join(' · ')}`
  }))]
}

const option = item => {
  const label = one(item?.label)
  const hint = one(item?.hint)
  const shown = item?.recommended === true ? `★ ${bold(label)}` : label
  return label === '' ? '' : `- ${shown}${hint === '' ? '' : ` — ${hint}`}`
}

function choices(node) {
  const title = one(node.title)
  const prompt = one(node.prompt)
  const head = title === '' && prompt === '' ? [] : [lines([title === '' ? prompt : prompt === '' ? bold(title) : `${bold(title)}: ${prompt}`])]
  return [...head, lines(list(node.items).map(option))]
}

// Fields that name a part of a node or address the model, rather than say something to
// the reader.
const NOT_TEXT = new Set([
  'type', 'id', 'action', 'icon', 'tone', 'kind', 'size', 'variant', 'align', 'center', 'mode', 'submit', 'group', 'field', 'op',
  'color', 'palette', 'filter', 'filterColumn', 'sortField', 'span', 'when', 'enableWhen', 'disabledReason', 'width', 'cols',
  'gap', 'href', 'mono', 'recommended', 'disabled', 'flat', 'stacked', 'horizontal', 'wrap', 'export', 'total', 'accent', 'full',
  'small', 'max',
])

// Every line of text a node carries, in the order it carries them.
function stringsOf(value, depth = 0) {
  if (typeof value === 'string') return value.trim() === '' ? [] : [value.replace(/\s+/g, ' ')]
  if (typeof value === 'number') return Number.isFinite(value) ? [String(value)] : []
  if (depth > 4 || (!record(value) && !Array.isArray(value))) return []
  return Object.entries(value).flatMap(([key, inner]) => (key.startsWith('$') || NOT_TEXT.has(key) ? [] : stringsOf(inner, depth + 1)))
}

// A node of a kind the twin does not know reads as the text it carries.
const other = node => { const found = stringsOf(node); return found.length === 0 ? [] : [lines(found.map(line => `- ${line}`))] }

const SHAPES = {
  grid: box, row: box, col: box, card: box, stack: box,
  stat: node => lines([stat(node)]),
  table,
  diff,
  accordion,
  text,
  chart,
  keyvalue,
  list: bulletList,
  choices,
}

function project(node) {
  if (Array.isArray(node)) return node.flatMap(project)
  if (!record(node)) return []
  return SHAPES[node.type] !== undefined ? SHAPES[node.type](node) : other(node)
}

// A card: its title, then what it holds. A fence may also hold one node or a list.
function card(spec) {
  const items = Array.isArray(spec) ? spec : Array.isArray(spec.items) ? spec.items : spec.type === undefined ? [] : [spec]
  const head = !Array.isArray(spec) && one(spec.title) !== '' ? [lines([bold(spec.title)])] : []
  return [...head, ...project(items)]
}

const isList = block => block.lines !== undefined && block.lines.length > 0 && block.lines.every(line => /^- |^  /.test(line))

// Lists that follow one another read as one list; a block with nothing in it is not read.
function merge(blocks) {
  const out = []
  for (const block of blocks) {
    if ((block.lines ?? block.code).length === 0) continue
    const last = out.at(-1)
    if (last !== undefined && isList(last) && isList(block)) last.lines.push(...block.lines)
    else out.push(block)
  }
  return out
}

// The part of a spec that is still arriving: up to the last bracket that closed, with
// the brackets still open around it closed.
function arrived(text) {
  const open = []
  let inString = false
  let escaped = false
  let end = -1
  let unclosed = ''
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === '{' || char === '[') open.push(char)
    else if (char === '}' || char === ']') {
      open.pop()
      end = at + 1
      unclosed = open.join('')
    }
  }
  if (end === -1) return null
  const spec = parse(text.slice(0, end) + [...unclosed].reverse().map(char => (char === '{' ? '}' : ']')).join(''))
  return record(spec) || Array.isArray(spec) ? { spec, end } : null
}

const isCard = value => record(value) || Array.isArray(value)

// The blocks a fence body reads as. A fence that does not parse reads as far as it does;
// what is left stays as it was written once the reply settles (`streaming` false), so
// nothing the Bot wrote is lost, and is left out while it is still arriving, because then
// it is only the unfinished tail. Null when there is nothing to read yet.
export function dshUiRead(body, { streaming = false } = {}) {
  const text = typeof body === 'string' ? body.trim() : ''
  if (text === '') return null
  let spec = parse(text)
  let rest = ''
  if (!isCard(spec)) {
    const part = arrived(text)
    // What is left begins after a closed bracket: its comma is syntax, not something the Bot wrote.
    rest = part === null ? text : text.slice(part.end).replace(/^[,\s]+/, '').trim()
    spec = part?.spec ?? null
  }
  const blocks = isCard(spec) ? card(spec) : []
  if (rest !== '' && !streaming) blocks.push({ code: rest.split('\n') })
  return blocks.length === 0 ? null : merge(blocks)
}

// The blocks as one Markdown document: a blank line between blocks, verbatim lines in a fence.
export function dshUiMarkdown(blocks) {
  return blocks.map(block => {
    if (block.lines !== undefined) return block.lines.join('\n')
    const body = block.code.join('\n')
    const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? ['']).map(run => run.length + 1)))
    return `${fence}\n${body}\n${fence}`
  }).join('\n\n')
}

// The blocks as the lines IM sends: Markdown lines as a text block, verbatim lines as a code block.
export function dshUiIm(blocks) {
  return blocks.flatMap(block => (block.lines !== undefined
    ? [{ kind: 'text', lines: block.lines }]
    : [{ kind: 'code', lang: '', lines: block.code, open: true }]))
}

// A Markdown document with its dsh-ui fences read as text, for a surface that has no
// renderer at all (IM, a panel outside the chat's flow). A fence stands on a line of its
// own and closes with a line of its own marker; one that never closed is still arriving,
// and `streaming` decides what is left of it (see dshUiRead).
export function dshUiReadable(markdown, { streaming = false } = {}) {
  const lines = String(markdown).split('\n')
  const out = []
  for (let at = 0; at < lines.length; at += 1) {
    const fence = /^(`{3,}|~{3,})(\S*)[ \t]*$/.exec(lines[at])
    if (fence === null || !isDshUi(fence[2])) {
      out.push(lines[at])
      continue
    }
    const close = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}[ \t]*$`)
    let end = at + 1
    while (end < lines.length && !close.test(lines[end])) end += 1
    const read = dshUiRead(lines.slice(at + 1, end).join('\n'), { streaming: end === lines.length ? streaming : false }) ?? []
    if (read.length > 0) out.push(...dshUiMarkdown(read).split('\n'))
    at = end
  }
  return out.join('\n')
}

// A card's button sends its action back to the Bot as a message for the model ("[genui-action] …
// Component data: {json}", written in English or in Chinese). The renderer calls that
// protocol, not chrome: the user's row shows it as what the reader picked, or else as the
// action's name. Any other message reads as null: it is a message as written.
export function actionReading(text) {
  const value = String(text ?? '')
  const head = /^\[genui-action\][ \t]+([^\s.。]+)/.exec(value)
  if (head === null) return null
  const body = /(?:Component data|组件数据)\s*[:：]?\s*(\{[\s\S]*\})\s*$/.exec(value) ?? /\s(\{[\s\S]*\})\s*$/.exec(value)
  const data = body === null ? null : parse(body[1])
  if (!record(data)) return head[1]
  const picked = [data.selected].flat().map(one).filter(label => label !== '')
  const said = one(data.label ?? data.value)
  return picked.length > 0 ? picked.join(' · ') : said !== '' ? said : head[1]
}
