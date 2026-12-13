// 「我的事项」 is the Anbot main Bot's own right panel (t211/t212). It is a tab type of
// DSH's own right column: the guide page stays DSH's, its capsule opens the panel beside
// the file previews the chat refers to, and the tab stays locked (t212) while it shows.
import { createElement as h } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { MattersView } from '../../matters/client.matters.js'
import { t } from '../../../client/i18n.js'
import { useLanguage } from '../../../client/use-language.js'

export function isChiefSession(roster, sessionId) {
  if (!roster || typeof sessionId !== 'string' || sessionId === '') return false
  const ids = Array.isArray(roster.mainBotIds) && roster.mainBotIds.length > 0 ? roster.mainBotIds : [roster.mainBotId]
  const chief = ids[0]
  if (chief === undefined || chief === null) return false
  if (sessionId === chief) return true
  const bot = roster.byId?.[chief]
  return bot?.sessionId === sessionId
}

// A 负责人 (a Main Bot other than Chief) gets the same 我的事项 in its own right panel, to
// arrange its professional Bots by 事项 (t219). Professional Bots keep the guide.
export function mattersOwnerOf(roster, sessionId) {
  if (!roster || typeof sessionId !== 'string' || sessionId === '') return null
  const ids = Array.isArray(roster.mainBotIds) && roster.mainBotIds.length > 0 ? roster.mainBotIds : [roster.mainBotId]
  const matches = id => id !== undefined && id !== null && (sessionId === id || roster.byId?.[id]?.sessionId === sessionId)
  for (let index = 0; index < ids.length; index += 1) {
    if (matches(ids[index])) return { id: ids[index], chief: index === 0 }
  }
  return null
}

function GuideAgain({ actions }) {
  return h('div', { className: 'bt-right-guide', 'data-sidebar-right-guide': '' },
    h('button', { type: 'button', className: 'bt-right-guide-entry', onClick: () => actions?.openFiles?.() }, '工作区文件'),
    h('button', { type: 'button', className: 'bt-right-guide-entry', onClick: () => actions?.newTerminal?.() }, '新建终端'))
}

function RightMattersInner({ sessionId, useRoster, actions }) {
  const roster = (useRoster ?? (() => null))(value => value)
  const owner = mattersOwnerOf(roster, sessionId)
  if (owner === null) return h(GuideAgain, { actions })
  return h(MattersView, { roster, actions, place: 'right', ownerId: owner.id, chief: owner.chief })
}

export function RightMattersTitle() {
  useLanguage()
  return h('span', { className: 'bt-right-title' }, t('My matters'))
}

// The tab type's identity: the id keys its body and title registrations, the kind is what
// the guide capsule and `openTab` name.
export const MATTERS_TAB_ID = 'anbot/my-matters'
export const MATTERS_TAB_KIND = 'anbot-matters'

export function mattersTabDefinition() {
  return {
    id: MATTERS_TAB_ID,
    kind: MATTERS_TAB_KIND,
    title: () => t('My matters'),
    guide: [{
      id: 'matters',
      order: 40,
      title: () => t('My matters'),
      description: () => t('The team and the work each Bot is on, by matter'),
    }],
  }
}

// Registers the tab type with DSH's right column and its body and title, keyed by the
// implementation id. Anbot names its own kind, so it never takes a band DSH or another
// plugin already holds.
export function installMattersTab(ctx, { face }) {
  const tabs = ctx.get?.('sidebarRightTabs')
  if (!tabs || typeof tabs.register !== 'function') return () => {}
  const offs = [tabs.register(mattersTabDefinition())]
  offs.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: MATTERS_TAB_ID, inject: face,
  }, RightMatters)))
  offs.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: MATTERS_TAB_ID,
  }, RightMattersTitle)))
  return () => { for (const off of offs.reverse()) off?.() }
}

export const RIGHT_MATTERS_CSS = `
[data-bt-matters-locked] [data-dockkit-tab-close]{display:none!important}
[data-bt-matters-lock-toggle]{display:none!important}
[data-bt-matters-lock-split]{display:none!important}
.bt-reopen-matters{position:fixed;top:10px;right:14px;z-index:50;padding:5px 11px;border:0;border-radius:999px;background:var(--bt-card,#2a2a2a);color:var(--bt-ink,#eee);box-shadow:inset 0 0 0 .5px var(--bt-line,#444);font:inherit;font-size:12px;cursor:pointer;-webkit-app-region:no-drag}
.bt-right-guide{display:flex;flex-direction:column;gap:8px;padding:16px}
.bt-right-guide-entry{padding:12px 14px;border:0;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
`

// The 我的事项 tab is locked (t212): once a file preview opens beside it, the kit would
// give the guide tab a close button. Hide that button and swallow clicks on it. The
// column's own 收起 control still folds the whole right side; reopening shows 我的事项.
export function installMattersLock(doc = globalThis.document, reopen = null) {
  if (!doc || typeof MutationObserver !== 'function') return () => {}
  // The tab's title follows the interface language, so the lock reads it the same way.
  const mattersTitle = () => t('My matters')
  // When the right sidebar has been split into two guide panes, both show
  // 「我的事项」 (t220/t226). Collapse to one pane by closing every extra
  // guide tab, then keep the split button hidden so it cannot reopen.
  let collapsing = false
  const collapseExtra = () => {
    if (collapsing) return
    const panes = [...doc.querySelectorAll('[data-dockkit-pane]')]
    if (panes.length < 2) return
    const closes = []
    for (const pane of panes.slice(1)) {
      const tab = pane.querySelector('[data-dockkit-tab]')
      const title = (tab?.querySelector('[data-dockkit-tab-title]')?.textContent ?? '').trim()
      if (title !== mattersTitle()) continue
      const close = pane.querySelector('[data-dockkit-tab-close]')
      if (close) closes.push({ tab, close })
    }
    if (closes.length === 0) return
    collapsing = true
    try {
      for (const { tab, close } of closes) {
        tab.removeAttribute('data-bt-matters-locked')
        close.style.setProperty('display', 'flex', 'important')
        close.click()
      }
    } finally {
      collapsing = false
    }
  }
  let mark = () => {
    for (const tab of doc.querySelectorAll('[data-dockkit-tab]')) {
      const title = tab.querySelector('[data-dockkit-tab-title]')
      const locked = (title?.textContent ?? '').trim() === mattersTitle()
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
  // The column's own collapse control must not hide Chief's 我的事项 (t218).
  const lockColumn = () => {
    const locked = doc.querySelector('[data-bt-matters-locked]') !== null
    // t227: the whole right panel can fold away; the collapse control stays available.
    for (const stale of doc.querySelectorAll('[data-bt-matters-lock-toggle]')) stale.removeAttribute('data-bt-matters-lock-toggle')
    // Hide the dockkit 「分栏」 button while 我的事项 is shown (t226 已达两格上限).
    for (const split of doc.querySelectorAll('[data-dockkit-split-button]')) {
      if (locked) split.setAttribute('data-bt-matters-lock-split', '')
      else split.removeAttribute('data-bt-matters-lock-split')
    }
  }
  const swallowColumn = (event) => {
    const split = event.target?.closest?.('[data-dockkit-split-button]')
    if (split && split.hasAttribute('data-bt-matters-lock-split')) { event.preventDefault(); event.stopPropagation() }
  }
  const swallowKey = (event) => {
    // Meta+\ is the dockkit split shortcut.
    if (event.metaKey && (event.code === 'Backslash' || event.key === '\\') && doc.querySelector('[data-bt-matters-lock-split]')) {
      event.preventDefault(); event.stopPropagation()
    }
  }
  // t227: when the right side is folded, a small button brings 我的事项 back.
  let reopenButton = null
  const syncReopen = () => {
    const folded = typeof reopen === 'function' && doc.querySelector('[class*="_frame"][data-rightbar-collapsed]') !== null && doc.querySelector('.bt-head, [data-conversation-session]') !== null
    if (folded && reopenButton === null) {
      reopenButton = doc.createElement('button')
      reopenButton.type = 'button'
      reopenButton.className = 'bt-reopen-matters'
      reopenButton.setAttribute('aria-label', '展开我的事项')
      reopenButton.title = '展开我的事项'
      reopenButton.textContent = '我的事项'
      reopenButton.addEventListener('click', () => { try { reopen() } catch { /* column not ready */ } })
      doc.body.appendChild(reopenButton)
    } else if (!folded && reopenButton !== null) {
      reopenButton.remove()
      reopenButton = null
    }
  }
  const baseMark = mark
  mark = () => { baseMark(); lockColumn(); collapseExtra(); syncReopen() }
  doc.addEventListener('click', swallowColumn, true)
  doc.addEventListener('pointerdown', swallowColumn, true)
  doc.addEventListener('keydown', swallowKey, true)
  mark()
  const observer = new MutationObserver(mark)
  observer.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-label"] })
  doc.addEventListener('click', swallow, true)
  doc.addEventListener('pointerdown', swallow, true)
  // The capsule is this lock's own. The shell group is put back whenever the sidebar
  // switch flips or the surface mode changes, and a capsule left behind would stay in
  // the page under the new one (#321).
  return () => { reopenButton?.remove(); doc.removeEventListener('click', swallowColumn, true); doc.removeEventListener('pointerdown', swallowColumn, true); doc.removeEventListener('keydown', swallowKey, true);  observer.disconnect(); doc.removeEventListener('click', swallow, true); doc.removeEventListener('pointerdown', swallow, true) }
}

// Feature plugin anbot:my-matters (t232): switched off, it shows a short note instead.
export function RightMatters(props) {
  return useFeature('anbot:my-matters') ? h(RightMattersInner, props) : h(FeatureOff, { name: '我的事项面板' })
}
