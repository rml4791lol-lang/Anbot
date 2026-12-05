import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { leaveMainPanel } from '../src/client/main-panel.js'

const ctxWith = (activePanelId) => {
  const calls = []
  return {
    calls,
    ctx: {
      layout: {
        panelInfo: { getSnapshot: () => ({ activePanelId }) },
        selectPanel: id => calls.push(id),
      },
    },
  }
}

test('opening a conversation clears the main-area panel first', () => {
  const { ctx, calls } = ctxWith('phone')
  leaveMainPanel(ctx)
  assert.deepEqual(calls, [null])
  const empty = ctxWith(null)
  leaveMainPanel(empty.ctx)
  assert.deepEqual(empty.calls, [])
  leaveMainPanel(undefined)
  assert.deepEqual(calls, [null])
})

test('both conversation openers call the clear before they navigate', () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  for (const opener of ['openSession: (id) => {', 'openAgentSession: (sessionId) => {']) {
    const start = source.indexOf(opener)
    assert.ok(start >= 0, opener)
    const body = source.slice(start, start + 220)
    assert.match(body, /leavePanel\(\)/, opener)
  }
})
