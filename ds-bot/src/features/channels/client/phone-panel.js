import { createElement as h } from 'react'
import { t } from '../../../client/i18n.js'
import { PhonePage } from './phone-page.js'
import { SetRow, SetSection } from '../../settings/client/settings.js'

// The phone page as a page of the main area (the entry sits in the column's foot),
// drawn with the same rows as Settings → Connect → Phone.
export function PhonePanel({ useRoster, roster: given, actions }) {
  const readRoster = useRoster ?? (() => null)
  const roster = given ?? readRoster(value => value)
  return h('div', { className: 'bt-mainpage' },
    h('header', { className: 'bt-page-head' }, h('h1', null, t('Phone'))),
    h('div', { className: 'bt-mainpage-body' },
      h(PhonePage, { roster, actions, Section: SetSection, Row: SetRow })))
}

export const PHONE_PANEL_CSS = `
.bt-mainpage{flex:1;min-height:0;display:flex;flex-direction:column;padding:22px 46px 0 28px}
.bt-page-head{display:flex;align-items:baseline;gap:12px;min-height:34px}
.bt-page-head h1{margin:0;font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.bt-mainpage-body{flex:1;min-height:0;margin-top:14px;overflow-y:auto;scrollbar-width:thin;padding-bottom:24px}
`
