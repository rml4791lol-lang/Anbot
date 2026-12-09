// One session's page in the main area: a small header with the title, the way back to the
// conversation and the digest export, then the star map. The page is opened from the session
// header; it adds no entry to the left column.
import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { ChevronLeftIcon, CopyIcon, DownloadIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { digestOf } from '../../../shared/star-model.js'
import { durableEventOf, mergeEvents } from '../../../shared/star-trace.js'
import { StarMap } from './star-map.js'
import { frameLayout } from '../../../client/frame-layout.js'

export const sessionEventsPayload = (sessionId, cursor) => (cursor === undefined || cursor === null ? { sessionId } : { sessionId, cursor })

const nameOf = title => (String(title ?? '').trim().replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'session')

// The session's events, read from the host page by page, then followed through the
// session's own source. The lead page mounts the same map for a lead's own session,
// so the read lives here once. `retry` repeats the read after a failure.
export function useStarSession(sessionId, actions) {
  const [events, setEvents] = useState([])
  const [trace, setTrace] = useState(null)
  const [readError, setReadError] = useState(false)
  const retryRead = useRef(null)

  useEffect(() => { setEvents([]); setTrace(null); setReadError(false) }, [sessionId])

  // The host read is paged; live events wait in a queue until it finishes, then follow the
  // source's delta. The component merges both by sequence, so a tail page and a full read
  // can arrive in any order.
  const subscribe = useCallback(handler => {
    if (!sessionId) return () => {}
    const source = actions.starSessionSource?.(sessionId)
    let closed = false
    let ready = false
    let frame = 0
    let pending = []
    const flush = () => {
      frame = 0
      if (closed || !ready || pending.length === 0) return
      const batch = pending
      pending = []
      if (batch.length) handler(batch)
    }
    const take = entries => {
      for (const entry of entries ?? []) {
        const event = durableEventOf(entry)
        if (event) pending.push(event)
      }
      if (!ready || frame !== 0 || pending.length === 0) return
      frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flush) : setTimeout(flush, 0)
    }
    const off = source?.subscribe?.(() => {
      const change = source.getSnapshot()?.change
      if (change?.kind === 'settle-assistant') take(change.entry ? [change.entry] : [])
      else take(change?.entries)
    })
    take(source?.getSnapshot?.()?.entries)
    let reading = false
    let all = []
    const start = () => {
      if (reading || closed) return
      reading = true
      ready = false
      pending = []
      all = []
      setReadError(false)
      setEvents([])
      const read = async () => {
        let cursor = 0
        while (!closed) {
          const page = await actions.starSessionEvents?.(sessionId, cursor)
          all = mergeEvents(all, page?.events ?? [])
          if (closed) return
          setEvents(all)
          if (!page?.hasMore || page?.cursor === undefined || page?.cursor === null) break
          cursor = page.cursor
        }
        ready = true
        reading = false
        setReadError(false)
        flush()
      }
      read().catch(() => {
        if (closed) return
        reading = false
        ready = true
        setReadError(true)
        flush()
      })
    }
    retryRead.current = start
    start()
    return () => {
      closed = true
      retryRead.current = null
      off?.()
      if (frame !== 0) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
        else clearTimeout(frame)
      }
    }
  }, [sessionId, actions])

  const retry = useCallback(() => { retryRead.current?.() }, [])
  return { events, subscribe, trace, setTrace, readError, retry }
}

function StarPageInner({ actions, useStarMap, useRoster, useRegistry, useSidebarPref, useFrame, useUi }) {
  const subject = useStarMap?.(value => value) ?? { sessionId: null, title: '' }
  const sessionId = subject.sessionId
  const title = subject.title
  const themeName = useRoster?.(state => state.prefs?.theme ?? '') ?? ''
  const accent = useRoster?.(state => state.prefs?.accent ?? '') ?? ''
  const registry = useRegistry?.(value => value) ?? 0
  const themeKey = `${themeName}|${accent}|${registry}`
  const { events, subscribe, trace, setTrace, readError, retry } = useStarSession(sessionId, actions)
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef(0)

  useEffect(() => () => clearTimeout(timer.current), [])

  const digest = useMemo(() => (trace ? digestOf(trace) : ''), [trace])
  const flash = ok => {
    setCopied(ok)
    setFailed(!ok)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { setCopied(false); setFailed(false) }, 1800)
  }
  const copy = async () => {
    if (!digest) return
    try {
      await navigator.clipboard.writeText(digest)
      flash(true)
    } catch { flash(false) }
  }
  const save = () => {
    if (!digest) return
    const blob = new Blob([digest], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${nameOf(title)}-star-map.txt`
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const pref = useSidebarPref?.(value => value)
  const frame = useFrame?.(value => value)
  const drawer = useUi?.(value => value.leftDrawer === true)
  const column = frame ? frameLayout({ viewport: frame.viewport, sidebarWidth: frame.sidebarWidth, pref, drawer, panel: null }).left : 'open'

  return h('main', {
    className: 'bt-star-page',
    'aria-label': t('Session star map'),
    'data-leading-clearance': column === 'open' ? undefined : '',
  },
  h('header', { className: 'bt-star-page-head' },
    h('button', { type: 'button', className: 'bt-sm-round bt-star-back', 'aria-label': t('Back to conversation'), title: t('Back to conversation'), onClick: () => actions.starMapBack?.() }, h(ChevronLeftIcon)),
    h('div', { className: 'bt-star-page-text' },
      h('h1', { title }, title || t('This session')),
      h('span', null, t('Session star map'))),
    h('div', { className: 'bt-star-page-act' },
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-digest': 'copy', disabled: !digest, onClick: copy },
        h(CopyIcon), h('span', null, copied ? t('Digest copied') : failed ? t('Could not copy the digest') : t('Copy digest'))),
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-digest': 'save', disabled: !digest, onClick: save },
        h(DownloadIcon), h('span', null, t('Save digest'))))),
  readError
    ? h('div', { className: 'bt-star-error', role: 'alert' },
      h('span', null, t('Could not read this session. Try again.')),
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-retry': true, onClick: retry }, t('Try again')))
    : null,
  h(StarMap, { key: sessionId || '', events, subscribe, title: title || '', live: true, onTrace: setTrace, themeKey })
  )
}

export const STAR_CSS = `
.bt-star-page{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;padding-top:calc(6px + var(--dsh-frame-top-clearance,0px));color:var(--bt-ink);font-family:var(--bt-font)}
.bt-star-page[data-leading-clearance]{padding-left:var(--dsh-frame-leading-clearance,0px)}
.bt-star-page-head{flex:none;display:flex;align-items:center;gap:8px;min-height:40px;padding:0 24px 2px}
.bt-star-page-text{display:flex;align-items:baseline;gap:10px;min-width:0}
.bt-star-page-text h1{margin:0;min-width:0;font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-star-page-text span{flex:none;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-star-page-act{display:flex;align-items:center;gap:8px;margin-left:auto}
.bt-star-page-act .bt-sm-soft:disabled{opacity:.45;cursor:default}
.bt-star-error{display:flex;align-items:center;gap:10px;margin:0 24px 6px;padding:8px 12px;border:1px solid var(--bt-line-2);border-radius:10px;background:var(--bt-hover);color:var(--bt-ink);font-size:13px;line-height:18px}
.bt-star-error span{flex:1;min-width:0}
.bt-star-page .bt-sm{flex:1}
.bt-sm{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;color:var(--bt-ink);font-family:var(--bt-font);font-size:13px;line-height:18px}
.bt-sm-head{flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:8px 18px;padding:6px 24px 8px}
.bt-sm-head-text{display:flex;align-items:baseline;gap:10px;min-width:0}
.bt-sm-title{margin:0;font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.01em;white-space:nowrap;color:var(--bt-ink)}
.bt-sm-sum{color:var(--bt-ink-2);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums}
.bt-sm-ctl{display:flex;align-items:center;gap:8px;margin-left:auto}
.bt-sm-soft{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border:0;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink);font:inherit;font-size:13px;white-space:nowrap;cursor:pointer;transition:background-color .12s ease}
.bt-sm-soft:hover{background:var(--bt-active)}
.bt-sm-soft svg{width:14px;height:14px;flex:none}
.bt-sm-seg{display:flex;padding:2px;border-radius:10px;background:var(--bt-hover)}
.bt-sm-seg button{height:26px;min-width:34px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer;transition:color .12s ease}
.bt-sm-seg button:hover{color:var(--bt-ink)}
.bt-sm-seg button[aria-pressed=true]{background:var(--bt-card);color:var(--bt-ink);font-weight:500;box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-sm-round{display:grid;place-items:center;flex:none;width:32px;height:32px;border:0;border-radius:50%;background:transparent;color:var(--bt-ink-2);cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-sm-round:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-sm-round svg{width:16px;height:16px}
.bt-star-back{color:var(--bt-ink)}
.bt-star-back svg{width:16px;height:16px}
.bt-sm-body{position:relative;flex:1;min-width:0;min-height:0;padding:0 24px}
.bt-sm-map{position:relative;width:100%;height:100%;min-width:0;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--bt-line-2) transparent}
.bt-sm-body[data-side=open] .bt-sm-map{padding-right:328px;scroll-behavior:smooth}
.bt-sm-canvas{display:block;outline:none}
.bt-sm-canvas:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px;border-radius:12px}
.bt-sm-empty{position:absolute;top:44%;left:24px;right:24px;margin:0;color:var(--bt-ink-2);font-size:13px;line-height:20px;text-align:center;pointer-events:none}
.bt-sm-side{position:absolute;top:8px;right:24px;bottom:8px;z-index:2;width:320px;padding:4px 14px 12px 18px;overflow:auto;background:var(--bt-card);border:1px solid var(--bt-line-2);border-radius:16px;box-shadow:var(--bt-pop-shadow);scrollbar-width:thin;animation:bt-sm-in .4s cubic-bezier(.2,0,0,1)}
.bt-sm-side[hidden]{display:none}
.bt-sm-side-in{display:block}
.bt-sm-side-head{display:flex;align-items:center;justify-content:space-between;height:36px;color:var(--bt-ink-2);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums}
.bt-sm-side-title{margin:4px 0 0;font-size:17px;line-height:24px;font-weight:500;word-break:break-word;color:var(--bt-ink)}
.bt-sm-side-title.bt-sm-mono{font-size:14px;line-height:21px;word-break:break-all}
.bt-sm-side-meta{margin:4px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:17px;font-variant-numeric:tabular-nums;word-break:break-word}
.bt-sm-side section{margin-top:16px;padding-top:12px;border-top:1px solid var(--bt-line)}
.bt-sm-side h4{margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-sm-mono{font-family:var(--bt-mono);font-size:12px}
.bt-sm-visits{display:grid;gap:2px;margin:0;padding:0;list-style:none}
.bt-sm-visit{display:grid;grid-template-columns:104px 32px minmax(0,1fr) auto 12px;grid-template-areas:"where did out ms flag" "why why why why why";align-items:center;column-gap:8px;row-gap:1px;width:100%;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-sm-visit:hover{background:var(--bt-hover)}
.bt-sm-visit-where{grid-area:where;white-space:nowrap;font-variant-numeric:tabular-nums}
.bt-sm-visit-did{grid-area:did;color:var(--bt-ink)}
.bt-sm-visit-out{grid-area:out;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bt-sm-visit-ms{grid-area:ms;white-space:nowrap;font-variant-numeric:tabular-nums}
.bt-sm-visit .bt-sm-flag{grid-area:flag}
.bt-sm-visit-why{grid-area:why;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--bt-ink-2)}
.bt-sm-visit-out.bad,.bt-sm-row-out.bad,.bt-sm-call-out.bad,.bt-sm-cell b.bad{color:var(--bt-danger)}
.bt-sm-flag{position:relative;display:block;width:12px;height:12px}
.bt-sm-flag.ok{margin-top:-3px;width:8px;height:5px;border-left:2px solid var(--bt-green);border-bottom:2px solid var(--bt-green);transform:rotate(-45deg)}
.bt-sm-flag.bad::before,.bt-sm-flag.bad::after{content:"";position:absolute;left:5px;top:1px;width:2px;height:10px;border-radius:4px;background:var(--bt-danger)}
.bt-sm-flag.bad::before{transform:rotate(45deg)}
.bt-sm-flag.bad::after{transform:rotate(-45deg)}
.bt-sm-flag.wait{border-radius:50%;background:var(--bt-accent);animation:bt-sm-breathe 1.6s ease-in-out infinite}
@keyframes bt-sm-breathe{50%{opacity:.45}}
.bt-sm-think,.bt-sm-result,.bt-sm-args{margin:0;font-size:13px;line-height:19px;white-space:pre-wrap;word-break:break-word}
.bt-sm-none{margin:0;color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-sm-pages{margin:0;padding:0;list-style:none}
.bt-sm-pages li{padding:3px 0;color:var(--bt-ink-2);word-break:break-all}
.bt-sm-call{padding:8px 10px;border:1px solid var(--bt-line);border-radius:8px}
.bt-sm-call + .bt-sm-call{margin-top:8px}
.bt-sm-call-head{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;gap:8px;font-size:12px;line-height:16px}
.bt-sm-call-head .bt-sm-mono{color:var(--bt-ink);font-weight:500}
.bt-sm-call-out{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--bt-ink-2)}
.bt-sm-call-ms{color:var(--bt-ink-2);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
.bt-sm-args{max-height:150px;margin:8px 0 0;padding:0 0 0 10px;overflow:auto;border-left:2px solid var(--bt-line-2);color:var(--bt-ink-2);font-family:var(--bt-mono);font-size:12px;line-height:17px;scrollbar-width:thin}
.bt-sm-result{max-height:220px;margin:8px 0 0;padding:8px 10px;overflow:auto;border-radius:8px;background:var(--bt-main);font-family:var(--bt-mono);font-size:12px;line-height:17px;scrollbar-width:thin}
.bt-sm-result.bad{color:var(--bt-danger)}
.bt-sm-side>.bt-sm-result{max-height:170px;margin-top:0;border:1px solid var(--bt-line)}
.bt-sm-chips{display:flex;flex-wrap:wrap;gap:6px}
.bt-sm-chip{display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 11px 0 9px;border:0;border-radius:999px;background:var(--bt-bubble);color:var(--bt-ink);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer;transition:background-color .12s ease}
.bt-sm-chip:hover{background:var(--bt-hover)}
.bt-sm-chip-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--hue,var(--bt-ink-2));corner-shape:round}
.bt-sm-side-act{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;margin-top:16px;padding-top:12px;border-top:1px solid var(--bt-line)}
.bt-sm-side-act .bt-sm-soft{height:32px}
.bt-sm-side-act .bt-sm-soft:only-child{grid-column:1/-1}
.bt-sm-side-act .bt-sm-soft:first-child:not(:only-child){min-width:150px}
.bt-sm-list{position:absolute;left:24px;right:24px;bottom:8px;z-index:3;display:flex;flex-direction:column;height:min(48%,420px);overflow:hidden;border:1px solid var(--bt-line-2);border-bottom:0;border-radius:16px 16px 0 0;background:var(--bt-card);box-shadow:var(--bt-pop-shadow);animation:bt-sm-up .4s cubic-bezier(.2,0,0,1)}
.bt-sm-list[hidden]{display:none}
.bt-sm-body[data-side=open] .bt-sm-list{right:352px}
@keyframes bt-sm-up{from{transform:translateY(12px);opacity:0}}
@keyframes bt-sm-in{from{transform:translateX(16px);opacity:0}}
.bt-sm-list>ol{flex:1;min-height:0;margin:0;padding:6px 8px 10px;overflow:auto;list-style:none;scrollbar-width:thin;scrollbar-color:var(--bt-line-2) transparent}
.bt-sm-group{position:relative;margin:0;padding:0;list-style:none}
.bt-sm-rows{display:block;margin:0;padding:0;list-style:none}
.bt-sm-row-head{flex:none;display:flex;align-items:center;gap:8px;height:30px;margin:0;padding:0 10px;border-bottom:1px solid var(--bt-line);color:var(--bt-ink-2);font-size:12px;line-height:16px;background:var(--bt-card)}
.bt-sm-row-head b{color:var(--bt-ink);font-weight:500;white-space:nowrap}
.bt-sm-row-head span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bt-sm-row-head[hidden]{display:none}
.bt-sm-row{display:grid;grid-template-columns:40px minmax(0,1.3fr) minmax(0,1fr) minmax(0,.9fr) 12px;align-items:center;column-gap:14px;width:100%;height:34px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-sm-row:hover{background:var(--bt-hover)}
.bt-sm-row.now{background:var(--bt-active)}
.bt-sm-row>span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bt-sm-row-n{color:var(--bt-ink-2);font-size:12px;font-variant-numeric:tabular-nums}
.bt-sm-row.now .bt-sm-row-n{color:var(--bt-ink);font-weight:500}
.bt-sm-row-why{color:var(--bt-ink);font-size:14px;line-height:20px}
.bt-sm-row-what{color:var(--bt-ink-2)}
.bt-sm-row-out{color:var(--bt-ink-2);font-variant-numeric:tabular-nums}
.bt-sm-row .bt-sm-flag{justify-self:center}
.bt-sm-row-turn{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;height:28px;margin-top:4px;padding:0 10px;background:var(--bt-card);color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-sm-row-turn b{color:var(--bt-ink);font-weight:500;white-space:nowrap}
.bt-sm-row-turn span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bt-sm-row-turn::after{content:"";flex:1;height:1px;margin-left:4px;background:var(--bt-line)}
.bt-sm-bar{display:flex;align-items:center;gap:10px;height:50px;padding:0 24px 10px}
.bt-sm-bar-now{flex:1;display:flex;align-items:center;gap:16px;min-width:0;height:40px;padding:0 10px 0 12px;border:0;border-radius:12px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;white-space:nowrap;cursor:pointer;transition:background-color .12s ease}
.bt-sm-bar-now:hover{background:var(--bt-hover)}
.bt-sm-where{display:flex;flex:none;align-items:center;gap:7px;max-width:250px;min-width:0}
.bt-sm-live{flex:none;width:8px;height:8px;border-radius:50%;background:var(--bt-accent);opacity:0}
.bt-sm-live[data-on=true]{opacity:1;animation:bt-sm-breathe 1.4s ease-in-out infinite}
.bt-sm-where b{flex:none;color:var(--bt-ink);font-size:13px;line-height:18px;font-weight:500}
.bt-sm-where span{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums}
.bt-sm-cell{display:flex;flex:1 1 0;align-items:baseline;gap:7px;min-width:0}
.bt-sm-cell:nth-child(2){flex-grow:1.5}
.bt-sm-cell:nth-child(4){flex-grow:.9}
.bt-sm-cell+.bt-sm-cell::before{content:"";flex:none;align-self:center;width:1px;height:14px;margin-right:9px;background:var(--bt-line-2)}
.bt-sm-cell i{flex:none;color:var(--bt-ink-2);font-size:12px;line-height:18px;font-style:normal}
.bt-sm-cell b{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--bt-ink);font-size:13px;font-weight:400;line-height:18px}
.bt-sm-cell b.none{color:var(--bt-ink-2)}
.bt-sm-cell b.bad{font-weight:500}
.bt-sm-how{position:absolute;top:8px;right:24px;z-index:4;width:440px;max-width:calc(100% - 48px);max-height:calc(100% - 16px);padding:10px 18px 12px;overflow:auto;border:1px solid var(--bt-line-2);border-radius:16px;background:var(--bt-card);box-shadow:var(--bt-pop-shadow);scrollbar-width:thin;animation:bt-sm-in .4s cubic-bezier(.2,0,0,1)}
.bt-sm-how[hidden]{display:none}
.bt-sm-how table{width:100%;border-collapse:collapse;font-size:12px;line-height:18px}
.bt-sm-how th{padding:4px 14px 4px 0;color:var(--bt-ink-2);font-weight:500;text-align:left;white-space:nowrap;vertical-align:top}
.bt-sm-how td{padding:4px 0;color:var(--bt-ink)}
.bt-sm button:focus-visible{outline:2px solid var(--bt-accent);outline-offset:2px}
.bt-sm-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (max-width:900px){
  .bt-sm-body[data-side=open] .bt-sm-map{padding-right:0}
  .bt-sm-side{position:fixed;top:52px;right:12px;bottom:12px;width:min(320px,calc(100vw - 24px));z-index:6}
  .bt-sm-list{right:24px}
  .bt-sm-body[data-side=open] .bt-sm-list{right:24px}
  .bt-star-page-text span{display:none}
}
@media (max-width:600px){
  .bt-sm-head,.bt-star-page-head{padding-left:16px;padding-right:16px}
  .bt-star-error{margin-left:16px;margin-right:16px}
  .bt-sm-head-text{flex-wrap:wrap;gap:0 10px}
  .bt-sm-sum{white-space:normal}
  .bt-sm-ctl{width:100%;margin-left:0;flex-wrap:wrap}
  .bt-sm-body{padding:0 16px}
  .bt-sm-list{left:16px;right:16px;height:min(52%,420px)}
  .bt-sm-how{right:16px}
  .bt-sm-bar{height:58px;padding:0 16px 10px}
  .bt-sm-bar-now{gap:10px;padding:0 4px 0 8px}
  .bt-sm-where{max-width:132px}
  .bt-sm-bar-now .bt-sm-cell:nth-child(n+3){display:none}
  .bt-sm-row{grid-template-columns:34px minmax(0,1fr) 12px}
  .bt-sm-row-what,.bt-sm-row-out{display:none}
}
@media (prefers-reduced-motion:reduce){
  .bt-sm-side,.bt-sm-list,.bt-sm-how{animation:none}
  .bt-sm-flag.wait,.bt-sm-live[data-on=true]{animation:none}
}
`

// Feature plugin anbot:star-map (t232): switched off, it shows a short note instead.
export function StarPage(props) {
  return useFeature('anbot:star-map') ? h(StarPageInner, props) : h(FeatureOff, { name: '星图' })
}
