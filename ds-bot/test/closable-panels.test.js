import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { applyClosePlan, armClosablePanels, closePlan, closeReviewTab, resetClosablePanels, reviewTabId } from '../src/features/checkpoints/client/closable-panels.js'

const { JSDOM } = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../dev/harness/package.json'))('jsdom')

test('the review tab closes by its own id, and an open column collapses when it has none', () => {
  const sidebar = {
    closed: [],
    collapsed: 0,
    active: () => ({ id: 'tab-review', kind: 'changes-review' }),
    close(id) { this.closed.push(id) },
    isExpanded: () => true,
    toggleExpanded() { this.collapsed += 1 },
  }
  assert.deepEqual(closePlan(sidebar, 'from-dom'), { action: 'close', tabId: 'from-dom' })
  assert.equal(closeReviewTab(sidebar, 'from-dom').action, 'close')
  assert.deepEqual(sidebar.closed, ['from-dom'])
  assert.deepEqual(closePlan(sidebar), { action: 'close', tabId: 'tab-review' })
  const plain = { collapsed: 0, isExpanded: () => true, toggleExpanded() { this.collapsed += 1 } }
  assert.deepEqual(closePlan(plain), { action: 'collapse' })
  applyClosePlan(plain, closePlan(plain))
  assert.equal(plain.collapsed, 1)
  assert.deepEqual(closePlan(null), { action: 'none' })
  assert.deepEqual(closePlan({ isExpanded: () => false, toggleExpanded() {} }), { action: 'none' })
})

test('the review, the task list and a float each get a close, and a dismissed list stays dismissed', () => {
  resetClosablePanels()
  const dom = new JSDOM(`<!doctype html><body>
    <div data-sidebar-right-panel>
      <button data-sidebar-right-toggle>collapse</button>
      <div data-sidebar-right-tab="review-1"><section data-changes-review>12 changes</section></div>
    </div>
    <section data-testid="todo-panel"><span>No tasks</span></section>
    <div data-dockkit-float><p>Floating notes</p></div>
  </body>`)
  const doc = dom.window.document
  const closed = []
  armClosablePanels(doc, { closeReview: () => closed.push(reviewTabId(doc)), labels: { review: 'Close the review', todo: 'Close task list', panel: 'Close panel' } })
  assert.equal(reviewTabId(doc), 'review-1')
  const review = doc.querySelector('[data-bt-panel-close="review"]')
  const todo = doc.querySelector('[data-bt-panel-close="todo"]')
  const float = doc.querySelector('[data-bt-panel-close="float"]')
  assert.equal(review.getAttribute('aria-label'), 'Close the review')
  assert.equal(todo.getAttribute('aria-label'), 'Close task list')
  assert.equal(float.getAttribute('aria-label'), 'Close panel')
  assert.equal(doc.querySelector('[data-sidebar-right-toggle]').style.pointerEvents, 'auto')
  assert.equal(doc.querySelector('[data-dockkit-float]').style.pointerEvents, 'auto')
  review.dispatchEvent(new dom.window.Event('click', { bubbles: true }))
  assert.deepEqual(closed, ['review-1'])
  todo.dispatchEvent(new dom.window.Event('click', { bubbles: true }))
  assert.equal(doc.querySelector('[data-testid="todo-panel"]').hidden, true)
  const again = new JSDOM(`<!doctype html><body><section data-testid="todo-panel"><span>No tasks</span></section></body>`).window.document
  armClosablePanels(again, { labels: { todo: 'Close task list' } })
  assert.equal(again.querySelector('[data-testid="todo-panel"]').hidden, true)
  const changed = new JSDOM(`<!doctype html><body><section data-testid="todo-panel"><span>One task</span></section></body>`).window.document
  armClosablePanels(changed, { labels: { todo: 'Close task list' } })
  assert.equal(changed.querySelector('[data-testid="todo-panel"]').hidden, false)
  resetClosablePanels()
})
