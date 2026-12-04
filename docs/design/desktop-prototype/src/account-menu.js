// The menu of the account in the column's foot: who is at the keyboard, how the interface looks,
// and the way to the rest of the person's settings. It opens above the account row on the real
// menu's classes (`.bt-menu`), in the shape people know from desktop apps: a head, then rows in
// groups; a row with an arrow shows its choices inside the same menu.
import { createElement as h, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '@client/i18n.js'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, CloudDownloadIcon, CopyIcon, ExpandIcon, GaugeIcon, GlobeIcon, PaletteIcon, PersonIcon, StackIcon, StarLineIcon } from '@client/icons.js'
import { stepMenuFocus, useViewport } from '@client/motion.js'
import { above, setLook, useLook } from './look.js'

// The language is read when the prototype starts, so choosing one opens the page again, in it.
const openIn = lang => {
  const rest = location.hash.replace(/&?(en(=1)?|lang=en)(?=&|$)/u, '')
  location.hash = lang === 'en' ? `${rest}${rest.includes('=') ? '&' : ''}en` : rest
  location.reload()
}
// What a row with an arrow offers, and how a choice is made. The theme's mode and the size are
// the shell's own settings; the way messages are drawn is the plugin's (`layout` in its prefs).
const CHOICES = {
  lang: { title: 'Interface language', icon: GlobeIcon, options: [['zh', '中文'], ['en', 'English']], current: look => look.lang, pick: openIn },
  theme: { title: 'Interface theme', icon: PaletteIcon, options: [['dark', 'Dark theme'], ['light', 'Light theme']], current: look => look.theme, pick: theme => setLook({ theme }) },
  mode: { title: 'Interface mode', icon: StackIcon, options: [['bubble', 'Bubble'], ['flat', 'Flat']], current: look => look.mode, pick: (mode, actions) => actions.setPrefs({ layout: mode }) },
  zoom: { title: 'Interface size', icon: ExpandIcon, options: [[0.9, '90%'], [1, '100%'], [1.15, '115%'], [1.3, '130%']], current: look => look.zoom, pick: zoom => setLook({ zoom }) },
}
// The rows without an arrow: each opens a page.
const PAGES = [['usage', 'Usage', GaugeIcon, actions => actions.openSettings('usage')], ['updates', 'Updates', CloudDownloadIcon, actions => actions.openSettings('about')], ['plan', 'Upgrade plan', StarLineIcon, actions => actions.openPlan()]]

const copyText = async text => {
  try { await navigator.clipboard.writeText(text) } catch {
    const field = Object.assign(document.createElement('textarea'), { value: text })
    document.body.append(field); field.select(); document.execCommand('copy'); field.remove()
  }
}

// `box` places the menu above its row, as the real menus are placed.
export function AccountMenu({ box, name, actions, onClose }) {
  const look = useLook()
  const [level, setLevel] = useState(null)
  const [path, setPath] = useState('')
  const menu = useRef(null)
  // The tick changes when the page scrolls or resizes, so the menu follows its row.
  const tick = useViewport(true)
  useEffect(() => { let live = true; actions.folders().then(folders => { if (live) setPath(folders?.team ?? '') }, () => {}); return () => { live = false } }, [])
  useEffect(() => {
    const onDown = event => { if (event.target instanceof Element && !event.target.closest('.bt-am')) onClose() }
    const onKey = event => {
      if (stepMenuFocus(menu.current, event)) return
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) { event.stopPropagation(); if (level) setLevel(null); else onClose() }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true) }
  }, [level, onClose])
  // A row with an arrow opens its choices with the way back in reach.
  useLayoutEffect(() => { if (level) menu.current?.querySelector('[role="menuitem"]')?.focus({ preventScroll: true }) }, [level])
  const run = task => { onClose(); void Promise.resolve(task(actions)).catch(error => actions.reportError(error, 'account menu')) }
  const choice = level ? CHOICES[level] : null
  const isCurrent = value => choice.current(look) === value
  // The tick is read here, so the place is measured again whenever the page moves.
  const place = above(box)
  const bottom = place.bottom + tick * 0
  const head = level ? null : h('div', { className: 'bt-am-head' },
    h('span', { className: 'bt-account-face bt-am-face', 'aria-hidden': true }, h(PersonIcon)),
    h('div', { className: 'bt-am-who' },
      h('b', null, name),
      path ? h('span', { className: 'bt-am-path' },
        h('span', null, path),
        h('button', { type: 'button', className: 'bt-am-copy', title: t('Copy'), 'aria-label': t('Copy the team folder'), onClick: () => { void copyText(path).then(() => actions.notice(t('Copied: {path}', { path })), () => {}) } }, h(CopyIcon)))
        : null))
  const rows = level
    ? [
      h('button', { key: 'back', type: 'button', role: 'menuitem', className: 'bt-am-back', onClick: () => setLevel(null) }, h(ChevronLeftIcon), h('span', { className: 'bt-menu-label' }, t(choice.title))),
      h('div', { key: 'sep', className: 'bt-menu-sep', role: 'separator' }),
      ...choice.options.map(([value, label]) => h('button', { key: value, type: 'button', role: 'menuitemradio', 'aria-checked': isCurrent(value), onClick: () => choice.pick(value, actions) },
        h('span', { className: 'bt-menu-label' }, t(label)), isCurrent(value) ? h('span', { className: 'bt-menu-check' }, h(CheckIcon)) : null)),
    ]
    : [
      ...Object.entries(CHOICES).map(([id, { title, icon: Icon }]) => h('button', { key: id, type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', onClick: () => setLevel(id) },
        h(Icon), h('span', { className: 'bt-menu-label' }, t(title)), h('span', { className: 'bt-am-more' }, h(ChevronRightIcon)))),
      h('div', { key: 'sep', className: 'bt-menu-sep', role: 'separator' }),
      ...PAGES.map(([id, title, Icon, open]) => h('button', { key: id, type: 'button', role: 'menuitem', onClick: () => run(open) }, h(Icon), h('span', { className: 'bt-menu-label' }, t(title)))),
    ]
  return createPortal(h('div', { ref: menu, className: 'bt-menu bt-menu-up bt-am', role: 'menu', 'aria-label': t('Account'), style: { left: place.left, bottom } }, head, rows), document.body)
}

export const ACCOUNT_MENU_CSS = `
.bt-am{width:268px;padding:4px 6px 6px}
.bt-am-head{display:flex;align-items:center;gap:12px;min-width:0;padding:10px 10px 12px}
.bt-am-face{width:40px;height:40px;background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-am-who{flex:1;min-width:0}
.bt-am-who b{display:block;font-size:15px;line-height:20px;font-weight:600}
.bt-am-path{display:flex;align-items:center;gap:4px;min-width:0;margin-top:1px;color:var(--bt-ink-2);font-size:12px;line-height:18px}
.bt-am-path>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-am .bt-am-copy{display:grid;place-items:center;flex:none;width:24px;height:24px;min-height:0;padding:0;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-2);cursor:pointer}
.bt-am .bt-am-copy:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-am .bt-menu-sep{margin:3px 6px}
.bt-am>button{min-height:32px;padding:6px 10px;border-radius:8px}
.bt-am>button svg{width:17px;height:17px;margin:0 2px 0 0;color:var(--bt-ink-2)}
.bt-am .bt-am-more{flex:none;margin-left:auto;display:inline-flex;color:var(--bt-ink-3)}
.bt-am .bt-menu-check{margin-left:auto;display:inline-flex;color:var(--bt-ink)}
`
