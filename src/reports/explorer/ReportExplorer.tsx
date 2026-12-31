/* Reports › Report Explorer: folders of reports on one side, the report itself on the rest of the page, and nothing else.
   It has no reports of its own. A folder lists the reports of the Report Library, and the page beside it is the report's own
   screen with its filters, drawn as a plain report (explorer.css leaves out its cards, charts and buttons). Preview shows
   it on paper and saves it as PDF, Excel, CSV or HTML. The folders slide away and come back without closing the report. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Eye, FileText, MessageCircle, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { AtScreen, useApp, type Route } from '../../lib/store'
import { isRtl, t, tAttr } from '../../lib/i18n'
import { cx, fmtDate, fmtRange } from '../../lib/util'
import { ls } from '../../lib/tenants'
import { holdAddress, replaceScreen } from '../../lib/backTrail'
import { FS_TAB_KEY, insideOf } from '../../lib/oneHome'
import { findReports } from '../../lib/reportSearch'
import { readReport, type ShareReport } from '../../lib/share'
import { ALL_FORMATS, usePageExportOverride, type ExportFormat } from '../../lib/exportActions'
import { ExportMenu } from '../../components/ExportMenu'
import { FullViewButton } from '../../components/FullView'
import { Btn, EmptyState } from '../../components/ui'
import { useMedia } from '../../Shell'
import { useSlide } from '../../components/Slide'
import { holdSpec, sourceById } from '../reportBuilder'
import { holdMisView, noteRecent } from '../mis/catalog'
import { useReportAccess } from '../mis/access'
import { seen } from '../savedReportList'
import { explorerFolders, type FolderId, type XReport } from './folders'
import { ReportPreview, useSaveReport } from './ReportPreview'
import { ReportWaPopup, type WaReport } from '../../components/ReportShare'
import { ExplorerHostCtx, type ExplorerHost } from './host'
import './explorer.css'

const HOME = '#/reports/report-explorer'
const idInAddress = () => { const [m, p, id] = location.hash.replace(/^#\/?/, '').split('/'); return m === 'reports' && p === 'report-explorer' && id ? decodeURIComponent(id) : '' }

/** The screen a report is drawn by, told beforehand what to show there. */
function screenOf(r: XReport, asked?: Record<string, unknown>): Route {
  const tg = r.entry?.target
  if (r.saved) holdSpec(r.saved, true)
  else if (tg && 'preset' in tg) holdSpec({ ...tg.preset, name: r.name }, true)
  else if (tg && 'mis' in tg) { holdMisView(tg.mis, { where: [], split: true, ...asked }); return { module: 'reports', page: 'profitability' } }
  else if (tg && 'page' in tg) {
    const [module, page] = tg.page, inside = insideOf(module, page)
    if (!inside) return { module, page }
    try { ls.set(inside.key ?? FS_TAB_KEY, inside.tab) } catch { /* private mode */ }
    return { module: inside.module, page: inside.page }
  }
  return { module: 'reports', page: 'builder' }
}

/** What a sales report hands to its profitability report: kept here because the address change draws the Explorer afresh. */
let handed: { id: string; patch: Record<string, unknown> } | null = null

/** One report: its own screen, in its own place, on this page. */
function Sheet({ r, draw, asked }: { r: XReport; draw: (route: Route) => ReactNode; /** the dates and filters another report handed over */ asked?: Record<string, unknown> }) {
  const [route] = useState(() => screenOf(r, asked))
  return <AtScreen route={route}>{draw(route)}</AtScreen>
}

function FolderIcon({ open }: { open: boolean }) {
  return <svg className="xp-folder-ic" width="20" height="17" viewBox="0 0 20 17" aria-hidden>
    <path d="M1 3.2C1 2 1.9 1 3.1 1h4l2 2.2h7.8C18.100 3.2 19 4.100 19 5.300V14c0 1.100-.9 2-2.100 2H3.100C1.900 16 1 15.100 1 14z" fill="#ECC04B" stroke="#DCAE36" />
    <path d={open ? 'M3.600 7.200h15.200c.5 0 .8.4.7.9l-1.700 6.600c-.2.8-.9 1.300-1.700 1.300H2.300z' : 'M1 6.200h18V14c0 1.100-.9 2-2.100 2H3.100C1.900 16 1 15.100 1 14z'} fill="#F5C54D" stroke="#DCAE36" />
    {!open && <path d="M1.800 7.200h16.400" stroke="#FFE07B" />}
  </svg>
}

export function ReportExplorer({ draw }: { draw: (route: Route) => ReactNode }) {
  const { user, idx, prefs, can, toast } = useApp()
  const { ok, allowed } = useReportAccess()
  const folders = useMemo(() => explorerFolders(allowed, seen(idx.data.customReports, user.id).filter(r => ok(sourceById(r.source)?.module ?? 'reports'))), [idx.data, user.id, can]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => folders.flatMap(f => f.reports), [folders])
  const [id, setId] = useState(idInAddress)
  const report = all.find(r => r.id === id)
  const [open, setOpen] = useState<FolderId[]>(() => report ? [report.folder] : folders.slice(0, 1).map(f => f.id))
  const [q, setQ] = useState('')
  const phone = useMedia('(max-width: 900px)')
  const side = useSlide('profix.explorer.folders')
  // a phone opens on the folders, and on the report once one is chosen
  const [drawer, setDrawer] = useState(!report)
  const away = phone ? !drawer : side.off
  const hide = () => (phone ? setDrawer(false) : side.slide(true)), show = () => (phone ? setDrawer(true) : side.slide(false))

  // the report's own screen keeps its tab in the address; here the address stays the Explorer's
  useLayoutEffect(() => holdAddress(HOME), [])
  // a link, or Back, that names another report
  useEffect(() => { const h = () => { const x = idInAddress(); if (x) { setId(x); setDrawer(false) } }; window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h) }, [])
  // the builder or the profitability screen was opened by itself meanwhile, and showed something else: the report is drawn afresh on return
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let stale = false
    const mark = () => { stale = true }, back = () => { if (stale && location.hash.startsWith(HOME)) { stale = false; setTurn(n => n + 1) } }
    window.addEventListener('qanat-builder', mark); window.addEventListener('qanat-mis-nav', mark); window.addEventListener('hashchange', back)
    return () => { window.removeEventListener('qanat-builder', mark); window.removeEventListener('qanat-mis-nav', mark); window.removeEventListener('hashchange', back) }
  }, [])

  // Sales Profitability on a sales report: its profitability report opens here with the same dates and filters, and Back returns
  const [bar, setBar] = useState<HTMLElement | null>(null)
  useEffect(() => { if (handed && report?.id !== handed.id) handed = null }, [report?.id])
  const host = useMemo<ExplorerHost>(() => ({ bar, profit: (view, patch) => {
    const to = all.find(r => r.id === `mis-${view}`)
    if (!to) return false
    handed = { id: to.id, patch }; location.hash = `${HOME}/${to.id}`; window.scrollTo({ top: 0 })
    return true
  } }), [bar, all])
  const pick = (r: XReport) => {
    handed = null
    if (r.entry) noteRecent(user.id, r.id)
    setId(r.id); setDrawer(false)
    replaceScreen(`${HOME}/${encodeURIComponent(r.id)}`)
    window.scrollTo({ top: 0 })
  }
  // the folder of the report on the page is open, and its line in view
  const tree = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!report) return
    setOpen(o => o.includes(report.folder) ? o : [...o, report.folder])
    const at = requestAnimationFrame(() => { const row = tree.current?.querySelector<HTMLElement>('[aria-selected=true]'), box = tree.current; if (row && box && box.scrollHeight > box.clientHeight) { const a = row.getBoundingClientRect(), b = box.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - box.clientHeight / 3 } })
    return () => cancelAnimationFrame(at)
  }, [report?.id, away]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (f: FolderId) => setOpen(o => o.includes(f) ? o.filter(x => x !== f) : [...o, f])

  /* ---- the tree ---- */
  const s = q.trim()
  const found = useMemo(() => {
    if (!s) return folders
    const hit = new Set(findReports(all, s, r => { const f = folders.find(x => x.id === r.folder)!.label; return { name: `${r.name} ${t(r.name)}`, rest: `${r.what} ${t(r.what)} ${r.words} ${f} ${t(f)} ${r.section}` } }).map(r => r.id))
    return folders.map(f => ({ ...f, reports: f.reports.filter(r => hit.has(r.id)) })).filter(f => f.reports.length)
  }, [s, folders, all])
  const n = found.reduce((x, f) => x + f.reports.length, 0)
  const isOpen = (f: FolderId) => !!s || open.includes(f)
  const allOpen = folders.every(f => open.includes(f.id))
  const [at, setAt] = useState('')
  const stop = at || (report && isOpen(report.folder) ? report.id : found[0]?.id)
  const onKey = (e: KeyboardEvent) => {
    const rows = [...tree.current!.querySelectorAll<HTMLElement>('[role=treeitem]')], here = rows.indexOf(document.activeElement as HTMLElement), row = rows[here]
    if (!row) return
    const fwd = isRtl() ? 'ArrowLeft' : 'ArrowRight', bwd = isRtl() ? 'ArrowRight' : 'ArrowLeft', f = row.dataset.folder as FolderId | undefined
    const to = e.key === 'ArrowDown' ? rows[here + 1] : e.key === 'ArrowUp' ? rows[here - 1] : e.key === 'Home' ? rows[0] : e.key === 'End' ? rows.at(-1)
      : e.key === fwd && f ? (isOpen(f) ? rows[here + 1] : (toggle(f), row))
      : e.key === bwd ? (f ? (isOpen(f) && !s && toggle(f), row) : rows.slice(0, here).reverse().find(x => x.dataset.folder)) : undefined
    if (to) { e.preventDefault(); to.focus() }
  }

  /* ---- the report as tables, for the preview and the files ---- */
  const pane = useRef<HTMLDivElement>(null)
  // a table wider than the page is set tighter, names on two lines, so its last column is seen without scrolling
  useEffect(() => {
    const el = pane.current
    if (!el) return
    let at = 0, was = 0
    const fit = () => { for (const b of el.querySelectorAll<HTMLElement>('.table-wrap')) {
      b.removeAttribute('data-tight')
      if (!b.clientWidth || b.scrollWidth <= b.clientWidth + 1) continue
      // only long names go on two lines: a number, a date or a document number stays whole
      for (const c of b.querySelectorAll('tbody td:not(.num)')) c.toggleAttribute('data-long', (c.textContent?.length ?? 0) > 16)
      b.setAttribute('data-tight', '')
    } }
    const soon = () => { cancelAnimationFrame(at); at = requestAnimationFrame(fit) }
    const seen = new MutationObserver(soon), size = new ResizeObserver(() => { if (el.clientWidth !== was) { was = el.clientWidth; soon() } })
    seen.observe(el, { childList: true, subtree: true, characterData: true }); size.observe(el)
    return () => { cancelAnimationFrame(at); seen.disconnect(); size.disconnect() }
  }, [report?.id])
  const own = usePageExportOverride()
  const read = useCallback((): ShareReport => {
    // a list shown 50 rows at a time gives every row, as when it prints
    window.dispatchEvent(new Event('beforeprint'))
    try {
      const root = pane.current!, tab = root.querySelector('.fs-tabs [aria-selected=true]')?.textContent?.trim()
      // a report in tabs is named with the tab it shows: Financial Statements · Trial Balance
      const name = [report ? t(report.name) : '', tab && tab !== t('All') ? tab : ''].filter(Boolean).join(' · ')
      const said = [...root.querySelectorAll('.print-header > div')].map(x => x.textContent?.trim() ?? '')
      // the report says its own period and filters where it keeps them; otherwise they are read off its dates
      let line = own?.read?.().subtitle || said.find(x => x && !/^Printed|prepared in PROfix/i.test(x) && !x.includes('TRN ')) || ''
      line = line.split(' · ').filter(x => !/^printed /i.test(x)).join(' · ')
      if (!line) {
        const d = [...root.querySelectorAll<HTMLInputElement>('input[type=date]')].filter(x => x.offsetParent && x.value).slice(0, 2).map(x => x.value)
        line = [d.length === 2 ? fmtRange(d[0]!, d[1]!) : d[0] ? fmtDate(d[0]) : '', prefs.branch === 'all' ? t('All branches') : idx.branches.get(prefs.branch)?.name ?? ''].filter(Boolean).join(' · ')
      }
      const r = readReport(root, name, line, idx.data.company.legalName)
      return { ...r, tables: r.tables.map((x, i) => i || r.tables.length > 1 ? x : { ...x, caption: name }) }
    } finally { window.dispatchEvent(new Event('afterprint')) }
  }, [own, report, prefs.branch, idx])
  const [preview, setPreview] = useState<ShareReport | null>(null)
  const { save, busy, wa } = useSaveReport()
  const [sending, setSending] = useState<WaReport | null>(null)
  const withRows = (go: (r: ShareReport) => void) => {
    const r = read()
    if (!r.tables.length) { toast('err', 'There is nothing to export on this screen yet. Change the filters so it shows some rows.'); return }
    go(r)
  }
  const formats: ExportFormat[] = can('reports', 'export') ? ALL_FORMATS : ['pdf']

  return <div className={cx('xp', away && 'xp-away', phone && 'xp-phone', side.moving && `xp-${side.moving}`)} data-testid="report-explorer">
    {phone && drawer && report && <button type="button" className="xp-shade" aria-label={t('Hide the folders')} onClick={hide} />}
    {!away && <aside className="xp-side" aria-label={t('Report folders')} data-testid="xp-side" onKeyDown={e => { if (e.key === 'Escape' && phone && report) hide() }}>
      <div className="xp-side-head"><h2>{t('Reports')} <span className="n">{all.length}</span></h2>
        <button type="button" className="icon-btn" onClick={() => setOpen(allOpen ? [] : folders.map(f => f.id))} disabled={!!s} aria-label={t(allOpen ? 'Close all folders' : 'Open all folders')} title={t(allOpen ? 'Close all folders' : 'Open all folders')} data-testid="xp-all">{allOpen ? <ChevronsDownUp size={16} aria-hidden /> : <ChevronsUpDown size={16} aria-hidden />}</button>
        {(!phone || report) && <button type="button" className="icon-btn" onClick={hide} aria-label={t('Hide the folders')} title={t('Hide the folders')} data-testid="xp-hide"><PanelLeftClose size={16} aria-hidden className="slide-ic" /></button>}</div>
      <label className="xp-search"><Search size={15} aria-hidden />
        <input value={q} onChange={e => { setQ(e.target.value); setAt('') }} placeholder={t('Search reports')} aria-label={t('Search reports')} data-testid="xp-search" />
        {q && <button type="button" className="icon-btn" aria-label={t('Clear search')} onClick={() => setQ('')} data-testid="xp-search-clear"><X size={14} aria-hidden /></button>}</label>
      <div className="xp-tree" role="tree" aria-label={t('Report folders')} ref={tree} onKeyDown={onKey} data-testid="xp-tree">
        {found.map(f => <div key={f.id} role="none">
          <button type="button" role="treeitem" className="xp-folder" aria-expanded={isOpen(f.id)} aria-level={1} data-folder={f.id} tabIndex={stop === f.id ? 0 : -1} onFocus={() => setAt(f.id)} onClick={() => !s && toggle(f.id)} data-testid={`xp-folder-${f.id}`}>
            {isOpen(f.id) ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden className="slide-ic" />}<FolderIcon open={isOpen(f.id)} /><span className="xp-name">{t(f.label)}</span><span className="n">{f.reports.length}</span></button>
          {isOpen(f.id) && <div role="group" className="xp-items">{f.reports.map((r, i) => <div key={r.id} role="none">
            {!s && r.section && r.section !== f.reports[i - 1]?.section && new Set(f.reports.map(x => x.section)).size > 1 && <div className="xp-section" role="none">{t(r.section)}</div>}
            <button type="button" role="treeitem" className="xp-item" aria-level={2} aria-selected={r.id === id} tabIndex={stop === r.id ? 0 : -1} onFocus={() => setAt(r.id)} onClick={() => pick(r)} title={r.what ? t(r.what) : undefined} data-testid={`xp-${r.id}`}>
              <FileText size={14} aria-hidden /><span className="xp-name">{r.saved ? r.name : t(r.name)}</span></button></div>)}</div>}
        </div>)}
        {!n && <p className="xp-none" data-testid="xp-none">{t('No report matches. Try a shorter word.')}</p>}
      </div>
      <div className="sr-only" aria-live="polite">{s ? `${n} ${t(n === 1 ? 'report found' : 'reports found')}` : ''}</div>
    </aside>}

    <section className="xp-main" aria-label={report ? (report.saved ? report.name : t(report.name)) : t('Report')}>
      {(report || away) && <header className="xp-head">
        {away && <button type="button" className="btn btn-default xp-show" onClick={show} aria-label={t('Show the folders')} title={t('Show the folders')} data-testid="xp-show"><PanelLeftOpen size={17} aria-hidden className="slide-ic" /><span>{t('Reports')}</span></button>}
        {report && <div className="xp-title"><h1 data-testid="xp-title">{report.saved ? report.name : t(report.name)}</h1>{report.what && <p>{t(report.what)}</p>}</div>}
        {report && <span className="xp-own" ref={setBar} data-testid="xp-own" />}
        {report && <div className="xp-acts">
          <Btn variant="primary" icon={<Eye size={16} />} onClick={() => withRows(setPreview)} data-testid="xp-preview">{t('Preview')}</Btn>
          <ExportMenu formats={formats} onPick={f => withRows(r => void save(f, r))} testid="xp-export" />
          {can('reports', 'export') && <Btn className="btn-wa" icon={<MessageCircle size={16} />} onClick={() => withRows(r => setSending(wa(r)))} title={tAttr('Send on WhatsApp')} aria-label="WhatsApp" data-testid="xp-whatsapp">WhatsApp</Btn>}
          <FullViewButton testid="xp-full" /></div>}
      </header>}
      {busy && <p className="xp-busy" role="status">{t('Making the PDF…')}</p>}
      {report ? <div className="xp-sheet" ref={pane} data-testid="xp-sheet"><ExplorerHostCtx.Provider value={host}><Sheet key={`${report.id}:${turn}`} r={report} draw={draw} asked={handed?.id === report.id ? handed.patch : undefined} /></ExplorerHostCtx.Provider></div>
        : <EmptyState art="search" title={id ? 'No access' : 'Choose a report'}>{t(id ? 'This report is not open to your role, or is no longer there. Choose another from the folders.' : 'Open a folder and choose a report. It fills this side of the page, ready to preview, print or export.')}</EmptyState>}
    </section>
    {preview && report && <ReportPreview r={preview} formats={formats} onWhatsApp={can('reports', 'export') ? () => setSending(wa(preview)) : undefined} onClose={() => setPreview(null)} />}
    {sending && <ReportWaPopup of={sending} onClose={() => setSending(null)} />}
  </div>
}
export default ReportExplorer
