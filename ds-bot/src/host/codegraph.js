// CodeGraph: the code intelligence index a Bot may consult before it greps. The
// user owns the index (`codegraph init`), so this module never builds one: it
// reports whether a folder has one and asks it, and says plainly when there is
// none instead of pretending the code was searched.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { findExecutable } from './local-agents/discover.js'
import { output } from './tools.js'

const run = promisify(execFile)
const TIMEOUT_MS = 120_000
const OUTPUT_MAX = 60_000
const QUERY_MAX = 400

// The nearest folder at or above `dir` that holds a CodeGraph index, as the CLI
// resolves it; undefined when this tree has none.
export function indexRootOf(dir) {
  let at = dir
  for (let depth = 0; depth < 12; depth += 1) {
    if (existsSync(join(at, '.codegraph'))) return at
    const parent = join(at, '..')
    if (parent === at) break
    at = parent
  }
  return undefined
}

const clip = text => (text.length > OUTPUT_MAX ? `${text.slice(0, OUTPUT_MAX)}\n… (cut at ${OUTPUT_MAX} characters; ask a narrower question)` : text)

export function install(rt) {
  const binary = () => findExecutable('codegraph')
  const folderOfRoot = () => rt.teamFolder?.() ?? rt.config?.workspace ?? process.cwd()

  // What this machine has, for the Settings page and for a Bot that asks.
  async function codegraphStatus() {
    const path = binary()
    if (path === undefined) return { installed: false, indexed: false, root: null, version: null }
    const root = indexRootOf(folderOfRoot()) ?? null
    let version = null
    try {
      const { stdout } = await run(path, ['--version'], { timeout: 10_000, windowsHide: true })
      version = String(stdout).trim().split('\n')[0] || null
    } catch { /* a binary that cannot report its version still answers queries */ }
    return { installed: true, indexed: root !== null, root, version }
  }

  // Ask the index. A folder without one is an answer, not a failure: the Bot is
  // told so it can fall back to reading the code rather than guess.
  async function codegraphExplore({ query, dir, signal }) {
    const path = binary()
    if (path === undefined) return { ok: false, reason: 'CodeGraph is not installed on this computer.' }
    const root = indexRootOf(dir ?? folderOfRoot())
    if (root === undefined) return { ok: false, reason: 'No CodeGraph index covers this folder. Ask the user to run `codegraph init` in the project, or find the code by reading it.' }
    const text = String(query ?? '').trim()
    if (text === '') return { ok: false, reason: 'Ask a question or name the symbols to explore.' }
    if (text.length > QUERY_MAX) return { ok: false, reason: `Keep the question under ${QUERY_MAX} characters.` }
    // The CLI reads the index from the project path; the query rides as words.
    const { stdout, stderr } = await run(path, ['explore', text, '-p', root], {
      timeout: TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      ...(signal === undefined ? {} : { signal }),
    }).catch((error) => ({ stdout: error?.stdout ?? '', stderr: error?.stderr ?? error?.message ?? '' }))
    const body = String(stdout ?? '').trim()
    if (body === '') return { ok: false, reason: String(stderr ?? '').trim().split('\n').slice(-3).join(' ') || 'CodeGraph returned nothing.' }
    return { ok: true, root, text: clip(body) }
  }

  rt.teamTools.push(defineTool({
    name: 'codegraph_explore',
    description: 'Explore a codebase through its CodeGraph index: the relevant symbols\' source and the call paths between them, in one call, more accurately and in fewer round trips than grepping. Use it before searching code when the project has an index. Ask a question or name the symbols and files you are about to change.',
    parameters: {
      query: { type: 'string', required: true, description: 'A question, or the symbol and file names to explore' },
      dir: { type: 'string', description: 'Folder to start from; defaults to the team folder' },
    },
    output,
    async execute(args, exec) {
      const cwd = exec.agent?.session?.header?.cwd ?? folderOfRoot()
      const result = await codegraphExplore({ query: args.query, dir: typeof args.dir === 'string' && args.dir !== '' ? args.dir : cwd, signal: exec.signal })
      if (!result.ok) return result.reason
      return `Indexed at ${result.root}\n\n${result.text}`
    },
  }))

  Object.assign(rt, { codegraphStatus, codegraphExplore })
}
