// Entry of the desktop prototype: the real client modules of the Anbot plugin, bundled with
// React, mounted on the prototype's host. Nothing here re-implements a plugin view.
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { installStyles } from '@client/styles.js'
import { themeCss, allThemes } from '@client/themes.js'
import { installLocale } from '@client/i18n.js'
import { SHELL_SHEETS, CONVERSATION_SHEETS, OWN_SHEETS } from '@proto-sheets'
import { PROTO_CSS } from './proto-css.js'
import { LEAD_CSS } from './lead-view.js'
import { WORKBENCH_CSS } from './workbench.js'
import { TOOLS_CSS } from './tools.js'
import { BOT_CARD_CSS } from './bot-card.js'
import { PROPOSE_CSS } from './propose.js'
import { PAGES_CSS } from './pages.js'
import { DESK_VIEW_CSS } from './desk-view.js'
import { ACCOUNT_MENU_CSS } from './account-menu.js'
import { look } from './look.js'
import { TEXT as WORKBENCH_TEXT } from './text-workbench.js'
import { TEXT as TOOLS_TEXT } from './text-tools.js'
import { TEXT as PAGES_TEXT } from './text-pages.js'
import { App, PROTO_TEXT } from './host.js'

// The interface language: Chinese, or English with #en (or lang=en) in the address. The plugin's
// own dictionary comes first; the prototype's strings for what it adds come second.
const lang = look.getSnapshot().lang
const dictionaries = {}
const locale = {
  register: (_namespace, id, dict) => { dictionaries[id] = { ...dictionaries[id], ...dict }; return () => {} },
  bind: () => (key, params) => {
    const text = dictionaries[lang]?.[key] ?? key
    return params ? text.replace(/\{(\w+)\}/gu, (match, name) => (name in params ? String(params[name]) : match)) : text
  },
  getLocale: () => ({ active: lang, locales: [] }),
  addLanguage: () => () => {},
}
installLocale(locale)
locale.register('ds-bot', 'zh', { ...PROTO_TEXT.zh, ...WORKBENCH_TEXT.zh, ...TOOLS_TEXT.zh, ...PAGES_TEXT.zh })

// The app's own theme, as the plugin installs it: the DeepSeek theme, in the look's mode.
installStyles(themeCss(allThemes().deepseek), 'theme')
// The sheets the plugin's own entry installs, in its order, then the prototype's.
for (const [text, tag] of [...SHELL_SHEETS, ...CONVERSATION_SHEETS, ...OWN_SHEETS]) installStyles(text, tag)
installStyles(PROTO_CSS, 'proto')
installStyles(LEAD_CSS, 'lead')
installStyles(WORKBENCH_CSS, 'workbench')
installStyles(TOOLS_CSS, 'tools')
installStyles(BOT_CARD_CSS, 'bot-card')
installStyles(PROPOSE_CSS, 'propose')
installStyles(PAGES_CSS, 'pages')
installStyles(DESK_VIEW_CSS, 'desk')
installStyles(ACCOUNT_MENU_CSS, 'account-menu')

createRoot(document.getElementById('root')).render(h(App))
