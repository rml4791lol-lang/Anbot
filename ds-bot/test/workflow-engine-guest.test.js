// The guest travels inside the PTC program, so its embedded copy must match the file.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { WORKFLOW_GUEST_SOURCE } from '../src/workflow-engine/guest-source.js'

// Git on Windows checks the file out with CRLF; the embedded copy travels with LF.
const source = readFileSync(new URL('../src/workflow-engine/guest.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('guest-source.js embeds src/workflow-engine/guest.mjs exactly', () => {
  assert.equal(WORKFLOW_GUEST_SOURCE, source)
})

test('the guest imports only node:vm and exports the entry the host calls', () => {
  const imports = [...source.matchAll(/^\s*(?:import|export)\s+(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm)].map(match => match[1])
  assert.deepEqual([...new Set(imports)], ['node:vm'])
  assert.match(source, /export \{ runWorkflowGuest \};/)
})
