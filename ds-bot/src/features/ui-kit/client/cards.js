// The show_view card the shell and the request cards both draw.
import { createElement as h } from 'react'
import { MarkdownText } from '../../../client/dsh-primitives.js'
import { t } from '../../../client/i18n.js'
import { WidgetCard, ViewUi } from 'deep-view/react'

// The core components draw with the host's labels: the submit keeps ds-bot's
// wording, the rest resolve through ds-bot's dictionary.
const viewT = (key, params) => (key === 'Send' ? t('Send to Bot') : t(key, params))
export const VIEW_UI = { t: viewT, Markdown: MarkdownText }
const Card = props => h(ViewUi.Provider, { value: VIEW_UI }, h(WidgetCard, props))
// The show_view card, for the other request cards (connector, mail) to draw on.
export const ViewCard = Card
export const withUi = Component => props => h(ViewUi.Provider, { value: VIEW_UI }, h(Component, props))
