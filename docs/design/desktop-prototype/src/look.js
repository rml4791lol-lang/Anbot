// How the interface looks right now: the theme's mode, how chat messages are drawn, the size of
// the interface and its language. The account menu in the column's foot changes the first three
// in place; the language is read when the prototype starts, so choosing one opens it again.
import { useSyncExternalStore } from 'react'
import { createSource } from '@client/sources.js'

const args = new URLSearchParams(location.hash.replace(/^#/, ''))
const english = /(^|[#&])en(=1)?(&|$)/u.test(location.hash) || args.get('lang') === 'en'

export const look = createSource({
  theme: args.has('light') ? 'light' : 'dark',
  mode: args.get('mode') === 'flat' ? 'flat' : 'bubble',
  zoom: Number(args.get('zoom')) || 1,
  lang: english ? 'en' : 'zh',
})

export const setLook = patch => look.set(value => ({ ...value, ...patch }))

export const useLook = (select = value => value) => {
  let last
  return useSyncExternalStore(look.subscribe, () => {
    const value = select(look.getSnapshot())
    if (!Object.is(value, last)) last = value
    return last
  })
}

// With a size other than 100%, what a menu measures (getBoundingClientRect) is in the page's
// real pixels and where it places itself is in scaled ones: divide by the size to go between.
export const scaleOf = () => look.getSnapshot().zoom
const viewHeight = () => (window.visualViewport ? window.visualViewport.height + window.visualViewport.offsetTop : window.innerHeight)
// Where a menu that opens upward sits, above a row whose top edge is `top` real pixels down.
export const above = rect => ({ left: rect.left / scaleOf(), bottom: (viewHeight() - rect.top + 5) / scaleOf() })

const apply = ({ theme, zoom }) => {
  document.body.toggleAttribute('data-ds-dark-theme', theme === 'dark')
  document.documentElement.style.zoom = zoom === 1 ? '' : String(zoom)
}
look.subscribe(() => apply(look.getSnapshot()))
apply(look.getSnapshot())
