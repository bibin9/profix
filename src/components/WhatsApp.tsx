import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { MessageCircle, Send, Paperclip, CheckCheck, Check, AlertTriangle, ExternalLink, X, Eye, Download, Share2 } from 'lucide-react'
import { useApp } from '../lib/store'
import type { ModuleId, PermAction } from '../lib/types'
import {
  advanceWhatsApp, clickToChat, contactOf, draftForDocument, fillTemplate, isUaeLandline, messagesFor, sendWhatsApp, showNumber, templateFor, templatesOf, waNumber, waPending,
  waLabel, type WaDraft, type WaMessage, type WaStatus,
} from '../lib/whatsapp'
import { Badge, Btn, Field, PopupBack } from './ui'
import { WaSentBefore } from './WaSentBefore'
import { canShareFromComputer, pdfFile, sendPdfAndText, sharePdf, touchDevice, viewPdf } from '../lib/docPdf'
import { useDocPdf } from '../lib/useDocPdf'
import { downloadBytes } from '../lib/xlsx'
import { printedHtml } from '../lib/printDoc'
import { SERVER } from '../lib/server'
import { WhatsAppCompanySend } from './WhatsAppCompany'
import { sendWaDocOnServer, waDocOnServer, type WaDocSent, type WaDocState, type WaDocType } from '../lib/crmMessages'
import { t as tx, tf, tAttr } from '../lib/i18n'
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
export function WhatsAppButton({ draft, perm, testid, label = 'WhatsApp', pdf, onSent, disabled }: { draft: () => WaDraft; perm?: [ModuleId, PermAction]; testid: string; label?: string; pdf?: () => string; onSent?: (m: WaMessage) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <Btn perm={perm} icon={<MessageCircle size={16} />} disabled={disabled} onClick={() => setOpen(true)} data-testid={testid} className="btn-wa">{label}</Btn>
    {open && <WhatsAppSend draft={draft()} pdf={pdf} onSent={onSent} onClose={() => setOpen(false)} />}
  </>
}

/** WhatsApp on any other document (order, delivery note, purchase order, dispatch note, receipt): the PDF of the very page its
 *  Print or Preview button gives, with a short message that names it. */
export function DocWhatsApp({ testid, perm, print, doc }: { testid: string; perm?: [ModuleId, PermAction]; print: () => void; doc: () => Parameters<typeof draftForDocument>[1] }) {
  const { idx } = useApp()
  return <WhatsAppButton perm={perm} testid={testid} draft={() => draftForDocument(idx.data, doc())} pdf={() => printedHtml(print)} />
}

/** The document as the server knows it: a statement and a reminder belong to their customer. */
const serverDoc = (d: WaDraft): { type: WaDocType; id: string } | null => !SERVER || d.kind === 'test' || d.kind === 'document' ? null : d.kind === 'statement' || d.kind === 'reminder' ? d.customerId ? { type: d.kind, id: d.customerId } : null : d.docId ? { type: d.kind, id: d.docId } : null

interface SendProps { draft: WaDraft; onClose: () => void; onSent?: (m: WaMessage) => void; pdf?: () => string
  /** a payment reminder: recorded in the same step (server). stop: the final notice also puts the account on stop */
  record?: { stop: boolean; done: (r: WaDocSent) => void } }
/** Send one document on WhatsApp. On the server it goes out from the company's own number once that is connected (Settings ›
 *  WhatsApp); without it, or when the person asks for it, WhatsApp opens on their own number as before. */
export function WhatsAppSend(p: SendProps) {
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
  useBackLayer(onClose)
  const { idx, act, user, navigate, can, closeAllDrawers, toast } = useApp()
  useWhatsAppPoll()
  const d = idx.data
  const s = d.whatsapp
  // an order, a receipt, a supplier's statement: there is no template for it at Meta, so it goes from the person's own WhatsApp
  const other = draft.kind === 'document', cloud = s?.mode === 'cloud' && !other
  const contact = draft.customerId ? contactOf(d, draft.customerId) : { number: '', optIn: false }
  const customer = d.customers.find(c => c.id === draft.customerId)
  const choices = templatesOf(d).filter(t => t.kind === draft.kind)
  const first = templateFor(d, draft.kind, draft.level)
  const known = contact.number ? showNumber(contact.number) : customer?.phone || (state?.to ? showNumber(state.to) : '') || (draft.party?.phone && waNumber(draft.party.phone) ? showNumber(draft.party.phone) : '')
  // a landline has no WhatsApp: any other document then starts blank, for the chat to be chosen in WhatsApp
  const [to, setTo] = useState(other && isUaeLandline(known) ? '' : known)
  const [tid, setTid] = useState(first?.id ?? '')
  const t = choices.find(x => x.id === tid)
  const [text, setText] = useState(draft.text ?? (t ? fillTemplate(t, draft.values) : ''))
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
  // any other document may go to a chat chosen in WhatsApp itself: a group, a driver, a colleague
  const toOk = other && !to.trim() ? true : !!n && !landline
  const canSend = toOk && (cloud ? !!t && t.status === 'Approved' && (!needsOptIn || optIn) : !!text.trim()) && !(attaching && pdf.state === 'making')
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
  const [handed, setHanded] = useState(false)
  const record = (withFile: boolean, shared = false) => {
    setHanded(shared)
    log({ text, pdf: withFile }, m => !m.to ? (withFile ? (phone || shared ? tf('{file} and the message are ready. Choose the chat in WhatsApp and press Send.', { file: draft.attachment! }) : tf('WhatsApp opened with the message. {file} is downloaded: choose the chat, attach it, then press Send.', { file: draft.attachment! })) : tx('WhatsApp opened with the message. Choose the chat and press Send.')) : withFile ? (phone || shared ? `${draft.attachment} and the message are ready in WhatsApp for ${showNumber(m!.to)}. Press Send there.` : `WhatsApp opened with the message for ${showNumber(m!.to)}. ${draft.attachment} is downloaded: attach it in the chat, then press Send.`) : `WhatsApp opened with the message for ${showNumber(m!.to)}. Press Send there.`)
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
    log({ text: cloud ? undefined : text }, m => !m.to ? tx('WhatsApp opened with the message. Choose the chat and press Send.') : m.status === 'Failed' ? `WhatsApp could not deliver to ${showNumber(m.to)}: ${m.error}` : cloud ? `Sent on WhatsApp to ${showNumber(m.to)}.` : `WhatsApp opened with the message for ${showNumber(m.to)}. Press Send there.`)
  }
  // a computer that can hand the PDF itself to the WhatsApp app: a button of its own beside Open in WhatsApp
  const direct = attaching && !!pdf.bytes && canShareFromComputer(pdfFile(pdf.bytes, draft.attachment!))
  const share = () => {
    const full = s?.signature && !text.includes(s.signature) ? `${text}\n\n${s.signature}` : text
    void sharePdf({ bytes: pdf.bytes!, name: draft.attachment!, text: full }).then(r => r === 'shared' ? record(true, true) : r === 'failed' ? toast('err', tx('This computer could not share the file. Open WhatsApp and attach it there.')) : undefined)
  }
  const title = `Send ${waLabel(draft).toLowerCase()}${draft.docNo && draft.kind !== 'reminder' ? ` ${draft.docNo}` : ''} on WhatsApp`
  return createPortal(
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }} data-testid="wa-modal">
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal wa-modal modal-full" role="dialog" aria-modal="true" aria-label={title}>
        <div className="wa-modal-head"><PopupBack onBack={onClose} /><h2><MessageCircle size={18} aria-hidden /> {title}</h2><button className="icon-btn" aria-label={tAttr('Close')} onClick={onClose}><X size={16} /></button></div>
        <p className="small muted wa-mode" data-testid="wa-mode">{cloud
          ? <>Sends from <b>{showNumber(s!.number)}</b> through the WhatsApp Cloud API{s!.env === 'sandbox' ? ' (demo sandbox: nothing leaves the browser)' : ''}. Delivered and read ticks come back here.</>
          : <>Opens {s?.openWith === 'web' ? 'WhatsApp Web' : 'WhatsApp'} with the message filled in, on your own number. Press Send there.{s || other ? '' : ' To send straight from PROfix with the PDF attached, connect the Meta Cloud API in Settings › WhatsApp.'}</>}</p>
        {!sent ? <div className="modal-body">
          <div className="form-grid">
            <Field label="To" hint={landline ? <span className="bad-text">That is a landline, so it has no WhatsApp. Use a mobile number (05…).</span> : to && !n ? <span className="bad-text">Use the country code, for example +971 50 123 4567.</span> : other ? `${customer || draft.party ? `${(customer ?? draft.party)!.name}. ` : ''}${tx('Leave it blank to choose the chat in WhatsApp.')}` : customer ? `${customer.name}${customer.contact ? ` · ${customer.contact}` : ''}` : undefined}>
              <input value={to} onChange={e => setTo(e.target.value)} placeholder="+971 50 123 4567" data-testid="wa-to" inputMode="tel" autoFocus /></Field>
            {!other && <Field label={cloud ? 'Approved template' : 'Template'}>
              <select value={tid} onChange={e => pick(e.target.value)} data-testid="wa-template">
                {!cloud && <option value="">{tx('No template (type your own)')}</option>}
                {choices.map(x => <option key={x.id} value={x.id} disabled={cloud && x.status !== 'Approved'}>{x.label}{x.language === 'ar' ? ' · العربية' : ''}{x.status !== 'Approved' ? ` (${x.status.toLowerCase()})` : ''}</option>)}
              </select></Field>}
          </div>
          <Field label="Message" wide hint={cloud ? 'Templates are approved by Meta, so their wording is fixed. The values come from the document.' : 'You can change the wording before it opens in WhatsApp.'}>
            <textarea className={cx('wa-text', t?.language === 'ar' && 'rtl')} dir={t?.language === 'ar' ? 'rtl' : undefined} rows={5} value={cloud ? (t ? fillTemplate(t, draft.values) : '') : text} readOnly={cloud} onChange={e => setText(e.target.value)} data-testid="wa-text" /></Field>
          {draft.attachment && (cloud ? (t?.pdf && s!.attachPdf ? <p className="small wa-attach" data-testid="wa-attach"><Paperclip size={14} aria-hidden /> {draft.attachment} is attached as a PDF.</p> : null)
            : withPdf && pdf.state !== 'failed' ? <div className="wa-attach-pdf" data-testid="wa-attach-manual">
              <label className="check"><input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} data-testid="wa-attach-pdf" /> <span><Paperclip size={14} aria-hidden /> Send <b>{draft.attachment}</b> with the message</span></label>
              {pdf.state === 'making' ? <span className="small muted" data-testid="wa-pdf-making"> Preparing the PDF…</span>
                : <button type="button" className="link small" onClick={() => pdf.bytes && viewPdf(pdf.bytes)} data-testid="wa-pdf-view"><Eye size={13} aria-hidden /> View PDF</button>}
              {attach && <p className="small muted" data-testid="wa-pdf-how">{phone ? 'WhatsApp opens with the PDF and the message together. Choose the chat and press Send.' : `WhatsApp opens ${n ? 'on this chat ' : ''}with the message, and the PDF is downloaded at the same time. Drag it into the chat (or use the paperclip), then press Send.`}</p>}
            </div>
            : <p className="small muted" data-testid="wa-attach-manual"><Paperclip size={14} aria-hidden /> {pdf.state === 'failed' ? 'The PDF could not be made on this device. ' : ''}To include the PDF, save it with Print first and attach it in WhatsApp.</p>)}
          {needsOptIn && <label className="check wa-optin" data-testid="wa-optin-row"><input type="checkbox" checked={optIn} onChange={e => setOptIn(e.target.checked)} data-testid="wa-optin" /> {customer?.name ?? 'The customer'} has agreed to get messages from us on WhatsApp (Meta requires this before a business sends to a number)</label>}
          {state && state.sent.length > 0 && <WaSentBefore rows={state.sent} />}
          {earlier.length > 0 && <div className="wa-earlier" data-testid="wa-earlier"><b className="small">Sent before</b>
            <ul>{earlier.slice(0, 4).map(m => <li key={m.id} className="small"><span className="muted">{waTime(m.at)}</span>{m.to ? ` to ${showNumber(m.to)}` : ''} <WaStatusBadge status={m.status} /></li>)}</ul></div>}
        </div>
          : <div className="modal-body wa-done" data-testid="wa-sent">
            <div className="wa-bubble"><pre>{sent.text}</pre>{sent.attachment && <span className="small"><Paperclip size={13} aria-hidden /> {sent.attachment}</span>}</div>
            <p><WaStatusBadge status={sent.status} /> <span className="small">{sent.to ? <>to {showNumber(sent.to)} · </> : null}{waTime(sent.at)}</span></p>
            {sent.status === 'Failed' && <p className="small bad-text" role="alert" data-testid="wa-failed"><AlertTriangle size={14} aria-hidden /> {sent.error} Check the number with the customer and send again.</p>}
            {sent.via === 'manual' && sent.attachment && pdf.bytes && <p className="small" data-testid="wa-sent-pdf">{phone || handed ? <>The PDF went into WhatsApp with the message.</> : <><b>{sent.attachment}</b> is in your downloads: attach it in the chat.</>} <button type="button" className="link small" onClick={() => downloadBytes(sent.attachment!, pdf.bytes!, 'application/pdf')} data-testid="wa-pdf-download"><Download size={12} aria-hidden /> Download again</button></p>}
            {sent.via === 'manual' && <p className="small muted">If WhatsApp did not open, <a href={clickToChat(sent.to, sent.text, s?.openWith)} target="_blank" rel="noopener noreferrer" data-testid="wa-reopen">open it again <ExternalLink size={12} aria-hidden /></a>.</p>}
          </div>}
        <div className="modal-actions">
          {can('settings', 'view') && <button className="link small wa-setup" onClick={() => { onClose(); closeAllDrawers(); navigate({ module: 'settings', page: 'whatsapp' }) }}>WhatsApp settings</button>}
          {sent ? <>
            {sent.status === 'Failed' && <Btn onClick={() => setSentId(null)} data-testid="wa-retry">Change number</Btn>}
            <Btn variant="primary" onClick={onClose} data-testid="wa-close">Done</Btn></>
            : <><Btn variant="primary" icon={<Send size={15} />} disabled={!canSend} onClick={send} data-testid="wa-send">{cloud ? 'Send on WhatsApp' : attaching && pdf.state === 'making' ? 'Preparing PDF…' : remind ? tx('Open in WhatsApp and record') : 'Open in WhatsApp'}</Btn>
              {direct && <Btn icon={<Share2 size={15} />} disabled={!canSend} onClick={share} title={tx('Opens this computer’s share window with the PDF: choose WhatsApp there')} data-testid="wa-share">{tx('Share PDF')}</Btn>}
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
  const { toast } = useApp()
  const text = (() => { try { return new URL(href).searchParams.get('text') ?? '' } catch { return '' } })()
  const go = (e: MouseEvent) => {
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
