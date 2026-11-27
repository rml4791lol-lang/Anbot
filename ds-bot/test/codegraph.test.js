import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { indexRootOf, install } from '../src/host/codegraph.js'

const bench = (root) => {
  const tools = []
  const rt = { teamTools: tools, teamFolder: () => root, config: {}, load: async () => {} }
  install(rt)
  return { rt, tool: tools.find(def => def.name === 'codegraph_explore') }
}

test('the index is found at or above the folder, and a tree without one says so', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsb-cg-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const deep = join(root, 'a', 'b')
  mkdirSync(deep, { recursive: true })
  assert.equal(indexRootOf(deep), undefined, 'no index anywhere above')
  mkdirSync(join(root, '.codegraph'))
  assert.equal(indexRootOf(deep), root, 'the nearest index above the folder wins')
})

test('a folder with no index is an answer, not a crash', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsb-cg-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { tool } = bench(root)
  assert.ok(tool, 'the tool is on the team catalog')
  const said = await tool.execute({ query: 'how does the store work' }, { agent: { session: { header: { cwd: root } } } })
  // Whichever of the two answers this machine gives, it is a sentence for the Bot,
  // never a thrown error: installed (no index) or absent.
  assert.match(said, /CodeGraph is not installed|No CodeGraph index covers this folder/)
})

test('the status tells the page whether an index exists, without building one', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsb-cg-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { rt } = bench(root)
  const before = await rt.codegraphStatus()
  assert.equal(before.indexed, false)
  mkdirSync(join(root, '.codegraph'))
  const after = await rt.codegraphStatus()
  assert.equal(after.indexed, true)
  assert.equal(after.root, root)
})
