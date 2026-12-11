// A dsh-ui fence in a reply (#162): a card that the renderer draws where one is mounted.
// The chat's flow hands each fence of that language to this layer. It keeps the code
// block the renderer takes over, out of sight, and reads the card as text beside it:
// while the card is still arriving, and wherever no renderer is mounted, so a reply
// never shows its fence marker or raw JSON. Once the renderer has drawn the card, the
// text steps aside (the stylesheet below).
import { createElement as h, useMemo } from 'react'
import { MarkdownText } from '../../../client/dsh-primitives.js'
import { mdLabels } from '../../../client/i18n.js'
import { dshUiMarkdown, dshUiReadable, dshUiRead } from '../../../shared/dsh-ui-text.js'

// `children` is the code block the flow would draw. A fence layer's root sets no margin:
// the fence's own box in the flow spaces it.
export function DshUiFence({ code, streaming, children }) {
  const read = useMemo(() => dshUiRead(code, { streaming }), [code, streaming])
  return h('div', { className: 'bt-fence' },
    h('div', { className: 'bt-fence-stock' }, children),
    read === null ? null : h('div', { className: 'bt-fence-text' },
      h(MarkdownText, { text: dshUiMarkdown(read), labels: mdLabels(), variant: 'compact' })))
}

// The Markdown of a Bot's text on a surface outside the chat's flow: a side question's
// answer, a background task's record. No renderer can draw a card there, so a dsh-ui
// fence is read as text before the host's Markdown draws it. These surfaces show settled
// text: an unfinished fence keeps its tail as written. A caller still receiving text
// passes `streaming`.
export function PanelMarkdown({ text, streaming = false, ...rest }) {
  return h(MarkdownText, { ...rest, text: dshUiReadable(text, { streaming }) })
}

// The renderer (dsh-genui 0.17.0) marks the block it took over and mounts its card in
// its own container right after it; a container that stays empty drew nothing.
// A bubble is as wide as what it says in it: with a card it takes the bubble's whole
// share of the column (its own max-width), as the prototype draws its cards.
export const LAYERED_REPLY_CSS = `.bt-fence-stock .md-code-block{display:none}
.bt-fence:has(.bt-fence-stock [data-genui-rendered]+.genui-dom-fence:not(:empty))>.bt-fence-text{display:none}
.bt-msg:has(.bt-fence){width:100%}
.bt-msg:has(.bt-fence)>.bt-msg-line{width:100%}
.bt-msg:has(.bt-fence)>.bt-msg-line>.bt-bubble{flex:1 1 auto;min-width:0}`
