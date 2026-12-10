// The DSH interface primitives are not part of the test harness: the client views
// that draw with them are tested against a stub that paints nothing. Only the
// shapes the views call are here.
const nothing = () => null

export const FishLogo = nothing
export const MarkdownText = nothing
export const IconAgentPresetOutlineMedium = nothing
export const IconArchiveOutlineMedium = nothing
export const IconPersonalizationOutlineMedium = nothing
export const IconSettingsOutlineMedium = nothing
export const IconUserOutlineMedium = nothing
export const IconDownloadOutlineRegular = nothing
export const IconLoadingOutlineRegular = nothing
export const RiskConfirmation = nothing
export const Button = nothing
export const ConnectionIndicator = nothing
export const Modal = nothing
export const Tooltip = nothing
export const FileTypeIcon = nothing
export const JsonBlock = nothing

export const writeClipboard = async () => true
export const fileExtension = () => ''
export const fileSizeText = () => ''
export const projectUserText = () => ''
