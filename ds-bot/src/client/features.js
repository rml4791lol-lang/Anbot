import { createElement as h, useSyncExternalStore } from 'react'

// Which Anbot feature plugins are on (t232). The host sends roster.plugins.features
// ({ 'anbot:xxx': true|false }); a feature that is not listed is on. Components that
// read a switch through useFeature re-render when it flips, without a reload.
let features = {}
const listeners = new Set()
export function setFeatures(next) {
  const value = next && typeof next === 'object' ? next : {}
  if (JSON.stringify(value) === JSON.stringify(features)) return
  features = value
  for (const run of [...listeners]) run()
}
const subscribe = (run) => { listeners.add(run); return () => { listeners.delete(run) } }
export const featureOn = id => features[id] !== false
export const useFeature = id => useSyncExternalStore(subscribe, () => features[id] !== false, () => true)

// What a switched-off feature shows in its place.
export function FeatureOff({ name }) {
  return h('div', { className: 'bt-feature-off', role: 'status', style: { padding: '16px', fontSize: '13px', lineHeight: '20px', opacity: 0.7 } },
    '「' + name + '」插件已关闭，可以在 设置 › 插件 里打开。')
}
