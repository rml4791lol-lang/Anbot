// A tiny observable source: a value, its listeners and one setter. The shell keeps its
// theme registry in one (themes.js) and the features publish live state through the
// inject `hooks` compartment with it.
export function createSource(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set(next) {
      const resolved = typeof next === 'function' ? next(value) : next
      if (resolved === value) return
      value = resolved
      // oxlint-disable-next-line unicorn/no-useless-spread -- the listeners are notified as they were subscribed; one may unsubscribe during the call.
      for (const listener of [...listeners]) listener()
    },
  }
}
