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
  // oxlint-disable-next-line unicorn/no-useless-spread -- the features are notified as they were subscribed; a listener may unsubscribe during the call.
  for (const run of [...listeners]) run()
}
const subscribe = (run) => { listeners.add(run); return () => { listeners.delete(run) } }
export const featureOn = id => features[id] !== false
export const useFeature = id => useSyncExternalStore(subscribe, () => features[id] !== false, () => true)

// What a switched-off feature shows in its place.
// onOpenPlugins (optional) adds a button straight to the plugin page, so a switch whose
// surface also holds the way back (工作台 › 插件) can still be turned on again.
export function FeatureOff({ name, onOpenPlugins }) {
  return h('div', { className: 'bt-feature-off', role: 'status', style: { padding: '16px', fontSize: '13px', lineHeight: '20px', opacity: 0.7 } },
    '「' + name + '」插件已关闭，可以在 设置 › 插件 里打开。',
    typeof onOpenPlugins === 'function' ? h('button', { type: 'button', className: 'bt-matters-modules bt-wb-plugins', style: { marginLeft: '8px' }, onClick: onOpenPlugins }, '打开插件设置') : null)
}
