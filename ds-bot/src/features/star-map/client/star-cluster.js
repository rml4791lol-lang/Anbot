// The folded status bar's stars: the turn's latest twelve steps in one small cluster, as on the
// prototype. Which effect fills this slot can be swapped later; a replacement only has to keep
// this size and take the same stars.
import { createElement as h } from 'react'
import { SPRING_POP } from '../../../client/motion.js'

// Where the twelve most recent stars sit, in a 40 by 30 box. A star keeps the place it was
// given when its step arrived; a thirteenth step takes the first place again.
export const STAR_SPOTS = [[3, 3], [11.5, 3], [20, 3], [28.5, 3], [7.25, 11.5], [15.75, 11.5], [24.25, 11.5], [32.75, 11.5], [3, 20], [11.5, 20], [20, 20], [28.5, 20]]
const STAR = 'M12 1.6c.9 5.6 4.8 9.5 10.4 10.4-5.6.9-9.5 4.8-10.4 10.4-.9-5.6-4.8-9.5-10.4-10.4C7.2 11.1 11.1 7.2 12 1.6Z'

// The star the trail is made of: four points, as on the prototype. Stopped steps draw it as an outline.
export function SparkIcon({ size = 18, outline = false, className = 'bt-spark' }) {
  return h('svg', { className, width: size, height: size, viewBox: '0 0 24 24', fill: outline ? 'none' : 'currentColor', stroke: outline ? 'currentColor' : 'none', strokeWidth: 1.7, 'aria-hidden': true }, h('path', { d: STAR }))
}

export const STAR_CLUSTER_CSS = `
.bt-stars{position:relative;display:block;flex:none;width:40px;height:30px}
.bt-star{position:absolute;left:var(--x);top:var(--y);width:7px;height:7px;fill:currentColor;animation:bt-star-ignite ${SPRING_POP.duration}ms ${SPRING_POP.easing} backwards}
.bt-star-g{transform-origin:50% 50%;animation:bt-star-twinkle 2400ms ease-in-out infinite;animation-delay:calc(var(--p) * 190ms)}
.bt-star[data-state="run"] .bt-star-g{animation-name:bt-star-twinkle-run}
.bt-star[data-kind="think"]{color:var(--bt-k-plan)}
.bt-star[data-kind="look"]{color:var(--bt-k-web)}
.bt-star[data-kind="change"]{color:var(--bt-k-agent)}
.bt-star[data-kind="check"]{color:var(--bt-k-command)}
.bt-star[data-state="fail"]{color:var(--bt-k-red)}
.bt-star[data-state="stop"]{color:var(--bt-ink-3)}
.bt-star[data-state="done"]{opacity:.82}
@keyframes bt-star-ignite{0%{transform:scale(0) rotate(-50deg);opacity:0}60%{transform:scale(1.5) rotate(10deg);opacity:1}100%{transform:none;opacity:1}}
@keyframes bt-star-twinkle{0%,100%{transform:scale(.86)}50%{transform:scale(1.12)}}
@keyframes bt-star-twinkle-run{0%,100%{transform:scale(.85)}50%{transform:scale(1.45)}}
@media (prefers-reduced-motion:reduce){.bt-star,.bt-star-g{animation:none}}
body[data-bt-effects=reduced] .bt-star-g,body[data-bt-motion=quiet] .bt-star-g{animation:none}
body[data-bt-effects=off] :is(.bt-star,.bt-star-g){animation:none!important}
`

// `stars` are the turn's steps in order, each `{ id, kind, state }`; only the last twelve are drawn.
export function StarCluster({ stars = [] }) {
  const first = Math.max(0, stars.length - 12)
  const latest = stars.slice(first)
  const running = latest.some(star => star.state === 'run')
  return h('span', { className: 'bt-stars', 'data-count': String(latest.length), 'data-running': running ? '1' : '0', 'aria-hidden': 'true' },
    latest.map((star, index) => {
      const [x, y] = STAR_SPOTS[(first + index) % STAR_SPOTS.length]
      return h('svg', { key: star.id, className: 'bt-star', 'data-star': star.id, 'data-kind': star.kind, 'data-state': star.state, style: { '--x': `${x}px`, '--y': `${y}px`, '--p': index }, viewBox: '0 0 24 24' },
        h('g', { className: 'bt-star-g' }, h('path', { d: STAR })))
    }))
}
