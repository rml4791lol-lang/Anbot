// What the team window shows when it starts: its parts come in one after the other, and on
// a first start the figure of the start window flies into the Main Bot's avatar with the
// three stars of the star trail behind it. The app shell sends two signals through
// anbotApp: the hand-off (where the figure stands on this page, its picture and whether
// this is a first start) and the go (the start window is letting go). Where the signals
// never come (DSH Desktop, DSH Web) nothing here runs.
import { createElement as h } from 'react'
import { reducedMotion } from '../../../client/motion.js'
import { quietly } from '../../feedback/client.diagnostics.js'

export const STAR = 'M12 1.5C13.2 7.3 16.7 10.8 22.5 12 16.7 13.2 13.2 16.7 12 22.5 10.8 16.7 7.3 13.2 1.5 12 7.3 10.8 10.8 7.3 12 1.5Z'
// Where the twelve most recent stars of a cluster sit, in a 40 by 30 box.
export const SPOTS = [[3, 3], [11.5, 3], [20, 3], [28.5, 3], [7.25, 11.5], [15.75, 11.5], [24.25, 11.5], [32.75, 11.5], [3, 20], [11.5, 20], [20, 20], [28.5, 20]]

// A few stars in a small cluster, the way a line of work shows that something is on. The
// newest star twinkles while `running` is true.
export function StarCluster({ count = 3, running = false }) {
  const size = Math.max(0, Math.min(Math.trunc(count) || 0, SPOTS.length))
  return h('span', { className: 'bt-star-cluster', 'aria-hidden': 'true' },
    SPOTS.slice(0, size).map(([x, y], index) => h('svg', {
      key: index, viewBox: '0 0 24 24',
      className: running && index === size - 1 ? 'bt-star-run' : undefined,
      style: { '--bt-star-x': `${String(x)}px`, '--bt-star-y': `${String(y)}px` },
    }, h('path', { d: STAR }))))
}

const tierOf = doc => doc?.body?.dataset?.btMotion
// The quiet tier, or the system's own reduced-motion setting: things fade, nothing moves.
export const calmMotion = (doc = document) => tierOf(doc) === 'quiet' || reducedMotion()
export const livelyMotion = (doc = document) => tierOf(doc) === 'lively'

// Until the start window lets go, the parts that come in one after the other are held back;
// they stay where they are and can be clicked.
export function holdForEntrance(doc = document) { doc.documentElement.dataset.btEnter = 'pre' }
export function entranceHeld(doc = document) { return doc.documentElement.dataset.btEnter === 'pre' }

// The chat wraps some of its parts in boxes that draw nothing (display: contents); a colour
// or a motion on those has no effect, so what is shown or moved are the boxes inside them.
const boxes = node => (!node ? [] : getComputedStyle(node).display === 'contents' ? [...node.children].flatMap(boxes) : [node])
const panelOf = root => root.querySelector('[class*="_mainPanel"]')

// Which parts come in, how, and after how long from the go. A first start takes about 1.2 s,
// a later one a little over half of that. The tile comes in first on a first start, to catch
// the figure that flies into it.
export function entrancePlan(root, first) {
  // With the team column switched off its parts are simply not there; the chat's still come in.
  const side = root.querySelector('.bt-side')
  const panel = panelOf(root)
  const dock = root.querySelector('.bt-model-dock')
  const tile = root.querySelector('.bt-tile-wrap')
  const entries = side ? [...root.querySelectorAll('.bt-side-entry:not(.rail)')] : []
  const rows = side ? [...(side.querySelector('.bt-list')?.children ?? [])] : []
  const pill = root.querySelector('.bt-pill')
  const nameRow = [...(pill?.parentElement?.children ?? [pill])]
  const composer = composerOf(root, dock)
  const chat = panel?.firstElementChild
  return [
    ...(side ? boxes(side.firstElementChild).map(node => ({ node, kind: 'fade', at: 0 })) : []),
    ...(tile ? [{ node: tile, kind: 'pop', at: first ? 340 : 40 }] : []),
    ...entries.map((node, index) => ({ node, kind: 'rise', at: (first ? 540 : 110) + index * 30 })),
    ...rows.map((node, index) => ({ node, kind: 'rise', at: (first ? 650 : 180) + index * 24 })),
    ...(side ? boxes(side.lastElementChild).map(node => ({ node, kind: 'fade', at: first ? 840 : 300 })) : []),
    ...nameRow.flatMap(node => boxes(node).map(box => ({ node: box, kind: 'fade', at: first ? 540 : 110 }))),
    ...(chat ? [{ node: chat, kind: 'fade', at: first ? 540 : 110 }] : []),
    ...(dock && !dock.hidden ? [...dock.children].flatMap(boxes).map((node, index) => ({ node, kind: 'lift', at: (first ? 880 : 340) + index * 110 })) : []),
    ...boxes(composer).map(node => ({ node, kind: 'rise', at: first ? 1020 : 460 })),
  ].filter(item => item.node && item.node !== side)
}

// The composer under the chat: the box after the one the docks live in.
export function composerOf(root, dock) {
  if (dock?.parentElement?.nextElementSibling) return dock.parentElement.nextElementSibling
  return root.querySelector('[class*="composer"], [class*="Composer"]')
}

const ENTER = {
  fade: { frames: [{ opacity: 0 }, { opacity: 1 }], ms: 150 },
  rise: { frames: [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], ms: 200 },
  lift: { frames: [{ opacity: 0, transform: 'translateY(8px) scale(.985)' }, { opacity: 1, transform: 'none' }], ms: 300 },
  pop: { frames: [{ opacity: 0, transform: 'scale(.88)' }, { opacity: 1, transform: 'scale(1.06)', offset: 0.6 }, { opacity: 1, transform: 'none' }], ms: 430 },
}
const ENTER_EASE = { default: 'cubic-bezier(.23,1,.32,1)', pop: 'cubic-bezier(.3,1.5,.5,1)' }

// The parts come in as the plan says. Each part is held invisible by its own animation
// until its turn, so nothing flashes between the hold and the first frame.
export function playEntrance(root, { first = false } = {}) {
  const calm = calmMotion(root.ownerDocument ?? root)
  for (const { node, kind, at } of entrancePlan(root, first)) {
    const step = calm ? ENTER.fade : ENTER[kind]
    node.animate(step.frames, {
      delay: calm ? Math.round(at / 2) : at,
      duration: calm ? 120 : step.ms,
      easing: calm ? ENTER_EASE.default : ENTER_EASE[kind],
      fill: 'backwards',
    })
  }
}

// The avatar's box where the team column comes to rest. The column slides in when expanded
// (bt-leftcol-in, from off the left edge), and measured mid-slide the avatar would be
// outside the page and the figure would have nowhere to land; offsetLeft and offsetTop
// leave the slide's transform out.
export function restingBox(mark) {
  const box = mark.getBoundingClientRect()
  const column = mark.closest?.('.bt-leftcol')
  if (!column) return box
  const now = column.getBoundingClientRect()
  return { left: box.left + column.offsetLeft - now.left, top: box.top + column.offsetTop - now.top, width: box.width, height: box.height }
}

// The hand-off as the app shell sends it: the figure's box on this page (x, y and size in
// CSS px), its picture, and whether this is a first start.
export function handoffOf(from) {
  if (from === null || typeof from !== 'object') return undefined
  const [x, y, size] = ['x', 'y', 'size'].map(key => Number(from[key]))
  if (![x, y, size].every(Number.isFinite) || size < 16) return undefined
  if (typeof from.image !== 'string' || !from.image.startsWith('data:image/')) return undefined
  return { x, y, size, image: from.image, first: from.first === true }
}

// The figure the start window hands over, parked where she stood on this page until the go.
export function parkFigure(from, doc = document) {
  const hand = handoffOf(from)
  if (!hand) return undefined
  const layer = doc.createElement('div')
  layer.className = 'bt-enter-flight'
  layer.setAttribute('aria-hidden', 'true')
  const figure = doc.createElement('img')
  figure.className = 'bt-enter-figure'
  figure.alt = ''
  figure.src = hand.image
  Object.assign(figure.style, { width: `${String(hand.size)}px`, height: `${String(hand.size)}px` })
  figure.style.transform = `translate(${String(hand.x)}px, ${String(hand.y)}px)`
  layer.append(figure)
  doc.body.append(layer)
  return { layer, figure, hand }
}

// She crouches where she stands, leaves on a low arc and lands on the avatar at half her
// size; the avatar is hidden until she is on it, then gives a small bounce. The three stars
// of the trail gather where she stood and follow her in, one after another.
export const FLIGHT = Object.freeze({ ms: 540, rise: 140, settle: 160, starLag: 90, starStep: 50, frames: 28 })
const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)
const along = (path, t) => {
  const u = 1 - t
  return { x: u * u * path.from.x + 2 * u * t * path.bend.x + t * t * path.to.x, y: u * u * path.from.y + 2 * u * t * path.bend.y + t * t * path.to.y }
}
// The points of the flight: where she stands (her centre), the avatar she lands on (a point
// on its lower right, where a small figure sits on a large one) and the bend of the arc.
export function flightPath(from, to) {
  return { from, to, bend: { x: from.x + (to.x - from.x) * 0.365, y: Math.min(from.y, to.y) - 32 } }
}
// The stars stand under where she was, the middle one first; then the left, then the right.
export const starStarts = (centre, scale) => [[0, 68.75], [-72, 68.75], [72, 68.75]].map(([dx, dy]) => ({ x: centre.x + dx * scale, y: centre.y + dy * scale }))

const RISE = FLIGHT.rise / FLIGHT.ms
const GATHER = FLIGHT.rise / (FLIGHT.ms + FLIGHT.starLag)
// `start` is where a star gathers from before it follows; without one the flyer is she.
const place = (path, start, t) => {
  if (start) {
    if (t < GATHER) {
      const share = t / GATHER
      return { x: start.x + (path.from.x - start.x) * share, y: start.y + (path.from.y - start.y) * share }
    }
    return along(path, ease((t - GATHER) / (1 - GATHER)))
  }
  if (t < RISE) return path.from
  return along(path, ease((t - RISE) / (1 - RISE)))
}
// `whole` keeps a flyer opaque; a star thins out from 0.86 of its way. `shrink` is how much of
// her size the figure gives up on the way.
const framesOf = (path, start, whole, draw, shrink = 0.5) => Array.from({ length: FLIGHT.frames + 1 }, (_, index) => {
  const t = index / FLIGHT.frames
  const at = place(path, start, t)
  const jump = start ? 1.3 - 0.3 * t : 1 - shrink * ease(Math.max(0, (t - RISE) / (1 - RISE)))
  const squat = start || t >= RISE ? 0 : Math.sin(Math.PI * t / RISE)
  const opacity = whole ? 1 : t < 0.86 ? 1 : Math.max(0, 1 - (t - 0.86) / 0.14)
  return { transform: draw(at, jump, squat), opacity, offset: t }
})

export function flyFigure(parked, mark, doc = document) {
  if (!parked || !mark) return Promise.resolve(false)
  const box = restingBox(mark)
  if (!box.width) return Promise.resolve(false)
  const { hand, layer, figure } = parked
  const half = hand.size / 2
  const path = flightPath({ x: hand.x + half, y: hand.y + half }, { x: box.left + box.width * 0.9, y: box.top + box.height * 0.84 })
  // She lands at half her size; the rail's avatar, too small for that, takes her at its own size.
  const landed = box.height >= 56 ? 0.5 : Math.max(0.25, Math.min(0.5, box.height / hand.size))
  const timing = { duration: FLIGHT.ms, easing: 'linear', fill: 'both' }
  mark.style.opacity = '0'
  figure.animate(framesOf(path, null, true, (at, scale, squat) => `translate(${String(at.x - half)}px,${String(at.y - half)}px) scale(${String(scale * (1 + 0.06 * squat))},${String(scale * (1 - 0.1 * squat))})`, 1 - landed), timing)
  // She stays whole until she is on her avatar, then gives way to it.
  figure.animate([{ opacity: 1 }, { opacity: 0 }], { delay: FLIGHT.ms, duration: FLIGHT.settle, easing: 'ease-out', fill: 'forwards' })
  for (const [index, start] of starStarts(path.from, hand.size / 128).entries()) {
    const star = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    star.setAttribute('class', 'bt-enter-star')
    star.setAttribute('viewBox', '0 0 24 24')
    star.innerHTML = `<path d="${STAR}"/>`
    layer.append(star)
    star.animate(framesOf(path, start, false, at => `translate(${String(at.x - 7)}px,${String(at.y - 7)}px)`), { ...timing, duration: FLIGHT.ms + FLIGHT.starLag, delay: index * FLIGHT.starStep })
  }
  return new Promise((resolve) => {
    const land = () => {
      layer.remove()
      mark.style.opacity = ''
      mark.animate([{ transform: 'scale(1.08, .92)' }, { transform: 'none' }], { duration: 430, easing: ENTER_EASE.pop })
      resolve(true)
    }
    const timer = setTimeout(land, FLIGHT.ms + FLIGHT.settle + 60)
    figure.getAnimations()[0]?.finished.then(() => { clearTimeout(timer); setTimeout(land, FLIGHT.settle) }, () => { clearTimeout(timer); land() })
  })
}

// On a quiet start, or where the avatar is not the one the figure could land on, the parked
// figure only fades as the window takes over.
export function fadeFigure(parked) {
  if (!parked) return
  parked.figure.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' })
  setTimeout(() => parked.layer.remove(), 260)
}

// A start window that never lets go must not leave the page held.
export const HELD_MAX_MS = 5000

// With the app's start window (anbotApp, app/src/preload.cjs): the parts wait for it, the figure
// that stands in it is parked where it is, and on its go they come in and she flies onto the
// avatar, which `markOf` finds then. Where the bridge has no hand-off, nothing is held.
export function startEntrance(app, markOf) {
  if (typeof app?.onHandoff !== 'function') return false
  let parked
  let timer
  const go = (first = false) => {
    clearTimeout(timer)
    if (!entranceHeld()) return
    delete document.documentElement.dataset.btEnter
    try {
      const flying = first && parked !== undefined
      playEntrance(document, { first: flying })
      if (!flying) fadeFigure(parked)
      else {
        void (calmMotion() ? Promise.resolve(false) : flyFigure(parked, markOf())).then((flew) => { if (!flew) fadeFigure(parked) })
      }
    } catch (error) { quietly('entrance')(error) }
  }
  holdForEntrance()
  timer = setTimeout(() => go(false), HELD_MAX_MS)
  app.onHandoff((from) => {
    // A hand-off that comes after the go, or after the hold ran out, finds a page that already
    // came in: a figure parked then would stand over it with no go left to take it away.
    if (!entranceHeld()) return
    try { parked = parkFigure(from) } catch (error) { quietly('handoff')(error) }
  })
  app.onHandoffGo?.((signal) => go(signal?.first === true))
  return true
}

export const ENTRANCE_CSS = `
.bt-star-cluster{position:relative;flex:none;width:40px;height:30px;color:var(--bt-accent)}
.bt-star-cluster svg{position:absolute;left:var(--bt-star-x);top:var(--bt-star-y);width:7px;height:7px;fill:currentColor;opacity:.9}
.bt-star-cluster svg.bt-star-run{animation:bt-star-twinkle 2.4s ease-in-out .34s infinite}
@keyframes bt-star-twinkle{0%,100%{transform:scale(.85)}50%{transform:scale(1.45)}}
/* Until the start window lets go, the parts that come in one after the other are held back. */
[data-bt-enter=pre] .bt-leftcol,[data-bt-enter=pre] [class*=_mainPanel]{opacity:0!important}
/* The figure the start window hands over, and the stars that follow it. */
.bt-enter-flight{position:fixed;inset:0;z-index:2147483647;pointer-events:none}
.bt-enter-figure{position:absolute;left:0;top:0;transform-origin:50% 50%;filter:drop-shadow(0 8px 10px rgba(0,0,0,.4))}
.bt-enter-star{position:absolute;left:0;top:0;width:14px;height:14px;transform-origin:50% 50%;fill:var(--bt-accent);filter:drop-shadow(0 0 4px color-mix(in srgb,var(--bt-accent) 75%,transparent))}
@media (prefers-reduced-motion:reduce){.bt-star-cluster svg.bt-star-run{animation:none}}
`
