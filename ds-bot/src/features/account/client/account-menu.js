// The account seat of the column's foot and the menu it opens: who is at the keyboard,
// how the interface looks, and the way to the rest of the person's settings. The menu
// opens above the seat in the shape people know: a head, rows in groups, and a row with
// an arrow that shows its choices inside the same menu.
import { createElement as h, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../client/i18n.js'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, CloudDownloadIcon, CopyIcon, GaugeIcon, PaletteIcon, PersonIcon, SignInIcon, SignOutIcon, StackIcon, StarLineIcon, SwitchIcon } from '../../../client/icons.js'
import { stepMenuFocus, useViewport, viewBottom } from '../../../client/motion.js'
import { needsGreeting, quotaText, useAccount } from '../../onboarding/client.greeting.js'
import { GlobeIcon } from '../../ui-kit/client.panel-parts.js'

const NO_SUBSCRIBE = () => () => {}
const NO_SNAPSHOT = () => null
const NO_LOCALE = { active: 'en', locales: [] }
const NO_THEME = { mode: 'light' }

function useSnapshot(source, fallback) {
  const subscribe = useMemo(() => (source ? listener => source.subscribe(listener) : NO_SUBSCRIBE), [source])
  const getSnapshot = useMemo(() => (source ? () => source.getSnapshot() : () => fallback), [source, fallback])
  return useSyncExternalStore(subscribe, getSnapshot)
}

// The shell account plugin lends its sign-in state and operations. The entry can arrive
// after mount, so both follow it.
export function useAccountSession(actions) {
  const signIn = actions.signInEntry?.() ?? null
  const ops = useMemo(() => signIn?.inject?.() ?? {}, [signIn])
  const accountSource = ops.hooks?.account
  const subscribe = useMemo(() => (accountSource ? listener => accountSource.subscribe(listener) : NO_SUBSCRIBE), [accountSource])
  const getSnapshot = useMemo(() => (accountSource ? () => accountSource.getSnapshot() : NO_SNAPSHOT), [accountSource])
  const account = useSyncExternalStore(subscribe, getSnapshot)
  const profile = account?.details?.profile
  const name = profile?.status === 'ready' ? profile.value?.name || null : null
  const signedIn = signIn !== null && typeof ops.signOut === 'function' && account?.view?.status === 'credential-stored'
  const signedOut = signIn !== null && typeof actions.signIn === 'function' && account?.view?.status === 'signed-out'
  const accountT = actions.accountT?.() ?? (key => key)
  return { signIn, ops, account, name, signedIn, signedOut, accountT }
}

const copyText = async text => {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const field = Object.assign(document.createElement('textarea'), { value: text })
    document.body.append(field)
    field.select()
    document.execCommand('copy')
    field.remove()
  }
}

// The rows with an arrow: each opens its choices as a second level of this menu.
function choicesOf({ actions, roster, locale, themeSource, localeSnapshot, themeSnapshot }) {
  return [
    locale
      ? {
          id: 'language', title: 'Interface language', icon: GlobeIcon, current: localeSnapshot.active,
          options: (localeSnapshot.locales ?? []).map(({ id, label }) => [id, label]),
          pick: id => locale.setLocale(id),
        }
      : null,
    themeSource
      ? {
          id: 'theme', title: 'Interface theme', icon: PaletteIcon, current: themeSnapshot.mode,
          options: [['dark', 'Dark theme'], ['light', 'Light theme']],
          pick: id => themeSource.setMode(id),
        }
      : null,
    typeof actions.setPrefs === 'function'
      ? {
          id: 'mode', title: 'Interface mode', icon: StackIcon,
          current: roster?.prefs?.layout === 'flat' ? 'flat' : 'bubble',
          options: [['bubble', 'Bubble'], ['flat', 'Flat']],
          pick: id => actions.setPrefs({ layout: id }),
        }
      : null,
  ].filter(Boolean)
}

export function AccountMenu({ box, actions, roster, onClose, anchorRef }) {
  const session = useAccountSession(actions)
  // Anbot's own account (greeting.js): who is signed in, how much quota is left, and the way out.
  const account = useAccount(actions.accountStore)
  useEffect(() => { void actions.accountStore?.read({ fresh: true }) }, [actions])
  const anbot = account.configured === true ? account : null
  const quota = anbot?.signedIn ? quotaText(anbot.quota) : ''
  // Signing in is the first Main Bot's greeting, so the way there is offered only while that
  // chat opens on it.
  const mainId = Array.isArray(roster?.mainBotIds) ? roster.mainBotIds[0] : roster?.mainBotId
  const locale = actions.accountLocale ? actions.accountLocale() : null
  const localeSnapshot = useSnapshot(locale, NO_LOCALE)
  const themeSource = actions.accountTheme ?? null
  const themeSnapshot = useSnapshot(themeSource, NO_THEME)
  const choices = choicesOf({ actions, roster, locale, themeSource, localeSnapshot, themeSnapshot })
  const [level, setLevel] = useState(null)
  const [path, setPath] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const menu = useRef(null)
  useViewport(true)
  useEffect(() => {
    if (typeof actions.folders !== 'function') return undefined
    let live = true
    void Promise.resolve(actions.folders()).then(
      folders => { if (live) setPath(folders?.team ?? '') },
      () => {},
    )
    return () => { live = false }
  }, [actions])
  useEffect(() => {
    const onDown = (event) => {
      if (event.target instanceof Element && (event.target.closest('.bt-am') || anchorRef?.current?.contains(event.target))) return
      onClose()
    }
    const onKey = (event) => {
      if (stepMenuFocus(menu.current, event, anchorRef?.current)) return
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.stopPropagation()
        if (level) setLevel(null)
        else onClose()
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [level, onClose, anchorRef])
  useLayoutEffect(() => { if (level) menu.current?.querySelector('[role="menuitem"]')?.focus({ preventScroll: true }) }, [level])
  const run = task => { onClose(); void Promise.resolve(task()).catch(error => actions.reportError?.(error, 'account menu')) }
  const signOutAccount = async () => {
    actions.accountStore?.set(await actions.accountSignOut())
    await actions.refreshModels?.()
  }
  const askSignOut = async () => {
    setSignOutError('')
    let state = 'none'
    try {
      if (await session.ops.hasRunningAccountTasks?.()) state = 'running'
    } catch { state = 'unknown' }
    setConfirm(state)
  }
  const cancelSignOut = () => { setConfirm(null); setSignOutError('') }
  const runSignOut = async () => {
    setBusy(true)
    setSignOutError('')
    try {
      await session.ops.signOut()
      setConfirm(null)
      onClose()
    } catch (error) {
      setSignOutError(String(error?.message ?? error))
    } finally {
      setBusy(false)
    }
  }
  // The path is measured again whenever the seat moves under the menu.
  const placed = { left: box.left, bottom: box.bottom }
  const choice = level ? choices.find(entry => entry.id === level) : null
  const head = confirm !== null || level ? null : h('div', { className: 'bt-am-head' },
    h('span', { className: 'bt-account-face bt-am-face', 'aria-hidden': true }, h(PersonIcon)),
    h('div', { className: 'bt-am-who' },
      session.name ? h('b', null, session.name) : null,
      // The account's email is shown under the name too, when the shell's account has one.
      anbot?.signedIn && anbot.email
        ? (session.name ? h('span', { className: 'bt-am-path' }, h('span', null, anbot.email)) : h('b', { className: 'bt-am-mail' }, anbot.email))
        : null,
      anbot?.signedIn ? h('span', { className: 'bt-am-path' }, quota === '' ? t('The quota could not be read just now.') : t('{quota} left', { quota })) : null,
      path ? h('span', { className: 'bt-am-path' },
        h('span', null, path),
        h('button', {
          type: 'button', className: 'bt-am-copy', title: t('Copy'), 'aria-label': t('Copy the team folder'),
          onClick: () => { void copyText(path).then(() => actions.notice?.(t('Copied: {path}', { path })), () => {}) },
        }, h(CopyIcon))) : null))
  const confirmPanel = h('div', { className: 'bt-confirm', role: 'alertdialog', 'aria-label': session.accountT('signOut') },
    h('p', { className: 'bt-confirm-text' }, session.accountT(confirm === 'running' ? 'signOutRunningDescription' : confirm === 'unknown' ? 'signOutUnknownDescription' : 'signOutDescription')),
    signOutError !== '' ? h('p', { className: 'bt-confirm-error', role: 'alert' }, signOutError) : null,
    h('div', { className: 'bt-confirm-row' },
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: cancelSignOut }, t('Cancel')),
      h('button', { type: 'button', className: 'bt-confirm-go', disabled: busy, onClick: () => { void runSignOut() } }, session.accountT('signOut'))))
  const levelRows = level ? [
    h('button', { key: 'back', type: 'button', role: 'menuitem', className: 'bt-am-back', onClick: () => setLevel(null) }, h(ChevronLeftIcon), h('span', { className: 'bt-menu-label' }, t(choice.title))),
    h('div', { key: 'sep', className: 'bt-menu-sep', role: 'separator' }),
    ...choice.options.map(([value, label]) => h('button', {
      key: String(value), type: 'button', role: 'menuitemradio', 'aria-checked': value === choice.current,
      onClick: () => choice.pick(value),
    }, h('span', { className: 'bt-menu-label' }, t(label)), value === choice.current ? h('span', { className: 'bt-menu-check' }, h(CheckIcon)) : null)),
  ] : []
  const rootRows = [
    ...choices.map(entry => h('button', {
      key: entry.id, type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', onClick: () => setLevel(entry.id),
    }, h(entry.icon), h('span', { className: 'bt-menu-label' }, t(entry.title)), h('span', { className: 'bt-am-more' }, h(ChevronRightIcon)))),
    typeof actions.openSettings === 'function' ? h('div', { key: 'sep-pages', className: 'bt-menu-sep', role: 'separator' }) : null,
    ...(typeof actions.openSettings === 'function'
      ? [
          h('button', { key: 'usage', type: 'button', role: 'menuitem', onClick: () => run(() => actions.openSettings('usage')) }, h(GaugeIcon), h('span', { className: 'bt-menu-label' }, t('Usage'))),
          h('button', { key: 'updates', type: 'button', role: 'menuitem', onClick: () => run(() => actions.openSettings('about')) }, h(CloudDownloadIcon), h('span', { className: 'bt-menu-label' }, t('Updates'))),
          typeof actions.selectPanel === 'function' ? h('button', { key: 'plan', type: 'button', role: 'menuitem', onClick: () => run(() => actions.selectPanel('plan')) }, h(StarLineIcon), h('span', { className: 'bt-menu-label' }, t('Upgrade plan'))) : null,
        ]
      : []),
    h('div', { key: 'sep-real', className: 'bt-menu-sep', role: 'separator' }),
    ...[
      anbot?.signedIn ? h('button', { key: 'account-out', type: 'button', role: 'menuitem', onClick: () => run(signOutAccount) }, h(SignOutIcon), h('span', { className: 'bt-menu-label' }, t('Sign out of your account'))) : null,
      anbot && !anbot.signedIn && needsGreeting(anbot, roster?.byId?.[mainId], mainId) ? h('button', { key: 'account-in', type: 'button', role: 'menuitem', onClick: () => run(() => actions.openSession(mainId)) }, h(SignInIcon), h('span', { className: 'bt-menu-label' }, t('Sign in to your account'))) : null,
      typeof actions.openTeamActivity === 'function' ? h('button', { key: 'activity', type: 'button', role: 'menuitem', onClick: () => run(() => actions.openTeamActivity()) }, h(GaugeIcon), h('span', { className: 'bt-menu-label' }, t('Team activity'))) : null,
      typeof actions.setSurface === 'function' ? h('button', { key: 'agent', type: 'button', role: 'menuitem', onClick: () => run(() => actions.setSurface('agent')) }, h(SwitchIcon), h('span', { className: 'bt-menu-label' }, t('Classic Agent mode'))) : null,
      session.signedIn ? h('button', { key: 'signout', type: 'button', role: 'menuitem', onClick: () => { void askSignOut() } }, h(SignOutIcon), h('span', { className: 'bt-menu-label' }, session.accountT('signOut'))) : null,
      session.signedOut ? h('button', { key: 'signin', type: 'button', role: 'menuitem', onClick: () => run(() => actions.signIn()) }, h(SignInIcon), h('span', { className: 'bt-menu-label' }, t('Sign in to DeepSeek'))) : null,
    ].filter(Boolean),
  ]
  const rows = confirm !== null ? confirmPanel : level ? levelRows : rootRows
  return createPortal(h('div', { ref: menu, className: 'bt-menu bt-menu-up bt-am', role: 'menu', 'aria-label': t('Account'), style: placed },
    head, rows), document.body)
}

export function AccountSeat({ actions, roster }) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState(null)
  const button = useRef(null)
  const tick = useViewport(open)
  const session = useAccountSession(actions)
  const anchor = () => {
    const rect = button.current?.getBoundingClientRect()
    if (rect) setBox({ left: rect.left, bottom: viewBottom() - rect.top + 5 })
  }
  useLayoutEffect(() => { if (open) anchor() }, [open, tick])
  const close = () => { setOpen(false); button.current?.focus?.() }
  return h(Fragment, null,
    h('button', {
      ref: button, type: 'button', className: 'bt-account-seat', 'aria-label': t('Account'), title: t('Account'),
      'aria-haspopup': 'menu', 'aria-expanded': open,
      onClick: () => { if (!open) anchor(); setOpen(value => !value) },
    },
    h('span', { className: 'bt-account-face', 'aria-hidden': true }, h(PersonIcon)),
    session.name ? h('span', { className: 'bt-account-name' }, session.name) : null),
    open && box ? h(AccountMenu, { box, actions, roster, onClose: close, anchorRef: button }) : null)
}

export const ACCOUNT_MENU_CSS = `
.bt-am{width:268px;padding:4px 6px 6px;background:var(--bt-card);border-color:var(--bt-line-2);-webkit-backdrop-filter:none;backdrop-filter:none}
.bt-am-head{display:flex;align-items:center;gap:12px;min-width:0;padding:10px 10px 12px}
.bt-am-face{width:40px;height:40px;background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-am-who{flex:1;min-width:0}
.bt-am-who b{display:block;font-size:15px;line-height:20px;font-weight:600}
.bt-am .bt-am-mail{overflow-wrap:anywhere}
.bt-am-path{display:flex;align-items:center;gap:4px;min-width:0;margin-top:1px;color:var(--bt-ink-2);font-size:12px;line-height:18px}
.bt-am-path>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-am .bt-am-copy{display:grid;place-items:center;flex:none;width:28px;height:28px;min-height:0;padding:0;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-2);cursor:pointer}
.bt-am .bt-am-copy:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-am .bt-menu-sep{margin:3px 6px}
.bt-am>button{min-height:32px;padding:6px 10px;border-radius:8px}
.bt-am>button svg{width:17px;height:17px;margin:0 2px 0 0;color:var(--bt-ink-2)}
.bt-am .bt-am-more{flex:none;margin-left:auto;display:inline-flex;color:var(--bt-ink-3)}
.bt-am .bt-menu-check{margin-left:auto;display:inline-flex;color:var(--bt-ink)}
`
