// The DSH interface primitives the client imports through src/client/dsh-primitives.js.
// The desktop app substitutes its own module for that package; the prototype substitutes this one,
// so the real client modules bundle and run without the shell. Only what the bundled views draw
// needs a real body: the Agent row's logo. The rest keep the names so the imports resolve.
import { createElement as h } from 'react'

export function FishLogo({ size = 20 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 20 20', 'aria-hidden': true },
    h('path', { d: 'M2.5 10c2.6-3.9 6.9-5 10.6-2.4L16.6 5v10l-3.5-2.6C9.4 15 5.1 13.9 2.5 10z', fill: 'currentColor' }),
    h('circle', { cx: 6.6, cy: 9.2, r: 0.9, fill: 'var(--bt-main)' }))
}
export const MarkdownText = ({ text }) => h('span', null, text)
export const writeClipboard = async () => {}
const nothing = () => null
export const IconAgentPresetOutlineMedium = nothing
export const IconArchiveOutlineMedium = nothing
export const IconPersonalizationOutlineMedium = nothing
export const IconSettingsOutlineMedium = nothing
export const IconUserOutlineMedium = nothing
export const IconDownloadOutlineRegular = nothing
export const IconLoadingOutlineRegular = nothing
export const RiskConfirmation = nothing
export const Button = props => h('button', { type: 'button', ...props })
export const ConnectionIndicator = nothing
export const Modal = nothing
export const Tooltip = ({ children }) => children
export const FileTypeIcon = nothing
export const JsonBlock = nothing
export const fileExtension = name => String(name).split('.').pop()
export const fileSizeText = bytes => `${bytes} B`
export const projectUserText = () => ''
