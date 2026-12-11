// The left column's folds: the groups the user closed. The fold is kept in browser
// storage, so the column opens the way the user left it after a reload or a restart.
// Only a closed group is written, so a group nobody touched stays open.

import { useCallback, useEffect, useRef, useState } from 'react'
import { setEntry, sharedMap } from '../../../client/shared-map.js'
import { STORAGE } from '../../../client/storage.js'

// The five groups of the wide column, in the order they are drawn.
export const TIER_IDS = ['leads', 'pro', 'rooms', 'agents', 'archived']

const storeOf = storage => sharedMap(STORAGE.sidebarTiers, storage)

// The groups the user closed. A group that was never closed is not in the map.
export function readCollapsed(storage = globalThis.localStorage) {
  const saved = storeOf(storage).read()
  return TIER_IDS.filter(id => saved[id] === true)
}

// Writes one group's fold and leaves the other groups' folds alone, so a window that
// closes a group of its own does not undo what another window closed.
export function writeTier(id, folded, storage = globalThis.localStorage) {
  storeOf(storage).update(base => setEntry(base, id, folded ? true : undefined))
}

const same = (a, b) => a.length === b.length && a.every(id => b.includes(id))

// The column's folds. Another window's fold arrives as a storage event, so both windows
// show the same groups; storage that cannot be read or written leaves the fold to this
// window alone.
export function useCollapsedTiers(storage = globalThis.localStorage) {
  // The fold is read once, when the column mounts. The state stands the other sidebar
  // tests use do not call a lazy initializer, so the first read goes through a ref.
  const first = useRef(null)
  if (first.current === null) first.current = readCollapsed(storage)
  const [closed, setClosed] = useState(first.current)
  const latest = useRef(closed)
  latest.current = closed
  useEffect(() => {
    const onStorage = event => {
      if (event.key !== STORAGE.sidebarTiers) return
      const next = readCollapsed(storage)
      setClosed(current => same(current, next) ? current : next)
    }
    globalThis.addEventListener?.('storage', onStorage)
    return () => globalThis.removeEventListener?.('storage', onStorage)
  }, [storage])
  const toggle = useCallback(id => {
    const folded = !latest.current.includes(id)
    const next = TIER_IDS.filter(tier => tier === id ? folded : latest.current.includes(tier))
    latest.current = next
    setClosed(next)
    writeTier(id, folded, storage)
  }, [storage])
  return [closed, toggle]
}
