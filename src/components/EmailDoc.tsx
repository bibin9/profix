import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { Mail, X, Eye, Paperclip, Download, Send } from 'lucide-react'
import { Btn, Field, PopupBack } from './ui'
import type { ModuleId, PermAction } from '../lib/types'
import { useDocPdf } from '../lib/useDocPdf'
import { canShareFile, canShareFiles, pdfFile, viewPdf } from '../lib/docPdf'
import { downloadBytes } from '../lib/xlsx'
import { t as tx, tAttr } from '../lib/i18n'
import { SERVER } from '../lib/server'
import { toPlain } from '../lib/richText'
import { RichText } from './RichText'
import { fillTemplate, mailLogOnServer, mailStatusOnServer, mailTemplatesOnServer, sendDocMailOnServer, sendReportMailOnServer, type MailDocType, type MailLogRow, type TemplateVars } from '../lib/mailServer'

/* BRD 20 Dec (BR-108), first step: Email beside WhatsApp on a document, with its PDF.
   PROfixs cannot send mail from the server yet (that needs the company's own mail account, BR-108), so:
   - on a phone or tablet the share sheet carries the PDF and the message together; the person picks their mail app;
   - on a computer the PDF downloads and the mail program opens with the address, subject and message filled in; the
     popup says to attach the downloaded PDF, because a mailto link cannot carry a file.
   onSent is called once the email was handed over, so the document can record that it went to the customer.
   21 Dec (stationery checklist 8.8, the second step): once an administrator has set up the company's mail account
   (Settings › Email Sending), Send emails it from PROfixs itself, from the company's address with the PDF attached.
   Opening the user's own email program stays beside it. A document passes doc to allow this. */

export interface EmailDraft { to: string; subject: string; body: string; attachment: string }

export function EmailButton({ draft, pdf, perm, testid, onSent, doc, vars }: { draft: () => EmailDraft; pdf?: () => string; perm?: [ModuleId, PermAction]; testid: string; onSent?: (to: string) => void; doc?: { type: MailDocType; id: string }
  /** BR-108: the document's values for the company's email template of this kind of document, when it has one */
  vars?: () => TemplateVars }) {
  const [open, setOpen] = useState(false)
  // the document's values, read once as the popup opens
  const [v, setV] = useState<TemplateVars | undefined>()
  return <>
    <Btn perm={perm} icon={<Mail size={16} />} onClick={() => { setV(vars?.()); setOpen(true) }} data-testid={testid}>Email</Btn>
    {open && <EmailSend draft={draft()} pdf={pdf} onClose={() => setOpen(false)} onSent={onSent} doc={doc} vars={v} />}
  </>
}

/** The Email popup. */
export function EmailSend({ draft, pdf: pdfHtml, onClose, onSent, doc, vars, report }: { /** 29 Dec: a report instead of a document: its title, and its Excel file to go with the PDF */ report?: { title: string; excelName: string; excel: () => Uint8Array | null }; draft: EmailDraft; pdf?: () => string; onClose: () => void; onSent?: (to: string) => void; doc?: { type: MailDocType; id: string }; vars?: TemplateVars }) {
  useBackLayer(onClose)
  const [to, setTo] = useState(draft.to)
  // BR-108: copies to other people at the customer or supplier (sent from PROfixs only)
  const [cc, setCc] = useState('')
  // BR-108: who this document was emailed to before, from PROfixs
  const [sentBefore, setSentBefore] = useState<MailLogRow[]>([])
  const [subject, setSubject] = useState(draft.subject)
  const [body, setBody] = useState(draft.body)
  const [done, setDone] = useState<null | 'shared' | 'opened' | 'sent'>(null)
  // the company's mail account, when an administrator has set it up: Send emails from PROfixs
  const [mail, setMail] = useState<{ ready: boolean; from: string | null } | null>(null)
  const [sending, setSending] = useState(false)
  const [sendErr, setSendErr] = useState('')
  const ofReport = !!report
  const [withPdf, setWithPdf] = useState(true), [withExcel, setWithExcel] = useState(true)
  useEffect(() => { if (SERVER && (doc || ofReport)) mailStatusOnServer().then(setMail, () => setMail({ ready: false, from: null })) }, [doc, ofReport])
  useEffect(() => { if (SERVER && doc) mailLogOnServer(doc.type, doc.id).then(setSentBefore, () => setSentBefore([])) }, [doc])
  // BR-108 point 6: the company's own wording for this kind of document, filled from the document, replaces the
  // standard text while nothing has been typed yet
  const [fromTemplate, setFromTemplate] = useState(false)
  useEffect(() => {
    if (!SERVER || !doc || !vars) return
    let live = true
    mailTemplatesOnServer().then(ts => {
      const t = ts.find(x => x.docType === doc.type)
      if (!live || !t) return
      setSubject(s => s === draft.subject ? fillTemplate(t.subject, vars) : s)
      setBody(b => b === draft.body ? fillTemplate(t.body, vars) : b)
      setFromTemplate(true)
    }, () => undefined)
    return () => { live = false }
  }, [doc?.type, doc?.id, vars, draft.subject, draft.body]) // eslint-disable-line react-hooks/exhaustive-deps
  const direct = (!!doc || ofReport) && !!mail?.ready
  // what a report's email carries (a document's is always its PDF)
  const files = () => { const x = report && withExcel ? report.excel() : null; return { pdf: withPdf && pdf.bytes ? { name: draft.attachment, bytes: pdf.bytes } : null, excel: x ? { name: report!.excelName, bytes: x } : null } }
  const attached = report ? [withPdf && draft.attachment, withExcel && report.excelName].filter(Boolean).join(', ') : draft.attachment
  const sendReport = async () => {
    const f = files(); if (!f.pdf && !f.excel) { setSendErr(tx('There is no table on this report to export. Change the filters so it shows some rows.')); return }
    setSending(true); setSendErr('')
    try { await sendReportMailOnServer({ title: report!.title, to: to.trim(), cc, subject, body, ...f }); setDone('sent') }
    catch (e) { setSendErr(e instanceof Error ? e.message : String(e)) }
    finally { setSending(false) }
  }
  const sendFromProfix = async () => {
    if (report) return sendReport()
    if (!pdf.bytes || !doc) return
    setSending(true); setSendErr('')
    try { await sendDocMailOnServer({ docType: doc.type, docId: doc.id, to: to.trim(), cc, subject, body, filename: draft.attachment, pdf: pdf.bytes }); setDone('sent'); onSent?.(to.trim()) }
    catch (e) { setSendErr(e instanceof Error ? e.message : String(e)) }
    finally { setSending(false) }
  }
  const pdf = useDocPdf(pdfHtml, draft.attachment.replace(/\.pdf$/i, ''))
  const okTo = to.split(/[,;]\s*/).filter(Boolean).every(a => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.trim()))
  const okCc = cc.split(/[,;]\s*/).filter(Boolean).every(a => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.trim()))
  const send = async () => {
    if (report) {
      const f = files(), list = [f.pdf && pdfFile(f.pdf.bytes, f.pdf.name), f.excel && new File([f.excel.bytes as BlobPart], f.excel.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })].filter((x): x is File => !!x)
      if (!list.length) { setSendErr(tx('There is no table on this report to export. Change the filters so it shows some rows.')); return }
      if (canShareFiles(list)) {
        try { await navigator.share({ files: list, title: subject, text: toPlain(body) }); setDone('shared'); return }
        catch (e) { if ((e as Error)?.name === 'AbortError') return }
      }
      if (f.pdf) downloadBytes(f.pdf.name, f.pdf.bytes, 'application/pdf')
      if (f.excel) downloadBytes(f.excel.name, f.excel.bytes)
      window.location.href = `mailto:${encodeURIComponent(to.trim()).replace(/%40/g, '@').replace(/%2C/g, ',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(toPlain(body))}`
      setDone('opened'); return
    }
    if (!pdf.bytes) return
    const file = pdfFile(pdf.bytes, draft.attachment)
    if (canShareFile(file)) {
      try { await navigator.share({ files: [file], title: subject, text: toPlain(body) }); setDone('shared'); onSent?.(to.trim()); return }
      catch (e) { if ((e as Error)?.name === 'AbortError') return }
    }
    downloadBytes(draft.attachment, pdf.bytes, 'application/pdf')
    window.location.href = `mailto:${encodeURIComponent(to.trim()).replace(/%40/g, '@').replace(/%2C/g, ',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(toPlain(body))}`
    setDone('opened'); onSent?.(to.trim())
  }
  return createPortal(
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }} data-testid="email-modal">
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal wa-modal modal-full" role="dialog" aria-modal="true" aria-label={tx('Send by email')}>
        <div className="wa-modal-head"><PopupBack onBack={onClose} /><h2><Mail size={18} aria-hidden /> {tx('Send by email')}</h2><button className="icon-btn" aria-label={tx('Close')} onClick={onClose}><X size={16} /></button></div>
        {!done ? <div className="modal-body">
          <div className="form-grid">
            <Field label="To" wide hint={to && !okTo ? <span className="bad-text">{tx('Check the email address, for example accounts@company.ae. Separate several with a comma.')}</span> : !to ? tx(ofReport ? 'Type the address the report goes to. Separate several with a comma.' : 'This customer has no email address saved. Type one here.') : undefined}>
              <input type="email" multiple value={to} onChange={e => setTo(e.target.value)} placeholder={tAttr('accounts@company.ae')} data-testid="email-to" autoFocus /></Field>
            {direct && <Field label="Cc" wide hint={cc && !okCc ? <span className="bad-text">{tx('Check the email address, for example accounts@company.ae. Separate several with a comma.')}</span> : tx('Optional: copies to other people. Separate several with a comma.')}>
              <input type="email" multiple value={cc} onChange={e => setCc(e.target.value)} placeholder={tAttr('manager@company.ae')} data-testid="email-cc" /></Field>}
            <Field label="Subject" wide><input value={subject} onChange={e => setSubject(e.target.value)} data-testid="email-subject" /></Field>
          </div>
          {fromTemplate && <p className="small muted" data-testid="email-from-template">{tx('Subject and message from the company\'s template for this kind of document.')}</p>}
          <Field label="Message" wide><RichText rows={6} maxLength={10000} value={body} onChange={setBody} data-testid="email-body" /></Field>
          <div className="wa-attach-pdf" data-testid="email-attach">
            {report && <label className="check"><input type="checkbox" checked={withExcel} onChange={e => setWithExcel(e.target.checked)} data-testid="email-with-excel" /> <span className="small">{tx('Excel file')}: <b>{report.excelName}</b></span></label>}
            {report ? <label className="check"><input type="checkbox" checked={withPdf} onChange={e => setWithPdf(e.target.checked)} data-testid="email-with-pdf" /> <span className="small">{tx('PDF file')}: <b>{draft.attachment}</b></span></label>
              : <span className="small"><Paperclip size={14} aria-hidden /> <b>{draft.attachment}</b></span>}
            {pdf.state === 'making' ? <span className="small muted" data-testid="email-pdf-making"> {tx('Preparing the PDF…')}</span>
              : pdf.state === 'failed' ? <span className="small bad-text"> {tx('The PDF could not be made on this device. Save it with Print, then attach it.')}</span>
              : <button type="button" className="link small" onClick={() => pdf.bytes && viewPdf(pdf.bytes)} data-testid="email-pdf-view"><Eye size={13} aria-hidden /> {tx('View PDF')}</button>}
            {direct
              ? <p className="small muted" data-testid="email-how-direct">{tx('Send emails it now from')} <b data-testid="email-from">{mail?.from}</b>{tx(ofReport ? ', with the ticked files attached. Open in email uses your own email program instead.' : ', with the PDF attached. Open in email uses your own email program instead.')}</p>
              : <p className="small muted" data-testid="email-how">{tx(ofReport ? 'On a phone the ticked files go with the email. On a computer your email program opens with this message and the files are downloaded: attach them, then press Send.' : 'On a phone the PDF goes with the email. On a computer your email program opens with this message and the PDF is downloaded: attach it, then press Send.')}</p>}
          </div>
          {sendErr && <div className="banner warn" role="alert" data-testid="email-send-error">{sendErr}</div>}
          {sentBefore.length > 0 && <details className="small" data-testid="email-history"><summary>{tx('Emailed before')} ({sentBefore.length})</summary>
            <ul className="plain">{sentBefore.slice(0, 10).map((r, i) => <li key={i} data-testid={`email-history-${i}`}>{r.at} · {r.by} · {r.status === 'sent' ? tx('Sent to') : tx('Failed to')} {r.to}{r.cc ? ` (Cc ${r.cc})` : ''}{r.error ? <span className="bad-text"> · {r.error}</span> : null}</li>)}</ul></details>}
          <div className="modal-foot">
            {direct && <Btn variant="primary" icon={<Send size={15} />} disabled={!okTo || !okCc || !to || !subject.trim() || (report ? !(withPdf || withExcel) || (withPdf && pdf.state !== 'ready') : pdf.state !== 'ready') || sending} onClick={() => void sendFromProfix()} data-testid="email-send-direct">{sending ? 'Sending…' : 'Send'}</Btn>}
            <Btn variant={direct ? undefined : 'primary'} icon={<Mail size={15} />} disabled={!okTo || !to || (report ? !(withPdf || withExcel) || (withPdf && pdf.state !== 'ready') : pdf.state !== 'ready') || sending} onClick={() => void send()} data-testid="email-send">Open in email</Btn><Btn onClick={onClose}>Cancel</Btn></div>
        </div>
          : <div className="modal-body" data-testid="email-sent">
            <p>{done === 'sent' ? <span data-testid="email-sent-direct">{tx('Sent to')} <b>{to.trim()}</b> {tx('from')} {mail?.from}, {tx('with')} <b>{attached}</b> {tx('attached.')}</span> : done === 'shared' ? tx(ofReport ? 'The report and the message went to your email app. Press Send there.' : 'The PDF and the message went to your email app. Press Send there.') : <>{tx('Your email program opened with the message.')} <b>{attached}</b> {tx(ofReport ? 'in your downloads: attach to the email, then press Send.' : 'is in your downloads: attach it to the email, then press Send.')}</>}</p>
            {done === 'opened' && !report && pdf.bytes && <Btn icon={<Download size={15} />} onClick={() => downloadBytes(draft.attachment, pdf.bytes!, 'application/pdf')} data-testid="email-download-again">Download again</Btn>}
            <div className="modal-foot"><Btn variant="primary" onClick={onClose} data-testid="email-done">Done</Btn></div>
          </div>}
      </div>
    </div>, document.body)
}
