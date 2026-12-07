// The `hole(...)` calls of a workflow script whose name is written out as a string literal.
// The confirmation card lists exactly this scan, and the engine checks each runtime call
// against the same line and column, so a name worked out at run time, or the same name called
// from somewhere else, never counts as a confirmed hole. Pure, with no imports: the host
// lists the holes for the card with the scan the engine checks against.
const isIdentifier = (char) => char !== undefined && /[A-Za-z0-9_$]/.test(char)
// After these a `/` starts a regular expression; after the rest it divides.
const WORDS_BEFORE_EXPRESSION = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'])
const canEndExpression = (char) => char !== '' && /[A-Za-z0-9_$)\]"'`]/.test(char)
const isSpace = (char) => char !== undefined && /\s/.test(char)

// A quoted text that starts at `at`, its opening quote: { text, end }, or undefined when the
// text is not one plain literal (it has no end on its line, or a template that puts values in).
function readLiteral(source, at) {
  const quote = source[at]
  if (quote !== "'" && quote !== '"' && quote !== '`') return undefined
  let text = ''
  for (let index = at + 1; index < source.length; index += 1) {
    const char = source[index]
    if (char === quote) return { text, end: index + 1 }
    if (char === '\n' && quote !== '`') return undefined
    if (char !== '\\') {
      if (quote === '`' && char === '$' && source[index + 1] === '{') return undefined
      text += char
      continue
    }
    const next = source[index + 1]
    if (next === undefined) return undefined
    text += next === 'n' ? '\n' : next === 't' ? '\t' : next
    index += 1
  }
  return undefined
}

const skipSpace = (source, at) => {
  while (isSpace(source[at])) at += 1
  return at
}

/**
 * Every `hole('<name>'[, '<prompt>'])` whose name is a string literal, oldest call first.
 * Each names its call site by the 1-based line and column of the `hole` word, the position a
 * stack frame points at when the guest runs the call.
 * @returns {{ name: string, prompt?: string, line: number, column: number }[]}
 */
export function literalHoles(body) {
  if (typeof body !== 'string' || body === '') return []
  const found = []
  // One frame for the script, one more for the code inside each `${ ... }` of a template.
  const stack = [{ template: false, braces: 0 }]
  let index = 0
  let line = 1
  let lineStart = 0
  let previous = ''
  const advance = (count) => {
    const end = index + count
    while (index < end && index < body.length) {
      if (body[index] === '\n') {
        line += 1
        lineStart = index + 1
      }
      index += 1
    }
  }
  while (index < body.length) {
    const char = body[index]
    const next = body[index + 1]
    const top = stack.at(-1)
    if (top.template) {
      if (char === '`') {
        stack.pop()
        advance(1)
        previous = '`'
      } else if (char === '$' && next === '{') {
        stack.push({ template: false, braces: 0 })
        advance(2)
        previous = '{'
      } else advance(char === '\\' ? 2 : 1)
      continue
    }
    if (char === '/' && next === '/') {
      const end = body.indexOf('\n', index)
      advance((end === -1 ? body.length : end) - index)
      continue
    }
    if (char === '/' && next === '*') {
      const end = body.indexOf('*/', index + 2)
      advance((end === -1 ? body.length : end + 2) - index)
      continue
    }
    if (char === "'" || char === '"') {
      let end = index + 1
      while (end < body.length && body[end] !== char && body[end] !== '\n') end += body[end] === '\\' ? 2 : 1
      advance(Math.min(end, body.length) - index + (body[end] === char ? 1 : 0))
      previous = char
      continue
    }
    if (char === '`') {
      stack.push({ template: true, braces: 0 })
      advance(1)
      previous = '`'
      continue
    }
    if (char === '/' && !canEndExpression(previous)) {
      // A regular expression: its quotes and slashes are not code.
      let end = index + 1
      let inClass = false
      while (end < body.length) {
        const inside = body[end]
        if (inside === '\\') end += 1
        else if (inside === '[') inClass = true
        else if (inside === ']') inClass = false
        else if (inside === '/' && !inClass) {
          end += 1
          break
        } else if (inside === '\n') break
        end += 1
      }
      advance(end - index)
      previous = '/'
      continue
    }
    if (char === '{') {
      top.braces += 1
      advance(1)
      previous = char
      continue
    }
    if (char === '}') {
      if (top.braces === 0 && stack.length > 1) stack.pop()
      else top.braces -= 1
      advance(1)
      previous = char
      continue
    }
    if (/[A-Za-z_$]/.test(char)) {
      const word = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(body.slice(index, index + 64))?.[0] ?? char
      if (word === 'hole' && !isIdentifier(body[index - 1]) && body[index - 1] !== '.') {
        const open = skipSpace(body, index + 4)
        if (body[open] === '(') {
          const name = readLiteral(body, skipSpace(body, open + 1))
          const afterName = name === undefined ? -1 : skipSpace(body, name.end)
          if (name !== undefined && (body[afterName] === ',' || body[afterName] === ')')) {
            let prompt
            if (body[afterName] === ',') {
              const second = readLiteral(body, skipSpace(body, afterName + 1))
              const afterPrompt = second === undefined ? -1 : skipSpace(body, second.end)
              if (second !== undefined && (body[afterPrompt] === ',' || body[afterPrompt] === ')')) prompt = second.text
            }
            found.push({ name: name.text, ...(prompt === undefined ? {} : { prompt }), line, column: index - lineStart + 1 })
          }
        }
      }
      advance(word.length)
      previous = WORDS_BEFORE_EXPRESSION.has(word) ? '' : word[0]
      continue
    }
    advance(1)
    if (!isSpace(char)) previous = char
  }
  return found
}

/**
 * The same holes by name, each once: the card and the fill tool speak of a hole by its name,
 * and a name called twice is the error the engine reports when the run reaches the second call.
 * @returns {{ name: string, prompt?: string }[]}
 */
export function holeList(body) {
  const seen = new Set()
  const list = []
  for (const hole of literalHoles(body)) {
    if (seen.has(hole.name)) continue
    seen.add(hole.name)
    list.push({ name: hole.name, ...(hole.prompt === undefined ? {} : { prompt: hole.prompt }) })
  }
  return list
}
