import { createElement as h } from 'react'
import { FeatureOff, useFeature } from '../../../client/features.js'

// The client side of the context-compaction switch. A surface that shows how a long
// conversation makes room renders ContextCompactionOff in place of its own body when the
// plugin is off, so the change is visible where it happens and the way back is one click.
export const COMPACTION_FEATURE_ID = 'anbot:context-compaction'

export const useContextCompaction = () => useFeature(COMPACTION_FEATURE_ID)

// What a Bot does with a long conversation while the plugin is off: it moves on to a fresh
// part instead of condensing in place, and the handoff carries the user's messages word for
// word. Said next to the standard line, so the switch explains itself.
export const COMPACTION_OFF_DETAIL = '关掉后长对话不再就地压缩：它会换到新的一段，你说过的话仍然逐字带过去。'

export function ContextCompactionOff (props) {
  return h('div', null,
    h(FeatureOff, { name: '上下文压缩', onOpenPlugins: props?.onOpenPlugins }),
    h('p', { className: 'bt-feature-off-detail', role: 'note', style: { padding: '0 16px 16px', margin: 0, fontSize: '12px', lineHeight: '18px', opacity: 0.6 } }, COMPACTION_OFF_DETAIL))
}
