import { useEffect, useRef } from 'react'

// -------------------------------------------------------------------------
// Overlays: new chat, bot exchange, details drawer, context menu

// Escape closes only the newest open layer at the highest priority, so a dialog,
// menu, or inline editor over the details pane does not take the pane down with it.
const escapeLayers = []
const topEscapeLayer = () => {
  let top = null
  for (const layer of escapeLayers) {
    if (top === null || layer.priority >= top.priority) top = layer
  }
  return top
}
const onEscapeKey = (event) => {
  if (event.defaultPrevented || event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
  topEscapeLayer()?.ref.current()
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Keep Tab inside an open dialog, then put focus back on the control that opened it.
export function trapDialogFocus(root) {
  if (!root?.ownerDocument) return () => {}
  const document = root.ownerDocument
  const trigger = document.activeElement
  const focusable = () => [...root.querySelectorAll(FOCUSABLE)]
    .filter(element => element.getAttribute('aria-hidden') !== 'true' && element.closest('[inert]') === null)
  const onKeyDown = (event) => {
    if (event.key !== 'Tab') return
    const items = focusable()
    if (items.length === 0) {
      event.preventDefault()
      if (typeof root.focus === 'function') root.focus()
      return
    }
    const first = items[0]
    const last = items.at(-1)
    const active = document.activeElement
    if (event.shiftKey && (active === first || !root.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !root.contains(active))) {
      event.preventDefault()
      first.focus()
    }
  }
  document.addEventListener('keydown', onKeyDown)
  const initial = focusable()[0] ?? root
  if (typeof initial.focus === 'function') initial.focus()
  return () => {
    document.removeEventListener('keydown', onKeyDown)
    if (trigger && trigger.isConnected !== false && typeof trigger.focus === 'function') trigger.focus()
  }
}

export function useEscape(onClose, active = true, { priority = 0 } = {}) {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    if (!active) return undefined
    const layer = { ref, priority }
    if (escapeLayers.length === 0) window.addEventListener('keydown', onEscapeKey)
    escapeLayers.push(layer)
    return () => {
      const index = escapeLayers.indexOf(layer)
      if (index !== -1) escapeLayers.splice(index, 1)
      if (escapeLayers.length === 0) window.removeEventListener('keydown', onEscapeKey)
    }
  }, [active, priority])
}
