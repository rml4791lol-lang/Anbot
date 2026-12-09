// The anonymous usage counts switch, and what the counts do and do not include. It sits
// in Settings → About Anbot ("Help improve Anbot"), on by default; turning it off drops
// the local id with them.
import { createElement as h } from 'react'
import { Switch } from '../../bot-settings/client/bot-settings.js'
import { t } from '../../../client/i18n.js'
import { ShieldIcon } from '../../../client/icons.js'

const HINT = 'Sends a random install id, the app, Anbot and DSH versions, OS, language, coarse Bot, group and turn counts, and counts of known error codes. Never chats, Bot names, instructions, file paths or error text. Once a day at most. Used only to improve Anbot, and for nothing else.'

export function PrivacyPage({ roster, actions, run, Section }) {
  const prefs = roster.prefs ?? {}
  const state = roster.telemetry ?? null
  const enabled = prefs.telemetry !== false
  // A test bench or an administrator's `telemetry: false` wins over the switch.
  const fixedOff = state?.available === false
  return [
    h(Section, { key: 'counts', title: t('Help improve Anbot') },
      h('div', { className: 'bt-set-row bt-bs-row bt-set-privacy-head' },
        h('span', { className: 'bt-set-copy' },
          h('span', { className: 'bt-bs-label bt-set-privacy-title' }, h(ShieldIcon), t('Send anonymous usage and error counts')),
          h('span', { className: 'bt-set-hint' }, fixedOff
            ? t('These counts are off for this install.')
            : t(HINT))),
        h('div', { className: 'bt-set-control' }, h(Switch, {
          label: t('Send anonymous usage and error counts'), on: enabled && !fixedOff, disabled: fixedOff,
          onChange: telemetry => run(actions.setPrefs({ telemetry })),
        })))),
  ]
}
