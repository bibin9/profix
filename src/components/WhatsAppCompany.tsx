/* A document sent on WhatsApp from the company's own number, with its PDF (findings 14 and 15, 25 Dec). The popup keeps the
   layout of the one that opens the user's own WhatsApp: the number, the template, the message as it will read, then what became of it. */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { AlertTriangle, Eye, MessageCircle, Paperclip, Send, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { TPL_FIELDS, sendWaDocOnServer, waDocOnServer, waSentOnServer, type WaDocSent, type WaDocState, type WaDocType } from '../lib/crmMessages'
import { WA_KIND_LABEL, fillTemplate, isUaeLandline, showNumber, templateFor, waNumber, type WaDraft, type WaMessage } from '../lib/whatsapp'
import { useDocPdf } from '../lib/useDocPdf'
import { viewPdf } from '../lib/docPdf'
import { cx } from '../lib/util'
import { Btn, Field, PopupBack } from './ui'
import { WaSentBefore, WaServerStatus, waWhen } from './WaSentBefore'

export function WhatsAppCompanySend({ draft, state: first, doc, pdf: pdfHtml, onClose, onSent, onOwn, record }: { draft: WaDraft; state: WaDocState; doc: { type: WaDocType; id: string }; pdf?: () => string; onClose: () => void; onSent?: (m: WaMessage) => void; onOwn: () => void
  record?: { stop: boolean; done: (r: WaDocSent) => void } }) {
  useBackLayer(onClose)
  const { idx, user, can, navigate, closeAllDrawers, toast } = useApp()
  const [state, setState] = useState(first)
  const customer = idx.data.customers.find(c => c.id === draft.customerId)
  const [to, setTo] = useState(first.to ? showNumber('+' + first.to) : '')
  const n = waNumber(to), landline = !!n && isUaeLandline(n)
  const start = state.templates.find(t => t.kind === (draft.kind === 'reminder' ? `reminder_${draft.level ?? 1}` : draft.kind)) ?? state.templates[0]
  const [tid, setTid] = useState(start?.id ?? '')
  const tpl = state.templates.find(x => x.id === tid)
  const own = templateFor(idx.data, draft.kind, draft.level)
  const [text, setText] = useState(own ? fillTemplate(own, draft.values) : '')
  // whether own words may go is a matter of this very number
  useEffect(() => {
    if (!n || landline) return
    let live = true
    const id = setTimeout(() => { waDocOnServer(doc.type, doc.id, n).then(r => { if (live) setState(r) }, () => undefined) }, 400)
    return () => { live = false; clearTimeout(id) }
  }, [n, landline, doc.type, doc.id])
  const values: Record<string, string> = { ...Object.fromEntries(Object.entries(draft.values).filter((e): e is [string, string] => typeof e[1] === 'string')), contact: state.name, party: customer?.name ?? state.name, company: idx.data.company.name, user: user.name }
  const known = tpl ? ['contact', 'party', 'company', 'user', ...TPL_FIELDS[tpl.kind]] : []
  const shown = tpl ? tpl.body.replace(/\{(\w+)\}/g, (all, k: string) => (known.includes(k) ? values[k] ?? '' : all)) : text
  const pdf = useDocPdf(pdfHtml, draft.attachment ?? '')
  const [attach, setAttach] = useState(true)
  const file = !!pdfHtml && !!draft.attachment, withPdf = file && (tpl ? tpl.docFile : attach && pdf.state !== 'failed')
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [sent, setSent] = useState<WaDocSent | null>(null)
  const canSend = !!n && !landline && !busy && (tpl ? true : state.open && !!text.trim()) && !(withPdf && pdf.state !== 'ready')
  const send = async () => {
    setBusy(true); setErr('')
    try {
      const m = await sendWaDocOnServer({ docType: doc.type, docId: doc.id, to: n, how: 'send', text, ...(tpl ? { templateId: tpl.id } : {}), values, ...(withPdf && pdf.bytes ? { filename: draft.attachment!, pdf: pdf.bytes } : {}), ...(record ? { record: { stop: record.stop } } : {}) })
      setSent(m)
      if (m.status === 'failed' || m.status === 'stopped') return
      toast('ok', tf(m.status === 'queued' ? 'The message to {number} is waiting: PROfix tries again by itself.' : 'Sent on WhatsApp to {number}.', { number: showNumber('+' + m.to) }))
      onSent?.({ id: m.id, at: new Date().toISOString(), kind: draft.kind, docId: draft.docId, docNo: draft.docNo, customerId: draft.customerId, to: m.to, via: 'cloud', text: m.body, by: user.id, status: 'Sent', events: [] })
      record?.done(m)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  // the ticks come back from WhatsApp: looked at more and more seldom while the popup is open
  const sentId = sent?.id, live = !!sent && ['sending', 'sent', 'delivered', 'queued'].includes(sent.status)
  useEffect(() => {
    if (!sentId || !live) return
    let wait = 2000, on = true, timer = 0
    const look = () => { timer = window.setTimeout(() => { waSentOnServer(sentId).then(m => { if (on) { setSent(s => (s ? { ...s, ...m } : s)); wait = Math.min(30_000, wait * 1.5); look() } }, () => undefined) }, wait) }
    look()
    return () => { on = false; clearTimeout(timer) }
  }, [sentId, live])
  const bad = sent && (sent.status === 'failed' || sent.status === 'stopped')
  const title = draft.docNo && draft.kind !== 'reminder' && draft.kind !== 'statement' ? tf('Send {what} {no} on WhatsApp', { what: tx(WA_KIND_LABEL[draft.kind]).toLowerCase(), no: draft.docNo }) : tf('Send {what} on WhatsApp', { what: tx(WA_KIND_LABEL[draft.kind]).toLowerCase() })
  const noWay = !tpl && !state.open
  return createPortal(
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }} data-testid="wa-modal">
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal wa-modal modal-full" role="dialog" aria-modal="true" aria-label={title}>
        <div className="wa-modal-head"><PopupBack onBack={onClose} /><h2><MessageCircle size={18} aria-hidden /> {title}</h2><button className="icon-btn" aria-label={tx('Close')} onClick={onClose}><X size={16} /></button></div>
        <p className="small muted wa-mode" data-testid="wa-mode">{tf('Sends from your company number {number}. Delivered and read come back here.', { number: showNumber('+' + state.number) })}</p>
        {!sent ? <div className="modal-body">
          <div className="form-grid">
            <Field label="To" required hint={landline ? <span className="bad-text">{tx('That is a landline, so it has no WhatsApp. Use a mobile number (05…).')}</span> : to && !n ? <span className="bad-text">{tx('Use the country code, for example +971 50 123 4567.')}</span> : !to ? <span data-testid="wa-no-number">{tx('This customer has no mobile number saved. Type one here.')}</span> : `${customer?.name ?? ''}${state.name && state.name !== customer?.name ? ` · ${state.name}` : ''}`}>
              <input value={to} onChange={e => setTo(e.target.value)} placeholder="+971 50 123 4567" data-testid="wa-to" inputMode="tel" autoFocus /></Field>
            <Field label="Approved template"><select value={tid} onChange={e => setTid(e.target.value)} data-testid="wa-template">
              <option value="" disabled={!state.open}>{tx(state.open ? 'No template (type your own)' : 'None: they have not written in the last 24 hours')}</option>
              {state.templates.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          </div>
          {noWay ? <div className="banner info" data-testid="wa-no-template"><span>{tx('WhatsApp takes a first message only with a template Meta has approved. A sales manager adds one for this document in CRM Settings › Message templates. Until then, open it in your own WhatsApp.')}</span></div>
            : <Field label="Message" wide hint={tx(tpl ? 'Templates are approved by Meta, so their wording is fixed. The values come from the document.' : 'They wrote to you in the last 24 hours, so your own words may go.')}>
              <textarea className={cx('wa-text', tpl?.lang.startsWith('ar') && 'rtl')} dir={tpl?.lang.startsWith('ar') ? 'rtl' : undefined} rows={6} value={shown} readOnly={!!tpl} maxLength={withPdf ? 1024 : 4000} onChange={e => setText(e.target.value)} data-testid="wa-text" /></Field>}
          {file && !noWay && (tpl && !tpl.docFile ? <p className="small muted" data-testid="wa-attach">{tx('Meta approved this template without a document, so the PDF does not go with it.')}</p>
            : <div className="wa-attach-pdf" data-testid="wa-attach">
              {tpl ? <span className="small"><Paperclip size={14} aria-hidden /> <b>{draft.attachment}</b> {tx('goes with it as a PDF.')}</span>
                : <label className="check"><input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} data-testid="wa-attach-pdf" /> <span><Paperclip size={14} aria-hidden /> {tx('Send with the message:')} <b>{draft.attachment}</b></span></label>}
              {pdf.state === 'making' ? <span className="small muted" data-testid="wa-pdf-making"> {tx('Preparing the PDF…')}</span> : pdf.state === 'failed' ? <span className="small bad-text"> {tx('The PDF could not be made on this device.')}</span>
                : <button type="button" className="link small" onClick={() => pdf.bytes && viewPdf(pdf.bytes)} data-testid="wa-pdf-view"><Eye size={13} aria-hidden /> {tx('View PDF')}</button>}
            </div>)}
          {err && <div className="banner warn" role="alert" data-testid="wa-error">{err}</div>}
          {state.sent.length > 0 && <WaSentBefore rows={state.sent} />}
        </div>
          : <div className="modal-body wa-done" data-testid="wa-sent">
            <div className="wa-bubble"><pre>{sent.body}</pre>{sent.file && <span className="small"><Paperclip size={13} aria-hidden /> {sent.file}</span>}</div>
            <p><WaServerStatus status={sent.status} /> <span className="small">{tf('to {number}', { number: showNumber('+' + sent.to) })} · {waWhen(sent.at)}</span></p>
            {sent.error && <p className="small bad-text" role="alert" data-testid="wa-failed"><AlertTriangle size={14} aria-hidden /> {tx(sent.error)}</p>}
          </div>}
        <div className="modal-actions">
          {can('settings', 'view') && <button className="link small wa-setup" onClick={() => { onClose(); closeAllDrawers(); navigate({ module: 'settings', page: 'whatsapp' }) }}>{tx('WhatsApp settings')}</button>}
          {sent ? <>{bad && <Btn onClick={() => setSent(null)} data-testid="wa-retry">Change number</Btn>}<Btn variant="primary" onClick={onClose} data-testid="wa-close">Done</Btn></>
            : <><Btn variant="primary" icon={<Send size={15} />} disabled={!canSend} onClick={() => void send()} data-testid="wa-send">{busy ? 'Sending…' : withPdf && pdf.state === 'making' ? 'Preparing PDF…' : record ? 'Send on WhatsApp and record' : 'Send on WhatsApp'}</Btn>
              <Btn onClick={onOwn} data-testid="wa-own">Open in my own WhatsApp</Btn><Btn onClick={onClose}>Cancel</Btn></>}
        </div>
      </div>
    </div>, document.body)
}
