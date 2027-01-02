/* Preview, Print, Export (Excel, PDF, CSV, HTML in one menu), WhatsApp, Email and Full screen on every report, next to Help
   above the page. Preview and Print are the Report Explorer's own, so a report looks the same on paper wherever it is opened. */
import { NameInput } from './NameInput'
import { RichText } from './RichText'
import { PrintBrand } from './PrintBrand'
import { tAttr } from '../lib/i18n'
import { t, tf } from '../lib/i18n'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { FieldLabel } from './FieldHelp'
import { Eye, Mail, MessageCircle, Printer, Send, Share2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { LIBRARY } from '../reports/reportBuilder'
import { forPdf, reportStem, reportHtml, reportXlsx, whatsAppLink, whatsAppText, type ShareReport } from '../lib/share'
import { canShareFiles, canShareFromComputer, pdfFile, sharePdf, touchDevice } from '../lib/docPdf'
import { useDocPdf } from '../lib/useDocPdf'
import { printedHtml } from '../lib/printDoc'
import { downloadBytes } from '../lib/xlsx'
import { fmtDate, today } from '../lib/util'
import { Btn, Modal } from './ui'
import { ExportMenu } from './ExportMenu'
import { FullViewButton } from './FullView'
import { readPage } from '../reports/explorer/readPage'
import { ReportPreview, useSaveReport } from '../reports/explorer/ReportPreview'
import { EmailSend } from './EmailDoc'
import { useExportActions, useNoReportYet, useOnReportBar, useScreenReport, usePageExportOverride, usePageWhatsApp, type ExportFormat } from '../lib/exportActions'
import { partyOnPage } from '../lib/exportActions'

/** UX review 11 Dec, problem 6: the Report Library is a list of reports, so Export and WhatsApp wait until one is open. */
const NOT_REPORTS = new Set(['help', 'assist', 'approvals', 'library', 'home', 'report-hub', 'report-explorer'])
/** Every Reports screen, and every screen All Reports points at in another module. */
const REPORT_PAGES = new Set(LIBRARY.flatMap(a => a.reports.flatMap(r => 'page' in r.target ? [r.target.page.join(':')] : [])))
export const isReportPage = (module: string, page?: string) => module === 'reports' ? !NOT_REPORTS.has(page ?? 'insights') : REPORT_PAGES.has(`${module}:${page ?? 'home'}`)

/** Dashboards: cards and charts, not a table. They print as the screen they are, and have no page to preview. */
const DASHBOARDS = new Set(['home', 'insights', 'overview', 'mis', 'my-dashboards', 'dashboards', 'sales', 'purchase', 'inventory', 'finance', 'hr', 'production', 'crm'])
export const isDashboard = (module: string, page?: string) => page === 'home' || !page || (module === 'reports' && DASHBOARDS.has(page))

/** Reports whose rows come first (1 Jan, reportLean.css). All Reports also points at screens where work is done (stock, bank,
 *  RFQs, work orders): those keep their own layout. */
const FULL_REPORTS = new Set(['finance:balance-sheet', 'finance:balances', 'finance:cancelled-invoices', 'finance:cash-flow', 'finance:cash-vat', 'finance:corporate-tax', 'finance:cost-centres', 'finance:financial-statements',
  'finance:ledger', 'finance:monthly-ageing', 'finance:payables-ageing', 'finance:payables-due', 'finance:pnl', 'finance:purchase-register', 'finance:statements', 'finance:trial-balance', 'finance:vat', 'finance:vat-transactions',
  'procurement:grn-register', 'procurement:last-rates', 'procurement:register', 'sales:cash-collection', 'sales:commission-reports', 'sales:daily-sales', 'sales:last-rates', 'sales:pending-deliveries', 'sales:register', 'sales:salesman-reports'])
export const rowsFirst = (module: string, page?: string) => module === 'reports' ? isReportPage(module, page) && !isDashboard(module, page) && page !== 'builder' : FULL_REPORTS.has(`${module}:${page}`)

/** True where the page already has the Export / WhatsApp bar with Excel, so a separate export or WhatsApp button would repeat it. */
export function useExcelBar() {
  const { route, can } = useApp()
  return isReportPage(route.module, route.page) && can('reports', 'export')
}

export function ReportShare() {
  const { can, idx, prefs, route, defaultPage, toast } = useApp()
  const read = useScreenReport()
  const [wa, setWa] = useState<WaReport | null>(null), [mail, setMail] = useState<WaReport | null>(null)
  const canExport = can('reports', 'export')
  // the page's own files (for example the report builder's formatted Excel) win; the rest are read off the screen
  const page = usePageExportOverride(), ownWa = usePageWhatsApp()
  const fromScreen = useExportActions(read)
  const pick = (f: ExportFormat) => { if (page?.has.includes(f)) page.pick(f); else if (f === 'pdf' && !onScreen) { const r = sheet(); if (r.tables.length) { toast('info', 'Choose "Save as PDF" as the printer to save it as a PDF.'); paper.print(r) } else fromScreen(f) } else fromScreen(f) }
  const files = canExport || page?.allow
  // the report on its page: the same preview, columns and paper as in the Report Explorer
  const onScreen = isDashboard(route.module, route.page ?? defaultPage(route.module))
  const paper = useSaveReport()
  const [preview, setPreview] = useState<ShareReport | null>(null)
  const sheet = () => {
    const main = document.getElementById('main') ?? document.body, root = main.querySelector<HTMLElement>('.page-anim') ?? main
    const r: ShareReport = { ...readPage(root, { name: (root.querySelector('.print-header h1') ?? root.querySelector('h1'))?.textContent?.trim() || document.title, said: page?.subtitle || page?.read?.().subtitle, branch: prefs.branch === 'all' ? t('All branches') : idx.branches.get(prefs.branch)?.name ?? '', company: idx.data.company.legalName }), ...(partyOnPage() ? { party: partyOnPage() } : {}) }
    return page?.paper?.(r) ?? r
  }
  const show = () => { const r = sheet(); if (r.tables.length) setPreview(r); else toast('err', 'There is nothing to export on this screen yet. Change the filters so it shows some rows.') }
  // a report whose figures are not in a table prints as it is on the screen
  const print = () => { const r = onScreen ? null : sheet(); if (r?.tables.length) paper.print(r); else window.print() }
  const openWa = () => setWa(reportForWhatsApp(read, page?.read, page?.print, page?.subtitle, page?.paper ? r => pdfPage({ ...page.paper!(r), logo: idx.data.company.logo }) : undefined))
  if (useNoReportYet()) return null
  return (
    <span className="report-share" role="group" aria-label={t('Share this report')} data-testid="report-share">
      {!onScreen && <button onClick={show} title={tAttr('Preview')} data-testid="share-preview"><Eye size={14} aria-hidden /> {t('Preview')}</button>}
      <button onClick={print} title={tAttr('Print')} data-testid="share-print"><Printer size={14} aria-hidden /> {t('Print')}</button>
      <ExportMenu bar formats={files ? ['excel', 'pdf', 'csv', 'html'] : ['pdf']} onPick={pick} testid="share-export" />
      {canExport && <button onClick={ownWa ?? openWa} className="wa" title={tAttr('Send on WhatsApp')} data-testid="share-whatsapp"><MessageCircle size={14} /> WhatsApp</button>}
      {/* 29 Dec (Delmon's required reports, "Send by Email"): the same report by email, as a PDF and an Excel file */}
      {canExport && <button onClick={() => setMail(reportForWhatsApp(read, page?.read, page?.print, page?.subtitle, page?.paper ? r => pdfPage({ ...page.paper!(r), logo: idx.data.company.logo }) : undefined))} title={tAttr('Send this report by email')} data-testid="share-email"><Mail size={14} /> {t('Email')}</button>}
      <FullViewButton testid="share-full" said="bar" />
      {preview && createPortal(<ReportPreview r={preview} formats={files ? ['excel', 'pdf', 'csv', 'html'] : ['pdf']} onWhatsApp={canExport ? r => setWa(paper.wa(r)) : undefined} onClose={() => setPreview(null)} />, document.body)}
      {wa && <ReportWaPopup of={wa} onClose={() => setWa(null)} />}
      {mail && <ReportEmailPopup of={mail} onClose={() => setMail(null)} />}
    </span>
  )
}

/** What goes to WhatsApp: the message, and the report the files are made from. */
export interface WaReport { text: string; r: ShareReport; /** the page's own printed page, where it has one */ html?: string
  /** the Report Explorer: its own paper as the PDF, sent on its own (Excel is a tick away) */ make?: (html: string, title: string) => Promise<Uint8Array> }
/** The report as it would print: a list shown 50 rows at a time gives every row, not only the page on the screen. */
function reportForWhatsApp(screen: () => ShareReport, own?: (() => ShareReport) | null, print?: (() => void) | null, /** the period and filters, where the page says them itself */ said?: string, /** the page of a report that adds to its paper (subtotals, notes); the Excel file keeps the plain list */ paper?: (r: ShareReport) => string): WaReport {
  window.dispatchEvent(new Event('beforeprint'))
  const seen = (() => { try { const r = screen(); return said ? { ...r, subtitle: said } : r } finally { window.dispatchEvent(new Event('afterprint')) } })()
  const html = print ? printedHtml(print) : paper ? paper(own?.() ?? seen) : ''
  return { text: whatsAppText(seen), r: own?.() ?? seen, ...(html ? { html } : {}) }
}
const pdfPage = (r: ShareReport) => reportHtml(forPdf(r))

/** The report by email: the same popup as a document's, with the Excel file beside the PDF. */
function ReportEmailPopup({ of: { r, html }, onClose }: { of: WaReport; onClose: () => void }) {
  const { idx, user } = useApp()
  const stem = reportStem(idx.data.company, r, today())
  const [draft] = useState(() => ({ to: '', subject: `${r.title} · ${idx.data.company.name}`, attachment: `${stem}.pdf`,
    body: [t('Hello,'), '', `${tf('Please find attached the report {name}.', { name: r.title })}${r.subtitle ? `\n${r.subtitle}` : ''}`, '', t('Regards,'), user.name, idx.data.company.name].join('\n') }))
  return <EmailSend draft={draft} pdf={() => html ?? pdfPage({ ...r, logo: idx.data.company.logo })} onClose={onClose}
    report={{ title: r.title, excelName: `${stem}.xlsx`, excel: () => (r.tables.length ? reportXlsx(r) : null) }} />
}

/** The popup: who to, the message, and the report as a PDF, an Excel file or both. */
export function ReportWaPopup({ of: { r, html, make, text: first }, onClose }: { of: WaReport; onClose: () => void }) {
  const { toast, idx } = useApp()
  const phoneHere = touchDevice()
  // 28 Dec: the PDF is ticked from the start. A phone hands only the PDF to WhatsApp (its share sheet refuses Excel files), so there Excel is a choice
  const [wa, setWa] = useState({ text: first, phone: '', attach: !phoneHere && !make, attachPdf: true })
  const pdf = useDocPdf(() => html ?? pdfPage({ ...r, logo: idx.data.company.logo }), r.title, make)
  const stem = reportStem(idx.data.company, r, today()), pdfName = `${stem}.pdf`
  const excel = () => {
    if (!r.tables.length) { toast('err', 'There is no table on this report to export. Change the filters so it shows some rows.'); return null }
    return { bytes: reportXlsx(r), name: `${stem}.xlsx` }
  }
  const send = async () => {
    const f = wa.attach ? excel() : null, p = wa.attachPdf && pdf.bytes ? { bytes: pdf.bytes, name: pdfName } : null
    // phones and tablets: share the file straight into WhatsApp
    const file = f && typeof File !== 'undefined' ? new File([f.bytes as BlobPart], f.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) : null
    const pFile = p && typeof File !== 'undefined' ? pdfFile(p.bytes, p.name) : null
    const all = [file, pFile].filter((x): x is File => !!x)
    const give = !all.length ? null : canShareFiles(all) ? all : pFile && canShareFiles([pFile]) ? [pFile] : null
    if (give) {
      try {
        await navigator.share({ files: give, text: wa.text, title: r.title })
        // the share sheet took the PDF only: the Excel file is kept on the phone
        if (f && file && !give.includes(file)) { downloadBytes(f.name, f.bytes); toast('ok', tf('The PDF went into WhatsApp. {file} is in your downloads.', { file: f.name })) }
        onClose(); return
      } catch (e) { if ((e as Error)?.name === 'AbortError') return /* closed without sending: the popup stays; anything else falls back to the link */ }
    }
    if (f) downloadBytes(f.name, f.bytes)
    if (p) downloadBytes(p.name, p.bytes, 'application/pdf')
    window.open(whatsAppLink(wa.text, wa.phone), '_blank', 'noopener')
    toast('ok', f && p ? tf('WhatsApp opened with the summary. {a} and {b} are downloaded: attach them in the chat.', { a: f.name, b: p.name })
      : f || p ? tf('WhatsApp opened with the summary. {file} is downloaded: attach it in the chat.', { file: (f ?? p)!.name }) : 'WhatsApp opened with the summary.')
    onClose()
  }
  const direct = wa.attachPdf && !!pdf.bytes && canShareFromComputer(pdfFile(pdf.bytes, pdfName))
  const share = () => void sharePdf({ bytes: pdf.bytes!, name: pdfName, text: wa.text }).then(x => { if (x === 'shared') onClose(); else if (x === 'failed') toast('err', t('This computer could not share the file. Open WhatsApp and attach it there.')) })
  const phones = [...new Map([...idx.data.customers, ...idx.data.suppliers].filter(p => p.phone && !p.internal).map(p => [p.phone, `${p.contact || p.name} · ${p.name}`])).entries()]
  // drawn on the page itself, not inside the small bar it opens from, so its buttons and text keep their own look
  return createPortal(<Modal testid="report-wa-popup" title={tf('Send "{name}" on WhatsApp', { name: r.title })} onClose={onClose} actions={<>
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn variant="primary" icon={<Send size={15} />} onClick={send} disabled={wa.attachPdf && pdf.state === 'making'} data-testid="wa-send">{t('Open WhatsApp')}</Btn>
        {direct && <Btn icon={<Share2 size={15} />} onClick={share} title={t('Opens this computer’s share window with the PDF: choose WhatsApp there')} data-testid="wa-share">{t('Share PDF')}</Btn>}</>}>
        <label className="field"><FieldLabel text="To (mobile with country code, or leave blank to choose in WhatsApp)" />
          <NameInput list="wa-phones" value={wa.phone} onChange={e => setWa({ ...wa, phone: e.target.value })} placeholder="+971 50 123 4567" data-testid="wa-phone" />
          <datalist id="wa-phones">{phones.map(([p, n]) => <option key={p} value={p}>{n}</option>)}</datalist></label>
        <label className="field"><FieldLabel text="Message" />
          <RichText format="whatsapp" rows={10} value={wa.text} onChange={text => setWa(x => ({ ...x, text }))} data-testid="wa-text" /></label>
        <label className="check"><input type="checkbox" checked={wa.attach} onChange={e => setWa({ ...wa, attach: e.target.checked })} data-testid="wa-attach" /> {t('Attach the report as an Excel file')}</label>
        {pdf.state !== 'failed' && <label className="check"><input type="checkbox" checked={wa.attachPdf} onChange={e => setWa({ ...wa, attachPdf: e.target.checked })} data-testid="wa-attach-pdf" /> {t('Attach the report as a PDF file')}{pdf.state === 'making' ? <span className="muted small" data-testid="wa-pdf-making"> ({t('preparing…')})</span> : null}</label>}
        <p className="small muted">{t('On a phone or tablet the file goes straight into the chat. On a computer WhatsApp opens with the message and the file is downloaded for you to attach.')}{pdf.state === 'failed' ? ` ${t('For a PDF, click Export, then PDF, and choose Save as PDF.')}` : ''}</p>
      </Modal>, document.body)
}

/** The same popup from a printed screen without the bar above it (a count sheet, the year-end page): beside its Print button.
 *  Where the bar is shown its WhatsApp button sends the page, so nothing is added here. */
export function PageWhatsApp({ testid = 'page-wa' }: { testid?: string }) {
  const bar = useOnReportBar(), read = useScreenReport()
  const [wa, setWa] = useState<WaReport | null>(null)
  if (bar) return null
  return <><Btn icon={<MessageCircle size={16} />} className="btn-wa" onClick={() => setWa(reportForWhatsApp(read))} data-testid={testid}>WhatsApp</Btn>
    {wa && <ReportWaPopup of={wa} onClose={() => setWa(null)} />}</>
}

/** The company's heading and logo on a printed screen (reports, count sheet, VAT return, trade papers…), where the screen prints none of its own. */
export function ReportPrintHead() {
  const { idx } = useApp()
  return <div className="share-print-head"><PrintBrand>{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfixs</PrintBrand><div>Printed {fmtDate(today())}</div></div>
}
