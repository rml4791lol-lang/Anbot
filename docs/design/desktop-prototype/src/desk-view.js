// The publishing desk in the desktop prototype's main area. The desk is its own prototype's page
// (../../发布台), moved here at build time by patches/desk.mjs; this only gives it a node to mount
// in, the avatar marks, and the way back to the workbench.
import { createElement as h, useEffect, useRef } from 'react'
import { mountDesk } from '@proto-desk'
import DESK_CSS from '@proto-desk-css'
import DESK_BODY from '@proto-desk-body'
import * as assets from '@client/marks/anbot-assets.js'

// The desk draws a Bot's mark with open eyes.
const MARKS = Object.fromEntries(Object.entries(assets.ANBOT_MARKS).map(([shape, marks]) => [shape, { o: marks.open }]))

export function DeskView({ onOpen, start = '' }) {
  const box = useRef(null)
  const latest = useRef({})
  latest.current = { onOpen, start }
  useEffect(() => {
    const root = box.current
    root.innerHTML = DESK_BODY
    return mountDesk(root, MARKS, { open: page => latest.current.onOpen(page), start: latest.current.start })
  }, [])
  return h('div', { ref: box, className: 'bt-desk' })
}

// The desk's own sheet, with the rules its page took for granted, and the node it fills. The
// page's top is pulled up to the module pages': same 18px inset, same 22px crumb, same title row.
export const DESK_VIEW_CSS = `${DESK_CSS}
.bt-desk{position:relative;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column}
.bt-desk .main{padding-top:0}
.bt-desk .pub{padding-top:18px}
.bt-desk .pub-crumb{height:22px;margin-bottom:4px}
.bt-desk .pub-top{height:26px}
.bt-desk .pub-top .pub-gate{height:26px}
.bt-desk .pub-crumb,.bt-desk .pub-crumb *,.bt-desk .pub-tabs,.bt-desk .pub-tabs *{white-space:nowrap}
@media (max-width:1100px){.bt-desk .pub-top{height:auto;flex-wrap:wrap;row-gap:6px}}
`
