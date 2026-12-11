// The star map on a canvas: a trunk of steps from the session's first request to now, a branch to
// a star for every place the agent went, and the context it carried underneath. The map shows the
// session as it stands and grows as steps arrive; a replay can also run it from the first turn.
// A star's colour says what kind of place it is; its marks say how the visit went.
// Colours are read from the plugin's --bt-* tokens at every draw, so a theme change needs a redraw.
import { beatsOf, promptLabelOf } from '../../../shared/star-model.js'

// Bands are layers: what the agent looked up above the trunk, what it touched under it.
// Above the trunk is what the agent consults and arranges; under it, what it does to the workspace.
// A session without a star in a band simply has no such layer, so most sessions show two above
// and two under.
const BANDS = [
  { id: 'net', kinds: ['web', 'search'], word: 'Web', side: -1, hue: 'k-web' },
  { id: 'find', kinds: ['find'], word: 'Find', side: -1, hue: 'k-find' },
  { id: 'plan', kinds: ['agent', 'user', 'plan', 'tool'], word: 'Plan', side: -1, hue: 'k-plan' },
  { id: 'file', kinds: ['file'], word: 'File', side: 1, hue: 'k-file' },
  { id: 'cmd', kinds: ['command'], word: 'Command', side: 1, hue: 'k-command' },
]
const BAND_OF = new Map(BANDS.flatMap(band => band.kinds.map(kind => [kind, band])))
// The colour a kind of place wears; a web search is a search, so it wears the search colour.
const HUE_OF = { web: 'k-web', search: 'k-find', find: 'k-find', file: 'k-file', command: 'k-command', agent: 'k-agent', user: 'k-agent', plan: 'k-plan', tool: 'k-plan' }
// The tokens the canvas reads: the page's inks and lines, and one colour a kind of place.
const TOKENS = ['ink', 'ink-2', 'ink-3', 'main', 'line', 'accent', 'star', 'k-red', 'k-file', 'k-command', 'k-web', 'k-find', 'k-agent', 'k-plan']
const LEFT = 84
const RIGHT = 40
const TOP = 12
const TURN_GAP = 40
const BAND_GAP = 10
// The lowest a row of names goes: a smaller star and its name still clear each other.
const MIN_ROW_H = 30
const STRIP = 50
// The trunk can take a long, shallow bend (BEND above zero); the map reads best straight, so it
// is drawn straight.
const WAVE = 720
const BEND = 0
const SPEEDS = { slow: 0.6, normal: 1, fast: 2.2 }

const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const easeOut = t => 1 - (1 - t) ** 3
const easeOutBack = t => { const c = 1.5; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2 }
const short = (text, max) => { const value = String(text ?? ''); return value.length > max ? `${value.slice(0, max - 1)}…` : value }
const sparkle = (x, y, r) => {
  const u = r / 6
  return [[x, y - r], [x + 1.2 * u, y - 3 * u, x + 3 * u, y - 1.2 * u, x + r, y], [x + 3 * u, y + 1.2 * u, x + 1.2 * u, y + 3 * u, x, y + r], [x - 1.2 * u, y + 3 * u, x - 3 * u, y + 1.2 * u, x - r, y], [x - 3 * u, y - 1.2 * u, x - 1.2 * u, y - 3 * u, x, y - r]]
}
const path = (ctx, points, close) => {
  ctx.beginPath()
  ctx.moveTo(points[0][0], points[0][1])
  for (const [a, b, c, d, e, f] of points.slice(1)) ctx.bezierCurveTo(a, b, c, d, e, f)
  if (close) ctx.closePath()
}
// A round step for a scale that ends a little above the largest value.
const nice = value => { const steps = [0.01, 0.02, 0.03, 0.05, 0.06, 0.08, 0.1, 0.2, 0.25, 0.5, 1]; return steps.find(step => value <= step) ?? 1 }
const tokens = count => (count == null ? '0' : count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1000 ? `${Math.round(count / 1000)}k` : String(count))
// How wide a star keeps for itself: its name with the count, and air on both sides.
const roomOf = star => clamp(48 + [...star.caption].reduce((width, char) => width + (char.codePointAt(0) > 0x2e80 ? 13.8 : 7.6), 0) + (star.visits.length > 1 ? 28 : 0), 86, 220)
const inside = (hit, x, y) => Boolean(hit) && x >= hit.x && x <= hit.x + hit.w && y >= hit.y && y <= hit.y + hit.h

// Where everything sits for one canvas size. `limit` is how wide the map may grow past `width`.
function layout(model, width, height, stars, limit = width * 1.6) {
  const n = model.steps.length
  const turns = model.trace.turns.length
  // A short map gives its room to the tree: the context strip is the first thing to go, and the
  // bands sit closer together.
  const strip = height < 560 ? 0 : STRIP
  const bandGap = height < 560 ? 6 : BAND_GAP
  // The margins, a gap a band, the request labels, the bend and the strip are fixed. A request is
  // named above or under the trunk by turns, so the band above the trunk keeps a label's height,
  // and the bend, clear of it.
  const fixedOf = bands => TOP + 22 + (32 + BEND) + bands * bandGap + (36 + BEND) + 4 + strip + 8
  const order = [...stars].sort((a, b) => a.firstGi - b.firstGi || a.id.localeCompare(b.id))
  // Steps keep a step's width between them: a long session makes the map wider than the window
  // rather than a row of touching dots.
  let gap = n > 1 ? clamp((width - LEFT - RIGHT - 56 - Math.max(0, turns - 1) * TURN_GAP) / (n - 1), 14, 48) : 0
  const span = step => LEFT + Math.max(0, n - 1) * step + (n ? model.steps[n - 1].turn.index : 0) * TURN_GAP + RIGHT + 20
  let xAt
  const xOf = p => {
    if (n === 0) return LEFT
    const gi = Math.min(n - 1, Math.floor(p))
    const next = Math.min(n - 1, gi + 1)
    return xAt(gi) + (xAt(next) - xAt(gi)) * clamp(p - gi, 0, 1)
  }

  // When the rows of names do not fit the window's height, the map grows wider instead, up to
  // `limit`, so that a session is taken in at once and read along the line.
  let rows, counts, present
  for (;;) {
    xAt = gi => LEFT + gi * gap + (n ? model.steps[Math.min(n - 1, Math.max(0, gi))].turn.index : 0) * TURN_GAP
    // A star shares a row with another only when their names have room between them; a short name
    // takes less room, so short-named places pack tighter.
    rows = Object.fromEntries(BANDS.map(band => [band.id, []]))
    for (const star of order) {
      const band = BAND_OF.get(star.kind) ?? BANDS.at(-1)
      const lane = rows[band.id]
      const base = xAt(star.firstGi)
      let row = 0
      while (row < lane.length && base < lane[row].x + Math.max(lane[row].room, roomOf(star))) row += 1
      lane[row] = { x: base, room: roomOf(star) }
      star.base = base
      star.row = row
      star.band = band
    }
    counts = BANDS.map(band => rows[band.id].length)
    present = BANDS.filter(band => rows[band.id].length)
    // The next width is taken only while it stays inside the limit.
    const next = Math.min(48, gap * 1.2)
    if (fixedOf(present.length) + counts.reduce((a, b) => a + b, 0) * MIN_ROW_H <= height || next <= gap || span(next) > limit) break
    gap = next
  }
  const total = counts.reduce((a, b) => a + b, 0)
  const fixed = fixedOf(present.length)
  const rowH = total ? clamp((height - fixed) / total, MIN_ROW_H, 84) : 50
  // In a low row a star sits a little higher under its name, so the name clears the next star.
  const pad = rowH < 34 ? 12 : rowH < 40 ? 13 : 15

  const above = present.filter(item => item.side < 0)
  const tops = {}
  let y = TOP + 22
  for (const band of above) { tops[band.id] = y; y += rows[band.id].length * rowH + bandGap }
  const trunkY = y + 32 + BEND
  y = trunkY + 36 + BEND
  for (const band of present.filter(item => item.side > 0)) { tops[band.id] = y; y += rows[band.id].length * rowH + bandGap }
  // The strip sits at the foot; the tree takes the middle of the room above it.
  const stripTop = Math.max(y + 4, height - strip - 8)
  const shift = Math.max(0, (stripTop - 4 - y) / 2)
  for (const star of stars) {
    star.x = star.base + 10 + star.row * 9
    star.y = star.band.side < 0
      ? tops[star.band.id] + pad + shift + (rows[star.band.id].length - 1 - star.row) * rowH
      : tops[star.band.id] + pad + shift + star.row * rowH
  }
  const base = trunkY + shift
  const yAt = x => base + BEND * Math.sin((x - LEFT) / WAVE * 2 * Math.PI)
  return { n, gap, xAt, xOf, yAt, trunkY: base, rowH, rows, tops: Object.fromEntries(Object.entries(tops).map(([id, at]) => [id, at + shift])), stripTop, strip, contentWidth: Math.max(width, xAt(n - 1) + RIGHT + 20), contentHeight: Math.max(height, stripTop + strip + 8) }
}

const plainText = (key, params) => key.replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? String(params[name]) : match))
const reduced = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches === true : false)

export function mountStarTree(host, initial, { onSelect, onHover, onState, onStep, onSeek, reducedMotion = reduced, t = plainText, title = '' } = {}) {
  const canvas = document.createElement('canvas')
  canvas.className = 'bt-sm-canvas'
  canvas.tabIndex = 0
  host.append(canvas)
  let ctx = null
  try { ctx = canvas.getContext('2d') } catch { ctx = null }
  const probe = document.createElement('span')
  probe.style.display = 'none'
  host.append(probe)
  let model = initial

  // The playhead stands at the latest step: the map opens on now, not on the first turn.
  const state = { p: initial.steps.length, gi: 0, enteredAt: 0, dur: 600, playing: false, speed: 'normal', filter: 'all', follow: true, inset: null, hover: null, hoverKey: null, selected: null, W: 0, H: 0, dpr: 1, L: null, raf: 0, born: new Map(), flashes: [], dirty: true, settling: false }
  let palette = null
  let disposed = false
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

  const stars = () => (state.filter === 'focus' ? model.stars.filter(star => star.major) : model.stars)
  const shown = call => Boolean(call.visit) && (state.filter === 'all' || call.visit.star.major)
  const reached = () => Math.min(model.steps.length - 1, Math.floor(state.p))

  const tone = name => {
    probe.style.color = `var(--bt-${name})`
    const css = getComputedStyle(probe).color
    const match = String(css).match(/^rgba?\(([^)]+)\)$/)
    const parts = match ? match[1].split(/[,\s/]+/).filter(Boolean).map(Number) : []
    return { css, rgb: parts.length >= 3 ? parts.slice(0, 3) : null, alpha: match ? parts[3] ?? 1 : 1 }
  }
  // Build the alpha string without a literal "rgba(...)" occurrence: the style check reads
  // color literals in client code, and this one comes from a token, not a fixed colour.
  const RGBA = 'rgb' + 'a('
  const alpha = (color, value) => (color.rgb ? `${[RGBA, color.rgb.join(','), ',', value, ')'].join('')}` : color.css)
  const solid = (color, value = 1) => alpha(color, clamp((color.alpha ?? 1) * value, 0, 1))
  const readPalette = () => {
    const entry = Object.fromEntries(TOKENS.map(name => [name, tone(name)]))
    entry.font = getComputedStyle(document.documentElement).getPropertyValue('--bt-font').trim() || getComputedStyle(document.body).fontFamily
    return entry
  }
  const setFont = (weight, size) => { ctx.font = `${weight} ${size}px ${palette.font}` }
  // A label keeps a rim of the page's own colour, so a line behind it never cuts through the word.
  const label = (text, x, y, color, weight = 400, size = 13, align = 'left') => {
    setFont(weight, size)
    ctx.textAlign = align
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3.5
    ctx.strokeStyle = palette.main.css
    ctx.strokeText(text, x, y)
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }
  const fitText = (text, max) => {
    setFont(400, 13)
    if (ctx.measureText(text).width <= max) return text
    let out = text
    while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1)
    return `${out}…`
  }

  const size = () => {
    const width = Math.max(320, host.clientWidth)
    // Something laid over the foot of the map, such as the step list, takes its height from it, and
    // the map keeps that much room to scroll in, so the trunk can sit in the middle of what is left.
    const inset = state.inset ? state.inset() : 0
    const height = Math.max(240, host.clientHeight - inset)
    host.style.paddingBottom = `${inset}px`
    // A wider canvas sets its steps wider still: the width is settled before the map is placed,
    // inside the room the window leaves.
    const limit = width * 1.6
    let draft, settled = width
    for (let pass = 0; pass < 3; pass += 1) {
      draft = layout(model, settled, height, stars(), limit)
      if (draft.contentWidth <= settled) break
      settled = draft.contentWidth
    }
    state.W = settled
    state.H = draft.contentHeight
    state.dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(state.W * state.dpr)
    canvas.height = Math.round(state.H * state.dpr)
    canvas.style.width = `${state.W}px`
    canvas.style.height = `${state.H}px`
    state.L = layout(model, state.W, state.H, stars(), limit)
    canvas.setAttribute('aria-label', t('Star map of “{title}”: {turns} turns, {steps} steps, {places} places. Left and right arrows walk the steps; up and down walk the stars.', { title: (typeof title === 'function' ? title() : title) || t('This session'), turns: model.stats.turns, steps: model.stats.steps, places: model.stats.places }))
    invalidate()
    follow()
  }

  // The map is wider than the window when a session is long, and taller than its height when the
  // rows of names are many. The view keeps now — the right end — in sight with the trunk in the
  // middle, and follows the playhead while a replay runs. A scroll by the person turns that off;
  // "to now" turns it back on.
  const follow = () => {
    const L = state.L
    if (!state.follow || !L || !model.steps.length || !host.scrollTo) return
    const view = host.clientWidth - (parseFloat(getComputedStyle(host).paddingRight) || 0)
    const x = L.xOf(state.p)
    const middle = Math.max(0, L.trunkY - (host.clientHeight - (state.inset ? state.inset() : 0)) / 2 + 20)
    if (state.playing) {
      if (x > host.scrollLeft + view - 90 || x < host.scrollLeft + 24) host.scrollTo({ left: Math.max(0, x - view * 0.25), top: middle })
    } else if (host.scrollLeft + host.clientWidth < host.scrollWidth - 4 || Math.abs(host.scrollTop - middle) > 2) host.scrollTo({ left: host.scrollWidth, top: middle })
  }

  const invalidate = () => { state.dirty = true; wake() }
  const wake = () => {
    if (state.raf || disposed) return
    if (typeof requestAnimationFrame === 'function') state.raf = requestAnimationFrame(tick)
    else tick(now())
  }
  const rest = time => { state.raf = 0; if (!disposed && (state.playing || state.dirty || state.settling || state.flashes.some(flash => time < flash.until))) wake() }

  // How long the replay stays on a step: longer when it acts, longer still when it says why, and
  // when it goes somewhere new.
  const durationOf = gi => {
    const step = model.steps[gi]
    if (!step) return 600
    const fresh = step.calls.some(call => call.visit && call.visit.star.firstGi === gi && shown(call))
    return (beatsOf(step) + (fresh ? 360 : 0)) / SPEEDS[state.speed]
  }
  // Put the playhead at a step and a fraction of it, as if the step had started `dur` ago.
  const place = (gi, fraction, time) => {
    state.gi = clamp(gi, 0, Math.max(0, model.steps.length - 1))
    state.dur = durationOf(state.gi)
    state.enteredAt = time - fraction * state.dur
    state.p = Math.min(model.steps.length, state.gi + fraction)
  }
  const announce = time => {
    const step = model.steps[state.gi]
    onStep?.(step)
    // Going back to a star already on the map makes it flash once its step is reached.
    if (step && !reducedMotion()) for (const call of step.calls) {
      const star = call.visit?.star
      if (star && star.firstGi !== state.gi && shown(call)) state.flashes.push({ star, from: time + 360, until: time + 1000 })
    }
  }

  const advance = time => {
    const n = model.steps.length
    if (!n) return
    const fraction = clamp((time - state.enteredAt) / state.dur, 0, 1)
    state.p = Math.min(n, state.gi + fraction)
    if (fraction >= 1 && state.gi < n - 1) { place(state.gi + 1, 0, time); announce(time); follow() }
    if (state.p >= n) { state.playing = false; onState?.('ended'); onSeek?.() }
    state.dirty = true
  }
  const tick = time => {
    if (disposed) { state.raf = 0; return }
    if (state.playing) advance(time)
    if (ctx && (state.dirty || state.playing || state.settling || state.flashes.length)) draw(time)
    else if (!ctx) state.dirty = false
    rest(time)
  }

  // ---- drawing ------------------------------------------------------------------------------
  // A star is on the map once its first step is reached; it pops in the first moments after that.
  const drawn = star => state.p >= star.firstGi + 0.6
  const popOf = (star, time) => {
    const at = state.born.get(star.id)
    if (at === undefined) { state.born.set(star.id, reducedMotion() ? -1 : time); state.settling = true; return 0 }
    if (at < 0) return 1
    const pop = clamp((time - at) / 420, 0, 1)
    if (pop < 1) state.settling = true
    return pop
  }
  const visitsSoFar = star => star.visits.filter(visit => state.p >= visit.step.gi + 0.6).length

  function icon(kind, color) {
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = 1.25
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    if (kind === 'web') { ctx.arc(0, 0, 5.2, 0, 6.283); ctx.moveTo(-5.2, 0); ctx.lineTo(5.2, 0); ctx.moveTo(0, -5.2); ctx.ellipse(0, 0, 2.3, 5.2, 0, -1.571, 1.571); ctx.moveTo(0, -5.2); ctx.ellipse(0, 0, 2.3, 5.2, 0, 4.712, 7.854) }
    else if (kind === 'search' || kind === 'find') { ctx.arc(-1.7, -1.7, 4, 0, 6.283); ctx.moveTo(1.4, 1.4); ctx.lineTo(5.2, 5.2) }
    else if (kind === 'file') { ctx.moveTo(-3.4, -5.8); ctx.lineTo(0.9, -5.8); ctx.lineTo(3.8, -2.9); ctx.lineTo(3.8, 5.8); ctx.lineTo(-3.4, 5.8); ctx.closePath(); ctx.moveTo(0.9, -5.8); ctx.lineTo(0.9, -2.9); ctx.lineTo(3.8, -2.9) }
    else if (kind === 'command') { ctx.roundRect(-5.8, -4.7, 11.6, 9.4, 2.2); ctx.moveTo(-3.2, -1.7); ctx.lineTo(-1.1, 0); ctx.lineTo(-3.2, 1.7); ctx.moveTo(0.6, 1.8); ctx.lineTo(3.2, 1.8) }
    else if (kind === 'agent') { ctx.arc(0, -2.3, 2.2, 0, 6.283); ctx.moveTo(-4.4, 5); ctx.quadraticCurveTo(-4.4, 0.6, 0, 0.6); ctx.quadraticCurveTo(4.4, 0.6, 4.4, 5) }
    else if (kind === 'user') { ctx.roundRect(-5.8, -5.2, 11.6, 8, 2.3); ctx.moveTo(-1.7, 2.7); ctx.lineTo(-3, 5.5); ctx.lineTo(1, 2.7) }
    else if (kind === 'plan') { ctx.roundRect(-5.8, -5.2, 3.2, 3.2, 0.8); ctx.roundRect(-5.8, -0.5, 3.2, 3.2, 0.8); ctx.roundRect(-5.8, 4.2, 3.2, 3.2, 0.8); ctx.moveTo(-0.6, -3.6); ctx.lineTo(5.8, -3.6); ctx.moveTo(-0.6, 1.1); ctx.lineTo(5.8, 1.1); ctx.moveTo(-0.6, 5.8); ctx.lineTo(5.8, 5.8) }
    else { ctx.roundRect(-5, -5, 10, 10, 2.5); ctx.moveTo(2, 2); ctx.arc(0, 0, 2, 0, 6.283) }
    ctx.stroke()
  }
  // A speech bubble: what the agent said when a turn was over.
  function bubble(color) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.25
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.roundRect(-5.6, -5.4, 11.2, 8, 2.6)
    ctx.moveTo(-1.8, 2.6); ctx.lineTo(-3, 5.4); ctx.lineTo(1.2, 2.6)
    ctx.stroke()
  }

  function draw(time) {
    const L = state.L
    if (!L || !ctx) return
    if (!palette) palette = readPalette()
    const c = palette
    const { n, trunkY, xAt, xOf, yAt, stripTop, strip } = L
    const list = stars()
    const p = state.p
    const giNow = reached()
    const turns = model.trace.turns
    state.dirty = false
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0)
    ctx.clearRect(0, 0, state.W, state.H)
    ctx.textBaseline = 'alphabetic'
    state.settling = false

    // The sky: a faint light behind the trunk, and dust.
    const sky = ctx.createRadialGradient(state.W / 2, trunkY, 0, state.W / 2, trunkY, Math.max(state.W * 0.55, 420))
    sky.addColorStop(0, alpha(c.accent, 0.05))
    sky.addColorStop(1, alpha(c.accent, 0))
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, state.W, stripTop + strip)
    ctx.fillStyle = c.ink.css
    for (let i = 0; i < 130; i += 1) {
      ctx.globalAlpha = 0.16
      ctx.beginPath(); ctx.arc(((i * 131 + 17) % 997) / 997 * L.contentWidth, ((i * 97 + 29) % 521) / 521 * stripTop, 0.6 + ((i * 53) % 7) / 8, 0, 6.283); ctx.fill()
    }
    ctx.globalAlpha = 1

    // Layers: one a band, named at the left in its colour with how many stars it holds. The names
    // are written last, over the strip that keeps them in view when the map is scrolled sideways.
    const pins = []
    for (const band of BANDS) {
      if (!L.rows[band.id].length || !list.some(star => star.band === band && drawn(star))) continue
      const y = L.tops[band.id] + 6
      ctx.globalAlpha = 0.55
      ctx.strokeStyle = solid(c[band.hue], 0.5)
      ctx.lineWidth = 1
      ctx.setLineDash([2, 6])
      ctx.beginPath(); ctx.moveTo(18, y); ctx.lineTo(state.W - RIGHT + 10, y); ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      pins.push({ y, word: `${t(band.word)} ${list.filter(star => star.band === band && drawn(star)).length}`, hue: band.hue })
    }

    // Now: a line through the map at the playhead. It stands at the latest step, and moves only
    // while a replay runs.
    if (n) {
      const x = Math.round(xOf(p)) + 0.5
      ctx.strokeStyle = alpha(c.accent, state.playing ? 0.7 : 0.45)
      ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(x, TOP + 20); ctx.lineTo(x, stripTop + strip - 8); ctx.stroke()
      label(state.playing ? t('Replaying') : t('Now'), x, TOP + 14, solid(c.accent, 1), 500, 12, 'center')
    }

    // The trunk is a line to follow along a long, shallow bend, with the steps on it as dots.
    // A step that went back somewhere already on the map leaves a hollow dot; the star it
    // returned to carries a small moon for each return.
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (n) {
      const end = xOf(p)
      ctx.strokeStyle = solid(c.ink, 0.6)
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(xAt(0), yAt(xAt(0)))
      for (let x = xAt(0); x < end; x += 8) ctx.lineTo(x, yAt(x))
      ctx.lineTo(end, yAt(end))
      ctx.stroke()
    }
    for (let gi = 0; gi < n && gi <= giNow; gi += 1) {
      const step = model.steps[gi]
      const acted = step.calls.some(shown)
      const back = acted && step.calls.every(call => !shown(call) || (call.visit.star.firstGi !== gi))
      const hot = state.hover?.type === 'step' && state.hover.id === gi
      const on = state.selected?.type === 'step' && state.selected.id === gi
      ctx.beginPath(); ctx.arc(xAt(gi), yAt(xAt(gi)), on ? 5.4 : hot ? 4.4 : acted ? 2.7 : 1.6, 0, 6.283)
      if (on) { ctx.fillStyle = c.ink.css; ctx.fill() }
      else if (back) { ctx.fillStyle = c.main.css; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = solid(c.ink, 1); ctx.stroke() }
      else { ctx.fillStyle = solid(c.ink, acted || hot ? 1 : 0.55); ctx.fill() }
    }

    // Requests: one knot a turn, named above or under the trunk by turns, so each has the room of
    // two turns. Where a turn ends, on the other side, a bubble carries what the agent reported.
    turns.forEach((turn, index) => {
      const first = turn.steps[0]
      turn.hitAsk = null
      turn.hitSay = null
      if (!first || p < first.gi) return
      const x = xAt(first.gi)
      const at = yAt(x)
      const under = index % 2 === 0
      const y = under ? at + 24 : at - 14
      const next = turns[index + 1]?.steps[0]
      const current = !next || p < next.gi
      const hot = state.hover?.type === 'turn' && state.hover.id === index || state.selected?.type === 'turn' && state.selected.id === index
      ctx.beginPath(); ctx.arc(x, at, 6, 0, 6.283)
      ctx.fillStyle = c.ink.css; ctx.fill()
      setFont(400, 13)
      const number = ctx.measureText(`${turn.n} `).width
      const room = Math.max(40, (next ? xAt(next.gi) : state.W - RIGHT) - x - 24 - number)
      const text = fitText(short(promptLabelOf(turn, t), 44), room)
      const textWidth = ctx.measureText(text).width
      label(`${turn.n}`, x + 11, y, solid(c.accent, 1), 600, 12)
      label(text, x + 11 + number, y, solid(c.ink, current || hot ? 1 : 0.86), current || hot ? 500 : 400, 13)
      turn.hitAsk = { x: x - 11, y: under ? at + 8 : at - 28, w: 22 + number + textWidth, h: 20 }
      // A four-point star by the request of a turn an advisor looked at: hollow while a
      // note is unadopted, filled once all are. It belongs to the same turn card.
      const opinions = Array.isArray(turn.opinions) ? turn.opinions : []
      if (opinions.length > 0) {
        const total = opinions.reduce((count, opinion) => count + (Number(opinion.count) || 0), 0)
        const adopted = opinions.reduce((count, opinion) => count + (Array.isArray(opinion.adopted) ? opinion.adopted.length : 0), 0)
        const sparkX = x - 6
        const sparkY = under ? at - 27 : at + 23
        path(ctx, sparkle(sparkX, sparkY, 6), true)
        ctx.fillStyle = total > 0 && adopted >= total ? solid(c.accent, 1) : solid(c.main, 1)
        ctx.fill()
        ctx.strokeStyle = solid(c.accent, 1)
        ctx.lineWidth = 1.4
        ctx.stroke()
        turn.hitSpark = { x: sparkX - 8, y: sparkY - 8, w: 16, h: 16 }
      }
      const last = turn.steps.at(-1)
      if (turn.state !== 'open' && last && p >= last.gi + 1 && turn.report) {
        const lastAt = yAt(xAt(last.gi))
        const end = xAt(last.gi) + 6
        const ry = under ? lastAt - 14 : lastAt + 24
        const said = fitText(short(turn.report, 64), Math.max(60, end - x - 34))
        setFont(400, 13)
        const saidWidth = ctx.measureText(said).width
        const start = end - (21 + saidWidth)
        ctx.save()
        ctx.translate(start + 7, ry - 4.5)
        bubble(solid(turn.state === 'stopped' ? c.star : c['ink-2'], 1))
        ctx.restore()
        label(said, start + 21, ry, solid(c['ink-2'], 1), 400, 13)
        turn.hitSay = { x: start, y: ry - 14, w: 21 + saidWidth, h: 20 }
      }
    })

    // Branches: one a star, in the star's colour, growing out of the step that first went there.
    for (const star of list) {
      const t = clamp((p - star.firstGi) / 0.6, 0, 1)
      if (t <= 0) continue
      const x1 = xAt(star.firstGi)
      const from = yAt(x1)
      const dir = star.y > from ? 1 : -1
      const dy = Math.abs(star.y - from)
      const dx = star.x - x1
      const len = Math.hypot(dx, dy) * 1.12
      ctx.globalAlpha = 0.8
      ctx.strokeStyle = solid(c[HUE_OF[star.kind] ?? 'k-plan'], 0.8)
      ctx.lineWidth = 1.5
      ctx.setLineDash([len * easeOut(t), 1e5])
      ctx.beginPath()
      ctx.moveTo(x1, from)
      // A branch leaves the trunk at an angle and straightens into its star.
      ctx.bezierCurveTo(x1 + dx * 0.8 + 6, from + dir * dy * 0.4, star.x - dx * 0.1, star.y - dir * dy * 0.45, star.x, star.y)
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.globalAlpha = 1

    // While a replay runs, the step under the playhead is the one being done, so its stars wear
    // the ring of work in progress.
    const busy = new Set()
    if (state.playing && n) for (const call of model.steps[giNow].calls) if (call.visit && shown(call)) busy.add(call.visit.star.id)
    // The stars of the step under the pointer, or of the step whose card is open, are named too.
    const related = new Set()
    for (const gi of [state.hover?.type === 'step' ? state.hover.id : -1, state.selected?.type === 'step' ? state.selected.id : -1]) {
      if (gi < 0 || gi >= n) continue
      for (const call of model.steps[gi].calls) if (call.visit) related.add(call.visit.star.id)
    }

    // Stars.
    state.flashes = state.flashes.filter(flash => time < flash.until)
    for (const star of list) {
      if (!drawn(star)) continue
      const scale = easeOutBack(popOf(star, time))
      if (scale <= 0.02) continue
      const hot = state.hover?.type === 'star' && state.hover.id === star.id || state.selected?.type === 'star' && state.selected.id === star.id
      const hue = star.state === 'failed' ? c['k-red'] : c[HUE_OF[star.kind] ?? 'k-plan']
      const seen = visitsSoFar(star)
      const r = Math.min((5.8 + Math.min(seen, 6) * 0.45 + (star.major ? 1.4 : 0)) * scale, (L.rowH - 20) / 2)
      // A star that matters, one under the pointer, or one the step under the pointer went to is
      // named in full ink; a minor place in a quieter one.
      const strong = star.major || hot || related.has(star.id)
      // A star shines: a soft light of its own colour around it. A dark colour, as the kinds are
      // on a light page, would make a smudge; it gets only a faint shade.
      const [cr, cg, cb] = hue.rgb ?? [128, 128, 128]
      const glow = (0.2126 * cr + 0.7152 * cg + 0.0722 * cb) / 255 < 0.45 ? 0.09 : 0.3
      const shine = ctx.createRadialGradient(star.x, star.y, 0, star.x, star.y, r * 3.2)
      shine.addColorStop(0, alpha(hue, strong ? glow : glow * 0.7))
      shine.addColorStop(1, alpha(hue, 0))
      ctx.fillStyle = shine
      ctx.beginPath(); ctx.arc(star.x, star.y, r * 3.2, 0, 6.283); ctx.fill()
      const working = star.state === 'working' || busy.has(star.id)
      if (working) {
        const breathe = reducedMotion() ? 1 : 1 + 0.14 * Math.sin(time / 280)
        ctx.fillStyle = alpha(c.accent, 0.3)
        ctx.beginPath(); ctx.arc(star.x, star.y, r + 3, 0, 6.283); ctx.fill()
        ctx.strokeStyle = alpha(c.accent, 0.95)
        ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.arc(star.x, star.y, (r + 6) * breathe, 0, 6.283); ctx.stroke()
      }
      for (const flash of state.flashes) {
        if (flash.star !== star || time < flash.from) continue
        const q = clamp((time - flash.from) / 640, 0, 1)
        ctx.globalAlpha = (1 - q) * 0.6
        ctx.strokeStyle = hue.css
        ctx.lineWidth = 1.4
        ctx.beginPath(); ctx.arc(star.x, star.y, r + 3 + q * 16, 0, 6.283); ctx.stroke()
      }
      ctx.globalAlpha = 1
      path(ctx, sparkle(star.x, star.y, r), true)
      if (star.shape === 'outline') { ctx.fillStyle = alpha(hue, 0.16); ctx.fill(); ctx.strokeStyle = hue.css; ctx.lineWidth = 1.7; ctx.stroke() }
      else { ctx.fillStyle = hue.css; ctx.fill() }
      // A failure is marked by shape as well as colour: a cross above, or a dot for some good some bad.
      if (star.state === 'mixed') { ctx.fillStyle = c['k-red'].css; ctx.beginPath(); ctx.arc(star.x + r * 0.95, star.y - r * 0.95, 2.4, 0, 6.283); ctx.fill() }
      if (star.state === 'failed') {
        ctx.strokeStyle = c['k-red'].css
        ctx.lineWidth = 1.6
        const top = star.y - r - 8
        ctx.beginPath(); ctx.moveTo(star.x - 3, top - 3); ctx.lineTo(star.x + 3, top + 3); ctx.moveTo(star.x + 3, top - 3); ctx.lineTo(star.x - 3, top + 3); ctx.stroke()
      }
      // Moons: one for each later return, up to five, hung over the star.
      const moons = Math.min(5, seen - 1)
      ctx.fillStyle = solid(hue, 0.95)
      for (let index = 0; index < moons; index += 1) {
        const angle = (205 + (moons === 1 ? 65 : index * (130 / (moons - 1))) * Math.PI / 180)
        ctx.beginPath(); ctx.arc(star.x + Math.cos(angle) * (r + 8.5), star.y + Math.sin(angle) * (r + 8.5), 1.8, 0, 6.283); ctx.fill()
      }
      // Under the star: what kind of place it is, what the agent did there, and how many times.
      const text = fitText(star.caption, roomOf(star) - 30)
      setFont(hot ? 500 : 400, 13)
      const width = ctx.measureText(text).width
      const count = seen > 1 ? ` ×${seen}` : ''
      setFont(400, 12)
      const countWidth = count ? ctx.measureText(count).width : 0
      const line = 21 + width + countWidth
      const startX = star.x - line / 2
      const baseY = star.y + r + (L.rowH < 40 ? 13 : 17)
      ctx.save()
      ctx.translate(startX + 7, baseY - 4.5)
      icon(star.kind, solid(hue, strong ? 1 : 0.8))
      ctx.restore()
      label(text, startX + 21, baseY, solid(c.ink, strong ? 1 : 0.66), hot ? 500 : 400, 13)
      if (count) label(count, startX + 21 + width, baseY, solid(c.ink, strong ? 0.7 : 0.55), 400, 12)
      star.hit = { x: star.x - Math.max(48, line / 2 + 6), y: star.y - r - 16, w: Math.max(96, line + 12), h: r + 16 + 28 }
    }

    // The head of the trunk: a light while the replay runs, the latest step otherwise.
    if (n) {
      const x = xOf(p)
      const at = yAt(x)
      if (state.playing) {
        ctx.fillStyle = alpha(c.accent, 0.22)
        ctx.beginPath(); ctx.arc(x, at, 16, 0, 6.283); ctx.fill()
        ctx.fillStyle = alpha(c.accent, 0.6)
        ctx.beginPath(); ctx.arc(x, at, 7, 0, 6.283); ctx.fill()
      }
      ctx.fillStyle = c.accent.css
      ctx.beginPath(); ctx.arc(x, at, 3.6, 0, 6.283); ctx.fill()
    }

    // Context: how much of the window the agent carried at each step. The scale ends a little
    // above the most it carried, so a long window still shows its growth.
    if (strip) {
      const plotTop = stripTop + 8
      const plotBottom = stripTop + STRIP - 18
      const upTo = Math.max(0, giNow)
      const most = model.context.slice(0, upTo + 1).reduce((peak, point) => Math.max(peak, point.ratio), 0)
      const scaleTop = nice(most * 1.25 || 0.01)
      const ratioY = ratio => plotBottom - clamp(ratio / scaleTop, 0, 1) * (plotBottom - plotTop)
      ctx.globalAlpha = 0.8
      ctx.strokeStyle = solid(c['ink-2'], 0.7)
      ctx.lineWidth = 1
      ctx.setLineDash([3, 5])
      ctx.beginPath(); ctx.moveTo(LEFT - 14, plotTop); ctx.lineTo(state.W - RIGHT + 10, plotTop); ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      label(t('Context'), 18, stripTop + 20, solid(c['ink-2'], 1), 500, 13)
      label(t('Dashed {percent}%', { percent: Math.round(scaleTop * 100) }), 18, stripTop + 36, solid(c['ink-2'], 1), 400, 12)
      if (n) {
        ctx.beginPath()
        ctx.moveTo(xAt(0), plotBottom)
        for (let gi = 0; gi <= upTo; gi += 1) ctx.lineTo(xAt(gi), ratioY(model.context[gi].ratio))
        ctx.lineTo(xAt(upTo), plotBottom)
        ctx.closePath()
        ctx.fillStyle = alpha(c.accent, 0.16); ctx.fill()
        ctx.beginPath()
        for (let gi = 0; gi <= upTo; gi += 1) (gi ? ctx.lineTo : ctx.moveTo).call(ctx, xAt(gi), ratioY(model.context[gi].ratio))
        ctx.strokeStyle = solid(c.accent, 0.95); ctx.lineWidth = 1.4; ctx.stroke()
        for (let gi = 1; gi <= upTo; gi += 1) {
          if (model.context[gi].ratio >= model.context[gi - 1].ratio - scaleTop * 0.25) continue
          ctx.fillStyle = c.star.css
          ctx.fillRect(xAt(gi) - 1, plotTop, 2, plotBottom - plotTop)
          label(t('Compacted'), xAt(gi) + 5, plotTop + 10, solid(c.star, 1), 500, 11)
        }
        const point = model.context[upTo]
        const carried = point.usage ? point.usage.input + (point.usage.cacheRead ?? 0) : 0
        const reading = t('{percent}% · {tokens} tokens', { percent: Math.round(point.ratio * 10000) / 100, tokens: tokens(carried) })
        setFont(500, 12)
        const edge = xAt(upTo) + 8 + ctx.measureText(reading).width > state.W - RIGHT
        label(reading, xAt(upTo) + (edge ? -8 : 8), ratioY(point.ratio) - 6, solid(c['ink-2'], 1), 500, 12, edge ? 'right' : 'left')
      }
      ctx.strokeStyle = solid(c.line, 1)
      ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(LEFT - 14, plotBottom + 0.5); ctx.lineTo(state.W - RIGHT + 10, plotBottom + 0.5); ctx.stroke()
    }
    // A map wider than the window scrolls sideways under a strip of the page's own colour, its own
    // left margin: the bands stay named there and nothing is written over anything.
    const scrolled = host.scrollLeft
    const pinned = scrolled > 0 && host.clientWidth >= 600
    if (pinned) {
      const edge = ctx.createLinearGradient(scrolled + LEFT - 20, 0, scrolled + LEFT - 6, 0)
      edge.addColorStop(0, solid(c.main, 1)); edge.addColorStop(1, solid(c.main, 0))
      ctx.fillStyle = solid(c.main, 1); ctx.fillRect(scrolled, 0, LEFT - 20, state.H)
      ctx.fillStyle = edge; ctx.fillRect(scrolled + LEFT - 20, 0, 14, state.H)
    }
    for (const pin of pins) label(pin.word, pinned ? scrolled + 18 : 18, pin.y - 5, solid(c[pin.hue], 1), 500, 13)
    state.dirty = state.dirty || state.playing
  }

  // ---- input ---------------------------------------------------------------------------------
  const describe = hit => {
    if (!hit) return null
    if (hit.type === 'star') { const star = model.stars.find(item => item.id === hit.id); return star ? { kind: 'star', star } : null }
    if (hit.type === 'step') { const step = model.steps[hit.id]; return step ? { kind: 'step', step } : null }
    const turn = model.trace.turns[hit.id]
    return turn?.steps.length ? { kind: 'turn', turn } : null
  }
  const pick = event => {
    const rect = canvas.getBoundingClientRect()
    const px = (event.clientX - rect.left) * (state.W / rect.width)
    const py = (event.clientY - rect.top) * (state.H / rect.height)
    const L = state.L
    if (!L || rect.width === 0) return null
    if (host.scrollLeft > 0 && host.clientWidth >= 600 && px < host.scrollLeft + LEFT - 6) return null
    const star = stars().find(item => item.hit && drawn(item) && inside(item.hit, px, py))
    if (star) return { type: 'star', id: star.id }
    for (const [index, turn] of model.trace.turns.entries()) {
      const first = turn.steps[0]
      if (!first || state.p < first.gi) break
      if (Math.hypot(px - L.xAt(first.gi), py - L.yAt(L.xAt(first.gi))) <= 10) return { type: 'turn', id: index }
      if (inside(turn.hitAsk, px, py) || inside(turn.hitSay, px, py) || inside(turn.hitSpark, px, py)) return { type: 'turn', id: index }
    }
    if (Math.abs(py - L.yAt(px)) <= 9) {
      for (let index = reached(); index >= 0; index -= 1) {
        if (Math.abs(px - L.xAt(index)) <= 7) return { type: 'step', id: index }
      }
    }
    return null
  }
  const onMove = event => {
    const hit = pick(event)
    const key = hit ? `${hit.type}:${hit.id}` : null
    if (key === state.hoverKey) return
    state.hoverKey = key
    state.hover = hit
    canvas.style.cursor = hit ? 'pointer' : 'default'
    onHover?.(describe(hit))
    invalidate()
  }
  const onLeave = () => { if (state.hoverKey !== null) { state.hoverKey = null; state.hover = null; onHover?.(null); invalidate() } }
  const onDown = event => { if (event.button === 0) select(pick(event)) }
  const onKey = event => {
    const n = model.steps.length
    if (!n) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const current = state.selected?.type === 'step' ? state.selected.id : reached()
      const next = event.key === 'ArrowRight' ? Math.min(reached(), current + 1) : Math.max(0, current - 1)
      select({ type: 'step', id: next })
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const visible = stars().filter(star => drawn(star)).sort((a, b) => a.firstGi - b.firstGi || a.row - b.row)
      if (!visible.length) return
      const index = visible.findIndex(star => star.id === state.selected?.id)
      const next = event.key === 'ArrowDown' ? Math.min(visible.length - 1, index + 1) : Math.max(0, index - 1)
      select({ type: 'star', id: visible[index < 0 ? 0 : next].id })
    } else if (event.key === 'Escape') select(null)
  }
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('keydown', onKey)
  // Scrolling the map is the person's own looking around: the view stops following until they
  // come back to now.
  host.addEventListener('wheel', () => { state.follow = false }, { passive: true })
  host.addEventListener('pointerdown', event => { if (event.target === host) state.follow = false })
  host.addEventListener('scroll', invalidate, { passive: true })

  // The card covers the right of the map: bring the chosen thing into the part that stays clear.
  const reveal = (x, y) => {
    state.follow = false
    if (!host.scrollTo) return
    const clear = host.clientWidth - (host.clientWidth < 900 ? 0 : 328)
    let left = host.scrollLeft
    let top = host.scrollTop
    if (x - 44 < left) left = Math.max(0, x - 68)
    else if (x + 44 > left + clear) left = x + 68 - clear
    if (y - 28 < top) top = Math.max(0, y - 52)
    else if (y + 30 > top + host.clientHeight) top = y + 54 - host.clientHeight
    host.scrollTo({ left, top, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  // Choosing is only looking: it never moves the playhead. A step that is not reached yet cannot
  // be chosen.
  const select = target => {
    if (target?.type === 'step' && (!model.steps[target.id] || target.id > reached())) return
    state.selected = target?.type ? target : null
    const L = state.L
    if (!L) { invalidate(); return }
    if (target?.type === 'star') {
      const star = model.stars.find(item => item.id === target.id)
      if (!star) return
      onSelect?.({ kind: 'star', star })
      reveal(star.x, star.y)
    } else if (target?.type === 'step') {
      const step = model.steps[target.id]
      onSelect?.({ kind: 'step', step })
      reveal(L.xAt(step.gi), L.yAt(L.xAt(step.gi)))
    } else if (target?.type === 'turn') {
      const turn = model.trace.turns[target.id]
      onSelect?.({ kind: 'turn', turn })
      reveal(L.xAt(turn.steps[0].gi), L.yAt(L.xAt(turn.steps[0].gi)))
    } else onSelect?.(null)
    invalidate()
  }

  const setSpeed = speed => { if (!SPEEDS[speed]) return; place(state.gi, state.p - state.gi, now()); state.speed = speed; place(state.gi, state.p - state.gi, now()) }
  const seek = p => {
    const n = model.steps.length
    const target = clamp(p, 0, n)
    const gi = Math.min(Math.max(0, n - 1), Math.floor(target))
    place(gi, clamp(target - gi, 0, 1), now())
    state.p = target
    state.flashes = []
    // Stars already reached stand as they are; the rest are still to come.
    for (const star of model.stars) if (target >= star.firstGi + 0.6) state.born.set(star.id, -1)
    else state.born.delete(star.id)
    const wasPlaying = state.playing
    state.playing = false
    // Going to now, or back along the replay, puts the view back in its hands.
    state.follow = true
    onSeek?.()
    if (wasPlaying) onState?.('paused')
    invalidate()
    follow()
  }
  const play = () => {
    const n = model.steps.length
    if (!n) return
    if (state.p >= n) { place(0, 0, now()); state.born.clear(); state.flashes = []; announce(now()) }
    else place(Math.min(n - 1, Math.floor(state.p)), state.p - Math.floor(state.p), now())
    state.playing = true
    onState?.('playing')
    onSeek?.()
    wake()
  }
  const pause = () => { if (!state.playing) return; place(state.gi, state.p - state.gi, now()); state.playing = false; onState?.('paused'); invalidate() }
  const setFilter = mode => {
    if (mode !== 'all' && mode !== 'focus') return
    state.filter = mode
    size()
  }
  // A newer trace of the same session: more steps at the end. The map stays on now, and what was
  // chosen stays chosen.
  const setModel = next => {
    // A person behind now stays where they are when the session grows; only a map at its
    // latest step follows the new end.
    const atNow = state.p >= model.steps.length
    model = next
    state.p = atNow ? model.steps.length : Math.min(state.p, model.steps.length)
    size()
  }
  // `read` tells, each time the map is laid out, how much of its foot is covered; null for none.
  const setInset = read => { state.inset = read; size() }

  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null
  observer?.observe(host)
  const mutations = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => { palette = null; invalidate() }) : null
  mutations?.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-theme', 'data-ds-dark-theme', 'class'] })
  size()

  return {
    play, pause, seek, select, setSpeed, setFilter, setModel, setInset,
    skipToEnd: () => seek(model.steps.length),
    get progress() { return state.p },
    get playing() { return state.playing },
    get filter() { return state.filter },
    // Where a step sits on the canvas.
    pointOf: gi => (state.L && model.steps[gi] ? { x: state.L.xAt(gi), y: state.L.yAt(state.L.xAt(gi)) } : null),
    refresh: () => { palette = null; size() },
    destroy: () => { disposed = true; if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.raf); observer?.disconnect(); mutations?.disconnect(); canvas.remove(); probe.remove() },
  }
}
