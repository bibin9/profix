/* The one Export button: a short menu with Excel, PDF, CSV and HTML (9 Dec 2026). What each format does is in
   lib/exportActions.ts. */
import { tAttr } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Code2, Download, FileSpreadsheet, FileText, Table2 } from 'lucide-react'
import { cx } from '../lib/util'
import { t } from '../lib/i18n'
import { ALL_FORMATS, useExportActions, usePageExport, type ExportFormat, type ExportHandlers } from '../lib/exportActions'
import type { ShareReport } from '../lib/share'

const FORMATS = [
  { id: 'excel', label: 'Excel', hint: 'Excel workbook (.xlsx), numbers kept as numbers', icon: FileSpreadsheet },
  { id: 'pdf', label: 'PDF', hint: 'Print or save as PDF', icon: FileText },
  { id: 'csv', label: 'CSV', hint: 'Comma-separated file (.csv), opens in Excel', icon: Table2 },
  { id: 'html', label: 'HTML', hint: 'Web page (.html) that opens in any browser', icon: Code2 },
] as const

/** The Export button and its menu. `formats` lists the formats this user may take. */
export function ExportMenu({ formats, onPick, bar, testid = 'export' }: { formats: ExportFormat[]; onPick: (f: ExportFormat) => void; bar?: boolean; testid?: string }) {
  // where the menu opens: fixed on screen, under the button, or above it when the button is near the bottom (a side
  // panel's footer), and never past either edge, so it is not cut off inside a panel or on a phone
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const open = !!pos
  const box = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const toggle = () => {
    if (pos) { setPos(null); return }
    const r = box.current!.getBoundingClientRect()
    const w = 180, h = 12 + Math.max(1, formats.length) * 38
    const top = r.bottom + 6 + h > window.innerHeight && r.top - 6 - h > 0 ? r.top - 6 - h : r.bottom + 6
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))
    setPos({ top, left })
  }
  useEffect(() => {
    if (!open) return
    const close = () => setPos(null)
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); box.current?.querySelector('button')?.focus() } }
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key, true)
    window.addEventListener('resize', close); window.addEventListener('scroll', close, true)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true) }
  }, [open])
  if (!formats.length) return null
  return (
    <span className={cx('export-menu popover-anchor', bar && 'in-bar')} ref={box}>
      <button type="button" className={bar ? 'export-trigger' : 'btn btn-default export-trigger'} aria-haspopup="menu" aria-expanded={open} onClick={toggle} data-testid={testid}>
        <Download size={bar ? 14 : 16} aria-hidden /> {t('Export')} <ChevronDown size={13} aria-hidden /></button>
      {pos && createPortal(<div ref={pop} className="popover export-pop" role="menu" aria-label={tAttr('Export as')} style={{ position: 'fixed', top: pos.top, left: pos.left, insetInlineEnd: 'auto' }} data-testid={`${testid}-menu`}>
        {FORMATS.filter(f => formats.includes(f.id)).map(f => <button key={f.id} type="button" role="menuitem" className="export-item" title={f.hint}
          onClick={() => { setPos(null); onPick(f.id) }} data-testid={`${testid}-${f.id}`}><f.icon size={15} aria-hidden /><span>{f.label}</span></button>)}
      </div>, document.body)}
    </span>)
}

/** The Export button inside a side panel or document, where there is no bar above the page. Every format is offered. */
export function ExportButton({ own, read, testid }: { own?: ExportHandlers; read: () => ShareReport; testid?: string }) {
  const run = useExportActions(read, own)
  return <ExportMenu formats={ALL_FORMATS} onPick={run} testid={testid} />
}

/** usePageExport as an element, for a screen that builds its files after an early return. */
export function PageExport(props: Parameters<typeof usePageExport>[0]) {
  return <>{usePageExport(props)}</>
}
