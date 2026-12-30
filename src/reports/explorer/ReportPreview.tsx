/* The report on paper before it is saved: the whole page in a popup, with PDF, Excel, CSV, HTML and Print below it.
   Every file is made from the page shown. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Code2, FileSpreadsheet, FileText, MessageCircle, Printer, Table2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { isRtl, t, tAttr, tf } from '../../lib/i18n'
import { downloadText, fmtDate, today } from '../../lib/util'
import { downloadBytes } from '../../lib/xlsx'
import { fileStem, reportCsv, whatsAppText, type ShareReport } from '../../lib/share'
import type { ExportFormat } from '../../lib/exportActions'
import { Btn, Modal } from '../../components/ui'
import { forPdf, type WaReport } from '../../components/ReportShare'
import { isWide, paperHtml, paperXlsx, rowCount } from './paper'
import { PDF_MAX, paperPdf } from './paperPdf'

/** Prints a page in a frame of its own; the browser's Save as PDF takes a report of any length. */
function printPage(html: string) {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;inset:auto 0 0 auto'
  f.srcdoc = html
  f.onload = () => { const w = f.contentWindow!; w.onafterprint = () => f.remove(); w.focus(); w.print(); setTimeout(() => f.remove(), 120_000) }
  document.body.appendChild(f)
}

export function useSaveReport() {
  const { idx, toast, user } = useApp()
  const [busy, setBusy] = useState(false)
  const company = idx.data.company
  const page = (r: ShareReport, bare = false) => paperHtml(r, company, { rtl: isRtl(), none: t('No rows'), printed: [tf('Printed {date}', { date: fmtDate(today()) }), user.name, `${rowCount(r)} ${t(rowCount(r) === 1 ? 'row' : 'rows')}`].join(' · ') }, bare)
  const pageOf = (n: number, of: number) => `${t('Page')} ${n} / ${of}`
  const save = async (f: ExportFormat, r: ShareReport) => {
    const name = `${fileStem(r.title, today())}.${f === 'excel' ? 'xlsx' : f}`
    if (f === 'pdf') {
      if (rowCount(r) > PDF_MAX) { toast('info', 'This report is long. Choose "Save as PDF" as the printer to save every row.'); printPage(page(r)); return }
      setBusy(true)
      try { downloadBytes(name, await paperPdf(page(r, true), r.title, pageOf), 'application/pdf') }
      catch { toast('err', 'The PDF could not be made. Use Print and choose Save as PDF.'); return }
      finally { setBusy(false) }
    }
    else if (f === 'excel') downloadBytes(name, paperXlsx(r, company))
    else if (f === 'csv') downloadText(name, reportCsv(r))
    else downloadText(name, page(r), 'text/html;charset=utf-8')
    toast('ok', tf('Exported {name}.', { name }))
  }
  /** The report for WhatsApp: a short summary as the message, and the same PDF as Export makes. */
  const wa = (r: ShareReport): WaReport => ({ text: whatsAppText(r), r, html: page(forPdf(r), true), make: (html, title) => paperPdf(html, title, pageOf) })
  return { save, busy, page, wa, print: (r: ShareReport) => printPage(page(r)) }
}

export function ReportPreview({ r, formats, onWhatsApp, onClose }: { r: ShareReport; formats: ExportFormat[]; /** nothing for a role that may not export */ onWhatsApp?: () => void; onClose: () => void }) {
  const { save, busy, page, print } = useSaveReport()
  const html = useMemo(() => page(r), [r]) // eslint-disable-line react-hooks/exhaustive-deps -- the page as it was when the preview opened
  // the paper at its own width, made smaller to fit a phone
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null)
  const [size, setSize] = useState({ w: isWide(r) ? 1123 : 794, h: 600 }), [room, setRoom] = useState(0)
  useLayoutEffect(() => { const el = box.current!, go = () => setRoom(el.clientWidth); go(); const o = new ResizeObserver(go); o.observe(el); return () => o.disconnect() }, [])
  const loaded = () => { const d = frame.current?.contentDocument; if (!d) return; setSize(s => { const w = Math.max(s.w, d.documentElement.scrollWidth); return { w, h: s.h } }); requestAnimationFrame(() => setSize(s => ({ ...s, h: Math.max(d.body?.scrollHeight ?? 0, Math.round(isWide(r) ? 794 : 1123)) }))) }
  const k = room ? Math.min(1, room / size.w) : 1
  const btn = (f: ExportFormat, label: string, Ic: typeof FileText) => formats.includes(f) && <Btn key={f} variant={f === 'pdf' ? 'primary' : undefined} icon={<Ic size={16} />} disabled={busy} onClick={() => void save(f, r)} data-testid={`xp-save-${f}`}>{f === 'pdf' && busy ? t('Making the PDF…') : label}</Btn>
  return <Modal title="Report preview" onClose={onClose} back="Back to report" testid="xp-preview-box" actions={<div className="xp-saves">
    {btn('pdf', 'PDF', FileText)}{btn('excel', 'Excel', FileSpreadsheet)}{btn('csv', 'CSV', Table2)}{btn('html', 'HTML', Code2)}
    {onWhatsApp && <Btn className="btn-wa" icon={<MessageCircle size={16} />} onClick={onWhatsApp} title={tAttr('Send on WhatsApp')} data-testid="xp-save-whatsapp">WhatsApp</Btn>}
    <Btn icon={<Printer size={16} />} onClick={() => print(r)} data-testid="xp-print">{t('Print')}</Btn></div>}>
    <div className="xp-desk" ref={box}><div className="xp-paper" style={{ width: size.w * k, height: size.h * k }}>
      <iframe ref={frame} title={r.title} srcDoc={html} sandbox="allow-same-origin" onLoad={loaded} style={{ width: size.w, height: size.h, transform: `scale(${k})` }} data-testid="xp-paper" /></div></div>
  </Modal>
}
