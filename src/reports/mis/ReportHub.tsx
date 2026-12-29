/* Reports › Report library: every report in eight business categories, with what each one answers.
   Categories on the left, the reports of the chosen category in the middle, favourites, recents and
   definitions on the right. On a phone the categories become accordions. Nothing depends on hover. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { BookOpen, Boxes, Folder, Clock, Gauge, Kanban, Landmark, Percent, Search, ShoppingCart, Star, Truck, Users, Wand2, X } from 'lucide-react'
import { useApp } from '../../lib/store'
import { t } from '../../lib/i18n'
import { cx } from '../../lib/util'
import type { ModuleId } from '../../lib/types'
import { builderLink, openReport, builderStart, presetOpens, sourceById } from '../reportBuilder'
import { CATEGORIES, catOf, savedJustOpened, savedShownOnce, favourites, HUB_CAT, hubDistinct, hubEntries, hubSections, misView, needsSetup, noteRecent, openMisView, recents, toggleFavourite, type CatId, type HubEntry } from './catalog'
import { MisPage, ReportHead } from './ui'
import { SavedReports } from '../SavedReports'
import { SlideSide, useSlide } from '../../components/Slide'
import { useMedia } from '../../Shell'
import { matchSaved, seen } from '../savedReportList'
import { findReports } from '../../lib/reportSearch'

const ICON: Record<string, typeof Gauge> = { gauge: Gauge, cart: ShoppingCart, percent: Percent, truck: Truck, boxes: Boxes, landmark: Landmark, users: Users, kanban: Kanban }

export function ReportHub() {
  const { can, available, navigate, allPagesOf, user, idx } = useApp()
  const all = useMemo(() => hubEntries(), [])
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<CatId | 'favs' | 'saved'>(() => { const v = sessionStorage.getItem(HUB_CAT); return v === 'favs' || v === 'saved' ? v : catOf(v) })
  const [favs, setFavs] = useState(() => favourites(user.id))
  const [recent, setRecent] = useState(() => recents(user.id))
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  // the Reports menu's "More in this area" opens its tab, also when the library is already open
  useEffect(() => {
    const h = (ev: Event) => { const c = (ev as CustomEvent<string>).detail; setQ(''); setCat(c === 'saved' ? c : catOf(c)) }
    window.addEventListener('qanat-hub-cat', h); return () => window.removeEventListener('qanat-hub-cat', h)
  }, [])

  const ok = (m: ModuleId) => available(m) && can(m, 'view')
  const financeOk = available('finance') && can('finance', 'view')
  /** Whether this user may open the entry; a report they may not open is not listed at all. */
  const allowed = (e: HubEntry) => {
    const tg = e.target
    if ('mis' in tg) { const v = misView(tg.mis); return (ok('sales') || financeOk) && (!v?.finance || financeOk) }
    if ('page' in tg) {
      const [m, p] = tg.page
      if (m === 'reports' && p === 'mis') return financeOk
      if (m === 'reports' && p === 'profitability') return ok('sales') || financeOk
      return (m === 'reports' || ok(m)) && allPagesOf(m).some(x => x.id === p) && ok(e.module)
    }
    return ok(e.module) && presetOpens(tg, ok, idx.data)
  }
  const visible = useMemo(() => all.filter(allowed), [all, can, available]) // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map(visible.map(e => [e.id, e])), [visible])
  // PF8-010: a role that may open neither has no empty box here, and the pair is a named group
  const featured = (['mis-executive', 'mis-profit-hub'] as const).map(id => byId.get(id)).filter((e): e is HubEntry => !!e)
  // each report listed once in the tabs and in search (retest review 11 Dec); a folded entry still opens from favourites and recents
  const listable = useMemo(() => hubDistinct(visible), [visible])
  const counts = useMemo(() => { const c = new Map<string, number>(); for (const e of listable) c.set(e.cat, (c.get(e.cat) ?? 0) + 1); return c }, [listable])

  const open = (e: HubEntry) => {
    if ('later' in e.target) return
    noteRecent(user.id, e.id); setRecent(recents(user.id))
    const tg = e.target
    if ('mis' in tg) openMisView(tg.mis)
    else if ('page' in tg) navigate({ module: tg.page[0], page: tg.page[1] })
    else if ('preset' in tg) openReport({ ...tg.preset, name: e.name })
  }
  const star = (id: string) => setFavs(toggleFavourite(user.id, id))
  const pick = (c: CatId | 'favs' | 'saved') => { setCat(c); try { sessionStorage.setItem(HUB_CAT, c) } catch { /* ignore */ } }

  const left = useSlide('profix.library.areas'), right = useSlide('profix.library.shortcuts')
  const s = q.trim().toLowerCase()
  // round 4 (20 Dec): saved reports get a tab of their own, in folders, where they can be moved, renamed or removed
  const savedAll = seen(idx.data.customReports, user.id).filter(r => ok(sourceById(r.source)?.module ?? 'reports'))
  const hasSaved = savedAll.length > 0 || seen(idx.data.reportFolders, user.id).length > 0
  // the Saved tab when its last report and folder are gone: Favourites, as before
  const view = cat === 'saved' && !hasSaved ? 'favs' : cat
  // one Saved reports panel at a time: the tab's on a wide screen, the fold's on a phone (each has its own buttons)
  const phone = useMedia('(max-width: 760px)')
  const savedFold = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!savedJustOpened() || !hasSaved) return
    // after the page change has put the new page at its top
    const id = setTimeout(() => { savedShownOnce(); if (phone) savedFold.current?.scrollIntoView({ block: 'start' }) }, 120)
    return () => clearTimeout(id)
  }, [hasSaved, phone])
  // 26 Dec: found word by word, in English and in the language on screen (lib/reportSearch)
  const listed = s ? findReports(listable, q, e => ({ name: `${e.name} ${t(e.name)}`, rest: `${e.what} ${t(e.what)} ${e.keywords ?? ''}` })) : view === 'favs' ? favs.map(id => byId.get(id)).filter((e): e is HubEntry => !!e) : listable.filter(e => e.cat === view)
  const curCat = CATEGORIES.find(c => c.id === view)
  // reports saved from the report builder: everyone's shared ones and this user's own private ones
  // a search finds them by their own name or their folder's, and lists them first among the results (25 Dec)
  const savedFound = matchSaved(savedAll, seen(idx.data.reportFolders, user.id), q)
  const savedShown = savedFound.reports
  const savedHit = !!s && (savedFound.reports.length > 0 || savedFound.folders.length > 0)
  const nFound = listed.length + (s ? savedFound.reports.length : 0)
  const savedResults = savedHit && <div className="hub-section" data-testid="hub-found-saved"><h3 className="hub-subject">{t('Saved reports')} <span className="n">{savedFound.reports.length}</span></h3><SavedReports q={q} ok={ok} embedded /></div>
  const foundWords = nFound || !savedHit ? `${nFound} ${t(nFound === 1 ? 'report found' : 'reports found')}` : `${savedFound.folders.length} ${t(savedFound.folders.length === 1 ? 'folder found' : 'folders found')}`
  const order: (CatId | 'favs' | 'saved')[] = ['favs', ...(hasSaved ? ['saved' as const] : []), ...CATEGORIES.map(c => c.id)]
  const onSaved = !s && view === 'saved'

  const onTabKey = (ev: KeyboardEvent, i: number) => {
    const n = order.length
    const go = (j: number) => { const k = (j + n) % n; pick(order[k]); tabs.current[k]?.focus() }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') { ev.preventDefault(); go(i + 1) }
    else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') { ev.preventDefault(); go(i - 1) }
    else if (ev.key === 'Home') { ev.preventDefault(); go(0) }
    else if (ev.key === 'End') { ev.preventDefault(); go(n - 1) }
  }

  const item = (e: HubEntry) => {
    const later = 'later' in e.target
    // no "New" badge (UAT review 11 Dec): no report carries the date it was added, so none can be told apart as new
    const tag = needsSetup(e) ? <span className="hub-tag need" data-testid={`hub-needs-${e.id}`}>{t('Needs setup')}</span>
      : e.readiness === 'limited' ? <span className="hub-tag limited">{t('Limited')}</span>
      : 'preset' in e.target ? <span className="hub-tag">{t('Builder')}</span> : null
    const fav = favs.includes(e.id)
    return (
      <li key={e.id} className="hub-item">
        <button type="button" className="hub-open" onClick={() => open(e)} disabled={later} data-testid={`hub-${e.id}`}
          title={e.needs && t(e.needs)}>
          <b>{t(e.name)} {tag}</b>
          <span className="d">{t(e.what)}</span>
          {e.needs && <span className="d hub-needs">{t(e.needs)}</span>}
          {e.also?.length ? <span className="d hub-also" data-testid={`hub-also-${e.id}`}>{t('Also listed as')}: {e.also.map(n => t(n)).join(', ')}</span> : null}
        </button>
        <button type="button" className="hub-star" aria-pressed={fav} aria-label={`${t(fav ? 'Remove from favourites' : 'Add to favourites')}: ${t(e.name)}`} onClick={() => star(e.id)} data-testid={`hub-star-${e.id}`}>
          <Star size={16} fill={fav ? 'currentColor' : 'none'} aria-hidden />
        </button>
      </li>
    )
  }
  /** A tab's reports by subject, so near-duplicates sit together under one heading; reports that need setup come last. */
  // 29 Dec: a button for each section above them; it shows that section alone, and All brings the rest back
  const [only, setOnly] = useState<Partial<Record<string, string>>>({})
  const sectionId = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const sections = (list: HubEntry[], c: string) => {
    const all = hubSections(list), on = all.some(x => x.subject === only[c]) ? only[c] : undefined
    const chip = (label: string, n: number, h?: string) => <button key={h ?? ''} type="button" className="hub-chip" aria-pressed={on === h} onClick={() => setOnly(o => ({ ...o, [c]: h }))} data-testid={`hub-only-${h ? sectionId(h) : 'all'}`}>{t(label)} <span className="n">{n}</span></button>
    return <>
      {all.length > 2 && <div className="hub-chips" role="group" aria-label={t('Sections')}>{chip('All', list.length)}{all.map(x => chip(x.subject, x.entries.length, x.subject))}</div>}
      {all.filter(x => !on || x.subject === on).map(x => <div key={x.subject || '-'} className="hub-section" data-testid={`hub-section-${x.subject ? sectionId(x.subject) : 'all'}`}>
    {x.subject && <h3 className={cx('hub-subject', x.entries.every(needsSetup) && 'need')}>{t(x.subject)} <span className="n">{x.entries.length}</span></h3>}
    <ul className="hub-items">{x.entries.map(item)}</ul></div>)}
    </>
  }
  const catButton = (c: CatId | 'favs' | 'saved', i: number) => {
    const meta = c === 'favs' || c === 'saved' ? null : CATEGORIES.find(x => x.id === c)!
    const Ic = meta ? ICON[meta.icon] ?? BookOpen : c === 'saved' ? Folder : Star
    const n = c === 'favs' ? favs.filter(id => byId.has(id)).length : c === 'saved' ? savedAll.length : counts.get(c) ?? 0
    if (c !== 'favs' && c !== 'saved' && !n) return null
    return (
      <button key={c} type="button" role="tab" id={`hub-tab-${c}`} aria-selected={!s && view === c} aria-controls="hub-panel" tabIndex={view === c ? 0 : -1}
        ref={el => { tabs.current[i] = el }} className="hub-cat" onClick={() => { setQ(''); pick(c) }} onKeyDown={ev => onTabKey(ev, i)} data-testid={`hub-cat-${c}`}>
        <span className="ic"><Ic size={16} aria-hidden /></span>{t(meta ? meta.label : c === 'saved' ? 'Saved reports' : 'Favourites')}<span className="n">{n}</span>
      </button>
    )
  }

  return (
    <MisPage className="hub-page" testid="report-hub">
      <ReportHead eyebrow="Reports" title="Report library" tone="teal"
        what="Every report, grouped by the business question it answers. Star the ones you use; recently opened reports are kept on the right."
        actions={<button type="button" className="mis-btn" onClick={builderStart} data-testid="lib-builder"><Wand2 size={15} aria-hidden /> {t('Report builder')}</button>} />
      <label className="hub-search">
        <Search size={17} aria-hidden />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Search every report: name, purpose or keyword…')} aria-label={t('Search reports')} data-testid="hub-search" />
        {q && <button type="button" className="hub-star" aria-label={t('Clear search')} onClick={() => setQ('')}><X size={15} aria-hidden /></button>}
      </label>

      {!s && featured.length > 0 && (
        <div className="hub-featured" role="group" aria-label={t('Featured')}>
          {featured.map(e => (
            <button key={e.id} type="button" className={cx('hub-feature', e.id === 'mis-executive' ? 'navy' : 'teal')} onClick={() => open(e)} data-testid={`hub-featured-${e.id}`}>
              <span className="ic" aria-hidden>{e.id === 'mis-executive' ? <Gauge size={20} /> : <Percent size={20} />}</span>
              <span><b>{t(e.name)}</b><span className="d">{t(e.what)}</span></span>
            </button>))}
        </div>
      )}

      <div className={cx('hub', left.off && 'hub-l-off', right.off && 'hub-r-off')}>
        <SlideSide s={left} label="Report areas" away="Slide the report areas away" back="Slide the report areas back" testid="hub-areas"><nav className="hub-cats" role="tablist" aria-orientation="vertical" aria-label={t('Report categories')}>
          {order.map((c, i) => c === 'favs' ? <div key="f">{catButton(c, i)}<div className="hub-sep" /></div> : catButton(c, i))}
        </nav></SlideSide>

        <section className="hub-list" id="hub-panel" role="tabpanel" aria-labelledby={s || left.off ? undefined : `hub-tab-${view}`} aria-label={s ? t('Search results') : left.off ? t(onSaved ? 'Saved reports' : curCat?.label ?? 'Favourites') : undefined} data-testid="hub-panel">
          <div className="hub-list-head">
            <h2>{s ? foundWords : onSaved ? t('Saved reports') : t(curCat?.label ?? 'Favourites')}</h2>
            <p>{s ? t('Matching the name, purpose or keywords.') : onSaved ? t('Reports saved from the report builder, by folder. Move, rename or remove them here.') : curCat ? t(curCat.blurb) : t('Reports you starred, in the order you starred them.')}</p>
          </div>
          {!phone && savedResults}
          {onSaved ? (!phone && <SavedReports q="" ok={ok} embedded />) : listed.length ? (s || view === 'favs' ? <ul className="hub-items">{listed.map(item)}</ul> : sections(listed, view))
            : savedHit ? null : <p className="mis-empty-line" data-testid="hub-empty">{s ? t('No report matches. Try a shorter word, or build one in the report builder.') : view === 'favs' ? t('No favourites yet. Use the star next to a report to keep it here.') : t('No reports here for your role.')}</p>}
        </section>

        {/* phone: every category as an accordion */}
        <div className="hub-acc" data-testid="hub-accordion">
          {!s && hasSaved && <details ref={savedFold} className="hub-acc-saved" open={cat === 'saved'} onToggle={ev => { if ((ev.target as HTMLDetailsElement).open) pick('saved') }} data-testid="hub-acc-saved">
            <summary>{t('Saved reports')}<span className="n">{savedAll.length}</span></summary>
            {cat === 'saved' && phone && <SavedReports q="" ok={ok} embedded />}
          </details>}
          {phone && savedResults}
          {s ? <ul className="hub-items">{listed.map(item)}</ul> : CATEGORIES.filter(c => counts.get(c.id)).map(c => (
            <details key={c.id} open={c.id === cat} onToggle={ev => { if ((ev.target as HTMLDetailsElement).open) pick(c.id) }}>
              <summary>{t(c.label)}<span className="n">{counts.get(c.id)}</span></summary>
              {sections(listable.filter(e => e.cat === c.id), c.id)}
            </details>))}
        </div>

        <SlideSide s={right} end label="Shortcuts" away="Slide the shortcuts away" back="Slide the shortcuts back" testid="hub-shortcuts"><aside className="hub-aside" aria-label={t('Shortcuts')}>
          {savedShown.length > 0 && <div data-testid="hub-saved">
            <h3><BookOpen size={13} aria-hidden /> {t('Saved reports')}</h3>
            <ul>{savedShown.map(r => <li key={r.id}><button type="button" onClick={() => builderLink(r)} data-testid={`hub-saved-${r.name}`} title={`${sourceById(r.source)?.label ?? ''} · ${r.visibility === 'private' ? t('only you') : t('everyone')}`}>{r.name}</button>
              {r.visibility === 'private' && <span className="hub-tag" data-testid={`hub-private-${r.name}`}>{t('Only me')}</span>}</li>)}</ul>
          </div>}
          <div>
            <h3><Clock size={13} aria-hidden /> {t('Recently opened')}</h3>
            {recent.filter(id => byId.has(id)).length ? <ul>{recent.map(id => byId.get(id)).filter((e): e is HubEntry => !!e).map(e => <li key={e.id}><button type="button" onClick={() => open(e)} data-testid={`hub-recent-${e.id}`}>{t(e.name)}</button></li>)}</ul>
              : <p className="mis-empty-line">{t('Reports you open appear here.')}</p>}
          </div>
          <div>
            <h3><Star size={13} aria-hidden /> {t('Favourites')}</h3>
            {favs.filter(id => byId.has(id)).length ? <ul>{favs.map(id => byId.get(id)).filter((e): e is HubEntry => !!e).slice(0, 8).map(e => <li key={e.id}><button type="button" onClick={() => open(e)}>{t(e.name)}</button></li>)}</ul>
              : <p className="mis-empty-line">{t('None yet.')}</p>}
          </div>
          {/* Report builder: one entry, the button at the top of the page (UX review 11 Dec, problem 10) */}
          <dl className="hub-def">
            <dt>{t('Needs setup')}</dt><dd>{t('The books do not hold what this report needs yet; it opens with the exact data requirement instead of figures. Listed last in each area.')}</dd>
            <dt>{t('Limited')}</dt><dd>{t('Works, with a stated gap in the underlying data.')}</dd>
          </dl>
        </aside></SlideSide>
      </div>
    </MisPage>
  )
}
export default ReportHub
