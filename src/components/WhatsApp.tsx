import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MessageCircle, Send, Paperclip, CheckCheck, Check, AlertTriangle, ExternalLink, X, Eye, Download } from 'lucide-react'
import { useApp } from '../lib/store'
import type { ModuleId, PermAction } from '../lib/types'
import {
  advanceWhatsApp, clickToChat, contactOf, fillTemplate, isUaeLandline, messagesFor, sendWhatsApp, showNumber, templateFor, templatesOf, waNumber, waPending,
  WA_KIND_LABEL, type WaDraft, type WaMessage, type WaStatus,
} from '../lib/whatsapp'
import { Badge, Btn, Field } from './ui'
import { heldPaper, usePaperGate } from './DocumentViewer'
import { openPaper } from '../lib/paperView'
import { WaSentBefore } from './WaSentBefore'
import { sendPdfAndText, touchDevice, viewPdf } from '../lib/docPdf'
import { useDocPdf } from '../lib/useDocPdf'
import { downloadBytes } from '../lib/xlsx'
import { SERVER } from '../lib/server'
import { WhatsAppCompanySend } from './WhatsAppCompany'
import { sendWaDocOnServer, waDocOnServer, type WaDocSent, type WaDocState, type WaDocType } from '../lib/crmMessages'
import { t as tx, tf } from '../lib/i18n'
import { cx } from '../lib/util'

const TONE: Record<WaStatus, 'green' | 'blue' | 'amber' | 'red' | 'neutral' | 'teal'> = { Read: 'green', Delivered: 'teal', Sent: 'blue', 'Opened in WhatsApp': 'neutral', Failed: 'red' }
export const WaStatusBadge = ({ status }: { status: WaStatus }) => <Badge tone={TONE[status]}>{status === 'Read' ? <><CheckCheck size={12} aria-hidden /> Read</> : status === 'Delivered' ? <><CheckCheck size={12} aria-hidden /> Delivered</> : status === 'Sent' ? <><Check size={12} aria-hidden /> Sent</> : status}</Badge>
export const waTime = (iso: string) => new Date(iso).toLocaleString('en-AE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

/** While a Cloud API message or template is waiting for Meta, check every second for its next status (in production: Meta's webhook). */
export function useWhatsAppPoll() {
  const { idx, act } = useApp()
  const pending = waPending(idx.data)
  useEffect(() => {
    if (!pending) return
    const t = setInterval(() => act(d => { advanceWhatsApp(d) }, undefined, { quiet: true }), 1000)
    return () => clearInterval(t)
  }, [pending, act])
}

/** The WhatsApp button on a document. It opens a popup on the same screen to check the number and message, then send.
 *  pdf: the document's printable page, sent as a PDF file together with the message. */
export function WhatsAppButton({ draft, perm, testid, label = 'WhatsApp', pdf, onSent }: { draft: () => WaDraft; perm?: [ModuleId, PermAction]; testid: string; label?: string; pdf?: () => string; onSent?: (m: WaMessage) => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <Btn perm={perm} icon={<MessageCircle size={16} />} onClick={() => setOpen(true)} data-testid={testid} className="btn-wa">{label}</Btn>
    {open && <WhatsAppSend draft={draft()} pdf={pdf} onSent={onSent} onClose={() => setOpen(false)} />}
  </>
}

/** The document as the server knows it: a statement and a reminder belong to their customer. */
const serverDoc = (d: WaDraft): { type: WaDocType; id: string } | null => !SERVER || d.kind === 'test' ? null : d.kind === 'statement' || d.kind === 'reminder' ? d.customerId ? { type: d.kind, id: d.customerId } : null : d.docId ? { type: d.kind, id: d.docId } : null

interface SendProps { draft: WaDraft; onClose: () => void; onSent?: (m: WaMessage) => void; pdf?: () => string
  /** a payment reminder: recorded in the same step (server). stop: the final notice also puts the account on stop */
  record?: { stop: boolean; done: (r: WaDocSent) => void } }
/** Send one document on WhatsApp. On the server it goes out from the company's own number once that is connected (Settings ›
 *  WhatsApp); without it, or when the person asks for it, WhatsApp opens on their own number as before. */
export function WhatsAppSend(p: SendProps) {
  // a document whose customer has details missing opens on the viewer instead, to fill them in (25 Dec)
  return usePaperGate(p.pdf, p.onClose) ? null : <WhatsAppReady {...p} />
}
function WhatsAppReady(p: SendProps) {
  const doc = serverDoc(p.draft)
  const [state, setState] = useState<WaDocState | null>(null), [own, setOwn] = useState(!doc)
  const type = doc?.type, id = doc?.id
  useEffect(() => { if (type && id) waDocOnServer(type, id).then(r => { setState(r); if (!r.ready) setOwn(true) }, () => setOwn(true)) }, [type, id])
  if (own) return <WhatsAppOwn {...p} state={state} doc={doc} />
  if (!state || !doc) return null
  return <WhatsAppCompanySend {...p} state={state} doc={doc} onOwn={() => setOwn(true)} />
}
/** In the user's own WhatsApp (and the sample company's Cloud API): number, template, message preview, opt-in, then the live status once sent. */
function WhatsAppOwn({ draft, onClose, onSent, pdf: pdfHtml, record: remind, state, doc }: SendProps & { state: WaDocState | null; doc: { type: WaDocType; id: string } | null }) {
  const { idx, act, user, navigate, can, closeAllDrawers, toast } = useApp()
  useWhatsAppPoll()
  const d = idx.data
  const s = d.whatsapp
  const cloud = s?.mode === 'cloud'
  const contact = draft.customerId ? contactOf(d, draft.customerId) : { number: '', optIn: false }
  const customer = d.customers.find(c => c.id === draft.customerId)
  const choices = templatesOf(d).filter(t => t.kind === draft.kind)
  const first = templateFor(d, draft.kind, draft.level)
  const [to, setTo] = useState(contact.number ? showNumber(contact.number) : customer?.phone || (state?.to ? showNumber(state.to) : ''))
  const [tid, setTid] = useState(first?.id ?? '')
  const t = choices.find(x => x.id === tid)
  const [text, setText] = useState(t ? fillTemplate(t, draft.values) : '')
  const [optIn, setOptIn] = useState(false)
  const [sentId, setSentId] = useState<string | null>(null)
  // the PDF goes with the message when sending from your own WhatsApp (the Cloud API attaches it through its template)
  const withPdf = !cloud && !!pdfHtml && !!draft.attachment
  const pdf = useDocPdf(withPdf ? pdfHtml : undefined, draft.attachment ?? '')
  const [attach, setAttach] = useState(true)
  const attaching = withPdf && attach && pdf.state !== 'failed'
  const phone = touchDevice()
  // the server keeps no WhatsApp log yet (13 Dec): what was sent is shown here without saving it, instead of the
  // "not connected to the server" error that came after WhatsApp had already opened
  const [shown, setShown] = useState<WaMessage | null>(null)
  const sent = (d.waMessages ?? []).find(m => m.id === sentId) ?? (shown && shown.id === sentId ? shown : undefined)
  const earlier = draft.docId ? messagesFor(d, draft.kind, draft.docId).filter(m => m.id !== sentId) : []
  const n = waNumber(to)
  const landline = !!n && isUaeLandline(n)
  const needsOptIn = cloud && !!draft.customerId && !contact.optIn
  const pick = (id: string) => { setTid(id); const x = choices.find(y => y.id === id); if (x) setText(fillTemplate(x, draft.values)) }
  const canSend = !!n && !landline && (cloud ? !!t && t.status === 'Approved' && (!needsOptIn || optIn) : !!text.trim()) && !(attaching && pdf.state === 'making')
  /** Log the message (demo), or on the server show it without saving; then the popup shows what was sent. */
  const log = (input: { text?: string; pdf?: boolean }, ok: (m: WaMessage) => string) => {
    let m: WaMessage | undefined
    if (SERVER) {
      try { m = sendWhatsApp({ ...d, waMessages: [], audit: [], waContacts: { ...(d.waContacts ?? {}) } }, { draft, to, templateId: t?.id, optIn, ...input }, user.id) }
      catch (e) { toast('err', (e as Error).message); return }
      const sent = m
      setShown(sent); setSentId(sent.id); toast('ok', ok(sent)); onSent?.(sent)
      // noted on the document (and a reminder recorded): the person presses Send in WhatsApp itself
      if (doc) sendWaDocOnServer({ docType: doc.type, docId: doc.id, to: sent.to, how: 'opened', text: sent.text, ...(sent.attachment ? { filename: sent.attachment } : {}), ...(remind ? { record: { stop: remind.stop } } : {}) })
        .then(r => remind?.done(r), e => toast('err', tf('WhatsApp opened, but this was not noted on the document: {why}', { why: (e as Error).message })))
      return
    }
    if (act(dd => { m = sendWhatsApp(dd, { draft, to, templateId: t?.id, optIn, ...input }, user.id) }, () => ok(m!))) { setSentId(m!.id); onSent?.(m!) }
  }
  const record = (withFile: boolean) => {
    log({ text, pdf: withFile }, m => withFile ? (phone ? `${draft.attachment} and the message are ready in WhatsApp for ${showNumber(m!.to)}. Press Send there.` : `WhatsApp opened with the message for ${showNumber(m!.to)}. ${draft.attachment} is downloaded: attach it in the chat, then press Send.`) : `WhatsApp opened with the message for ${showNumber(m!.to)}. Press Send there.`)
  }
  const send = () => {
    if (attaching && pdf.bytes) {
      const full = s?.signature && !text.includes(s.signature) ? `${text}\n\n${s.signature}` : text
      void sendPdfAndText({ bytes: pdf.bytes, name: draft.attachment!, text: full, link: clickToChat(n, full, s?.openWith), title: draft.attachment }).then(r => { if (r !== 'cancelled') record(true) })
      return
    }
    // manual: open WhatsApp in a new tab first, from the click itself, so the browser does not block it
    const win = !cloud ? window.open(clickToChat(n, s?.signature && !text.includes(s.signature) ? `${text}\n\n${s.signature}` : text, s?.openWith), '_blank', 'noopener') : null
    void win
    log({ text: cloud ? undefined : text }, m => m.status === 'Failed' ? `WhatsApp could not deliver to ${showNumber(m.to)}: ${m.error}` : cloud ? `Sent on WhatsApp to ${showNumber(m.to)}.` : `WhatsApp opened with the message for ${showNumber(m.to)}. Press Send there.`)
  }
  const title = `Send ${WA_KIND_LABEL[draft.kind].toLowerCase()}${draft.docNo && draft.kind !== 'reminder' ? ` ${draft.docNo}` : ''} on WhatsApp`
  return createPortal(
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }} data-testid="wa-modal">
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal wa-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="wa-modal-head"><h2><MessageCircle size={18} aria-hidden /> {title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button></div>
        <p className="small muted wa-mode" data-testid="wa-mode">{cloud
          ? <>Sends from <b>{showNumber(s!.number)}</b> through the WhatsApp Cloud API{s!.env === 'sandbox' ? ' (demo sandbox: nothing leaves the browser)' : ''}. Delivered and read ticks come back here.</>
          : <>Opens {s?.openWith === 'web' ? 'WhatsApp Web' : 'WhatsApp'} with the message filled in, on your own number. Press Send there.{s ? '' : ' To send straight from PROfix with the PDF attached, connect the Meta Cloud API in Settings › WhatsApp.'}</>}</p>
        {!sent ? <div className="modal-body">
          <div className="form-grid">
            <Field label="To" hint={landline ? <span className="bad-text">That is a landline, so it has no WhatsApp. Use a mobile number (05…).</span> : to && !n ? <span className="bad-text">Use the country code, for example +971 50 123 4567.</span> : customer ? `${customer.name}${customer.contact ? ` · ${customer.contact}` : ''}` : undefined}>
              <input value={to} onChange={e => setTo(e.target.value)} placeholder="+971 50 123 4567" data-testid="wa-to" inputMode="tel" autoFocus /></Field>
            <Field label={cloud ? 'Approved template' : 'Template'}>
              <select value={tid} onChange={e => pick(e.target.value)} data-testid="wa-template">
                {!cloud && <option value="">No template (type your own)</option>}
                {choices.map(x => <option key={x.id} value={x.id} disabled={cloud && x.status !== 'Approved'}>{x.label}{x.language === 'ar' ? ' · العربية' : ''}{x.status !== 'Approved' ? ` (${x.status.toLowerCase()})` : ''}</option>)}
              </select></Field>
          </div>
          <Field label="Message" wide hint={cloud ? 'Templates are approved by Meta, so their wording is fixed. The values come from the document.' : 'You can change the wording before it opens in WhatsApp.'}>
            <textarea className={cx('wa-text', t?.language === 'ar' && 'rtl')} dir={t?.language === 'ar' ? 'rtl' : undefined} rows={5} value={cloud ? (t ? fillTemplate(t, draft.values) : '') : text} readOnly={cloud} onChange={e => setText(e.target.value)} data-testid="wa-text" /></Field>
          {draft.attachment && (cloud ? (t?.pdf && s!.attachPdf ? <p className="small wa-attach" data-testid="wa-attach"><Paperclip size={14} aria-hidden /> {draft.attachment} is attached as a PDF.</p> : null)
            : withPdf && pdf.state !== 'failed' ? <div className="wa-attach-pdf" data-testid="wa-attach-manual">
              <label className="check"><input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} data-testid="wa-attach-pdf" /> <span><Paperclip size={14} aria-hidden /> Send <b>{draft.attachment}</b> with the message</span></label>
              {pdf.state === 'making' ? <span className="small muted" data-testid="wa-pdf-making"> Preparing the PDF…</span>
                : <button type="button" className="link small" onClick={() => pdf.bytes && viewPdf(pdf.bytes)} data-testid="wa-pdf-view"><Eye size={13} aria-hidden /> View PDF</button>}
              {attach && <p className="small muted" data-testid="wa-pdf-how">{phone ? 'WhatsApp opens with the PDF and the message together. Choose the chat and press Send.' : 'WhatsApp opens on this chat with the message, and the PDF is downloaded at the same time. Drag it into the chat (or use the paperclip), then press Send.'}</p>}
            </div>
            : <p className="small muted" data-testid="wa-attach-manual"><Paperclip size={14} aria-hidden /> {pdf.state === 'failed' ? 'The PDF could not be made on this device. ' : ''}To include the PDF, save it with Print first and attach it in WhatsApp.</p>)}
          {needsOptIn && <label className="check wa-optin" data-testid="wa-optin-row"><input type="checkbox" checked={optIn} onChange={e => setOptIn(e.target.checked)} data-testid="wa-optin" /> {customer?.name ?? 'The customer'} has agreed to get messages from us on WhatsApp (Meta requires this before a business sends to a number)</label>}
          {state && state.sent.length > 0 && <WaSentBefore rows={state.sent} />}
          {earlier.length > 0 && <div className="wa-earlier" data-testid="wa-earlier"><b className="small">Sent before</b>
            <ul>{earlier.slice(0, 4).map(m => <li key={m.id} className="small"><span className="muted">{waTime(m.at)}</span> to {showNumber(m.to)} <WaStatusBadge status={m.status} /></li>)}</ul></div>}
        </div>
          : <div className="modal-body wa-done" data-testid="wa-sent">
            <div className="wa-bubble"><pre>{sent.text}</pre>{sent.attachment && <span className="small"><Paperclip size={13} aria-hidden /> {sent.attachment}</span>}</div>
            <p><WaStatusBadge status={sent.status} /> <span className="small">to {showNumber(sent.to)} · {waTime(sent.at)}</span></p>
            {sent.status === 'Failed' && <p className="small bad-text" role="alert" data-testid="wa-failed"><AlertTriangle size={14} aria-hidden /> {sent.error} Check the number with the customer and send again.</p>}
            {sent.via === 'manual' && sent.attachment && pdf.bytes && <p className="small" data-testid="wa-sent-pdf">{phone ? <>The PDF went into WhatsApp with the message.</> : <><b>{sent.attachment}</b> is in your downloads: attach it in the chat.</>} <button type="button" className="link small" onClick={() => downloadBytes(sent.attachment!, pdf.bytes!, 'application/pdf')} data-testid="wa-pdf-download"><Download size={12} aria-hidden /> Download again</button></p>}
            {sent.via === 'manual' && <p className="small muted">If WhatsApp did not open, <a href={clickToChat(sent.to, sent.text, s?.openWith)} target="_blank" rel="noopener noreferrer" data-testid="wa-reopen">open it again <ExternalLink size={12} aria-hidden /></a>.</p>}
          </div>}
        <div className="modal-actions">
          {can('settings', 'view') && <button className="link small wa-setup" onClick={() => { onClose(); closeAllDrawers(); navigate({ module: 'settings', page: 'whatsapp' }) }}>WhatsApp settings</button>}
          {sent ? <>
            {sent.status === 'Failed' && <Btn onClick={() => setSentId(null)} data-testid="wa-retry">Change number</Btn>}
            <Btn variant="primary" onClick={onClose} data-testid="wa-close">Done</Btn></>
            : <><Btn variant="primary" icon={<Send size={15} />} disabled={!canSend} onClick={send} data-testid="wa-send">{cloud ? 'Send on WhatsApp' : attaching && pdf.state === 'making' ? 'Preparing PDF…' : remind ? tx('Open in WhatsApp and record') : 'Open in WhatsApp'}</Btn>
              <Btn onClick={onClose}>Cancel</Btn></>}
        </div>
      </div>
    </div>, document.body)
}

/** An "Open in WhatsApp" link (reminder letters) that also sends the letter as a PDF, with a tick to leave it out. The link
 *  stays a normal wa.me link: with the tick off, or before the PDF is ready, it opens WhatsApp with the text as before. */
export function WhatsAppLinkWithPdf({ href, pdf, name, testid, children }: { href: string; pdf: () => string; name: string; testid: string; children: ReactNode }) {
  const file = useDocPdf(pdf, name)
  const [attach, setAttach] = useState(true)
  const { toast, idx } = useApp()
  const text = (() => { try { return new URL(href).searchParams.get('text') ?? '' } catch { return '' } })()
  const go = (e: MouseEvent) => {
    const held = heldPaper(pdf, idx.customers)
    if (held) { e.preventDefault(); openPaper(held); toast('err', tx('Fill in the missing customer details first, then send the document.')); return }
    if (!attach || !file.bytes) return
    e.preventDefault()
    void sendPdfAndText({ bytes: file.bytes, name, text, link: href, title: name }).then(r => {
      if (r === 'opened') toast('ok', `WhatsApp opened with the message. ${name} is downloaded: attach it in the chat, then press Send.`)
    })
  }
  return <span className="wa-link-pdf">
    <a className="btn" href={href} target="_blank" rel="noopener noreferrer" data-testid={testid} onClick={go}>{children}</a>
    {file.state !== 'failed' && <label className="check small" data-testid={`${testid}-pdf`}><input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} data-testid={`${testid}-pdf-tick`} /> <span><Paperclip size={13} aria-hidden /> With <b>{name}</b>{file.state === 'making' ? ' (preparing…)' : ''}</span></label>}
    {file.state === 'ready' && <button type="button" className="link small" onClick={() => file.bytes && viewPdf(file.bytes)} data-testid={`${testid}-pdf-view`}><Eye size={13} aria-hidden /> View PDF</button>}
  </span>
}
