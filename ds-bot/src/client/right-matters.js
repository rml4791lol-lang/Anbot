// 「我的事项」 is the Anbot main Bot's own right panel (t211/t212). It takes the place of
// the right column's guide tab body (「开始」) only while that column belongs to Chief, so
// the guide tab itself stays: it has no close button while it is the pane's only tab, and
// a file preview opened from the chat lands beside it as another tab.
import { createElement as h } from 'react'
import { MattersView } from './matters.js'
import { t } from './i18n.js'

export function isChiefSession(roster, sessionId) {
  if (!roster || typeof sessionId !== 'string' || sessionId === '') return false
  const ids = Array.isArray(roster.mainBotIds) && roster.mainBotIds.length > 0 ? roster.mainBotIds : [roster.mainBotId]
  const chief = ids[0]
  if (chief === undefined || chief === null) return false
  if (sessionId === chief) return true
  const bot = roster.byId?.[chief]
  return bot?.sessionId === sessionId
}

function GuideAgain({ actions }) {
  return h('div', { className: 'bt-right-guide', 'data-sidebar-right-guide': '' },
    h('button', { type: 'button', className: 'bt-right-guide-entry', onClick: () => actions?.openFiles?.() }, '工作区文件'),
    h('button', { type: 'button', className: 'bt-right-guide-entry', onClick: () => actions?.newTerminal?.() }, '新建终端'))
}

export function RightMatters({ sessionId, useRoster, actions }) {
  const roster = (useRoster ?? (() => null))(value => value)
  if (!isChiefSession(roster, sessionId)) return h(GuideAgain, { actions })
  return h(MattersView, { roster, actions, place: 'right' })
}

export function RightMattersTitle({ sessionId, useRoster }) {
  const roster = (useRoster ?? (() => null))(value => value)
  const label = isChiefSession(roster, sessionId) ? t('My matters') : '开始'
  return h('span', { className: 'bt-right-title' }, label)
}

export const RIGHT_MATTERS_CSS = `
[data-bt-matters-locked] [data-dockkit-tab-close]{display:none!important}
.bt-right-guide{display:flex;flex-direction:column;gap:8px;padding:16px}
.bt-right-guide-entry{padding:12px 14px;border:0;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
`

// The 我的事项 tab is locked (t212): once a file preview opens beside it, the kit would
// give the guide tab a close button. Hide that button and swallow clicks on it. The
// column's own 收起 control still folds the whole right side; reopening shows 我的事项.
export function installMattersLock(doc = globalThis.document) {
  if (!doc || typeof MutationObserver !== 'function') return () => {}
  const mark = () => {
    for (const tab of doc.querySelectorAll('[data-dockkit-tab]')) {
      const title = tab.querySelector('[data-dockkit-tab-title]')
      const locked = (title?.textContent ?? '').trim() === '我的事项'
      if (locked) tab.setAttribute('data-bt-matters-locked', '')
      else tab.removeAttribute('data-bt-matters-locked')
    }
  }
  const swallow = (event) => {
    const close = event.target?.closest?.('[data-dockkit-tab-close]')
    if (close && close.closest('[data-bt-matters-locked]')) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  mark()
  const observer = new MutationObserver(mark)
  observer.observe(doc.body, { childList: true, subtree: true, characterData: true })
  doc.addEventListener('click', swallow, true)
  doc.addEventListener('pointerdown', swallow, true)
  return () => { observer.disconnect(); doc.removeEventListener('click', swallow, true); doc.removeEventListener('pointerdown', swallow, true) }
}
