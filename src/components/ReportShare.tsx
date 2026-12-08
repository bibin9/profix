/* PDF, Excel and WhatsApp on every report, next to Help above the page. */
import { useState } from 'react'
import { FileSpreadsheet, FileText, MessageCircle, Send } from 'lucide-react'
import { useApp } from '../lib/store'
import { LIBRARY } from '../reports/builder'
import { fileStem, readReport, reportXlsx, whatsAppLink, whatsAppText, type ShareReport } from '../lib/share'
import { downloadBytes } from '../lib/xlsx'
import { fmtDate, today } from '../lib/util'
import { Btn, Modal } from './ui'

const NOT_REPORTS = new Set(['help', 'assist', 'approvals', 'library', 'home'])
/** Every Reports screen, and every screen All Reports points at in another module. */
const REPORT_PAGES = new Set(LIBRARY.flatMap(a => a.reports.flatMap(r => 'page' in r.target ? [r.target.page.join(':')] : [])))
export const isReportPage = (module: string, page?: string) => module === 'reports' ? !NOT_REPORTS.has(page ?? 'insights') : REPORT_PAGES.has(`${module}:${page ?? 'home'}`)

/** True where the page already has the PDF / Excel / WhatsApp bar with Excel, so a separate Export CSV button would repeat it. */
export function useExcelBar() {
  const { route, can } = useApp()
  return isReportPage(route.module, route.page) && can('reports', 'export')
}

function useReport() {
  const { idx, prefs } = useApp()
  return (): ShareReport => {
    const main = document.getElementById('main') ?? document.body
    const title = main.querySelector('.page-anim h1')?.textContent?.trim() || document.title
    const own = main.querySelector('.page-anim .print-header > div:last-child')?.textContent?.trim()
    const branch = prefs.branch === 'all' ? 'All branches' : idx.branches.get(prefs.branch)?.name ?? ''
    return readReport(main.querySelector('.page-anim') ?? main, title, [own || branch, `printed ${fmtDate(today())}`].filter(Boolean).join(' · '), idx.data.company.legalName)
  }
}

export function ReportShare() {
  const { toast, can, idx } = useApp()
  const read = useReport()
  const [wa, setWa] = useState<{ r: ShareReport; text: string; phone: string; attach: boolean } | null>(null)
  const canExport = can('reports', 'export')
  const excel = (r = read()) => {
    if (!r.tables.length) { toast('err', 'There is no table on this report to export. Change the filters so it shows some rows.'); return null }
    const bytes = reportXlsx(r); const name = `${fileStem(r.title, today())}.xlsx`
    return { bytes, name }
  }
  const toExcel = () => { const f = excel(); if (!f) return; downloadBytes(f.name, f.bytes); toast('ok', `Exported ${f.name}.`) }
  const toPdf = () => { toast('info', 'Choose "Save as PDF" as the printer to save the report as a PDF.'); setTimeout(() => window.print(), 150) }
  const openWa = () => { const r = read(); setWa({ r, text: whatsAppText(r), phone: '', attach: true }) }
  const send = async () => {
    if (!wa) return
    const f = wa.attach ? excel(wa.r) : null
    // phones and tablets: share the file straight into WhatsApp
    const file = f && typeof File !== 'undefined' ? new File([f.bytes as BlobPart], f.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) : null
    if (file && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], text: wa.text, title: wa.r.title }); setWa(null); return } catch { /* cancelled: fall back to the link */ }
    }
    if (f) downloadBytes(f.name, f.bytes)
    window.open(whatsAppLink(wa.text, wa.phone), '_blank', 'noopener')
    toast('ok', f ? `WhatsApp opened with the summary. ${f.name} is downloaded: attach it in the chat.` : 'WhatsApp opened with the summary.')
    setWa(null)
  }
  const phones = [...new Map([...idx.data.customers, ...idx.data.suppliers].filter(p => p.phone && !p.internal).map(p => [p.phone, `${p.contact || p.name} · ${p.name}`])).entries()]
  return (
    <span className="report-share" role="group" aria-label="Share this report" data-testid="report-share">
      <button onClick={toPdf} title="Print or save as PDF" data-testid="share-pdf"><FileText size={14} /> PDF</button>
      {canExport && <button onClick={toExcel} title="Download as an Excel workbook" data-testid="share-excel"><FileSpreadsheet size={14} /> Excel</button>}
      {canExport && <button onClick={openWa} className="wa" title="Send on WhatsApp" data-testid="share-whatsapp"><MessageCircle size={14} /> WhatsApp</button>}
      {wa && <Modal title={`Send "${wa.r.title}" on WhatsApp`} onClose={() => setWa(null)} actions={<>
        <Btn onClick={() => setWa(null)}>Cancel</Btn>
        <Btn variant="primary" icon={<Send size={15} />} onClick={send} data-testid="wa-send">Open WhatsApp</Btn></>}>
        <label className="field"><span className="field-label">To (mobile with country code, or leave blank to choose in WhatsApp)</span>
          <input list="wa-phones" value={wa.phone} onChange={e => setWa({ ...wa, phone: e.target.value })} placeholder="+971 50 123 4567" data-testid="wa-phone" />
          <datalist id="wa-phones">{phones.map(([p, n]) => <option key={p} value={p}>{n}</option>)}</datalist></label>
        <label className="field"><span className="field-label">Message</span>
          <textarea rows={10} value={wa.text} onChange={e => setWa({ ...wa, text: e.target.value })} data-testid="wa-text" /></label>
        <label className="check"><input type="checkbox" checked={wa.attach} onChange={e => setWa({ ...wa, attach: e.target.checked })} data-testid="wa-attach" /> Attach the report as an Excel file</label>
        <p className="small muted">On a phone or tablet the file goes straight into the chat. On a computer WhatsApp opens with the message and the file is downloaded for you to attach. For a PDF, click PDF and choose Save as PDF.</p>
      </Modal>}
    </span>
  )
}

/** A heading for the printed page, for reports that do not print their own. */
export function ReportPrintHead() {
  const { idx } = useApp()
  return <div className="share-print-head"><div className="print-brand">{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfix</div><div>Printed {fmtDate(today())}</div></div>
}
