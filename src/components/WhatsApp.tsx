import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageCircle, Send, Paperclip, CheckCheck, Check, AlertTriangle, ExternalLink, X } from 'lucide-react'
import { useApp } from '../lib/store'
import type { ModuleId, PermAction } from '../lib/types'
import {
  advanceWhatsApp, clickToChat, contactOf, fillTemplate, isUaeLandline, messagesFor, sendWhatsApp, showNumber, templateFor, templatesOf, waNumber, waPending,
  WA_KIND_LABEL, type WaDraft, type WaMessage, type WaStatus,
} from '../lib/whatsapp'
import { Badge, Btn, Field } from './ui'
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

/** The WhatsApp button on a document. It opens a popup on the same screen to check the number and message, then send. */
export function WhatsAppButton({ draft, perm, testid, label = 'WhatsApp' }: { draft: () => WaDraft; perm?: [ModuleId, PermAction]; testid: string; label?: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <Btn perm={perm} icon={<MessageCircle size={16} />} onClick={() => setOpen(true)} data-testid={testid} className="btn-wa">{label}</Btn>
    {open && <WhatsAppSend draft={draft()} onClose={() => setOpen(false)} />}
  </>
}

/** Send one document on WhatsApp: number, template, message preview, opt-in, then the live status once sent. */
export function WhatsAppSend({ draft, onClose, onSent }: { draft: WaDraft; onClose: () => void; onSent?: (m: WaMessage) => void }) {
  const { idx, act, user, navigate, can, closeAllDrawers } = useApp()
  useWhatsAppPoll()
  const d = idx.data
  const s = d.whatsapp
  const cloud = s?.mode === 'cloud'
  const contact = draft.customerId ? contactOf(d, draft.customerId) : { number: '', optIn: false }
  const customer = d.customers.find(c => c.id === draft.customerId)
  const choices = templatesOf(d).filter(t => t.kind === draft.kind)
  const first = templateFor(d, draft.kind, draft.level)
  const [to, setTo] = useState(contact.number ? showNumber(contact.number) : customer?.phone ?? '')
  const [tid, setTid] = useState(first?.id ?? '')
  const t = choices.find(x => x.id === tid)
  const [text, setText] = useState(t ? fillTemplate(t, draft.values) : '')
  const [optIn, setOptIn] = useState(false)
  const [sentId, setSentId] = useState<string | null>(null)
  const sent = (d.waMessages ?? []).find(m => m.id === sentId)
  const earlier = draft.docId ? messagesFor(d, draft.kind, draft.docId).filter(m => m.id !== sentId) : []
  const n = waNumber(to)
  const landline = !!n && isUaeLandline(n)
  const needsOptIn = cloud && !!draft.customerId && !contact.optIn
  const pick = (id: string) => { setTid(id); const x = choices.find(y => y.id === id); if (x) setText(fillTemplate(x, draft.values)) }
  const canSend = !!n && !landline && (cloud ? !!t && t.status === 'Approved' && (!needsOptIn || optIn) : !!text.trim())
  const send = () => {
    let m: WaMessage | undefined
    // manual: open WhatsApp in a new tab first, from the click itself, so the browser does not block it
    const win = !cloud ? window.open(clickToChat(n, s?.signature && !text.includes(s.signature) ? `${text}\n\n${s.signature}` : text, s?.openWith), '_blank', 'noopener') : null
    void win
    if (act(dd => { m = sendWhatsApp(dd, { draft, to, templateId: t?.id, text: cloud ? undefined : text, optIn }, user.id) },
      () => m?.status === 'Failed' ? `WhatsApp could not deliver to ${showNumber(m.to)}: ${m.error}` : cloud ? `Sent on WhatsApp to ${showNumber(m!.to)}.` : `WhatsApp opened with the message for ${showNumber(m!.to)}. Press Send there.`)) {
      setSentId(m!.id); onSent?.(m!)
    }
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
            : <p className="small muted" data-testid="wa-attach-manual"><Paperclip size={14} aria-hidden /> To include the PDF, save it with Print first and attach it in WhatsApp.</p>)}
          {needsOptIn && <label className="check wa-optin" data-testid="wa-optin-row"><input type="checkbox" checked={optIn} onChange={e => setOptIn(e.target.checked)} data-testid="wa-optin" /> {customer?.name ?? 'The customer'} has agreed to get messages from us on WhatsApp (Meta requires this before a business sends to a number)</label>}
          {earlier.length > 0 && <div className="wa-earlier" data-testid="wa-earlier"><b className="small">Sent before</b>
            <ul>{earlier.slice(0, 4).map(m => <li key={m.id} className="small"><span className="muted">{waTime(m.at)}</span> to {showNumber(m.to)} <WaStatusBadge status={m.status} /></li>)}</ul></div>}
        </div>
          : <div className="modal-body wa-done" data-testid="wa-sent">
            <div className="wa-bubble"><pre>{sent.text}</pre>{sent.attachment && <span className="small"><Paperclip size={13} aria-hidden /> {sent.attachment}</span>}</div>
            <p><WaStatusBadge status={sent.status} /> <span className="small">to {showNumber(sent.to)} · {waTime(sent.at)}</span></p>
            {sent.status === 'Failed' && <p className="small bad-text" role="alert" data-testid="wa-failed"><AlertTriangle size={14} aria-hidden /> {sent.error} Check the number with the customer and send again.</p>}
            {sent.via === 'manual' && <p className="small muted">If WhatsApp did not open, <a href={clickToChat(sent.to, sent.text, s?.openWith)} target="_blank" rel="noopener noreferrer" data-testid="wa-reopen">open it again <ExternalLink size={12} aria-hidden /></a>.</p>}
          </div>}
        <div className="modal-actions">
          {can('settings', 'view') && <button className="link small wa-setup" onClick={() => { onClose(); closeAllDrawers(); navigate({ module: 'settings', page: 'whatsapp' }) }}>WhatsApp settings</button>}
          {sent ? <>
            {sent.status === 'Failed' && <Btn onClick={() => setSentId(null)} data-testid="wa-retry">Change number</Btn>}
            <Btn variant="primary" onClick={onClose} data-testid="wa-close">Done</Btn></>
            : <><Btn onClick={onClose}>Cancel</Btn>
              <Btn variant="primary" icon={<Send size={15} />} disabled={!canSend} onClick={send} data-testid="wa-send">{cloud ? 'Send on WhatsApp' : 'Open in WhatsApp'}</Btn></>}
        </div>
      </div>
    </div>, document.body)
}
