// The X-Ray panel's readouts: one tile per figure the run reports, with the figure that
// has a ceiling drawn as a ring and the ones that do not as numerals. The ring comes from
// the same geometry as the usage page's, so the two read as one system.
import { createElement as h } from 'react'

const RING_R = 20
const RING = 2 * Math.PI * RING_R
const compact = value => (value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(Math.round(value)))

// A figure with a ceiling, as a ring and a number in its face.
export function Gauge({ value, label, detail, tone = 'accent', caption }) {
  const share = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
  const arc = share * RING
  return h('div', { className: 'bt-xr-gauge' },
    h('span', { className: 'bt-xr-ring' },
      h('svg', { viewBox: '0 0 48 48', 'aria-hidden': true },
        h('circle', { className: 'bt-xr-ring-track', cx: 24, cy: 24, r: RING_R }),
        arc > 0 ? h('circle', { className: 'bt-xr-ring-arc', 'data-tone': tone, cx: 24, cy: 24, r: RING_R, style: { strokeDasharray: `${arc} ${RING}` } }) : null),
      h('span', { className: 'bt-xr-ring-face' }, detail ?? `${Math.round(share * 100)}%`)),
    h('span', { className: 'bt-xr-gauge-caption' }, label, caption ? h('em', null, caption) : null))
}

// A figure with no ceiling: the number is the whole readout.
export function Numeral({ value, unit }) {
  return h('div', { className: 'bt-xr-numeral' },
    h('b', { className: 'bt-xr-num tabular' }, value),
    h('span', null, unit))
}

// One row of the evidence list: a check for something that came out clean, a dot for a
// count that is merely zero (nothing to report is not the same as verified clean).
export function EvidenceRow({ mark, label, value }) {
  return h('div', { className: 'bt-xr-row' },
    h('span', { className: 'bt-xr-mark', 'data-mark': mark, 'aria-hidden': true },
      mark === 'check' ? h('svg', { viewBox: '0 0 20 20', width: 12, height: 12 }, h('path', { d: 'M4.5 10.5l3.5 3.5 7.5-8', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' })) : null),
    h('span', { className: 'bt-xr-row-label' }, label),
    h('b', { className: 'bt-xr-row-value tabular' }, value))
}

// A single stacked bar showing what the next prompt is made of. The parts are heuristic
// estimates from DSH's meter, so they are labelled as a split, never as a total.
export function CompositionBar({ parts, total }) {
  const sum = parts.reduce((acc, part) => acc + part.value, 0)
  if (!(sum > 0)) return null
  return h('div', { className: 'bt-xr-comp' },
    h('div', { className: 'bt-xr-comp-bar', role: 'img', 'aria-label': parts.map(part => `${part.label} ${compact(part.value)}`).join(', ') },
      parts.filter(part => part.value > 0).map(part => h('i', { key: part.key, 'data-key': part.key, style: { flexGrow: part.value } }))),
    h('div', { className: 'bt-xr-comp-legend' },
      parts.filter(part => part.value > 0).map(part => h('span', { key: part.key, className: 'bt-xr-comp-item' },
        h('i', { 'data-key': part.key, 'aria-hidden': true }),
        h('span', null, part.label),
        h('b', { className: 'tabular' }, `${Math.round((part.value / sum) * 100)}%`))),
      h('span', { className: 'bt-xr-comp-item bt-xr-comp-total' }, h('b', { className: 'tabular' }, total))))
}

export const XRAY_READOUT_CSS = `
.bt-xr-gauges{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.bt-xr-gauge{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 6px 8px;border-radius:12px;background:var(--bt-card);box-shadow:var(--bt-card-shadow)}
.bt-xr-ring{position:relative;display:block;width:56px;height:56px}
.bt-xr-ring svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.bt-xr-ring-track{fill:none;stroke:var(--bt-line-2);stroke-width:4}
.bt-xr-ring-arc{fill:none;stroke:var(--bt-accent);stroke-width:4;stroke-linecap:round}
.bt-xr-ring-arc[data-tone=green]{stroke:var(--bt-green)}
.bt-xr-ring-arc[data-tone=warn]{stroke:var(--bt-warn)}
.bt-xr-ring-arc[data-tone=danger]{stroke:var(--bt-danger)}
.bt-xr-ring-face{position:absolute;inset:0;display:grid;place-items:center;font-size:14px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.bt-xr-gauge-caption{font-size:11px;line-height:1.35;color:var(--bt-ink-3);text-align:center}
.bt-xr-gauge-caption em{display:block;font-style:normal;color:var(--bt-ink-2)}
.bt-xr-numerals{display:flex;gap:8px}
.bt-xr-numeral{flex:1;min-width:0;padding:9px 10px;border-radius:12px;background:var(--bt-card);box-shadow:var(--bt-card-shadow)}
.bt-xr-num{display:block;font-size:19px;line-height:1.15;font-weight:600;letter-spacing:-.02em}
.bt-xr-numeral span{display:block;font-size:11px;color:var(--bt-ink-3);margin-top:1px}
.bt-xr-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.7;color:var(--bt-ink-2)}
.bt-xr-mark{flex:none;display:inline-grid;place-items:center;width:14px;height:14px;border-radius:50%;corner-shape:round;color:var(--bt-green)}
.bt-xr-mark[data-mark=dot]::before{content:'';width:4px;height:4px;border-radius:50%;corner-shape:round;background:var(--bt-ink-3)}
.bt-xr-mark[data-mark=check]{background:color-mix(in srgb,var(--bt-green) 16%,transparent)}
.bt-xr-row-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-xr-row-value{color:var(--bt-ink);font-weight:500}
.bt-xr-comp{display:flex;flex-direction:column;gap:7px}
.bt-xr-comp-bar{display:flex;height:4px;border-radius:999px;overflow:hidden;background:var(--bt-line-2)}
.bt-xr-comp-bar i{display:block;min-width:2px}
.bt-xr-comp-bar i[data-key=messages],.bt-xr-comp-item i[data-key=messages]{background:var(--bt-accent)}
.bt-xr-comp-bar i[data-key=tools],.bt-xr-comp-item i[data-key=tools]{background:var(--bt-green)}
.bt-xr-comp-bar i[data-key=system],.bt-xr-comp-item i[data-key=system]{background:var(--bt-ink-3)}
.bt-xr-comp-legend{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:11px;color:var(--bt-ink-3)}
.bt-xr-comp-item{display:inline-flex;align-items:center;gap:5px}
.bt-xr-comp-item i{width:6px;height:6px;border-radius:50%;corner-shape:round;flex:none}
.bt-xr-comp-item b{color:var(--bt-ink-2);font-weight:500}
.bt-xr-comp-total{margin-left:auto;color:var(--bt-ink-3)}
`
