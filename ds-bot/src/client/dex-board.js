import { createElement as h, useEffect, useRef, useState } from 'react'
import { BotAvatar } from './mark.js'
import { ANBOT_MARKS } from './marks/anbot-assets.js'
import { t } from './i18n.js'

// One structured roster. The picture is only a reading of this list.
const ROSTER = [
  { id: 'anbot', no: 1, name: 'Anbot', title: '旗舰', shape: 'anbot', color: 'deepseek', grade: 'A', dims: [96, 98], evidence: 412, status: 'working', tier: 'flag', industry: '系统', tags: ['旗舰', '内置'] },
  { id: 'chef', no: 2, name: '厨师', title: '内容行业主 Bot', shape: 'chef', color: 'orange', grade: 'A', dims: [94, 95], evidence: 268, status: 'idle', tier: 'main', industry: '内容', tags: ['内容', '内置'], remark: '短视频都归它' },
  { id: 'astro', no: 3, name: '宇航员', title: '工程行业主 Bot', shape: 'astro', color: 'blue', grade: 'A', dims: [93, 94], evidence: 301, status: 'working', tier: 'main', industry: '工程', tags: ['工程', '内置'] },
  { id: 'detective', no: 4, name: '侦探', title: '调研行业主 Bot', shape: 'detective', color: 'cyan', grade: 'B', dims: [84, 80], evidence: 64, status: 'idle', tier: 'main', industry: '调研', tags: ['调研', '内置'] },
  { id: 'engineer', no: 5, name: '工程师', title: '专业 Bot', shape: 'overalls', color: 'green', grade: 'B', dims: [86, 82], evidence: 47, status: 'working', tier: 'pro', industry: '工程', tags: ['工程', '内置'], evolve: true },
  { id: 'dalaran', no: 6, name: '达拉然工程师', title: '专业 Bot · 第 2 形态', shape: 'wizard', color: 'violet', grade: 'A', dims: [95, 90], evidence: 88, status: 'idle', tier: 'pro', industry: '工程', tags: ['工程', '变种'], shiny: true, line: 'engineer' },
  { id: 'assessor', no: 7, name: '测评员', title: '系统 Bot', shape: 'glasses', color: 'blue', grade: 'A', dims: [96, 97], evidence: 154, status: 'idle', tier: 'pro', industry: '系统', tags: ['系统', '内置'] },
  { id: 'keeper', no: 8, name: '维护员', title: '系统 Bot', shape: 'nightcap', color: 'violet', grade: 'A', dims: [95, 96], evidence: 177, status: 'idle', tier: 'pro', industry: '系统', tags: ['系统', '内置'] },
  { id: 'gardener', no: 9, name: '园丁', title: '系统 Bot', shape: 'gardener', color: 'green', grade: 'B', dims: [82, 81], evidence: 39, status: 'idle', tier: 'pro', industry: '系统', tags: ['系统', '内置'] },
  { id: 'scout', no: 10, name: '调研员', title: '专业 Bot', shape: 'raincoat', color: 'cyan', grade: 'C', dims: [74, 70], evidence: 22, status: 'idle', tier: 'pro', industry: '调研', tags: ['调研'] },
  { id: 'painter', no: 11, name: '画师', title: '专业 Bot', shape: 'painter', color: 'magenta', grade: 'B', dims: [85, 80], evidence: 41, status: 'idle', tier: 'pro', industry: '内容', tags: ['内容'] },
  { id: 'editor', no: 12, name: '剪辑师', title: '专业 Bot', shape: 'scarf', color: 'red', grade: 'D', dims: [66, 65], evidence: 14, status: 'idle', tier: 'pro', industry: '内容', tags: ['内容'] },
  { id: 'barista', no: 13, name: '咖啡师', title: '专业 Bot', shape: 'barista', color: 'brown', grade: 'F', dims: [0, 0], evidence: 0, status: 'idle', tier: 'pro', industry: '内容', tags: ['内容'] },
  { id: 'narrator', no: 14, name: '旁白', title: '专业 Bot', shape: 'headphone', color: 'gray', grade: 'F', dims: [0, 0], evidence: 0, status: 'idle', tier: 'pro', industry: '内容', tags: ['内容'] },
  { id: 'claude', no: 15, name: 'Claude Code', title: '原生接入', shape: 'anbot', color: 'orange', grade: 'B', dims: [88, 62], evidence: 73, status: 'idle', tier: 'native', industry: '工程', tags: ['原生'] },
  { id: 'codex', no: 16, name: 'Codex', title: '原生接入', shape: 'astro', color: 'green', grade: 'C', dims: [76, 58], evidence: 31, status: 'idle', tier: 'native', industry: '工程', tags: ['原生'] },
]
const GRADES = ['F', 'E', 'D', 'C', 'B', 'A']
const VIEWS = [['cards', 'Collection'], ['roster', 'Roster'], ['lineage', 'Lineage'], ['map', 'Star map']]

/** Agent-maintained star-map configs: layers, nodes, links, trace, life. */
export const STAR_MAP_DOCS = [
  {
    id: 'team',
    hint: '团队',
    layers: ['任务', '旗舰', '行业', '专业', '交付'],
    nodes: [
      { id: 'task', layer: '任务', name: '修复设置页错位', summary: '这一次接到的事' },
      { id: 'anbot', layer: '旗舰', name: 'Anbot', bot: true, summary: '旗舰，负责拆开' },
      { id: 'astro', layer: '行业', name: '宇航员', bot: true, summary: '工程行业' },
      { id: 'chef', layer: '行业', name: '厨师', bot: true, summary: '内容行业' },
      { id: 'detective', layer: '行业', name: '侦探', bot: true, summary: '调研行业' },
      { id: 'engineer', layer: '专业', name: '工程师', bot: true, summary: '工程上动手的人' },
      { id: 'painter', layer: '专业', name: '画师', bot: true, summary: '内容上动手的人' },
      { id: 'scout', layer: '专业', name: '调研员', bot: true, summary: '调研上动手的人' },
      { id: 'ship', layer: '交付', name: '交付', summary: '结果交出去' },
    ],
    links: [
      ['anbot', 'astro'], ['anbot', 'chef'], ['anbot', 'detective'],
      ['astro', 'engineer'], ['chef', 'painter'], ['detective', 'scout'],
    ],
    trace: ['task', 'anbot', 'astro', 'engineer', 'ship'],
    life: [
      ['接到', '任务进到旗舰'],
      ['拆开', '旗舰分到一个行业'],
      ['在做', '专业 Bot 执行'],
      ['验收', '上层核对证据'],
      ['交付', '结果交出去'],
      ['入证', '证据记到这个 Bot'],
      ['品级', '按证据重算'],
      ['进化', '到了才邀请，选定不能回头'],
    ],
  },
  {
    id: 'project',
    hint: '项目',
    layers: ['目标', '知识', '工作', '沉淀'],
    nodes: [
      { id: 'goal', layer: '目标', name: '养成上线', summary: '这个项目这一次要做成的事' },
      { id: 'terms', layer: '知识', name: '术语', summary: '词的统一说法' },
      { id: 'docs', layer: '知识', name: '文档', summary: '写下来的说明' },
      { id: 'memory', layer: '知识', name: '记忆', summary: '做过之后留下的判断' },
      { id: 'route', layer: '工作', name: '路线', summary: '打算按什么顺序做' },
      { id: 'job', layer: '工作', name: '任务', summary: '正在做的一件' },
      { id: 'check', layer: '工作', name: '评测', summary: '做完拿什么验收' },
      { id: 'tree', layer: '工作', name: '工作树', summary: '这件任务落在哪份副本上' },
      { id: 'dex', layer: '沉淀', name: '图鉴', summary: '人和线留在这里' },
      { id: 'rank', layer: '沉淀', name: '品级', summary: '证据到齐再重算' },
    ],
    links: [
      ['goal', 'terms'], ['goal', 'docs'], ['goal', 'memory'],
      ['docs', 'route'], ['docs', 'job'], ['memory', 'check'],
      ['route', 'dex'], ['job', 'check'], ['check', 'rank'], ['tree', 'rank'],
    ],
    trace: ['goal', 'docs', 'job', 'check', 'rank'],
    life: [
      ['提出', '目标写进项目'],
      ['调研', '先看知识层够不够'],
      ['派活', '路线拆成任务'],
      ['在做', '任务在工作树里做'],
      ['验收', '评测对结果'],
      ['沉淀', '写回文档和记忆'],
      ['入册', '图鉴和品级更新'],
    ],
  },
]

export function layoutStarMap(doc) {
  const gap = 6
  const layers = doc.layers.map((name, index) => {
    const y = 12 - index * gap
    const count = doc.nodes.filter(node => node.layer === name).length
    const ring = 5.6 + index * 0.9
    return count <= 1
      ? { name, y, disc: 2.6 }
      : { name, y, rIn: ring - 1.1, rOut: ring + 1.1, ring }
  })
  const nodes = layers.flatMap(layer => {
    const group = doc.nodes.filter(node => node.layer === layer.name)
    return group.map((node, index) => ({
      id: node.id,
      name: node.name,
      bot: node.bot === true,
      sub: node.summary,
      y: layer.y,
      angle: group.length === 1 ? 0 : index / group.length * 360 + 16,
      ring: group.length === 1 ? 0 : layer.ring,
    }))
  })
  return {
    hint: doc.hint,
    layers,
    nodes,
    structure: doc.links,
    trace: doc.trace,
    life: doc.life.map(([name]) => name),
    lifeText: doc.life.map(([, text]) => text),
  }
}

const botOf = entry => ({ id: entry.id, name: entry.name, color: entry.color, avatar: { shape: entry.shape } })
const pad = no => String(no).padStart(3, '0')
const xpOf = bot => bot.evidence && bot.dims?.length ? Math.max(0, Math.min(1, bot.dims.reduce((sum, value) => sum + value, 0) / bot.dims.length / 100)) : 0
const rosterBot = id => ROSTER.find(bot => bot.id === id)

function reduced() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function GradeMark({ bot, large = false }) {
  const p = xpOf(bot)
  const lap = 125.66
  return h('span', { className: large ? 'bt-dex-xp lg' : 'bt-dex-xp', 'aria-label': t('Grade {grade}, {percent}% experience', { grade: bot.grade, percent: Math.round(p * 100) }) },
    h('svg', { viewBox: '0 0 44 44', 'aria-hidden': true },
      h('circle', { cx: 22, cy: 22, r: 20 }),
      h('circle', { className: 'xp', cx: 22, cy: 22, r: 20, strokeDasharray: `${(p * lap).toFixed(2)} ${lap}` })),
    h('b', { 'data-g': bot.grade }, bot.grade))
}

function Face({ bot, size, state }) {
  return h(BotAvatar, { bot: botOf(bot), size, state: state === 'working' ? 'working' : 'idle', badge: false, live: false })
}

function Cards({ rows, selected, onOpen }) {
  return h('div', { className: 'bt-dex-grid' }, rows.map(bot => h('button', {
    key: bot.id, type: 'button', className: 'bt-dex-card', 'aria-pressed': selected === bot.id, onClick: () => onOpen(bot.id),
  },
  h('div', { className: 'bt-dex-meta' }, h('span', null, `№${pad(bot.no)}`), bot.shiny ? h('span', { className: 'bt-dex-flag' }, t('Shiny')) : bot.evolve ? h('span', { className: 'bt-dex-flag' }, t('Can evolve')) : null),
  h('div', { className: 'bt-dex-mid' }, h(Face, { bot, size: 64, state: bot.status }), h(GradeMark, { bot })),
  h('b', null, bot.name),
  h('small', null, bot.title))))
}

function Roster({ rows, selected, onOpen }) {
  const groups = [['flag', 'Flagship'], ['main', 'Industry lead'], ['pro', 'Pro Bot'], ['native', 'Native']]
  return h('table', { className: 'bt-dex-table' },
    h('thead', null, h('tr', null, ['No', 'Bot', 'Grade', 'Evidence', 'Status'].map(name => h('th', { key: name }, t(name))))),
    h('tbody', null, groups.flatMap(([tier, label]) => {
      const members = rows.filter(bot => bot.tier === tier)
      if (!members.length) return []
      return [h('tr', { key: tier, className: 'group' }, h('th', { colSpan: 5 }, t(label))), ...members.map(bot => h('tr', {
        key: bot.id, 'aria-selected': selected === bot.id, onClick: () => onOpen(bot.id),
      },
      h('td', null, `№${pad(bot.no)}`),
      h('td', null, h('span', { className: 'bt-dex-who' }, h(Face, { bot, size: 28, state: bot.status }), h('span', null, h('b', null, bot.name), h('small', null, bot.title)))),
      h('td', null, h(GradeMark, { bot })),
      h('td', null, bot.evidence || t('No samples')),
      h('td', null, bot.status === 'working' ? t('Working') : t('Idle'))))]
    })))
}

function Lineage({ rows, selected, onOpen }) {
  const columns = [['旗舰', rows.filter(bot => bot.tier === 'flag')], ['工程', rows.filter(bot => bot.industry === '工程' && bot.tier !== 'flag')], ['内容', rows.filter(bot => bot.industry === '内容')], ['调研', rows.filter(bot => bot.industry === '调研' && bot.tier === 'pro')], ['系统', rows.filter(bot => bot.industry === '系统' && bot.tier === 'pro')], ['原生', rows.filter(bot => bot.tier === 'native')]]
  return h('div', { className: 'bt-dex-cols' }, columns.map(([name, members]) => h('section', { key: name },
    h('h3', null, name),
    members.map(bot => h('button', { key: bot.id, type: 'button', 'aria-pressed': selected === bot.id, onClick: () => onOpen(bot.id) },
      h(Face, { bot, size: 28, state: bot.status }),
      h(GradeMark, { bot }),
      h('span', null, h('b', null, bot.name), h('small', null, `${bot.grade} · ${bot.evidence ? t('Evidence {count}', { count: bot.evidence }) : t('No samples')}`)))))))
}

function StarMap() {
  const rootRef = useRef(null)
  const canvasRef = useRef(null)
  const [graphId, setGraphId] = useState('team')
  const hudRef = useRef(null)
  const yawRef = useRef(-0.45)
  const dragRef = useRef(null)
  const genRef = useRef(0)

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    if (!root || !canvas) return undefined
    const gen = ++genRef.current
    const ctx = canvas.getContext('2d')
    const pitch = 0.36
    const avatars = {}
    const loadAvatar = shape => {
      const url = ANBOT_MARKS[shape]?.open
      if (!url) return null
      if (!avatars[url]) {
        const rec = avatars[url] = { img: new Image(), ok: false }
        rec.img.onload = () => { rec.ok = true }
        rec.img.src = url
      }
      return avatars[url].ok ? avatars[url].img : null
    }
    const spec = () => layoutStarMap(STAR_MAP_DOCS.find(doc => doc.id === graphId) ?? STAR_MAP_DOCS[0])
    const spotOf = node => {
      const a = node.angle * Math.PI / 180
      return { x: Math.cos(a) * node.ring, y: node.y, z: Math.sin(a) * node.ring }
    }
    const tone = () => {
      const style = getComputedStyle(document.body)
      const pick = name => style.getPropertyValue(name).trim()
      return { ink: pick('--bt-ink'), ink3: pick('--bt-ink-3'), line: pick('--bt-line-2'), card: pick('--bt-card'), accent: pick('--bt-accent'), on: pick('--bt-accent-ink') }
    }
    const project = point => {
      const W = canvas.clientWidth
      const H = canvas.clientHeight
      const x1 = point.x * Math.cos(yawRef.current) - point.z * Math.sin(yawRef.current)
      const z1 = point.x * Math.sin(yawRef.current) + point.z * Math.cos(yawRef.current)
      const y2 = point.y * Math.cos(pitch) - z1 * Math.sin(pitch)
      const z2 = point.y * Math.sin(pitch) + z1 * Math.cos(pitch)
      const dist = 40
      const f0 = Math.min(W, H) * 0.30 / 12
      const f = f0 * dist / (dist - z2)
      return { x: W / 2 + x1 * f, y: H * 0.40 - y2 * f, s: f, z: z2 }
    }
    const ringAt = (y, r) => Array.from({ length: 72 }, (_, i) => {
      const t0 = i / 72 * Math.PI * 2
      return project({ x: r * Math.cos(t0), y, z: r * Math.sin(t0) })
    })
    const strokeRing = (pts, color) => {
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.stroke()
    }
    const draw = () => {
      if (gen !== genRef.current) return
      const dpr = Math.min(devicePixelRatio || 1, 2)
      const W = root.clientWidth
      const H = root.clientHeight
      if (!W || !H) return
      canvas.width = W * dpr
      canvas.height = H * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, W, H)
      const layout = spec()
      const color = tone()
      const now = performance.now()
      const step = layout.life.length ? Math.floor((reduced() ? 0 : now / 3200) % layout.life.length) : 0
      const hudLine = layout.lifeText?.[step] ? `${layout.life[step]} · ${layout.lifeText[step]}` : layout.hint
      if (hudRef.current) hudRef.current.textContent = hudLine
      layout.layers.forEach(L => {
        if (L.disc) strokeRing(ringAt(L.y, L.disc), color.line)
        else { strokeRing(ringAt(L.y, L.rIn), color.line); strokeRing(ringAt(L.y, L.rOut), color.line) }
        const lab = project({ x: -((L.rOut || L.disc) + 2.4), y: L.y, z: 0 })
        ctx.fillStyle = color.ink3
        ctx.font = '11px ui-monospace, Menlo, monospace'
        ctx.textAlign = 'right'
        ctx.fillText(L.name, lab.x, lab.y)
        ctx.textAlign = 'left'
      })
      const edge = (a, b, live) => {
        const nodeA = layout.nodes.find(n => n.id === a)
        const nodeB = layout.nodes.find(n => n.id === b)
        if (!nodeA || !nodeB) return
        const A = project(spotOf(nodeA))
        const B = project(spotOf(nodeB))
        ctx.beginPath()
        ctx.moveTo(A.x, A.y)
        ctx.lineTo(B.x, B.y)
        ctx.strokeStyle = live ? color.accent : color.line
        ctx.lineWidth = live ? 1.5 : 1
        ctx.setLineDash(live && !reduced() ? [4, 6] : [])
        if (live && !reduced()) ctx.lineDashOffset = -(now / 50) % 10
        ctx.stroke()
        ctx.setLineDash([])
        ctx.lineDashOffset = 0
      }
      layout.structure.forEach(([a, b]) => edge(a, b, false))
      for (let i = 0; i < layout.trace.length - 1; i++) edge(layout.trace[i], layout.trace[i + 1], true)
      if (!reduced() && layout.trace.length > 1) {
        const seg = layout.trace.length - 1
        const along = (now / 3200) % seg
        const i = Math.floor(along)
        const f = along - i
        const nodeA = layout.nodes.find(n => n.id === layout.trace[i])
        const nodeB = layout.nodes.find(n => n.id === layout.trace[i + 1])
        if (nodeA && nodeB) {
          const A = project(spotOf(nodeA))
          const B = project(spotOf(nodeB))
          const x = A.x + (B.x - A.x) * f
          const y = A.y + (B.y - A.y) * f
          ctx.beginPath()
          ctx.arc(x, y, 4.5, 0, Math.PI * 2)
          ctx.fillStyle = color.accent
          ctx.fill()
          ctx.beginPath()
          ctx.arc(x, y, 2, 0, Math.PI * 2)
          ctx.fillStyle = color.on
          ctx.fill()
        }
      }
      const onTrace = new Set(layout.trace)
      const nodes = layout.nodes.map(node => ({ node, q: project(spotOf(node)) })).sort((a, b) => a.q.z - b.q.z)
      nodes.forEach(({ node, q }) => {
        const roster = rosterBot(node.id)
        const live = onTrace.has(node.id)
        if (!roster) {
          ctx.font = '13px -apple-system, "Segoe UI", sans-serif'
          const tw = ctx.measureText(node.name).width
          const w = tw + 22
          const boxH = 28
          const x = q.x - w / 2
          const y = q.y - boxH / 2
          ctx.fillStyle = live ? color.accent : color.card
          ctx.beginPath()
          ctx.roundRect(x, y, w, boxH, 8)
          ctx.fill()
          ctx.strokeStyle = live ? color.accent : color.line
          ctx.lineWidth = 1
          ctx.stroke()
          ctx.fillStyle = live ? color.on : color.ink
          ctx.textAlign = 'center'
          ctx.fillText(node.name, q.x, q.y + 4)
          ctx.textAlign = 'left'
          return
        }
        const r = Math.max(16, 18 * Math.min(1.2, q.s / 16))
        ctx.save()
        ctx.beginPath()
        ctx.arc(q.x, q.y, r, 0, Math.PI * 2)
        ctx.clip()
        ctx.fillStyle = color.card
        ctx.fillRect(q.x - r, q.y - r, r * 2, r * 2)
        const img = loadAvatar(roster.shape)
        if (img) ctx.drawImage(img, q.x - r, q.y - r, r * 2, r * 2)
        ctx.restore()
        ctx.beginPath()
        ctx.arc(q.x, q.y, r + 2.2, 0, Math.PI * 2)
        ctx.strokeStyle = live ? color.accent : color.line
        ctx.lineWidth = live ? 1.6 : 1
        ctx.stroke()
        ctx.font = '12px -apple-system, "Segoe UI", sans-serif'
        const tw = ctx.measureText(roster.name).width
        const box = { x: q.x - tw / 2 - 8, y: q.y + r + 6, w: tw + 16, h: 20 }
        ctx.fillStyle = color.card
        ctx.beginPath()
        ctx.roundRect(box.x, box.y, box.w, box.h, 6)
        ctx.fill()
        ctx.strokeStyle = color.line
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = color.ink
        ctx.textAlign = 'center'
        ctx.fillText(roster.name, q.x, box.y + 14)
        ctx.textAlign = 'left'
      })
      const life = layout.life || []
      if (life.length) {
        ctx.font = '12px -apple-system, "Segoe UI", sans-serif'
        const widths = life.map(name => ctx.measureText(name).width + 18)
        const gap = 8
        const total = widths.reduce((sum, w) => sum + w, 0) + gap * (life.length - 1)
        let x = Math.max(16, (W - total) / 2)
        const y = H - 52
        const at = step
        ctx.strokeStyle = color.line
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(x + total, y)
        ctx.stroke()
        life.forEach((name, index) => {
          const w = widths[index]
          const on = index === at
          ctx.fillStyle = on ? color.accent : color.card
          ctx.beginPath()
          ctx.roundRect(x, y - 12, w, 24, 8)
          ctx.fill()
          ctx.strokeStyle = on ? color.accent : color.line
          ctx.stroke()
          ctx.fillStyle = on ? color.on : color.ink
          ctx.textAlign = 'center'
          ctx.fillText(name, x + w / 2, y + 4)
          x += w + gap
        })
        ctx.textAlign = 'left'
      }
    }
    let frame = 0
    const loop = () => {
      if (gen !== genRef.current) return
      if (!reduced() && !dragRef.current) yawRef.current += 0.0007
      draw()
      frame = requestAnimationFrame(loop)
    }
    const onPointerDown = event => {
      if (event.target.closest('button')) return
      dragRef.current = { x: event.clientX, yaw: yawRef.current, moved: false }
      root.classList.add('bt-dex-map-drag')
      root.setPointerCapture(event.pointerId)
    }
    const onPointerMove = event => {
      if (!dragRef.current) return
      if (Math.abs(event.clientX - dragRef.current.x) > 3) dragRef.current.moved = true
      yawRef.current = dragRef.current.yaw + (event.clientX - dragRef.current.x) * 0.006
    }
    const onPointerUp = () => {
      dragRef.current = null
      root.classList.remove('bt-dex-map-drag')
    }
    root.addEventListener('pointerdown', onPointerDown)
    root.addEventListener('pointermove', onPointerMove)
    root.addEventListener('pointerup', onPointerUp)
    root.addEventListener('pointercancel', onPointerUp)
    const ro = new ResizeObserver(() => { if (gen === genRef.current) draw() })
    ro.observe(root)
    frame = requestAnimationFrame(loop)
    return () => {
      genRef.current += 1
      cancelAnimationFrame(frame)
      ro.disconnect()
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('pointermove', onPointerMove)
      root.removeEventListener('pointerup', onPointerUp)
      root.removeEventListener('pointercancel', onPointerUp)
    }
  }, [graphId])

  return h('div', { className: 'bt-dex-map-wrap' },
    h('div', { ref: rootRef, className: 'bt-dex-map' },
      h('canvas', { ref: canvasRef }),
      h('div', { className: 'bt-dex-map-switch', role: 'group', 'aria-label': t('Star map graph') },
        STAR_MAP_DOCS.map(doc => h('button', {
          key: doc.id, type: 'button', 'aria-pressed': graphId === doc.id,
          onClick: event => { event.stopPropagation(); setGraphId(doc.id) },
        }, t(doc.id === 'team' ? 'Team' : 'Project'))))),
    h('p', { ref: hudRef, className: 'bt-dex-map-hud' }))
}

function Detail({ bot, onClose }) {
  if (!bot) return null
  return h('aside', { className: 'bt-dex-detail' },
    h('button', { type: 'button', className: 'bt-dex-close', onClick: onClose, 'aria-label': t('Close') }, '×'),
    h(Face, { bot, size: 96, state: bot.status }),
    h('h2', null, bot.name),
    h('p', null, `${bot.title} · №${pad(bot.no)}`),
    h(GradeMark, { bot, large: true }),
    h('p', null, bot.evidence ? t('Evidence {count}', { count: bot.evidence }) : t('No samples')),
    h('p', null, bot.tags.join(' · ')))
}

export function DexBoard() {
  const [view, setView] = useState('cards')
  const [grade, setGrade] = useState('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const q = query.trim().toLowerCase()
  const rows = ROSTER.filter(bot => (grade === 'all' || bot.grade === grade) && (!q || `${bot.name} ${bot.title} ${bot.tags.join(' ')}`.toLowerCase().includes(q)))
  const open = id => setSelected(current => current === id ? null : id)
  const current = ROSTER.find(bot => bot.id === selected)
  return h('div', { className: 'bt-dex' },
    h('div', { className: 'bt-dex-bar' },
      h('div', { className: 'bt-dex-views', role: 'group', 'aria-label': t('Dex') }, VIEWS.map(([id, label]) => h('button', { key: id, type: 'button', 'aria-pressed': view === id, onClick: () => setView(id) }, t(label)))),
      h('div', { className: 'bt-dex-grades', role: 'group' }, ['all', ...GRADES].map(item => h('button', { key: item, type: 'button', 'aria-pressed': grade === item, onClick: () => setGrade(item) }, item === 'all' ? t('All grades') : item))),
      h('input', { className: 'bt-dex-search', value: query, placeholder: t('Find a name, title or tag'), 'aria-label': t('Find a name, title or tag'), onChange: event => setQuery(event.target.value) })),
    h('p', { className: 'bt-dex-note' }, t('Demo data. Grades and evidence are examples.')),
    h('div', { className: 'bt-dex-main' },
      h('div', { className: 'bt-dex-stage' },
        view === 'cards' ? h(Cards, { rows, selected, onOpen: open })
          : view === 'roster' ? h(Roster, { rows, selected, onOpen: open })
            : view === 'lineage' ? h(Lineage, { rows, selected, onOpen: open })
              : h(StarMap)),
      current && view !== 'map' ? h(Detail, { bot: current, onClose: () => setSelected(null) }) : null))
}

export const DEX_CSS = `
.bt-teamov-layer{padding:0}
.bt-teamov{width:100%;height:100%;max-height:none;border:0;border-radius:0;box-shadow:none}
.bt-teamov:has(.bt-dex){overflow:hidden}
.bt-teamov-team-wrap{flex:1;min-height:0;display:flex;flex-direction:column}
.bt-dex{flex:1;min-height:0;display:flex;flex-direction:column;padding:0 20px 16px}
.bt-dex-switch{display:flex;gap:2px;width:fit-content;margin:0 20px 8px;padding:2px;border:1px solid var(--bt-line);border-radius:10px;background:var(--bt-card);flex:none}
.bt-dex-switch button{height:28px;padding:0 12px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer}
.bt-dex-switch button[aria-pressed=true]{background:var(--bt-active);color:var(--bt-ink)}
.bt-dex-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px;flex:none}
.bt-dex-views,.bt-dex-grades{display:flex;gap:2px;padding:2px;border:1px solid var(--bt-line);border-radius:10px;background:var(--bt-card)}
.bt-dex-views button,.bt-dex-grades button{height:28px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer}
.bt-dex-views button[aria-pressed=true],.bt-dex-grades button[aria-pressed=true]{background:var(--bt-ink);color:var(--bt-main)}
.bt-dex-search{height:32px;margin-left:auto;min-width:180px;padding:0 10px;border:1px solid var(--bt-line);border-radius:8px;background:var(--bt-card);color:var(--bt-ink);font:inherit;font-size:13px}
.bt-dex-note{margin:0 0 8px;color:var(--bt-ink-3);font-size:12px;flex:none}
.bt-dex-main{flex:1;min-height:0;display:flex;gap:16px}
.bt-dex-stage{flex:1;min-width:0;min-height:0;overflow:auto;display:flex;flex-direction:column}
.bt-dex-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.bt-dex-card{width:100%;padding:12px;border:1px solid var(--bt-line);border-radius:12px;background:var(--bt-card);color:var(--bt-ink);text-align:left;cursor:pointer}
.bt-dex-card[aria-pressed=true]{border-color:var(--bt-ink)}
.bt-dex-meta,.bt-dex-card .bt-dex-mid{display:flex;align-items:center;justify-content:space-between;gap:8px}
.bt-dex-mid{align-items:flex-end;margin:10px 0}
.bt-dex-card>b{display:block;font-size:15px;line-height:20px;font-weight:600}
.bt-dex-card>small,.bt-dex-who small,.bt-dex-cols small{display:block;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-dex-flag{padding:0 6px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font-size:12px}
.bt-dex-table{width:100%;border-collapse:collapse;font-size:13px}
.bt-dex-table th{text-align:left;color:var(--bt-ink-3);font-size:11px;font-weight:500;padding:0 8px 8px}
.bt-dex-table td{padding:8px;border-top:1px solid var(--bt-line);cursor:pointer;vertical-align:middle}
.bt-dex-table tr[aria-selected=true] td{background:var(--bt-hover)}
.bt-dex-table tr.group th{padding-top:14px;color:var(--bt-ink)}
.bt-dex-who{display:flex;align-items:center;gap:8px}
.bt-dex-who b{font-weight:500}
.bt-dex-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px}
.bt-dex-cols section{padding:10px;border:1px solid var(--bt-line);border-radius:12px;background:var(--bt-card)}
.bt-dex-cols h3{margin:0 0 8px;font-size:12px}
.bt-dex-cols button{display:flex;gap:8px;align-items:center;width:100%;padding:6px 0;border:0;border-top:1px solid var(--bt-line);background:none;color:var(--bt-ink);text-align:left;cursor:pointer}
.bt-dex-cols button[aria-pressed=true]{background:var(--bt-hover)}
.bt-dex-map-wrap{flex:1;min-height:0;display:flex;flex-direction:column;gap:6px}
.bt-dex-map{position:relative;flex:1;min-height:360px;border-radius:12px;background:radial-gradient(520px 200px at 50% 18%, color-mix(in srgb, var(--bt-accent) 8%, transparent), transparent 70%), var(--bt-main);touch-action:none;cursor:grab}
.bt-dex-map.bt-dex-map-drag{cursor:grabbing}
.bt-dex-map canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.bt-dex-map-switch{position:absolute;top:10px;right:10px;z-index:2;display:flex;gap:2px;padding:2px;border:1px solid var(--bt-line);border-radius:10px;background:var(--bt-card)}
.bt-dex-map-switch button{height:26px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer}
.bt-dex-map-switch button[aria-pressed=true]{background:var(--bt-ink);color:var(--bt-main)}
.bt-dex-map-hud{margin:0;color:var(--bt-ink-2);font-size:12px;text-align:center;flex:none}
.bt-dex-detail{width:320px;flex:none;overflow:auto;padding:8px 4px 8px 16px;border-left:1px solid var(--bt-line)}
.bt-dex-detail h2{margin:8px 0 0;font-size:22px;line-height:28px}
.bt-dex-detail p{color:var(--bt-ink-2);font-size:13px}
.bt-dex-close{width:28px;height:28px;border:1px solid var(--bt-line);border-radius:8px;background:none;color:var(--bt-ink-2);cursor:pointer}
.bt-dex-xp{position:relative;width:52px;height:52px;display:grid;place-items:center;flex:none}
.bt-dex-xp.lg{width:72px;height:72px}
.bt-dex-xp svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.bt-dex-xp circle{fill:none;stroke:var(--bt-line);stroke-width:2.5}
.bt-dex-xp circle.xp{stroke:var(--bt-accent);stroke-linecap:round}
.bt-dex-xp b{position:relative;width:36px;height:36px;display:grid;place-items:center;border-radius:10px;background:var(--bt-tag-bg);font-size:20px;line-height:24px;font-weight:600}
.bt-dex-xp.lg b{width:48px;height:48px;font-size:22px}
.bt-dex-xp b[data-g="A"]{background:var(--bt-ink);color:var(--bt-main)}
.bt-dex-xp b[data-g="F"]{background:none;border:1px dashed var(--bt-line-2);color:var(--bt-ink-2)}
`