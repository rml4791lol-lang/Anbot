// Small marks that stand for something else: the engine badge beside an agent's name,
// and the GitHub mark About and the team board reuse.
import { createElement as h } from 'react'
import { inkFill, isHex, luminance } from '../../../client/inks.js'
import { badgeOf, logoOf } from '../../../shared/agent-routes.js'

const badgeColor = (hex) => {
  const full = `#${String(hex ?? '').replace(/^#/, '')}`
  return isHex(full) && luminance(full) < 0.05 ? 'var(--bt-ink, currentColor)' : full
}

export function AgentBadge({ engine, size = 15 }) {
  const logo = logoOf(engine)
  const style = { flexShrink: 0, marginLeft: 4, verticalAlign: -2 }
  if (logo?.kind === 'image') {
    return h('img', { src: logo.src, width: size, height: size, alt: '', title: logo.title, className: 'bt-agent-badge', style: { ...style, borderRadius: 4 } })
  }
  if (logo?.kind === 'path') {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', className: 'bt-agent-badge', role: 'img', 'aria-label': logo.title, style: { ...style, color: badgeColor(logo.hex) } },
      h('title', null, logo.title), h('path', { d: logo.d, fill: 'currentColor' }))
  }
  const badge = badgeOf(engine)
  if (badge === undefined) return null
  const [glyph, ink] = badge
  return h('svg', {
    width: size, height: size, viewBox: '0 0 20 20', className: 'bt-agent-badge', 'aria-hidden': true,
    style: { ...style, color: inkFill(ink) },
  },
    h('rect', { x: 1, y: 1, width: 18, height: 18, rx: 5, fill: 'currentColor', fillOpacity: 0.16, stroke: 'currentColor', strokeWidth: 1.4 }),
    h('text', { x: 10, y: 13.6, textAnchor: 'middle', fontSize: 7.5, fontWeight: 700, fill: 'currentColor' }, glyph))
}

const GITHUB_D = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z'

// The GitHub mark predates the connector catalog; About and the team board use it.
export const GitHubMark = () => h('svg', { width: 20, height: 20, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true },
  h('path', { d: GITHUB_D }))
