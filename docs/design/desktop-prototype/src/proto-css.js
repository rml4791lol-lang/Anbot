// The styles the pyramid column adds to the plugin's own sheets. Tokens only.
export const PROTO_CSS = `
/* Tier labels: the small step of the ui-standard, in the secondary ink. */
.bt-tier-label{display:flex;align-items:center;gap:8px;height:26px;margin-top:4px;padding:0 10px 0 8px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500;letter-spacing:.01em}
.bt-tier-label .bt-tier-count{margin-left:auto}
.bt-tier-count{color:var(--bt-ink-3);font-size:11px;line-height:14px;font-variant-numeric:tabular-nums}
/* A lead, its fold, and the professional Bots on a guide line under it. */
.bt-lead{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center}
.bt-lead-chev{display:inline-flex;align-items:center;gap:2px;height:28px;margin-right:2px;padding:0 4px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-lead-chev:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-lead-chev svg{width:12px;height:12px;transform:rotate(90deg);transition:transform .4s cubic-bezier(.2,0,0,1)}
.bt-lead-chev[aria-expanded=true] svg{transform:rotate(-90deg)}
.bt-kids{grid-column:1/-1;display:grid;grid-template-rows:1fr;transition:grid-template-rows .4s cubic-bezier(.2,0,0,1)}
.bt-lead[data-open=false] .bt-kids{grid-template-rows:0fr}
.bt-kids-in{position:relative;min-height:0;overflow:hidden;display:flex;flex-direction:column;gap:2px;margin-left:22px;padding-left:10px}
.bt-kids-in::before{content:"";position:absolute;left:0;top:0;bottom:12px;width:1px;background:var(--bt-line)}
.bt-row-compact{min-height:40px;padding:4px 8px}
.bt-row-compact .bt-row-name{font-size:13px;line-height:18px}
.bt-row-compact .bt-row-preview{font-size:12px;line-height:16px}
/* The grade letter at the row's end: A is the solid stamp, F the dashed ring of no samples. */
.bt-grade{display:grid;place-items:center;flex:none;width:18px;height:18px;margin-right:2px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--bt-ink);color:var(--bt-ink);font-size:11px;line-height:1;font-weight:600;font-variant-numeric:tabular-nums}
.bt-grade[data-g=E],.bt-grade[data-g=D],.bt-grade[data-g=C]{box-shadow:inset 0 0 0 1.5px var(--bt-ink-3);color:var(--bt-ink-2)}
.bt-grade[data-g=F]{box-shadow:inset 0 0 0 1.5px var(--bt-line-2);color:var(--bt-ink-3)}
/* The foot: the account seat on the left, the phone and settings on the right. */
.bt-account-seat{display:inline-flex;align-items:center;gap:8px;min-width:0;height:36px;padding:0 10px 0 4px;border:0;border-radius:999px;background:transparent;color:var(--bt-ink);font:inherit;cursor:pointer;transition:background-color .12s ease}
.bt-account-seat:hover{background:var(--bt-hover)}
.bt-account-face{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;background:var(--bt-bubble);color:var(--bt-ink-2)}
.bt-account-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:500}
.bt-foot-spacer{flex:1}
.bt-leftcol-foot-rail{flex-direction:column;gap:8px}
@media (prefers-reduced-motion:reduce){.bt-kids,.bt-lead-chev svg{transition:none}}
`
