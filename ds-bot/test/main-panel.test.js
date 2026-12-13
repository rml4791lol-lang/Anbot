import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { leaveMainPanel, panelRegistered } from '../src/client/main-panel.js'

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

test('a page counts as open only once the main area holds it under its key', () => {
  const ctx = { slots: { entries: area => (area === 'main' ? [{ options: { key: 'lead:chef' } }, { options: { key: 'bot:painter' } }] : []) } }
  assert.equal(panelRegistered(ctx, 'lead:chef'), true)
  assert.equal(panelRegistered(ctx, 'bot:painter'), true)
  // Registered a beat after the roster lists the Bot: not there yet.
  assert.equal(panelRegistered(ctx, 'bot:copy'), false)
  assert.equal(panelRegistered({}, 'lead:chef'), false)
  assert.equal(panelRegistered(undefined, 'lead:chef'), false)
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

test("a lead's page and a Bot's card are selected only once they are registered", () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  for (const [opener, key, fallback] of [
    ['openLead: (leadId) => {', 'panelRegistered(ctx, `lead:${leadId}`)', 'ctx.layout.selectPanel(null)'],
    ['openBot: (botId) => {', 'panelRegistered(ctx, `botcard:${botId}`)', 'actions.openSession(botId)'],
  ]) {
    const start = source.indexOf(opener)
    assert.ok(start >= 0, opener)
    const body = source.slice(start, source.indexOf('},', start) + 2)
    assert.ok(body.includes(key), `${opener} does not look the key up first`)
    // The select comes after the lookup, and the fallback is what runs without it.
    assert.ok(body.indexOf(key) < body.indexOf('ctx.layout.selectPanel(`'), opener)
    assert.ok(body.includes(fallback), `${opener} has no way back`)
  }
})
