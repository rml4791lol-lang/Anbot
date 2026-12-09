import { createElement as h } from 'react'

// Which Anbot feature plugins are on (t232). The host sends roster.plugins.features
// ({ 'anbot:xxx': true|false }); a feature that is not listed is on.
let features = {}
export function setFeatures(next) { features = next && typeof next === 'object' ? next : {} }
export const featureOn = id => features[id] !== false

// What a switched-off feature shows in its place.
export function FeatureOff({ name }) {
  return h('div', { className: 'bt-feature-off', role: 'status', style: { padding: '16px', fontSize: '13px', lineHeight: '20px', opacity: 0.7 } },
    '「' + name + '」插件已关闭，可以在 设置 › 插件 里打开。')
}
