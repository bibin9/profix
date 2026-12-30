import { OpenInNewWindow } from './ui'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Info, X, ExternalLink, PanelRightOpen } from 'lucide-react'
import './recordPreview.css'
import { ItemInsight, type InsightMode } from './ItemInsight'
import { RichView } from './RichText'
import { toPlain } from '../lib/richText'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { cx, fmtAED, fmtDate, fmtQty } from '../lib/util'
import { previewCache, recordNamed, listKind, shortText, employeeCard, employeeFromServer, SEES, REC_KINDS, type EmployeeFacts, type PreviewCtx, type PreviewResult, type RecKind, type RecordPreview, type PreviewField } from '../lib/preview/records'
import { ApiError, employeeOnServer } from '../lib/server'
import { pictureUrl } from './ItemPicture'
import { panelHref } from '../lib/panelLink'
import { subscribe, getCard, getPanel, showPreview, hidePreview, openDetails, closeDetails, resetPreviews, type Card, type Panel } from '../lib/preview/state'

/*
 * Record preview cards and the details panel (tooltip and preview requirement, 13 Dec).
 *
 * Point at a record's name (an item, customer, vendor, employee or warehouse) anywhere in the app, or at the small (i)
 * beside it, and after about 400 ms a card shows its main details. Click or tap the (i), or press and hold the name on a
 * touch screen, and the card stays open (pinned) until Esc, its close button or a click outside. A click on the name
 * itself still opens the record as it always did. "View details" opens a side panel over the current screen: the
 * form, its filters, scroll position and anything typed stay exactly as they were underneath.
 *
 * Names are found two ways: a data-rec="kind:id" mark (the (i) icons, dropdown rows, item cells on document lines), and,
 * for the many links drawn before this, by the link's own words (an item code or a record's exact name). Ordinary
 * input boxes never open a card. One card (or one cut-off-text tip) shows at a time.
 */

/** What a card or the panel shows: the record, or why not (still loading, not there, not allowed, failed). */
type Res = PreviewResult | { ok: false; reason: 'loading' | 'error' }
type Cache = ReturnType<typeof previewCache>
/** Records kept on the server and not in the loaded books (employees, for HR), fetched when their card first opens
 *  and kept for the session; a failed load is forgotten so the next try asks again. */
const remote = new Map<string, Promise<EmployeeFacts | null>>()
function loadRemote(id: string): Promise<EmployeeFacts | null> {
  const k = `employee:${id}`
  let p = remote.get(k)
  if (!p) {
    p = employeeOnServer(id).then(employeeFromServer, (e: unknown) => { remote.delete(k); if (e instanceof ApiError && e.status === 404) return null; throw e })
    remote.set(k, p)
  }
  return p
}
/** The answer from the loaded books, or 'remote' when the record must be fetched first. */
function resolve(ctx: PreviewCtx, cache: Cache, server: boolean, kind: RecKind, id: string): Res | 'remote' {
  let r: PreviewResult
  try { r = cache(ctx, kind, id) } catch { return { ok: false, reason: 'error' } }
  if (r.ok || r.reason !== 'missing' || kind !== 'employee' || !server) return r
  return SEES.employeeHr(ctx) ? 'remote' : { ok: false, reason: 'denied' }
}
function useResult(ctx: PreviewCtx, cache: Cache, server: boolean, kind: RecKind, id: string): { res: Res; retry: () => void } {
  const first = resolve(ctx, cache, server, kind, id)
  const key = `${kind}:${id}`
  const [got, setGot] = useState<{ key: string; res: Res } | null>(null)
  const [tries, setTries] = useState(0)
  const need = first === 'remote'
  useEffect(() => {
    if (!need) return
    let on = true
    loadRemote(id).then(f => { if (on) setGot({ key, res: f ? { ok: true, rec: employeeCard(ctx, f) } : { ok: false, reason: 'missing' } }) },
      () => { if (on) setGot({ key, res: { ok: false, reason: 'error' } }) })
    return () => { on = false }
  }, [need, id, key, ctx, tries])
  const res: Res = first !== 'remote' ? first : got?.key === key ? got.res : { ok: false, reason: 'loading' }
  return { res, retry: () => { setGot(null); setTries(n => n + 1) } }
}
const MSG: Record<Exclude<Res, { ok: true }>['reason'], string> = {
  loading: 'Loading details…', missing: 'This record is no longer available.', denied: 'You do not have access to this record.', error: 'The details could not be loaded.',
}

const HOVER_MS = 400, HOLD_MS = 500, GRACE_MS = 220
const recAttr = (kind: RecKind, id: string) => `${kind}:${id}`
function parseRec(s: string | undefined | null): { kind: RecKind; id: string } | null {
  if (!s) return null
  const i = s.indexOf(':')
  const kind = s.slice(0, i) as RecKind
  return i > 0 && REC_KINDS.includes(kind) ? { kind, id: s.slice(i + 1) } : null
}
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

/** The small (i) beside a record's name. A button: Tab reaches it, Enter or Space pins the card and moves into it. */
export function RecordInfo({ kind, id, name, testid }: { kind: RecKind; id: string; name?: string; testid?: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const open = useSyncExternalStore(subscribe, () => { const c = getCard(); return !!c && c.anchor === ref.current })
  const pinned = useSyncExternalStore(subscribe, () => !!getCard()?.pinned)
  if (!id) return null
  return <button ref={ref} type="button" className={open ? 'rp-info on' : 'rp-info'} data-rec={recAttr(kind, id)} data-testid={testid ?? `rec-info-${kind}`}
    aria-label={`${t('Preview')} ${name ?? ''}`.trim()} aria-haspopup="dialog" aria-expanded={open}
    onMouseDown={e => e.preventDefault()}
    onClick={e => { e.preventDefault(); e.stopPropagation(); if (open && pinned) hidePreview(); else showPreview(e.currentTarget, kind, id, true, e.detail === 0) }}>
    <Info size={13} aria-hidden />
  </button>
}

/** Mounted once inside the app: the listeners, the card, the cut-off-text tip and the details panel. */
export function RecordPreviewHost() {
  const { idx, can, branchesAllowed, route, server, openDrawer } = useApp()
  const cur = useSyncExternalStore(subscribe, getCard)
  const pan = useSyncExternalStore(subscribe, getPanel)
  const cache = useMemo(() => previewCache(), [])
  const ctx: PreviewCtx = useMemo(() => ({ idx, can, branches: branchesAllowed, fmtMoney: fmtAED, fmtQty, fmtDate }), [idx, can, branchesAllowed])
  // refs the document listeners read, so they are added once and always see the latest books and screen
  const live = useRef({ ctx, route, cache, server })
  useLayoutEffect(() => { live.current = { ctx, route, cache, server } }, [ctx, route, cache, server])
  const [tip, setTip] = useState<{ anchor: HTMLElement; text: string } | null>(null)


  useEffect(() => {
    let showT = 0, hideT = 0, tipT = 0, holdT = 0, heldT = 0, held = false, keyboard = false
    let pending: HTMLElement | null = null
    let tipFor: HTMLElement | null = null
    const inOverlay = (el: Element | null) => !!el?.closest('.rp-card, .rp-panel, .rp-tip, .ss-side')
    /** The record behind an element: its own mark, a dropdown row, or a link whose words name a record. */
    const recOf = (el: HTMLElement): { anchor: HTMLElement; kind: RecKind; id: string } | null => {
      if (el.closest(EDITABLE)) return null
      const marked = el.closest<HTMLElement>('[data-rec]')
      if (marked) { const r = parseRec(marked.dataset.rec); if (r && r.id) return { anchor: marked, ...r } }
      const opt = el.closest<HTMLElement>('.ss-opt[data-rec-value]')
      if (opt) {
        const pop = opt.closest<HTMLElement>('.ss-pop')
        const value = opt.dataset.recValue ?? ''
        let kind = (pop?.dataset.recKind || null) as RecKind | null
        if (!kind && pop) kind = listKind(live.current.ctx.idx, Array.from(pop.querySelectorAll<HTMLElement>('[data-rec-value]')).map(o => o.dataset.recValue ?? ''))
        if (kind && value && value !== 'all' && !value.startsWith('__')) return { anchor: opt, kind, id: value }
        return null
      }
      const link = el.closest<HTMLElement>('button.link, a.link, td.link, .link-like, .item-cell-name')
      if (!link || link.closest('.sidebar, .topbar, nav, .ss-pop, .rp-card, .rp-panel')) return null
      const prefer = live.current.route.module === 'procurement' ? 'supplier' : 'customer'
      const r = recordNamed(live.current.ctx.idx, link.textContent ?? '', prefer)
      return r ? { anchor: link, ...r } : null
    }
    // a card shows for a record this user may see (or one still to load); never for one they may not
    const allowed = (kind: RecKind, id: string) => { const r = resolve(live.current.ctx, live.current.cache, live.current.server, kind, id); return r === 'remote' || r.ok || r.reason !== 'denied' }
    const schedule = (r: { anchor: HTMLElement; kind: RecKind; id: string }) => {
      window.clearTimeout(hideT)
      if (getCard()?.anchor === r.anchor || pending === r.anchor) return
      window.clearTimeout(showT); pending = r.anchor
      showT = window.setTimeout(() => {
        pending = null
        if (getCard()?.pinned || !r.anchor.isConnected) return
        // a name this user may not see shows nothing, and the card of the name before goes
        if (allowed(r.kind, r.id)) { setTip(null); showPreview(r.anchor, r.kind, r.id, false) } else hidePreview(true)
      }, HOVER_MS)
    }
    const leave = () => { window.clearTimeout(showT); pending = null; window.clearTimeout(hideT); hideT = window.setTimeout(() => hidePreview(true), GRACE_MS) }

    // phones and tablets: after a tap the browser also reports a "mouse" pointing at the spot the finger left, often a
    // row of a dropdown sheet that has just opened there. That is no pointing, so it opens no card (mobile review 15 Dec);
    // press and hold still pins a card on purpose.
    let lastTouch = 0
    const touchMark = (e: PointerEvent) => { if (e.pointerType !== 'mouse') lastTouch = Date.now() }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || Date.now() - lastTouch < 1500) return
      const el = e.target as HTMLElement
      if (!(el instanceof HTMLElement)) return
      if (inOverlay(el)) { window.clearTimeout(hideT); return }
      const r = recOf(el)
      if (r) { window.clearTimeout(tipT); tipFor = null; setTip(null); schedule(r); return }
      const c = getCard()
      if (c && !c.pinned) leave(); else { window.clearTimeout(showT); pending = null }
      // a cut-off text: its full words in a small dark tip, while the pointer is still on it
      const box = el.matches('input, select, textarea') && !el.getAttribute('title')?.includes(boxWords(el) || '\n') && boxWords(el) ? el : null
      const cut = box ?? truncated(el) ?? nameCell(el)
      if (cut && cut === tipFor) return
      if (!cut) { if (tipFor?.matches(':hover')) return; window.clearTimeout(tipT); tipFor = null; setTip(null); return }
      window.clearTimeout(tipT); tipFor = cut
      tipT = window.setTimeout(() => { if (!getCard() && cut.isConnected && cut.matches(':hover') && (box ? boxWords(cut) : cut.matches('td.col-name') || isCut(cut))) setTip({ anchor: cut, text: box ? boxWords(cut) : (cut.textContent ?? '').trim() }) }, HOVER_MS)
    }
    const out = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !e.relatedTarget) { leave(); window.clearTimeout(tipT); tipFor = null; setTip(null) } }

    // keyboard: a name reached with Tab shows its card (not pinned); the card goes when focus moves on
    const keyMark = (e: KeyboardEvent) => { if (e.key === 'Tab') keyboard = true }
    const pointerMark = () => { keyboard = false }
    const focusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement
      if (!(el instanceof HTMLElement) || inOverlay(el)) return
      if (!keyboard) return
      const r = recOf(el)
      if (r && r.anchor === el) schedule(r)
      else if (!getCard()?.pinned) hidePreview()
    }
    const focusOut = (e: FocusEvent) => {
      const to = e.relatedTarget as HTMLElement | null
      { const c = getCard(); if (c && !c.pinned && c.anchor === e.target && !inOverlay(to)) { window.clearTimeout(showT); hidePreview(true) } }
      if (pending === e.target) { window.clearTimeout(showT); pending = null }
    }

    // touch: press and hold a name to pin its card; the tap that follows the hold does not open the record
    let start: { x: number; y: number } | null = null
    const down = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      // a new press starts clean: a hold that ended in a scroll, or that the phone gave no click for, must not take this tap
      // (client, 23 Dec: "sometimes touch is not working" - the first tap after a hold did nothing)
      held = false; window.clearTimeout(heldT)
      // a click or tap outside a pinned card (or anywhere, for a card shown by pointing) closes it
      { const c = getCard(); if (c && !inOverlay(el) && !c.anchor.contains(el)) hidePreview() }
      setTip(null)
      if (e.pointerType === 'mouse' || !(el instanceof HTMLElement)) return
      const r = recOf(el)
      if (!r || el.closest('.rp-info')) return
      start = { x: e.clientX, y: e.clientY }
      window.clearTimeout(holdT)
      holdT = window.setTimeout(() => { if (allowed(r.kind, r.id)) { held = true; showPreview(r.anchor, r.kind, r.id, true) } }, HOLD_MS)
    }
    const move = (e: PointerEvent) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) { window.clearTimeout(holdT); start = null } }
    // the click of a hold comes with the lift or not at all; after a scroll (pointercancel) there is none
    const up = (e: PointerEvent) => {
      window.clearTimeout(holdT); start = null
      if (e.type === 'pointercancel') held = false
      else if (held) { window.clearTimeout(heldT); heldT = window.setTimeout(() => { held = false }, 400) }
    }
    const click = (e: MouseEvent) => { if (held) { held = false; e.preventDefault(); e.stopPropagation() } }
    const menu = (e: Event) => { if (held || (start && getCard()?.pinned)) e.preventDefault() }

    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const c = getCard()
        if (c) { e.preventDefault(); e.stopImmediatePropagation(); const back = c.pinned ? c.anchor : null; hidePreview(); if (back?.isConnected && back.matches('button, a, [tabindex]')) back.focus({ preventScroll: true }); return }
        if (getPanel()) { e.preventDefault(); e.stopImmediatePropagation(); closeDetails(); return }
        return
      }
      // in a dropdown's search: Ctrl+I shows the highlighted row's card; moving with the arrows moves the card along
      const ae = document.activeElement as HTMLElement | null
      if (ae?.classList.contains('ss-input')) {
        if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) {
          e.preventDefault()
          if (getCard()?.anchor.closest('.ss-pop')) { hidePreview(); return }
          const row = ae.closest('.ss-pop')?.querySelector<HTMLElement>('.ss-opt[data-active="true"]')
          const r = row && recOf(row)
          if (r && allowed(r.kind, r.id)) showPreview(r.anchor, r.kind, r.id, false)
          return
        }
        // an item list shows the card as the arrows move, without Ctrl+I first (client, 21 Dec: see the item from the dropdown itself)
        const itemList = (ae.closest<HTMLElement>('.ss-pop')?.dataset.recKind) === 'item'
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (itemList || getCard()?.anchor.closest('.ss-pop'))) {
          requestAnimationFrame(() => {
            const row = ae.closest('.ss-pop')?.querySelector<HTMLElement>('.ss-opt[data-active="true"]')
            const r = row && recOf(row)
            if (r && allowed(r.kind, r.id)) showPreview(r.anchor, r.kind, r.id, false); else hidePreview()
          })
        }
      }
    }

    document.addEventListener('pointerover', over)
    document.addEventListener('pointerdown', touchMark, true)
    document.addEventListener('pointerout', out)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointerdown', pointerMark, true)
    document.addEventListener('pointermove', move, { passive: true })
    document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up)
    document.addEventListener('click', click, true)
    document.addEventListener('contextmenu', menu, true)
    document.addEventListener('focusin', focusIn)
    document.addEventListener('focusout', focusOut)
    window.addEventListener('keydown', keyMark, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.clearTimeout(showT); window.clearTimeout(hideT); window.clearTimeout(tipT); window.clearTimeout(holdT); window.clearTimeout(heldT)
      document.removeEventListener('pointerover', over); document.removeEventListener('pointerdown', touchMark, true); document.removeEventListener('pointerout', out)
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointerdown', pointerMark, true)
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up)
      document.removeEventListener('click', click, true); document.removeEventListener('contextmenu', menu, true)
      document.removeEventListener('focusin', focusIn); document.removeEventListener('focusout', focusOut)
      window.removeEventListener('keydown', keyMark, true); window.removeEventListener('keydown', key, true)
    }
    // the listeners read live.current; tip is only cleared from them
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // the card closes when its name leaves the screen (the list re-drew, the panel under it closed)
  useEffect(() => {
    if (!cur) return
    const mo = new MutationObserver(() => { if (!cur.anchor.isConnected) hidePreview() })
    mo.observe(document.body, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [cur])
  useEffect(() => () => resetPreviews(), [])

  return <>
    {cur && <PreviewCard key={recAttr(cur.kind, cur.id) + (cur.pinned ? 'p' : '')} c={cur} ctx={ctx} cache={cache} server={server}
      onDetails={() => openDetails(cur.kind, cur.id, cur.anchor.matches('button, a, [tabindex]') ? cur.anchor : null)} />}
    {tip && !cur && <CutTip anchor={tip.anchor} text={tip.text} />}
    {pan && <DetailsPanel key={recAttr(pan.kind, pan.id)} p={pan} ctx={ctx} cache={cache} server={server} onOpenFull={rec => { closeDetails(false); if (rec.open) openDrawer({ ...rec.open, keep: true }) }} />}
  </>
}

/** Where a box goes: beside a dropdown row, else under its name or above it, never over the name, always on screen. */
function place(anchor: HTMLElement, box: HTMLElement): { left: number; top: number } {
  const r = anchor.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight
  const w = box.offsetWidth, h = box.offsetHeight, gap = 8
  const clampX = (x: number) => Math.max(8, Math.min(vw - w - 8, x))
  const clampY = (y: number) => Math.max(8, Math.min(vh - h - 8, y))
  const pop = anchor.closest('.ss-pop')?.getBoundingClientRect()
  if (pop) {
    if (pop.right + gap + w <= vw - 8) return { left: pop.right + gap, top: clampY(r.top) }
    if (pop.left - gap - w >= 8) return { left: pop.left - gap - w, top: clampY(r.top) }
  }
  const rtl = document.documentElement.dir === 'rtl'
  const x = clampX(rtl ? r.right - w : r.left)
  if (r.bottom + gap + h <= vh - 8) return { left: x, top: r.bottom + gap }
  if (r.top - gap - h >= 8) return { left: x, top: r.top - gap - h }
  if (r.right + gap + w <= vw - 8) return { left: r.right + gap, top: clampY(r.top) }
  if (r.left - gap - w >= 8) return { left: r.left - gap - w, top: clampY(r.top) }
  return { left: x, top: clampY(r.bottom + gap) }
}
function usePlaced(anchor: HTMLElement) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const go = () => { if (ref.current && anchor.isConnected) setPos(place(anchor, ref.current)) }
    go()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(go) : null
    if (ref.current) ro?.observe(ref.current)
    window.addEventListener('scroll', go, true); window.addEventListener('resize', go)
    return () => { ro?.disconnect(); window.removeEventListener('scroll', go, true); window.removeEventListener('resize', go) }
  }, [anchor])
  return { ref, style: pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' as const } }
}

function Avatar({ rec, server, size }: { rec: RecordPreview; server: boolean; size: number }) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const url = server && rec.pictureId && !failed ? pictureUrl(rec.pictureId, true) : null
  return <span className={`rp-avatar rp-${rec.kind}`} style={{ width: size, height: size }} aria-hidden="true">
    {url ? <img src={url} alt="" loading="lazy" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} style={loaded ? undefined : { opacity: 0 }} data-testid="rp-picture" /> : null}
    {!url || !loaded ? <span className="rp-initials">{rec.initials}</span> : null}
  </span>
}

function Value({ f }: { f: PreviewField }) {
  return f.value === null ? <span className="rp-unset">{t('Not set')}</span> : <span className={f.tone ? `rp-${f.tone}` : undefined}>{t(f.value)}</span>
}

function PreviewCard({ c, ctx, cache, server, onDetails }: { c: Card; ctx: PreviewCtx; cache: Cache; server: boolean; onDetails: () => void }) {
  const { res, retry } = useResult(ctx, cache, server, c.kind, c.id)
  const { ref, style } = usePlaced(c.anchor)
  const closeRef = useRef<HTMLButtonElement>(null)
  const viewRef = useRef<HTMLButtonElement & HTMLAnchorElement>(null)
  // opened from the keyboard: focus moves into the card; Tab stays inside it until Esc or Close
  useEffect(() => {
    if (!c.pinned || !c.focus) return
    // after the card is placed (it is hidden for the first frame while it is measured)
    const f = requestAnimationFrame(() => (viewRef.current ?? closeRef.current)?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(f)
  }, [c])
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !c.pinned) return
    const f = Array.from(ref.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])
    if (!f.length) return
    const i = f.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus() } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus() }
  }
  const body: ReactNode = !res.ok
    ? <Message reason={res.reason} retry={retry} testid="rp-error" />
    : <CardBody rec={res.rec} server={server} onDetails={onDetails} viewRef={viewRef} />
  const name = res.ok ? res.rec.name : ''
  // an item in a document's Add item list: the smart preview for that document's customer or supplier (21 Dec)
  const ins = c.kind === 'item' ? c.anchor.closest<HTMLElement>('.ss-pop[data-insight]')?.dataset.insight : undefined
  const [insMode, insParty] = ins ? ins.split(':') as [InsightMode, string] : []
  // 26 Dec: on an item list the card goes under the item's purchases, beside the list, so it never covers the rows
  const slot = c.kind === 'item' ? c.anchor.closest('.ss-pop')?.querySelector('.ss-side-card') : null
  return createPortal(
    <div ref={ref} className={cx(c.pinned ? 'rp-card pinned' : 'rp-card', insMode && 'rp-card-insight', slot && 'rp-in-list')} style={slot ? undefined : style} role="dialog" aria-label={`${res.ok ? t(res.rec.kindLabel) : ''} ${name}`.trim()}
      data-testid="record-preview" data-rec={recAttr(c.kind, c.id)} data-pinned={c.pinned || undefined}
      onPointerLeave={e => { if (e.pointerType === 'mouse' && !c.pinned) { const to = e.relatedTarget as Node | null; if (!(to && (c.anchor.contains(to) || slot?.parentElement?.contains(to)))) window.setTimeout(() => { if (getCard() === c) hidePreview(true) }, GRACE_MS) } }}
      onKeyDown={trap}>
      {(c.pinned || (!res.ok && res.reason !== 'loading')) && <button ref={closeRef} type="button" className="rp-close" onClick={() => { hidePreview(); if (c.anchor.isConnected && c.anchor.matches('button')) c.anchor.focus({ preventScroll: true }) }} aria-label={t('Close preview')} data-testid="rp-close"><X size={16} aria-hidden /></button>}
      {body}
      {insMode && res.ok && <ItemInsight sku={c.id} mode={insMode} party={insParty || undefined} compact />}
    </div>, slot ?? document.body)
}

function CardBody({ rec, server, onDetails, viewRef }: { rec: RecordPreview; server: boolean; onDetails: () => void; viewRef: React.RefObject<(HTMLButtonElement & HTMLAnchorElement) | null> }) {
  const desc = shortText(rec.description && toPlain(rec.description))
  // client, 18 Dec: View details on an item's card opens the item in a new tab (from the item finder, a popup, the side
  // panel could not show over it). Other records keep the details panel.
  const itemTab = rec.open?.kind === 'item' && typeof location !== 'undefined' ? panelHref(rec.open as { kind: string } & Record<string, unknown>, { href: location.href, hash: location.hash }) : null
  return <>
    <div className="rp-head">
      <Avatar rec={rec} server={server} size={44} />
      <div className="rp-titles">
        <span className="rp-kind">{t(rec.kindLabel)}</span>
        <b className="rp-name" data-testid="rp-name">{rec.name}</b>
        <span className="rp-sub"><span className="rp-code" data-testid="rp-code">{rec.code}</span><span className={`rp-status rp-st-${rec.status.tone}`} data-testid="rp-status">{t(rec.status.label)}</span></span>
      </div>
    </div>
    {desc && <p className="rp-desc" data-testid="rp-desc">{desc.text}{desc.cut && <> <span className="rp-more">{t('Full description in details')}</span></>}</p>}
    <dl className="rp-fields">{rec.fields.map(f => <div key={f.label} data-testid={f.testid}><dt>{t(f.label)}</dt><dd><Value f={f} /></dd></div>)}</dl>
    <div className="rp-foot">
      {itemTab ? <a ref={viewRef} className="rp-view" href={itemTab} target="_blank" rel="noopener" title={t('Open this item in a new tab.')}
          onClick={() => hidePreview()} data-testid="rp-view-details"><ExternalLink size={15} aria-hidden /> {t('View details')}</a>
        : <button ref={viewRef} type="button" className="rp-view" onClick={onDetails} data-testid="rp-view-details"><PanelRightOpen size={15} aria-hidden /> {t('View details')}</button>}
    </div>
  </>
}

/** A record's full details drawn inline, as the details panel shows them: the item finder's side pane (client, 21 Dec:
 *  "they want to see everything like view screen or mouse over" without leaving the dropdown or the document). */
export function RecordSummary({ kind, id, testid }: { kind: RecKind; id: string; testid?: string }) {
  const { idx, can, branchesAllowed, server } = useApp()
  const cache = useMemo(() => previewCache(), [])
  const ctx: PreviewCtx = useMemo(() => ({ idx, can, branches: branchesAllowed, fmtMoney: fmtAED, fmtQty, fmtDate }), [idx, can, branchesAllowed])
  const { res, retry } = useResult(ctx, cache, server, kind, id)
  if (!res.ok) return <Message reason={res.reason} retry={retry} testid={`${testid ?? 'rp-inline'}-error`} />
  const rec = res.rec
  const tab = rec.open && typeof location !== 'undefined' ? panelHref(rec.open as { kind: string } & Record<string, unknown>, { href: location.href, hash: location.hash }) : null
  return <div className="rp-inline" data-testid={testid} data-rec-id={id}>
    <div className="rp-head">
      <Avatar rec={rec} server={server} size={56} />
      <div className="rp-titles">
        <span className="rp-kind">{t(rec.kindLabel)}</span>
        <b className="rp-name">{rec.name}</b>
        <span className="rp-sub"><span className="rp-code">{rec.code}</span><span className={`rp-status rp-st-${rec.status.tone}`}>{t(rec.status.label)}</span></span>
      </div>
    </div>
    {rec.description && <RichView className="rp-full-desc" text={rec.description} />}
    {rec.sections.map(sec => <section key={sec.id} className="rp-sec" data-testid={testid ? `${testid}-${sec.id}` : undefined}>
      <h3>{t(sec.title)}</h3>
      {sec.rows.length ? <dl className="rp-rows">{sec.rows.map((f, i) => <div key={f.label + i}><dt>{t(f.label)}</dt><dd><Value f={f} /></dd></div>)}</dl> : null}
      {sec.note && <p className="rp-note">{t(sec.note)}</p>}
    </section>)}
    {tab && <a className="rp-view" href={tab} target="_blank" rel="noopener" data-testid={testid ? `${testid}-open` : undefined}><ExternalLink size={15} aria-hidden /> {t('Open full record')}</a>}
  </div>
}

function Message({ reason, retry, testid }: { reason: keyof typeof MSG; retry: () => void; testid: string }) {
  return <div className="rp-msg" data-testid={testid} data-reason={reason} role={reason === 'loading' ? 'status' : undefined} aria-busy={reason === 'loading' || undefined}>
    {reason === 'loading' && <span className="rp-spin" aria-hidden="true" />}{t(MSG[reason])}
    {reason === 'error' && <> <button type="button" className="link" onClick={retry} data-testid={`${testid}-retry`}>{t('Try again')}</button></>}
  </div>
}

function DetailsPanel({ p, ctx, cache, server, onOpenFull }: { p: Panel; ctx: PreviewCtx; cache: Cache; server: boolean; onOpenFull: (r: RecordPreview) => void }) {
  const { res, retry } = useResult(ctx, cache, server, p.kind, p.id)
  const ref = useRef<HTMLElement>(null)
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => { head.current?.focus({ preventScroll: true }) }, [p.kind, p.id])
  const rec = res.ok ? res.rec : null
  const go = (id: string) => ref.current?.querySelector(`#rp-sec-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  return createPortal(
    <aside ref={ref} className="rp-panel" role="dialog" aria-modal="false" aria-labelledby="rp-panel-title" data-testid="record-details" data-rec={recAttr(p.kind, p.id)}>
      <header className="rp-panel-head">
        {rec && <Avatar rec={rec} server={server} size={48} />}
        <div className="rp-titles">
          {rec && <span className="rp-kind">{t(rec.kindLabel)}</span>}
          <h2 id="rp-panel-title" ref={head} tabIndex={-1}>{rec ? rec.name : t('Details')}</h2>
          {rec && <span className="rp-sub"><span className="rp-code">{rec.code}</span><span className={`rp-status rp-st-${rec.status.tone}`}>{t(rec.status.label)}</span></span>}
        </div>
        <button type="button" className="rp-close big" onClick={() => closeDetails()} aria-label={t('Close details')} data-testid="rp-panel-close"><X size={20} aria-hidden /></button>
      </header>
      {rec && rec.sections.length > 1 && <nav className="rp-jump" aria-label={t('Sections')}>{rec.sections.map(s => <button key={s.id} type="button" onClick={() => go(s.id)}>{t(s.title)}</button>)}</nav>}
      <div className="rp-panel-body">
        {!res.ok && <Message reason={res.reason} retry={retry} testid="rp-panel-error" />}
        {rec && <>
          {rec.description && <section className="rp-sec" aria-labelledby="rp-sec-desc-h"><h3 id="rp-sec-desc-h">{t('Description')}</h3><RichView className="rp-full-desc" testid="rp-full-desc" text={rec.description} /></section>}
          {rec.sections.map(s => <section key={s.id} id={`rp-sec-${s.id}`} className="rp-sec" data-testid={`rp-sec-${s.id}`} aria-labelledby={`rp-sec-${s.id}-h`}>
            <h3 id={`rp-sec-${s.id}-h`}>{t(s.title)}</h3>
            {s.rows.length ? <dl className="rp-rows">{s.rows.map((f, i) => <div key={f.label + i}><dt>{t(f.label)}</dt><dd><Value f={f} /></dd></div>)}</dl> : null}
            {s.note && <p className="rp-note">{t(s.note)}</p>}
          </section>)}
        </>}
      </div>
      <footer className="rp-panel-foot">
        {rec?.open && <button type="button" className="btn" onClick={() => onOpenFull(rec)} data-testid="rp-open-full"><ExternalLink size={15} aria-hidden /> {t('Open full record')}</button>}
        {rec?.open && <OpenInNewWindow spec={rec.open} text />}
        <button type="button" className="btn btn-primary" onClick={() => closeDetails()} data-testid="rp-panel-done">{t('Close')}</button>
      </footer>
    </aside>, document.body)
}

/* ---------- cut-off text ---------- */
const CUT_SCOPE = 'td, th, .ellipsis, .truncate, .chip, .pill, .badge, .kpi-label, .kpi-sub, .item-cell-name, .item-cell-code, .doc-party, .crumb, .tab, .seg button, .card-title'
const isCut = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2 && getComputedStyle(el).webkitLineClamp !== 'none'
/** 30 Dec (client): the full name on pointing also for a dropdown and a text box. A box naming a customer, supplier or item
 *  always gives its chosen name; any other one only when its words do not fit. Never while it is being typed in. */
let boxCtx: CanvasRenderingContext2D | null = null
function boxWords(el: HTMLElement): string {
  if (el === document.activeElement && !(el instanceof HTMLSelectElement)) return ''
  if (el instanceof HTMLSelectElement) {
    const text = el.value ? (el.selectedOptions[0]?.text ?? '').trim() : ''
    if (!text || el.multiple) return ''
    if (el.dataset.recKind || 'longName' in el.dataset) return text
    const cs = getComputedStyle(el); boxCtx ??= document.createElement('canvas').getContext('2d')
    if (!boxCtx) return ''
    boxCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    return boxCtx.measureText(text).width > el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 16 ? text : ''
  }
  if (el instanceof HTMLTextAreaElement) return el.readOnly || el.scrollHeight > el.clientHeight + 2 ? el.value.trim().slice(0, 400) : ''
  if (el instanceof HTMLInputElement && /^(text|search|email|url|tel)$/.test(el.type)) return el.scrollWidth > el.clientWidth + 1 ? el.value.trim().slice(0, 400) : ''
  return ''
}
/** A name in a plain list cell (not a link): all its words are in the cell, and pointing at it gives them on their own too. */
const nameCell = (el: HTMLElement) => { const td = el.closest<HTMLElement>('td.col-name'); return td && !el.closest('button, a, [title]') ? td : null }
/** The element under the pointer whose words are cut off with "…" and that has no hover text of its own. */
function truncated(el: HTMLElement): HTMLElement | null {
  if (el.closest(EDITABLE) || el.closest('[title]')) return null
  let x: HTMLElement | null = el
  for (let i = 0; x && i < 3; i++, x = x.parentElement) {
    if (!x.matches(CUT_SCOPE) && getComputedStyle(x).textOverflow !== 'ellipsis') continue
    const text = (x.textContent ?? '').trim()
    if (text && text.length < 400 && getComputedStyle(x).textOverflow === 'ellipsis' && isCut(x)) return x
  }
  return null
}
function CutTip({ anchor, text }: { anchor: HTMLElement; text: string }) {
  const { ref, style } = usePlaced(anchor)
  return createPortal(<div ref={ref} className="rp-tip" role="tooltip" style={style} data-testid="cut-tip">{text}</div>, document.body)
}
