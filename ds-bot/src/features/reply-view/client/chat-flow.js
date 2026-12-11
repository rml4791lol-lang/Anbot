import { useEffect, useState } from 'react'
import { noteClientError } from '../../feedback/client.diagnostics.js'

// -------------------------------------------------------------------------
// Where the shell's chat column is. The shell's running status renders inside the flow,
// before its pending steering rows, so a row hosted there sits above an interjection's echo
// until the echo commits to the transcript. The flow is the column around the shell's slot;
// a row that must come after every row the shell draws mounts at its end and stays there.
// The slot can sit under wrappers the shell adds around the flow, so the search is a
// descendant one; a flow without a slot falls back to the first flow. No flow at all is a
// mount failure, noted once per page — the observer keeps retrying in case the transcript is
// only mid-mount.
// The slot sits at the end of the flow, so the search walks the whole transcript; it runs
// every frame the transcript changes, so the last slot found is kept while it stays in its
// flow and running. A row lets it go when it stops, so a chat left behind is not held in
// memory.
let mountMissed = false
let runningSlot = null
export function findHost() {
  const kept = runningSlot?.slot
  if (kept?.ownerDocument === document && kept?.isConnected && runningSlot.host?.isConnected && kept.hasAttribute('data-chat-running') && kept.closest('[data-chat-flow]') === runningSlot.host) return runningSlot.host
  const slot = document.querySelector('[data-chat-flow] [data-chat-running]')
  const node = slot?.closest('[data-chat-flow]') ?? document.querySelector('[data-chat-flow]')
  runningSlot = slot ? { slot, host: node } : null
  if (node === null && !mountMissed) {
    mountMissed = true
    noteClientError('activity row', new Error('[data-chat-flow] not found'))
  }
  return node
}

export function releaseHost() {
  runningSlot = null
}

export function useRunningHost(active) {
  const [host, setHost] = useState(null)
  useEffect(() => {
    if (!active) { releaseHost(); setHost(null); return undefined }
    let frame = 0
    let currentHost = null
    let currentSlot = null
    const find = () => {
      frame = 0
      const node = findHost()
      currentHost = node
      currentSlot = node && runningSlot?.host === node ? runningSlot.slot : null
      setHost(prev => (prev === node ? prev : node))
    }
    const observer = new MutationObserver(() => {
      if (currentHost?.isConnected && currentSlot?.isConnected && currentSlot.hasAttribute('data-chat-running') && currentHost.contains(currentSlot)) return
      if (!frame) frame = requestAnimationFrame(find)
    })
    observer.observe(document.querySelector('[data-conversation-scroll]') ?? document.body, { childList: true, subtree: true })
    find()
    return () => { cancelAnimationFrame(frame); observer.disconnect(); releaseHost() }
  }, [active])
  return host
}
