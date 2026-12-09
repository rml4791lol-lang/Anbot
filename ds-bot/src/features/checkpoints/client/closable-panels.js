// The diff review and the task list are DSH surfaces. The review's close is
// the public sidebar (`close` on the tab, else collapse). The task list has
// no dismiss of its own, and a floating card inherits the column's
// `pointer-events: none`, so a control on it can be seen and not clicked.
// This arms the controls Anbot can reach without patching DSH.

const REVIEW = '[data-changes-review]'
const TODO = '[data-testid="todo-panel"]'
const FLOAT = '[data-dockkit-float]'
const CLOSE_LABEL = /close|关闭|關閉|閉じる|닫기|cerrar|fermer|schließen/i

const dismissed = new Set()

export function resetClosablePanels() {
  dismissed.clear()
}

function signatureOf(node) {
  const clone = node.cloneNode(true)
  for (const extra of clone.querySelectorAll('[data-bt-panel-close]')) extra.remove()
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)
}

function hasClose(node) {
  for (const button of node.querySelectorAll('button')) {
    if (button.dataset.btPanelClose !== undefined) return true
    if (CLOSE_LABEL.test(button.getAttribute('aria-label') ?? '')) return true
  }
  return false
}

function armClicks(doc) {
  const clickable = '[data-dockkit-host], [data-dockkit-float], [data-testid="todo-panel"], [data-sidebar-right-toggle]'
  for (const node of doc.querySelectorAll(clickable)) node.style.pointerEvents = 'auto'
  const controls = '[data-sidebar-right-panel] button, [data-sidebar-right-panel] [role="tab"], [data-dockkit-float] button, [data-sidebar-right-toggle]'
  for (const node of doc.querySelectorAll(controls)) {
    node.style.webkitAppRegion = 'no-drag'
    node.style.pointerEvents = 'auto'
  }
}

function addClose(doc, node, { label, kind, onClick }) {
  if (node.querySelector(`[data-bt-panel-close="${kind}"]`)) return
  const button = doc.createElement('button')
  button.type = 'button'
  button.className = 'bt-panel-x'
  button.dataset.btPanelClose = kind
  button.setAttribute('aria-label', label)
  button.textContent = '×'
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    onClick()
  })
  node.prepend(button)
}

function hideDismissed(node) {
  const signature = signatureOf(node)
  if (signature !== '' && dismissed.has(signature)) node.hidden = true
  return signature
}

// The tab id DSH stamps on the review's body, so close hits that tab and not
// whichever tab happens to be active.
export function reviewTabId(doc) {
  const review = doc?.querySelector?.(REVIEW)
  const tab = review?.closest?.('[data-sidebar-right-tab]')
  const id = tab?.getAttribute?.('data-sidebar-right-tab')
  return typeof id === 'string' && id !== '' ? id : undefined
}

// Close the review tab when we know it. Otherwise collapse the open column.
export function closePlan(sidebar, tabId) {
  if (sidebar === null || typeof sidebar !== 'object') return { action: 'none' }
  if (typeof tabId === 'string' && tabId !== '' && typeof sidebar.close === 'function') return { action: 'close', tabId }
  let active
  try { active = typeof sidebar.active === 'function' ? sidebar.active() : undefined } catch { active = undefined }
  const kind = typeof active?.kind === 'string' ? active.kind : ''
  const content = typeof active?.contentId === 'string' ? active.contentId : ''
  if (active?.id && (kind === 'changes-review' || content.includes('changes-review')) && typeof sidebar.close === 'function') {
    return { action: 'close', tabId: active.id }
  }
  try {
    if (typeof sidebar.isExpanded === 'function' && sidebar.isExpanded() && typeof sidebar.toggleExpanded === 'function') return { action: 'collapse' }
  } catch { /* a column we cannot read stays as it is */ }
  return { action: 'none' }
}

export function applyClosePlan(sidebar, plan) {
  if (plan?.action === 'close') sidebar.close(plan.tabId)
  else if (plan?.action === 'collapse') sidebar.toggleExpanded()
}

export function closeReviewTab(sidebar, tabId) {
  const plan = closePlan(sidebar, tabId)
  applyClosePlan(sidebar, plan)
  return plan
}

// `labels.review`, `labels.todo` and `labels.panel` are the current language.
// `closeReview` closes the diff tab through the sidebar service.
export function armClosablePanels(doc, { closeReview, labels = {} } = {}) {
  if (doc === null || doc === undefined || typeof doc.querySelectorAll !== 'function') return
  armClicks(doc)
  const review = doc.querySelector(REVIEW)
  if (review && typeof closeReview === 'function') {
    addClose(doc, review, { label: labels.review ?? 'Close the review', kind: 'review', onClick: closeReview })
  }
  const todo = doc.querySelector(TODO)
  if (todo) {
    const signature = hideDismissed(todo)
    if (!hasClose(todo)) {
      addClose(doc, todo, {
        label: labels.todo ?? 'Close task list',
        kind: 'todo',
        onClick: () => {
          if (signature !== '') dismissed.add(signature)
          todo.hidden = true
        },
      })
    }
  }
  for (const float of doc.querySelectorAll(FLOAT)) {
    if (float.querySelector(REVIEW) || float.querySelector(TODO)) continue
    const signature = hideDismissed(float)
    if (hasClose(float)) continue
    addClose(doc, float, {
      label: labels.panel ?? 'Close panel',
      kind: 'float',
      onClick: () => {
        if (signature !== '') dismissed.add(signature)
        float.hidden = true
      },
    })
  }
}
