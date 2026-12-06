import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { removeHome } from './tmp-home.mjs'

const homeWith = files => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-tmp-home-'))
  for (let index = 0; index < files; index += 1) writeFileSync(join(dir, `file-${index}.json`), '{}')
  return dir
}
const leftovers = dir => readdirSync(tmpdir()).filter(name => name.startsWith(`${basename(dir)}.removing-`))
const clean = dir => {
  rmSync(dir, { recursive: true, force: true })
  for (const left of leftovers(dir)) rmSync(join(tmpdir(), left), { recursive: true, force: true })
}

test('removeHome takes the home with everything in it, and a home that is already gone is fine', () => {
  const dir = homeWith(3)
  try {
    mkdirSync(join(dir, 'ledger'))
    writeFileSync(join(dir, 'ledger', 'pair.jsonl'), '')
    removeHome(dir)
    assert.equal(existsSync(dir), false)
    assert.deepEqual(leftovers(dir), [])
    removeHome(dir)
  } finally {
    clean(dir)
  }
})

// A write that lands while the home is being removed is what failed on Node 22 (#117): the
// removal re-read the directory once, then only retried rmdir over the late file. The
// removal blocks this thread, so the late write comes from a worker.
test('removeHome survives a write that lands in the middle of the removal', async () => {
  const dir = homeWith(15000)
  const writer = new Worker(new URL('./fixtures/late-writer.mjs', import.meta.url), { workerData: join(dir, 'ledger') })
  try {
    assert.doesNotThrow(() => removeHome(dir))
    await once(writer, 'exit')
    // A write that came after the last pass recreated the old path; one more pass takes it.
    removeHome(dir)
    assert.equal(existsSync(dir), false)
    assert.deepEqual(leftovers(dir), [])
  } finally {
    clean(dir)
  }
})
