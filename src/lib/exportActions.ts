/* One Export button on every screen: it opens a short menu with Excel, PDF, CSV and HTML (9 Dec 2026).
   Any format a screen does not build itself is made from what the screen shows (its tables), the same way the report
   bar always has. On report pages the bar above the page holds the only Export button, and the page hands it its own
   files (for example the report builder's formatted Excel) through usePageExport. Elsewhere usePageExport shows the
   button in the page. The button itself is ExportMenu in components/ExportMenu.tsx. */
import { createElement, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { useApp } from './store'
import { readReport, reportStem, reportCsv, reportHtml, reportXlsx, type ShareReport } from './share'
import { downloadBytes } from './xlsx'
import { downloadText, fmtDate, today } from './util'
import { ExportMenu } from '../components/ExportMenu'
import { isReportPage, rowsFirst } from '../components/ReportShare'

export type ExportFormat = 'excel' | 'pdf' | 'csv' | 'html'
export const ALL_FORMATS: ExportFormat[] = ['excel', 'pdf', 'csv', 'html']
export type ExportHandlers = Partial<Record<ExportFormat, () => void>>

/** True where the bar above the page is shown, so the page's Export button lives there. */
export function useOnReportBar() {
  const { route, defaultPage } = useApp()
  return isReportPage(route.module, route.page ?? defaultPage(route.module))
}

/** True on a report (1 Jan): its name, tabs and buttons stand in one slim line, its rows come right under the filters, and its
 *  totals and charts come after the rows (components/reportLean.css). Dashboards and working screens keep their own look. */
export function useLeanReport() {
  const { route, defaultPage } = useApp()
  return rowsFirst(route.module, route.page ?? defaultPage(route.module))
}

/** Reads the open screen (its title and every table on the page, not menus or side panels) into a report. */
export function useScreenReport() {
  const { idx, prefs } = useApp()
  return (): ShareReport => {
    const main = document.getElementById('main') ?? document.body
    const title = main.querySelector('.page-anim h1')?.textContent?.trim() || document.title
    const own = main.querySelector('.page-anim .print-header > div:last-child')?.textContent?.trim()
    const branch = prefs.branch === 'all' ? 'All branches' : idx.branches.get(prefs.branch)?.name ?? ''
    return { ...readReport(main.querySelector('.page-anim') ?? main, title, [own || branch, `printed ${fmtDate(today())}`].filter(Boolean).join(' · '), idx.data.company.legalName), ...(pageParty ? { party: pageParty } : {}) }
  }
}

/** Builds every format the screen did not give from the report read off the screen. */
export function useExportActions(read: () => ShareReport, own: ExportHandlers = {}) {
  const { toast, idx } = useApp()
  const withTables = (): ShareReport | null => {
    const r = read()
    if (!r.tables.length) { toast('err', 'There is nothing to export on this screen yet. Change the filters so it shows some rows.'); return null }
    return r
  }
  const name = (r: ShareReport, ext: string) => `${reportStem(idx.data.company, r, today())}.${ext}`
  const make: Record<ExportFormat, () => void> = {
    excel: () => { const r = withTables(); if (!r) return; const n = name(r, 'xlsx'); downloadBytes(n, reportXlsx(r)); toast('ok', `Exported ${n}.`) },
    pdf: () => { toast('info', 'Choose "Save as PDF" as the printer to save it as a PDF.'); setTimeout(() => window.print(), 150) },
    csv: () => { const r = withTables(); if (!r) return; const n = name(r, 'csv'); downloadText(n, reportCsv(r)); toast('ok', `Exported ${n}.`) },
    html: () => { const r = withTables(); if (!r) return; const n = name(r, 'html'); downloadText(n, reportHtml({ ...r, logo: idx.data.company.logo }), 'text/html;charset=utf-8'); toast('ok', `Exported ${n}.`) },
  }
  return (f: ExportFormat) => (own[f] ?? make[f])()
}

/* A page's own files, handed to the Export button in the bar above report pages. */
interface PageExport { pick: (f: ExportFormat) => void; has: ExportFormat[]; allow: boolean; /** the page's own printed page, for the PDF on WhatsApp */ print: (() => void) | null; /** every row of the report, where the page builds it itself */ read: (() => ShareReport) | null; /** the period and filters shown, for the page's heading */ subtitle?: string; /** what the page adds to its report on paper: groups with subtotals, notes, the Arabic name */ paper: ((r: ShareReport) => ShareReport) | null }
let current: PageExport | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const usePageExportOverride = () => useSyncExternalStore(subscribe, () => current, () => null)

/* A page about one customer has its own WhatsApp message (number, balance, PDF): the bar's WhatsApp button opens that one. */
let ownWa: (() => void) | null = null
export const usePageWhatsApp = () => useSyncExternalStore(subscribe, () => ownWa, () => null)
export function useOwnWhatsApp(open: (() => void) | null) {
  const fn = useRef(open)
  useLayoutEffect(() => { fn.current = open })
  const on = !!open
  useLayoutEffect(() => { if (!on) return; const f = () => fn.current?.(); ownWa = f; emit(); return () => { if (ownWa === f) { ownWa = null; emit() } } }, [on])
}

/* A page about one customer or supplier (a statement of account): its files say whose they are (2 Jan). */
let pageParty = ''
export const partyOnPage = () => pageParty
export function usePartyOnPage(name = '') {
  useLayoutEffect(() => { pageParty = name; return () => { if (pageParty === name) pageParty = '' } }, [name])
}

/* A report page that shows no report yet (the report builder's first page): there is nothing to export or send, so the bar hides both buttons. */
let noReport = false
export const useNoReportYet = () => useSyncExternalStore(subscribe, () => noReport, () => false)
export function useNothingToExport() { useLayoutEffect(() => { noReport = true; emit(); return () => { noReport = false; emit() } }, []) }

/**
 * A screen's Export button. On a report page (the bar above the page has the Export button) it hands the screen's own
 * files to that button and returns nothing, so the screen keeps one Export button. Elsewhere it returns the button.
 * `allow` is who may export here, as the screen decided before (for example only roles that may export reports).
 * `read` reads the screen into tables for the formats the screen does not build itself.
 */
export function usePageExport({ own = {}, allow, read, onBar, testid, print, subtitle, paper }: { own?: ExportHandlers; allow: boolean; read?: () => ShareReport; onBar: boolean; testid?: string; /** what the page's own Print or PDF button prints */ print?: () => void; /** the period and filters shown, for the heading of the report's page */ subtitle?: string; /** what this screen adds to its report on paper */ paper?: (r: ShareReport) => ShareReport }): ReactNode {
  const screen = useScreenReport()
  const ref = useRef({ own, read: read ?? screen, print, paper })
  useLayoutEffect(() => { ref.current = { own, read: read ?? screen, print, paper } })
  const prints = !!print, reads = !!read, papers = !!paper
  const has = (Object.keys(own) as ExportFormat[]).sort().join(',')
  useEffect(() => {
    if (!onBar) return
    const me: PageExport = { pick: f => { ref.current.own[f]?.() }, has: has ? has.split(',') as ExportFormat[] : [], allow, print: prints ? () => ref.current.print?.() : null, read: reads ? () => ref.current.read() : null, subtitle, paper: papers ? r => ref.current.paper?.(r) ?? r : null }
    current = me; emit()
    return () => { if (current === me) { current = null; emit() } }
  }, [onBar, allow, has, prints, reads, papers, subtitle])
  const run = useExportActions(() => ref.current.read(), own)
  if (onBar || !allow) return null
  return createElement(ExportMenu, { formats: ALL_FORMATS, onPick: run, testid })
}
