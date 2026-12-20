import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Mail, X, Eye, Paperclip, Download } from 'lucide-react'
import { Btn, Field } from './ui'
import type { ModuleId, PermAction } from '../lib/types'
import { useDocPdf } from '../lib/useDocPdf'
import { canShareFile, pdfFile, viewPdf } from '../lib/docPdf'
import { downloadBytes } from '../lib/xlsx'
import { t as tx } from '../lib/i18n'

/* BRD 20 Dec (BR-108), first step: Email beside WhatsApp on a document, with its PDF.
   PROfix cannot send mail from the server yet (that needs the company's own mail account, BR-108), so:
   - on a phone or tablet the share sheet carries the PDF and the message together; the person picks their mail app;
   - on a computer the PDF downloads and the mail program opens with the address, subject and message filled in; the
     popup says to attach the downloaded PDF, because a mailto link cannot carry a file.
   onSent is called once the email was handed over, so the document can record that it went to the customer. */

export interface EmailDraft { to: string; subject: string; body: string; attachment: string }

export function EmailButton({ draft, pdf, perm, testid, onSent }: { draft: () => EmailDraft; pdf?: () => string; perm?: [ModuleId, PermAction]; testid: string; onSent?: (to: string) => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <Btn perm={perm} icon={<Mail size={16} />} onClick={() => setOpen(true)} data-testid={testid}>Email</Btn>
    {open && <EmailSend draft={draft()} pdf={pdf} onClose={() => setOpen(false)} onSent={onSent} />}
  </>
}

export function EmailSend({ draft, pdf: pdfHtml, onClose, onSent }: { draft: EmailDraft; pdf?: () => string; onClose: () => void; onSent?: (to: string) => void }) {
  const [to, setTo] = useState(draft.to)
  const [subject, setSubject] = useState(draft.subject)
  const [body, setBody] = useState(draft.body)
  const [done, setDone] = useState<null | 'shared' | 'opened'>(null)
  const pdf = useDocPdf(pdfHtml, draft.attachment.replace(/\.pdf$/i, ''))
  const okTo = to.split(/[,;]\s*/).filter(Boolean).every(a => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.trim()))
  const send = async () => {
    if (!pdf.bytes) return
    const file = pdfFile(pdf.bytes, draft.attachment)
    if (canShareFile(file)) {
      try { await navigator.share({ files: [file], title: subject, text: body }); setDone('shared'); onSent?.(to.trim()); return }
      catch (e) { if ((e as Error)?.name === 'AbortError') return }
    }
    downloadBytes(draft.attachment, pdf.bytes, 'application/pdf')
    window.location.href = `mailto:${encodeURIComponent(to.trim()).replace(/%40/g, '@').replace(/%2C/g, ',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    setDone('opened'); onSent?.(to.trim())
  }
  return createPortal(
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }} data-testid="email-modal">
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal wa-modal" role="dialog" aria-modal="true" aria-label={tx('Send by email')}>
        <div className="wa-modal-head"><h2><Mail size={18} aria-hidden /> {tx('Send by email')}</h2><button className="icon-btn" aria-label={tx('Close')} onClick={onClose}><X size={16} /></button></div>
        {!done ? <div className="modal-body">
          <div className="form-grid">
            <Field label="To" wide hint={to && !okTo ? <span className="bad-text">{tx('Check the email address, for example accounts@company.ae. Separate several with a comma.')}</span> : !to ? tx('This customer has no email address saved. Type one here.') : undefined}>
              <input type="email" multiple value={to} onChange={e => setTo(e.target.value)} placeholder="accounts@company.ae" data-testid="email-to" autoFocus /></Field>
            <Field label="Subject" wide><input value={subject} onChange={e => setSubject(e.target.value)} data-testid="email-subject" /></Field>
          </div>
          <Field label="Message" wide><textarea rows={6} value={body} onChange={e => setBody(e.target.value)} data-testid="email-body" /></Field>
          <div className="wa-attach-pdf" data-testid="email-attach">
            <span className="small"><Paperclip size={14} aria-hidden /> <b>{draft.attachment}</b></span>
            {pdf.state === 'making' ? <span className="small muted" data-testid="email-pdf-making"> {tx('Preparing the PDF…')}</span>
              : pdf.state === 'failed' ? <span className="small bad-text"> {tx('The PDF could not be made on this device. Save it with Print, then attach it.')}</span>
              : <button type="button" className="link small" onClick={() => pdf.bytes && viewPdf(pdf.bytes)} data-testid="email-pdf-view"><Eye size={13} aria-hidden /> {tx('View PDF')}</button>}
            <p className="small muted" data-testid="email-how">{tx('On a phone the PDF goes with the email. On a computer your email program opens with this message and the PDF is downloaded: attach it, then press Send.')}</p>
          </div>
          <div className="modal-foot"><Btn variant="primary" icon={<Mail size={15} />} disabled={!okTo || !to || pdf.state !== 'ready'} onClick={() => void send()} data-testid="email-send">Open in email</Btn><Btn onClick={onClose}>Cancel</Btn></div>
        </div>
          : <div className="modal-body" data-testid="email-sent">
            <p>{done === 'shared' ? tx('The PDF and the message went to your email app. Press Send there.') : <>{tx('Your email program opened with the message.')} <b>{draft.attachment}</b> {tx('is in your downloads: attach it to the email, then press Send.')}</>}</p>
            {done === 'opened' && pdf.bytes && <Btn icon={<Download size={15} />} onClick={() => downloadBytes(draft.attachment, pdf.bytes!, 'application/pdf')} data-testid="email-download-again">Download again</Btn>}
            <div className="modal-foot"><Btn variant="primary" onClick={onClose} data-testid="email-done">Done</Btn></div>
          </div>}
      </div>
    </div>, document.body)
}
