// A lead's page: what it is doing, as its route star map (flat, in depth, or its own
// session's map), the same steps as a table below it, and one step's card beside it.
// The routes come from the host's `bot-routes`; the page draws them and nothing else.
import { createElement as h, Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { BotAvatar } from '../../../client/mark.js'
import { lookOf } from '../../avatars/client.characters.js'
import * as assets from '../../../client/marks/anbot-assets.js'
import { t } from '../../../client/i18n.js'
import { frameLayout } from '../../../client/frame-layout.js'
import { useLeadRoutes } from './lead-line.js'
import { Segmented, reducedMotion } from '../../../client/motion.js'
import { StarMap } from '../../star-map/client.star-map.js'
import { useStarSession } from '../../star-map/client.star-page.js'
import { currentPart } from '../../../client/text.js'
import { REPORT_DOT, reportStateLabel } from '../../tasks/client.report-state.js'

const STATE_WORD = { done: 'Done', working: 'Working', review: 'Waiting for review', blocked: 'Stuck', evolve: 'Can evolve', next: 'To do' }
const LIVE = new Set(['working', 'review', 'blocked', 'evolve'])
const DOT = { done: 'done', working: 'now', review: 'wait', evolve: 'wait', blocked: 'bad', next: 'todo' }
const markOf = bot => assets.ANBOT_MARKS[lookOf(bot).shape]?.open
const REPORT_STATES = new Set(Object.keys(REPORT_DOT))
// Which ticket speaks for a stage with more than one: the one that needs attention first.
const REPORT_RANK = { blocked: 0, failed: 1, waiting: 2, ready: 3, progress: 4, dropped: 5 }
const stageOf = (route, node) => (Array.isArray(route?.stages) ? route.stages : []).find(stage => stage.id === node?.id)
const stageReportOf = (route, node) => {
  let picked
  for (const task of stageOf(route, node)?.tasks ?? []) {
    if (!REPORT_STATES.has(task?.report?.state)) continue
    if (picked === undefined || REPORT_RANK[task.report.state] < REPORT_RANK[picked.state]) picked = task.report
  }
  return picked
}

// The words and dots a bound ticket brings; a stage with no ticket keeps its own state.
const stateWordOf = (node, route) => {
  const report = stageReportOf(route, node)
  return report === undefined ? t(STATE_WORD[node.state] ?? 'Done') : reportStateLabel(report.state)
}
const dotOf = (node, route) => {
  const report = stageReportOf(route, node)
  return report === undefined ? DOT[node.state] : REPORT_DOT[report.state]
}
// A Bot's own words are not evidence; only the records it left behind count. A ready
// ticket names its evidence by id; a row the stage already lists is not counted twice.
const evidenceCountOf = (node, route) => {
  const known = new Set()
  let count = 0
  for (const row of node.evidence ?? []) {
    if (typeof row?.id === 'string') known.add(row.id)
    if (row?.role !== 'said') count += 1
  }
  for (const task of stageOf(route, node)?.tasks ?? []) {
    for (const id of task?.report?.evidenceIds ?? []) {
      if (known.has(id)) continue
      known.add(id)
      count += 1
    }
  }
  return count
}
const evidenceWordsOf = count => t(count === 1 ? '{count} evidence record' : '{count} evidence records', { count })
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const sparkle = (x, y, r) => `M${x},${y - r}C${x + 1.2},${y - 3} ${x + 3},${y - 1.2} ${x + r},${y}C${x + 3},${y + 1.2} ${x + 1.2},${y + 3} ${x},${y + r}C${x - 1.2},${y + 3} ${x - 3},${y + 1.2} ${x - r},${y}C${x - 3},${y - 1.2} ${x - 1.2},${y - 3} ${x},${y - r}Z`
const clockOf = ms => {
  if (ms === null || ms === undefined) return ''
  const date = new Date(ms)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
const CheckIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4.5 10.5l3.5 3.5 7.5-8' }))
const CrossIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: 'M6 6l8 8M14 6l-8 8' }))
const CloseIcon = () => h('svg', { width: 14, height: 14, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: 'M5.5 5.5l9 9M14.5 5.5l-9 9' }))
const ResetIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4.5 9.5a5.75 5.75 0 1 0 1.7-4.05' }), h('path', { d: 'M4.5 4v3.5H8' }))
const ChatIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3A1.5 1.5 0 0 1 4 11.5z' }))

// The flat map: the lead at the origin, one line per route, one star per stage.
function FlatMap({ lead, lines, star, onPick, roster }) {
  const W = 640
  const H = Math.min(420, Math.max(260, lines.length * 136 + 16))
  const ox = 44, oy = H / 2, x0 = 136, x1 = 596, band = H / lines.length
  const pos = (li, ni, count) => [Math.round(x0 + (x1 - x0) * (ni + 1) / count), Math.round((li + 0.5) * band + Math.sin(((ni + 0.5) / count) * Math.PI) * 14 * (li % 2 ? -1 : 1))]
  const dust = useMemo(() => Array.from({ length: 70 }, (_, i) => ({ x: (i * 131 + 17) % 601 + 20, y: (i * 97 + 29) % (H - 20) + 10, r: 0.5 + ((i * 53) % 7) / 10 })), [H])
  return h('svg', {
    className: 'bt-starmap', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMin meet', role: 'img',
    'aria-label': t('The star map of {name}', { name: lead.name }),
    onPointerDown: event => { if (typeof event.target?.closest === 'function' && !event.target.closest('.bt-node')) onPick(null) },
  },
  dust.map((d, i) => h('circle', { key: `d${i}`, className: 'dust', cx: d.x, cy: d.y, r: d.r.toFixed(1) })),
  lines.map((line, li) => {
    const nodes = line.nodes ?? []
    const pts = nodes.map((_, ni) => pos(li, ni, nodes.length))
    if (pts.length === 0) return null
    const [fx, fy] = pts[0]
    return h(Fragment, { key: line.id },
      h('path', { className: 'lane', d: `M${ox + 16},${oy}Q${(ox + fx) / 2 + 20},${(oy + fy) / 2} ${fx},${fy}` }),
      pts.slice(1).map((p, i) => h('line', { key: `l${i}`, className: 'lane', x1: pts[i][0], y1: pts[i][1], x2: p[0], y2: p[1] })),
      h('text', { className: 'lane-name', x: ox + 20, y: li * band + 18 }, line.title),
      nodes.map((node, ni) => {
        const [x, y] = pts[ni]
        const on = star?.line === li && star?.i === ni
        const by = (node.by ?? []).map(id => roster.byId?.[id]).find(bot => bot && bot.id !== lead.id)
        const r = LIVE.has(node.state) ? 7 : node.state === 'done' ? 5 : 4.5
        return h('g', {
          key: `n${ni}`, className: `bt-node ${node.state}${on ? ' on' : ''}`, role: 'button', tabIndex: 0,
          'aria-label': `${node.label}, ${stateWordOf(node, line)}${evidenceCountOf(node, line) > 0 ? `, ${evidenceWordsOf(evidenceCountOf(node, line))}` : ''}${by ? `, ${t('assigned to {name}', { name: by.name })}` : ''}`,
          onClick: () => onPick(li, ni),
          onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick(li, ni) } },
        },
        LIVE.has(node.state) ? h('circle', { className: 'halo', cx: x, cy: y, r: 15 }) : null,
        h('circle', { className: 'hit', cx: x, cy: y, r: 14 }),
        h('path', { className: 'glyph', d: sparkle(x, y, r) }),
        by && markOf(by) ? h('image', { className: 'by', href: markOf(by), x: x - 8, y: y - 31, width: 16, height: 16 }) : null,
        h('text', { className: 'nlabel', x, y: y + 22 }, node.label))
      }))
  }),
  h('circle', { className: 'origin', cx: ox, cy: oy, r: 17 }),
  h('image', { href: markOf(lead), x: ox - 14, y: oy - 14, width: 28, height: 28 }))
}

// The same routes in depth: a canvas with a perspective camera. Dragging orbits, the
// wheel zooms, a click picks a star. The palette is read from the tokens at every draw.
function mountDepth(box, leadRef, lines, { roster, isOn, onPick, resetButton, hint }) {
  const canvas = document.createElement('canvas')
  canvas.className = 'bt-depth-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  box.append(canvas)
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  const probe = document.createElement('span')
  probe.style.display = 'none'
  box.append(probe)
  let W = 0, H = 0, dpr = 1, proj = [], raf = 0, dragging = false, hover = null, observer = null, mutations = null
  const stop = () => {
    if (raf !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
    raf = 0
    observer?.disconnect()
    mutations?.disconnect()
    canvas.remove()
    probe.remove()
  }
  if (ctx === null) return { draw: () => {}, stop, reset: () => {} }
  const home = { yaw: -0.7, pitch: 0.33, dist: 1400 }
  const cam = { ...home, touched: false, seen: false }
  const T = { x: 300, y: -30, z: 0 }, F = 1150
  const lanes = lines.map((line, li) => {
    const nodes = line.nodes ?? []
    const mid = li - (lines.length - 1) / 2
    return { line, pts: nodes.map((_, ni) => ({ x: 150 + 440 * (ni + 1) / nodes.length, y: mid * 180 + Math.sin(((ni + 0.5) / nodes.length) * Math.PI) * 16 * (li % 2 ? -1 : 1), z: mid * 110 })) }
  })
  const dust = Array.from({ length: 170 }, (_, i) => ({ x: ((i * 131 + 17) % 900) - 150, y: ((i * 97 + 29) % 420) - 210, z: ((i * 53 + 11) % 560) - 280, r: 0.6 + ((i * 29) % 7) / 8, tw: (i * 0.7) % 6.283 }))
  const images = new Map()
  // A colour is read resolved: a token of the theme may be written as the Host's own token, which
  // a canvas cannot parse, so it is lent to a hidden element and read back as the browser draws it.
  const tone = name => {
    probe.style.color = `var(--bt-${name})`
    return typeof getComputedStyle === 'function' ? getComputedStyle(probe).color : ''
  }
  const imgFor = bot => {
    if (typeof Image !== 'function') return null
    const key = bot?.id ?? leadRef.current.id
    if (!images.has(key)) { const img = new Image(); img.onload = () => draw(); img.src = markOf(bot ?? leadRef.current); images.set(key, img) }
    return images.get(key)
  }
  const project = p => {
    const x0 = p.x - T.x, y0 = p.y - T.y, z0 = p.z - T.z
    const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch)
    const x1 = x0 * cy + z0 * sy, z1 = z0 * cy - x0 * sy
    const depth = y0 * sp + z1 * cp + cam.dist, k = F / Math.max(depth, 60)
    return { x: W / 2 + x1 * k, y: H / 2 + (y0 * cp - z1 * sp) * k, k, depth: depth - cam.dist }
  }
  const disc = (img, x, y, size, c, ring = c['line-2']) => {
    ctx.globalAlpha = 1
    ctx.beginPath(); ctx.arc(x, y, size / 2, 0, 6.283); ctx.fillStyle = c.card; ctx.fill()
    if (img?.complete && img.naturalWidth) { ctx.save(); ctx.clip(); ctx.drawImage(img, x - size / 2, y - size / 2, size, size); ctx.restore() }
    ctx.beginPath(); ctx.arc(x, y, size / 2, 0, 6.283); ctx.strokeStyle = ring; ctx.lineWidth = 1; ctx.stroke()
  }
  const glyph = (x, y, r) => {
    const u = r / 6
    ctx.beginPath(); ctx.moveTo(x, y - r)
    ctx.bezierCurveTo(x + 1.2 * u, y - 3 * u, x + 3 * u, y - 1.2 * u, x + r, y)
    ctx.bezierCurveTo(x + 3 * u, y + 1.2 * u, x + 1.2 * u, y + 3 * u, x, y + r)
    ctx.bezierCurveTo(x - 1.2 * u, y + 3 * u, x - 3 * u, y + 1.2 * u, x - r, y)
    ctx.bezierCurveTo(x - 3 * u, y - 1.2 * u, x - 1.2 * u, y - 3 * u, x, y - r)
    ctx.closePath()
  }
  function draw(now = 0) {
    if (!W || !H) return
    const css = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null
    const c = Object.fromEntries(['ink', 'ink-2', 'ink-3', 'line-2', 'accent', 'star', 'danger', 'card', 'main'].map(name => [name, tone(name)]))
    const font = (css?.getPropertyValue('--bt-font').trim() || '') || getComputedStyle(document.body).fontFamily
    // A label keeps a rim of the page's own colour, so a lane, a star or a grain behind it never cuts through the word.
    const label = (text, x, y) => { ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = c.main; ctx.strokeText(text, x, y); ctx.fillText(text, x, y) }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const tw = reducedMotion() ? 0 : Math.sin(now / 420)
    const origin = project({ x: 0, y: 0, z: 0 })
    proj = lanes.map(lane => lane.pts.map(project))
    const items = []
    const add = (depth, paint) => items.push({ depth, paint })
    for (const d of dust) {
      const q = project(d)
      if (q.x < -10 || q.x > W + 10 || q.y < -10 || q.y > H + 10) continue
      add(q.depth, () => { ctx.globalAlpha = 0.16 + 0.08 * Math.sin(d.tw + now / 900); ctx.fillStyle = c.ink; ctx.beginPath(); ctx.arc(q.x, q.y, d.r * q.k, 0, 6.283); ctx.fill() })
    }
    lanes.forEach((lane, li) => {
      const pts = proj[li]
      if (pts.length === 0) return
      ;[[origin, pts[0]], ...pts.slice(1).map((p, i) => [pts[i], p])].forEach(([a, b]) => add((a.depth + b.depth) / 2, () => { ctx.globalAlpha = 1; ctx.strokeStyle = c['line-2']; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke() }))
      const first = pts[0]
      add(first.depth, () => { ctx.globalAlpha = 1; ctx.fillStyle = c['ink-2']; ctx.font = `500 ${Math.round(12.5 * clamp(first.k, 0.85, 1.2) * 10) / 10}px ${font}`; ctx.textAlign = 'left'; label(lane.line.title, first.x - 8 * first.k, first.y - 34 * first.k) })
      pts.forEach((q, ni) => {
        const node = lane.line.nodes[ni], hot = isOn(li, ni) || hover === `${li}:${ni}`
        const live = LIVE.has(node.state)
        const hue = { working: c.accent, review: c.star, evolve: c.star, blocked: c.danger, done: c['ink-2'] }[node.state] ?? c['ink-2']
        const r = (live ? 7 : node.state === 'done' ? 5 : 4.5) * clamp(q.k, 0.7, 1.5)
        const by = (node.by ?? []).map(id => roster.byId?.[id]).find(bot => bot && bot.id !== leadRef.current.id)
        add(q.depth, () => {
          ctx.globalAlpha = 1
          if (live) {
            const rr = (16 + 2 * tw) * q.k
            if (/^#[0-9a-f]{6}$/i.test(hue) || hue.startsWith('rgb')) { const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, rr); g.addColorStop(0, hue); g.addColorStop(1, 'transparent'); ctx.fillStyle = g } else ctx.fillStyle = hue
            ctx.globalAlpha = 0.36; ctx.beginPath(); ctx.arc(q.x, q.y, rr, 0, 6.283); ctx.fill(); ctx.globalAlpha = 1
          }
          // No ring on hover or on selection: the star keeps its own shape, and its name carries the state.
          glyph(q.x, q.y, r)
          if (live || node.state === 'done') { ctx.fillStyle = hue; ctx.fill() }
          else { ctx.strokeStyle = c['ink-3']; ctx.lineWidth = 1.2; ctx.stroke() }
          if (by) { const img = imgFor(by); if (img) disc(img, q.x, q.y - 25 * q.k, 16 * q.k, c) }
          ctx.font = `${hot ? 500 : 400} ${Math.round(12 * clamp(q.k, 0.85, 1.15) * 10) / 10}px ${font}`
          ctx.textAlign = 'center'; ctx.fillStyle = hot ? c.ink : c['ink-2']; label(node.label, q.x, q.y + 24 * q.k + 4)
        })
      })
    })
    add(origin.depth, () => { const img = imgFor(leadRef.current); if (img) disc(img, origin.x, origin.y, 34 * origin.k, c, c['ink-3']) })
    ;[...items].sort((a, b) => b.depth - a.depth).forEach(item => item.paint())
    ctx.globalAlpha = 1
  }
  const pick = event => {
    const r = canvas.getBoundingClientRect(), px = (event.clientX - r.left) * (W / r.width), py = (event.clientY - r.top) * (H / r.height)
    let best = null, bestD = 18
    proj.forEach((pts, li) => pts.forEach((q, ni) => { const d = Math.hypot(q.x - px, q.y - py); if (d < bestD) { bestD = d; best = { line: li, i: ni } } }))
    return best
  }
  const sync = () => { if (resetButton) resetButton.hidden = !cam.touched; hint?.classList.toggle('seen', cam.seen) }
  let last = null, moved = 0
  canvas.addEventListener('pointerdown', event => { dragging = true; moved = 0; last = [event.clientX, event.clientY]; canvas.setPointerCapture?.(event.pointerId) })
  canvas.addEventListener('pointermove', event => {
    if (dragging) {
      cam.yaw = clamp(cam.yaw + (event.clientX - last[0]) * 0.005, -1.45, 0.5)
      cam.pitch = clamp(cam.pitch + (event.clientY - last[1]) * 0.005, -0.25, 1.1)
      moved += Math.abs(event.clientX - last[0]) + Math.abs(event.clientY - last[1]); last = [event.clientX, event.clientY]
      canvas.style.cursor = 'grabbing'
      cam.touched = true; cam.seen = true; sync(); draw(); return
    }
    const hit = pick(event), key = hit ? `${hit.line}:${hit.i}` : null
    canvas.style.cursor = hit ? 'pointer' : 'grab'
    if (key !== hover) { hover = key; draw() }
  })
  const release = event => {
    if (!dragging) return
    dragging = false; canvas.style.cursor = 'grab'
    if (moved < 5) { onPick(pick(event)); draw() }
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('wheel', event => { event.preventDefault(); cam.dist = clamp(cam.dist + event.deltaY * 1.6, 900, 2200); cam.touched = true; cam.seen = true; sync(); draw() }, { passive: false })
  const tick = now => {
    // Left alone it sways a little around its home view; a touch stops that until the view is reset.
    if (!dragging && !cam.touched) cam.yaw = home.yaw + Math.sin(now / 9000) * 0.05
    draw(now)
    raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : 0
  }
  const size = () => {
    W = box.clientWidth; H = box.clientHeight; dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(H * dpr)); draw()
  }
  if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(size); observer.observe(box) }
  // Tokens are read at every draw; a theme change is caught here too, so a reduced-motion
  // canvas that draws no frames still follows it.
  mutations = typeof MutationObserver === 'function' ? new MutationObserver(() => draw()) : null
  mutations?.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-theme', 'data-ds-dark-theme', 'class'] })
  size()
  sync()
  if (!reducedMotion() && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick)
  return { draw, stop, reset: () => { Object.assign(cam, home, { touched: false }); sync(); draw() } }
}

function DepthMap({ lead, lines, star, onPick, roster, themeKey }) {
  const box = useRef(null), reset = useRef(null), hint = useRef(null), api = useRef(null)
  const selected = useRef(star)
  const latest = useRef(lead)
  selected.current = star
  latest.current = lead
  useEffect(() => {
    api.current = mountDepth(box.current, latest, lines, { roster, isOn: (li, ni) => selected.current?.line === li && selected.current?.i === ni, onPick, resetButton: reset.current, hint: hint.current })
    return () => { api.current?.stop(); api.current = null }
  }, [lead?.id, lines])
  useEffect(() => { api.current?.draw() }, [star, themeKey])
  return h(Fragment, null,
    h('div', { ref: box, className: 'bt-depth' }),
    h('p', { ref: hint, className: 'bt-maphint' }, t('Drag to rotate · scroll to zoom · click a star')),
    h('button', { ref: reset, type: 'button', className: 'bt-round bt-mapreset', 'aria-label': t('Reset view'), title: t('Reset view'), hidden: true, onClick: () => api.current?.reset() }, h(ResetIcon)))
}

// The same steps as a table: one row a step, the route it belongs to, who has it, where it stands, how much evidence.
function StepsTable({ lead, lines, star, onPick, roster }) {
  const rows = []
  lines.forEach((line, li) => (line.nodes ?? []).forEach((node, ni) => {
    const on = star?.line === li && star?.i === ni
    const who = (node.by ?? []).map(id => roster.byId?.[id]).filter(Boolean)
    rows.push(h('tr', { key: `${line.id}:${ni}`, className: on ? 'on' : undefined, onClick: () => onPick(li, ni) },
      ni === 0 ? h('th', { scope: 'rowgroup', rowSpan: (line.nodes ?? []).length }, line.title) : null,
      h('th', { scope: 'row' }, h('button', { type: 'button', 'aria-expanded': on, onClick: event => { event.stopPropagation(); onPick(li, ni) } }, node.label)),
      h('td', null, who.length === 0 ? '—' : who.map(bot => h('span', { key: bot.id, className: 'bt-steps-who' }, h(BotAvatar, { bot, size: 16, badge: false, live: false }), bot.name))),
      h('td', null, h('i', { className: `bt-dot ${dotOf(node, line)}`, 'aria-hidden': true }), stateWordOf(node, line)),
      h('td', { className: 'num' }, evidenceCountOf(node, line) > 0 ? evidenceCountOf(node, line) : '—')))
  }))
  return h('div', { className: 'bt-steps' },
    h('table', null,
      h('caption', { className: 'bt-sr-only' }, t('The steps of {name}', { name: lead.name })),
      h('thead', null, h('tr', null, ['Route', 'Step', 'Who', 'Status', 'Evidence log'].map(head => h('th', { key: head, scope: 'col' }, t(head))))),
      h('tbody', null, rows)))
}

// One step up close: what it is, how it is judged, how often it came back, the evidence for it.
function StepDetail({ node, route, all, onToggleAll, onClose, roster }) {
  const who = (node.by ?? []).map(id => roster.byId?.[id]).filter(Boolean)
  const report = stageReportOf(route, node)
  const evidence = node.evidence ?? []
  const count = evidenceCountOf(node, route)
  const rows = all ? evidence : evidence.slice(0, 3)
  const reportText = report?.summary ?? report?.reason
  return h('aside', { className: 'bt-step-side', 'aria-label': t('Step details') },
    h('header', null, h('span', null, t('One step'), ' · ', route.title), h('button', { type: 'button', className: 'bt-round', 'aria-label': t('Close'), title: t('Close'), onClick: onClose }, h(CloseIcon))),
    h('div', { className: 'bt-step-who' },
      who[0] ? h(BotAvatar, { bot: who[0], size: 36, badge: false }) : null,
      h('div', null, h('b', null, node.label), h('p', null, stateWordOf(node, route), who.length > 0 ? ` · ${who.map(bot => bot.name).join(', ')}` : ''))),
    reportText !== undefined ? h('p', { className: 'bt-step-report' }, reportText) : null,
    h('p', { className: 'bt-step-reworks' }, t('Reworks: {count}', { count: node.reworks ?? 0 })),
    h('section', null, h('h4', null, t('How it is judged')), h('p', null, node.how)),
    h('section', null,
      h('h4', null, t('Evidence log'), count > 0 ? h('span', null, count) : null,
        evidence.length > 3 ? h('button', { type: 'button', className: 'more', onClick: onToggleAll }, all ? t('Collapse') : t('See all {count}', { count: evidence.length })) : null),
      rows.length > 0
        ? h('ol', { className: all ? 'all' : undefined }, rows.map(row => h('li', { key: row.id, 'data-role': row.role },
          h('time', null, clockOf(row.at)), h('span', null, row.summary),
          row.role === 'passed' ? h(CheckIcon) : row.role === 'failed' ? h(CrossIcon) : row.role === 'said' ? h('em', { className: 'bt-step-said' }, t('Said')) : null)))
        : h('p', { className: 'none' }, t('No evidence yet.')),
      node.passed ? h('p', { className: 'bt-step-passed' }, h(CheckIcon), h('span', null, t('Passed: {text}', { text: node.passed }))) : null))
}

// The lead's own session, drawn with the same star map component as the session page.
function SessionMap({ lead, actions, themeKey }) {
  const sessionId = currentPart(lead)
  const { events, subscribe, setTrace, readError, retry } = useStarSession(sessionId, actions)
  return h('div', { className: 'bt-lead-session' },
    readError
      ? h('div', { className: 'bt-lead-session-error', role: 'alert' },
        h('span', null, t('Could not read this session. Try again.')),
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: retry }, t('Try again')))
      : null,
    h(StarMap, { key: sessionId, events, subscribe, title: lead.name, live: true, onTrace: setTrace, themeKey }))
}

export function LeadPage({ leadId, actions, useRoster, useRegistry, useSidebarPref, useFrame, useUi }) {
  const roster = useRoster?.(value => value) ?? null
  const lead = roster?.byId?.[leadId]
  const { value: result, failed, retry } = useLeadRoutes(leadId, actions, roster?.revision)
  const registry = useRegistry?.(value => value) ?? 0
  const pref = useSidebarPref?.(value => value)
  const frame = useFrame?.(value => value)
  const drawer = useUi?.(value => value.leftDrawer === true)
  const [form, setForm] = useState('flat')
  const [star, setStar] = useState(null)
  const [all, setAll] = useState(false)

  useEffect(() => { setStar(null); setAll(false); setForm('flat') }, [leadId])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onKey = event => { if (event.key === 'Escape' && star) { setStar(null); setAll(false) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [star])

  const lines = Array.isArray(result) ? result : (result?.routes ?? [])

  useEffect(() => {
    setStar(current => (current === null || lines[current.line]?.nodes?.[current.i] ? current : null))
  }, [lines])

  if (lead === undefined) return null

  const themeName = roster?.prefs?.theme ?? ''
  const accent = roster?.prefs?.accent ?? ''
  const themeKey = `${themeName}|${accent}|${registry}`
  const nodes = lines.flatMap(line => line.nodes ?? [])
  const done = nodes.filter(node => node.state === 'done').length
  const summary = [
    t(lines.length === 1 ? '{routes} path' : '{routes} paths', { routes: lines.length }),
    t(nodes.length === 1 ? '{count} step' : '{count} steps', { count: nodes.length }),
    t(done === 1 ? '{count} step done' : '{count} steps done', { count: done }),
  ].join(' · ')
  const node = star ? (lines[star.line]?.nodes?.[star.i] ?? null) : null
  const pick = (line, i) => {
    if (line === null || line === undefined) { setStar(null); setAll(false); return }
    setStar(current => (current?.line === line && current?.i === i ? null : { line, i })); setAll(false)
  }
  const talk = () => { actions?.openSession?.(lead.id) }
  const choose = next => { setForm(next); setStar(null); setAll(false) }
  const dismiss = event => {
    if (star === null) return
    const target = event.target
    if (typeof target?.closest !== 'function') return
    if (target.closest('.bt-step-side') || target.closest('.bt-node') || target.closest('.bt-steps tbody tr')) return
    setStar(null); setAll(false)
  }
  const column = frame ? frameLayout({ viewport: frame.viewport, sidebarWidth: frame.sidebarWidth, pref, drawer, panel: null }).left : 'open'

  return h('main', {
    className: 'bt-lead-page',
    'aria-label': t('What {name} is doing', { name: lead.name }),
    'data-leading-clearance': column === 'open' ? undefined : '',
    'data-form': form,
    onPointerDown: dismiss,
  },
  h('header', { className: 'bt-lead-head' },
    h('div', { className: 'bt-lead-name' },
      h(BotAvatar, { bot: lead, size: 26, badge: false, live: false }),
      h('b', null, t('What {name} is doing', { name: lead.name }))),
    h('span', { className: 'bt-lead-sum' }, summary),
    h('span', { className: 'bt-lead-legend' }, [['done', 'Step done'], ['now', 'Step working'], ['wait', 'Waiting for review'], ['bad', 'Stuck'], ['todo', 'To do']].map(([kind, word]) => h('span', { key: kind }, h('i', { className: kind }), t(word)))),
    h(Segmented, { label: t('How the map is shown'), value: form, className: 'bt-lead-seg' },
      h('button', { type: 'button', 'data-form': 'flat', 'aria-pressed': form === 'flat', onClick: () => choose('flat') }, t('Flat')),
      h('button', { type: 'button', 'data-form': '3d', 'aria-pressed': form === '3d', onClick: () => choose('3d') }, '3D'),
      h('button', { type: 'button', 'data-form': 'session', 'aria-pressed': form === 'session', onClick: () => choose('session') }, t('Session'))),
    h('button', { type: 'button', className: 'bt-soft bt-soft-sm bt-lead-talk', onClick: talk }, h(ChatIcon), t('Talk to {name}', { name: lead.name }))),
  node !== null && form !== 'session' && lines[star.line]
    ? h(StepDetail, { node, route: lines[star.line], all, onToggleAll: () => setAll(value => !value), onClose: () => { setStar(null); setAll(false) }, roster })
    : null,
  h('div', { className: 'bt-lead-body' },
    failed
      ? h('div', { className: 'bt-lead-error', role: 'alert' },
        h('span', null, t('Could not read these routes. Try again.')),
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: retry }, t('Try again')))
      : null,
    // Nothing read yet shows nothing; a read that failed with nothing to show shows only its
    // message, not the sentence of a lead without routes.
    result === null
      ? null
      : lines.length === 0
        ? h('div', { className: 'bt-lead-empty' },
          h('p', null, t('No routes yet.')),
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: talk }, h(ChatIcon), t('Talk to {name}', { name: lead.name })))
        : h(Fragment, null,
          form === 'session'
            ? h(SessionMap, { lead, actions, themeKey })
            : h('div', { className: 'bt-mapbody' }, form === '3d'
              ? h(DepthMap, { lead, lines, star, onPick: pick, roster, themeKey })
              : h(FlatMap, { lead, lines, star, onPick: pick, roster })),
          form === 'session' ? null : h(StepsTable, { lead, lines, star, onPick: pick, roster })))
  )
}

export const LEAD_CSS = `
.bt-lead-page{position:relative;flex:1;min-height:0;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto minmax(0,1fr);column-gap:22px;padding:calc(16px + var(--dsh-frame-top-clearance,0px)) 46px 0 22px;color:var(--bt-ink);font-family:var(--bt-font);container-type:inline-size;container-name:bt-lead}
.bt-lead-page[data-leading-clearance]{padding-left:calc(22px + var(--dsh-frame-leading-clearance,0px))}
.bt-lead-head{grid-column:1/-1;display:flex;align-items:center;gap:10px;min-height:34px;min-width:0}
.bt-lead-name{display:flex;align-items:center;gap:8px;min-width:0}
.bt-lead-name>b{font-size:20px;line-height:24px;font-weight:600;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-lead-sum{color:var(--bt-ink-3);font-size:12px;line-height:16px;white-space:nowrap}
.bt-lead-legend{margin-left:auto;display:flex;gap:10px;color:var(--bt-ink-2);font-size:12px;line-height:16px;white-space:nowrap}
.bt-lead-legend i{display:inline-block;width:7px;height:7px;margin-right:4px;border-radius:50%;background:var(--bt-ink-2);corner-shape:round}
.bt-lead-legend i.now{background:var(--bt-accent)}
.bt-lead-legend i.wait{background:var(--bt-star)}
.bt-lead-legend i.bad{background:var(--bt-danger)}
.bt-lead-legend i.todo{background:none;box-shadow:inset 0 0 0 1.5px var(--bt-ink-3)}
.bt-lead-seg{flex:none;align-self:center}
.bt-lead-seg button{flex:none;padding:0 10px;font-size:12px}
.bt-lead-head .bt-soft{flex:none;display:inline-flex;align-items:center;gap:6px}
/* The page's own width decides, as on the dex page: at the desktop's minimum width the title,
   the count, the legend, the switch and the talk button no longer fit one row. The title and the
   count share the first row, the switch and the talk button the second, and the legend gives way
   because the step dots already carry their colour in the body. */
@container bt-lead (max-width:760px){
  .bt-lead-head{flex-wrap:wrap;row-gap:6px}
  .bt-lead-name{flex:0 1 auto;min-width:0}
  .bt-lead-sum{flex:none}
  .bt-lead-legend{display:none}
  .bt-lead-seg{margin-left:0}
  .bt-lead-talk{margin-left:auto}
}
.bt-lead-body{grid-column:1;grid-row:2;min-height:0;min-width:0;display:flex;flex-direction:column;padding-top:8px}
.bt-mapbody{position:relative;flex:1 1 auto;min-height:0}
.bt-starmap{position:absolute;inset:0;width:100%;height:100%}
.bt-starmap .dust{fill:var(--bt-ink);opacity:.13}
.bt-starmap .lane{fill:none;stroke:var(--bt-line-2);stroke-width:1}
.bt-starmap .lane-name{fill:var(--bt-ink-2);font-size:12px;font-weight:500;paint-order:stroke;stroke:var(--bt-main);stroke-width:3px;stroke-linejoin:round}
.bt-starmap .nlabel{fill:var(--bt-ink-2);font-size:12px;text-anchor:middle;paint-order:stroke;stroke:var(--bt-main);stroke-width:3px;stroke-linejoin:round}
.bt-starmap .origin{fill:var(--bt-card);stroke:var(--bt-line-2)}
.bt-starmap .bt-node{cursor:pointer}
.bt-starmap .bt-node .glyph{fill:var(--bt-ink-2)}
.bt-starmap .bt-node.next .glyph{fill:none;stroke:var(--bt-ink-3);stroke-width:1.2}
.bt-starmap .bt-node.working .glyph{fill:var(--bt-accent)}
.bt-starmap .bt-node.review .glyph,.bt-starmap .bt-node.evolve .glyph{fill:var(--bt-star)}
.bt-starmap .bt-node.blocked .glyph{fill:var(--bt-danger)}
.bt-starmap .halo{fill:var(--bt-accent);opacity:.2;filter:blur(3px)}
.bt-starmap .bt-node.review .halo,.bt-starmap .bt-node.evolve .halo{fill:var(--bt-star)}
.bt-starmap .bt-node.blocked .halo{fill:var(--bt-danger)}
.bt-starmap .hit{fill:none;pointer-events:all}
.bt-starmap .bt-node:focus,.bt-starmap .bt-node:focus-visible{outline:none}
/* No ring on hover or on selection: the star keeps its own shape, and its name carries the state. */
.bt-starmap .bt-node:hover .nlabel,.bt-starmap .bt-node:focus-visible .nlabel,.bt-starmap .bt-node.on .nlabel{fill:var(--bt-ink);font-weight:500}
.bt-depth{position:absolute;inset:0}
.bt-depth-canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
.bt-maphint{position:absolute;left:6px;bottom:2px;margin:0;padding:2px 6px;border-radius:6px;background:var(--bt-main);color:var(--bt-ink-2);font-size:12px;line-height:16px;pointer-events:none;transition:opacity .4s cubic-bezier(.2,0,0,1)}
.bt-maphint.seen{opacity:0}
.bt-mapreset{position:absolute;right:6px;bottom:4px}
.bt-steps{flex:none;max-height:236px;margin-top:8px;overflow:auto;border-top:1px solid var(--bt-line);scrollbar-width:thin}
.bt-steps table{width:100%;min-width:680px;border-collapse:collapse;table-layout:fixed;font-size:13px;line-height:18px}
.bt-steps th,.bt-steps td{box-sizing:border-box;height:30px;padding:0 8px;text-align:left;font-weight:400;vertical-align:middle}
.bt-steps thead th{position:sticky;top:0;z-index:1;height:28px;background:var(--bt-main);color:var(--bt-ink-3);font-size:12px;font-weight:500;line-height:16px}
.bt-steps thead th:first-child{width:128px}
.bt-steps thead th:nth-child(3){width:148px}
.bt-steps thead th:nth-child(4){width:190px}
.bt-steps thead th:last-child{width:84px;text-align:right;white-space:nowrap}
.bt-steps tbody th[scope=rowgroup]{vertical-align:top;padding-top:6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-steps tbody th[scope=row]{padding:0}
.bt-steps tbody th[scope=row] button{display:block;width:100%;height:30px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;font-size:13px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.bt-steps tbody th[scope=row] button:hover{background:var(--bt-hover)}
.bt-steps td{color:var(--bt-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-steps-who{display:inline-flex;align-items:center;gap:4px;margin-right:8px}
.bt-steps td .bt-dot{margin-right:6px}
.bt-steps td.num{text-align:right;color:var(--bt-ink);font-variant-numeric:tabular-nums}
.bt-steps tbody tr{cursor:pointer}
.bt-steps tbody tr:hover{background:var(--bt-hover)}
.bt-steps tbody tr.on{background:var(--bt-active)}
.bt-dot{display:inline-block;flex:none;width:5px;height:5px;border-radius:50%;background:var(--bt-line-2);corner-shape:round}
.bt-dot.done{background:var(--bt-ink-2)}
.bt-dot.now{background:var(--bt-accent)}
.bt-dot.wait{background:var(--bt-star)}
.bt-dot.bad{background:var(--bt-danger)}
.bt-dot.todo{background:none;box-shadow:inset 0 0 0 1.5px var(--bt-ink-3)}
.bt-step-side{grid-column:2;grid-row:2;width:340px;min-height:0;padding:10px 0 18px 18px;overflow-y:auto;box-shadow:inset 1px 0 0 var(--bt-line);scrollbar-width:thin;animation:bt-step-in .4s cubic-bezier(.2,0,0,1)}
@keyframes bt-step-in{from{transform:translateX(16px);opacity:0}}
.bt-step-side header{display:flex;align-items:center;justify-content:space-between;height:36px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-step-who{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:center;margin-top:4px}
.bt-step-who b{display:block;font-size:17px;line-height:24px;font-weight:500}
.bt-step-who p{margin:0;color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-step-reworks{margin:10px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:17px;font-variant-numeric:tabular-nums}
.bt-step-report{margin:6px 0 0;color:var(--bt-ink);font-size:12.5px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere}
.bt-step-side section{margin-top:18px;padding-top:12px;border-top:1px solid var(--bt-line)}
.bt-step-side h4{display:flex;align-items:baseline;gap:6px;margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-step-side h4 span{font-weight:400}
.bt-step-side h4 .more{margin-left:auto;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;cursor:pointer}
.bt-step-side h4 .more:hover{text-decoration:underline}
.bt-step-side section p{margin:0;font-size:13px;line-height:19px}
.bt-step-side .none{color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-step-side ol{margin:0;padding:0;list-style:none}
.bt-step-side li{display:grid;grid-template-columns:78px minmax(0,1fr) auto;gap:6px;align-items:start;padding:2px 0;font-size:12px;line-height:17px}
.bt-step-side li time{color:var(--bt-ink-2);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-step-side li svg{margin-top:3px;color:var(--bt-green)}
.bt-step-side li[data-role=failed] svg{color:var(--bt-danger)}
.bt-step-said{color:var(--bt-ink-2);font-style:normal;font-size:11px;line-height:16px;white-space:nowrap}
.bt-step-passed{display:flex;gap:6px;margin-top:8px!important;color:var(--bt-ink-2);font-size:12px!important;line-height:17px!important}
.bt-step-passed svg{flex:none;margin-top:3px;color:var(--bt-green)}
.bt-lead-session{position:relative;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column}
.bt-lead-session-error{flex:none;display:flex;align-items:center;gap:10px;margin:6px 0;padding:8px 12px;border:1px solid var(--bt-line-2);border-radius:10px;background:var(--bt-hover);color:var(--bt-ink);font-size:13px;line-height:18px}
.bt-lead-session-error span{flex:1;min-width:0}
.bt-lead-error{flex:none;display:flex;align-items:center;gap:10px;margin:6px 0;padding:8px 12px;border:1px solid var(--bt-line-2);border-radius:10px;background:var(--bt-hover);color:var(--bt-ink);font-size:13px;line-height:18px}
.bt-lead-error span{flex:1;min-width:0}
.bt-lead-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:var(--bt-ink-2);font-size:13px;line-height:19px;text-align:center}
.bt-lead-empty p{margin:0}
.bt-lead-empty .bt-soft{display:inline-flex;align-items:center;gap:6px}
.bt-sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
@media (prefers-reduced-motion:reduce){.bt-step-side,.bt-maphint{transition:none;animation:none}}
`
