/* Export (Excel, PDF, CSV, HTML in one menu) and WhatsApp on every report, next to Help above the page. */
import { useState } from 'react'
import { FieldLabel } from './FieldHelp'
import { MessageCircle, Send } from 'lucide-react'
import { useApp } from '../lib/store'
import { LIBRARY } from '../reports/builder'
import { fileStem, reportXlsx, whatsAppLink, whatsAppText, type ShareReport } from '../lib/share'
import { downloadBytes } from '../lib/xlsx'
import { fmtDate, today } from '../lib/util'
import { Btn, Modal } from './ui'
import { ExportMenu } from './ExportMenu'
import { useExportActions, useScreenReport, usePageExportOverride, type ExportFormat } from '../lib/exportActions'

/** UX review 11 Dec, problem 6: the Report Library is a list of reports, so Export and WhatsApp wait until one is open. */
const NOT_REPORTS = new Set(['help', 'assist', 'approvals', 'library', 'home', 'report-hub'])
/** Every Reports screen, and every screen All Reports points at in another module. */
const REPORT_PAGES = new Set(LIBRARY.flatMap(a => a.reports.flatMap(r => 'page' in r.target ? [r.target.page.join(':')] : [])))
export const isReportPage = (module: string, page?: string) => module === 'reports' ? !NOT_REPORTS.has(page ?? 'insights') : REPORT_PAGES.has(`${module}:${page ?? 'home'}`)

/** True where the page already has the Export / WhatsApp bar with Excel, so a separate export button would repeat it. */
export function useExcelBar() {
  const { route, can } = useApp()
  return isReportPage(route.module, route.page) && can('reports', 'export')
}

export function ReportShare() {
  const { toast, can, idx } = useApp()
  const read = useScreenReport()
  const [wa, setWa] = useState<{ r: ShareReport; text: string; phone: string; attach: boolean } | null>(null)
  const canExport = can('reports', 'export')
  const excel = (r = read()) => {
    if (!r.tables.length) { toast('err', 'There is no table on this report to export. Change the filters so it shows some rows.'); return null }
    const bytes = reportXlsx(r); const name = `${fileStem(r.title, today())}.xlsx`
    return { bytes, name }
  }
  // the page's own files (for example the report builder's formatted Excel) win; the rest are read off the screen
  const page = usePageExportOverride()
  const fromScreen = useExportActions(read)
  const pick = (f: ExportFormat) => { if (page?.has.includes(f)) page.pick(f); else fromScreen(f) }
  const files = canExport || page?.allow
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
      <ExportMenu bar formats={files ? ['excel', 'pdf', 'csv', 'html'] : ['pdf']} onPick={pick} testid="share-export" />
      {canExport && <button onClick={openWa} className="wa" title="Send on WhatsApp" data-testid="share-whatsapp"><MessageCircle size={14} /> WhatsApp</button>}
      {wa && <Modal title={`Send "${wa.r.title}" on WhatsApp`} onClose={() => setWa(null)} actions={<>
        <Btn onClick={() => setWa(null)}>Cancel</Btn>
        <Btn variant="primary" icon={<Send size={15} />} onClick={send} data-testid="wa-send">Open WhatsApp</Btn></>}>
        <label className="field"><FieldLabel text="To (mobile with country code, or leave blank to choose in WhatsApp)" />
          <input list="wa-phones" value={wa.phone} onChange={e => setWa({ ...wa, phone: e.target.value })} placeholder="+971 50 123 4567" data-testid="wa-phone" />
          <datalist id="wa-phones">{phones.map(([p, n]) => <option key={p} value={p}>{n}</option>)}</datalist></label>
        <label className="field"><FieldLabel text="Message" />
          <textarea rows={10} value={wa.text} onChange={e => setWa({ ...wa, text: e.target.value })} data-testid="wa-text" /></label>
        <label className="check"><input type="checkbox" checked={wa.attach} onChange={e => setWa({ ...wa, attach: e.target.checked })} data-testid="wa-attach" /> Attach the report as an Excel file</label>
        <p className="small muted">On a phone or tablet the file goes straight into the chat. On a computer WhatsApp opens with the message and the file is downloaded for you to attach. For a PDF, click Export, then PDF, and choose Save as PDF.</p>
      </Modal>}
    </span>
  )
}

/** A heading for the printed page, for reports that do not print their own. */
export function ReportPrintHead() {
  const { idx } = useApp()
  return <div className="share-print-head"><div className="print-brand">{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfix</div><div>Printed {fmtDate(today())}</div></div>
}
