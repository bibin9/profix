/* Settings › Email Sending › Message templates (BR-108 point 6, 20 Dec): the subject and message each kind of document
   starts with in the Email popup, in the company's own words, with fields such as the customer's name, the document
   number and the amount filled in from the document. Without one, PROfixs' standard wording is used. An administrator
   changes them; everyone else's Email popup uses them. */
import { useOnRefresh } from '../lib/useOnRefresh'
import { useRef, useState } from 'react'
import { FileText, RotateCcw, Save } from 'lucide-react'
import { Btn, Field, Section } from '../components/ui'
import { RichText, RichView, type RichBox } from '../components/RichText'
import { t as tx } from '../lib/i18n'
import { fillTemplate, mailTemplatesOnServer, resetMailTemplateOnServer, saveMailTemplateOnServer, TEMPLATE_FIELDS, type MailDocType, type MailTemplate, type TemplateVars } from '../lib/mailServer'
import { useLoadOnce } from '../lib/useLoadOnce'

const KINDS: { id: MailDocType; label: string }[] = [
  { id: 'quotation', label: 'Quotation' }, { id: 'sales_order', label: 'Sales order' }, { id: 'delivery_note', label: 'Delivery note' },
  { id: 'invoice', label: 'Tax invoice' }, { id: 'credit_note', label: 'Credit note' }, { id: 'statement', label: 'Statement of account' },
  { id: 'purchase_order', label: 'Purchase order' },
]
/** What each kind starts from when the company has no wording of its own: PROfixs' standard text, in template form. */
const STANDARD: Record<MailDocType, { subject: string; body: string }> = {
  quotation: { subject: 'Quotation {docNo}', body: 'Dear {contact},\n\nPlease find attached our quotation {docNo} for {amount}, valid until {dueDate}.\n\nKind regards,\n{user}' },
  sales_order: { subject: 'Sales order {docNo}', body: 'Dear {contact},\n\nPlease find attached our sales order confirmation {docNo} dated {date}.\n\nKind regards,\n{user}\n{company}' },
  delivery_note: { subject: 'Delivery note {docNo}', body: 'Dear {contact},\n\nPlease find attached delivery note {docNo} dated {date}.\n\nKind regards,\n{company}' },
  invoice: { subject: 'Tax invoice {docNo}', body: 'Dear {contact},\n\nPlease find attached our tax invoice {docNo} dated {date} for {amount}, due on {dueDate}.\n\nKind regards,\n{user}\n{company}' },
  credit_note: { subject: 'Credit note {docNo}', body: 'Dear {contact},\n\nPlease find attached our credit note {docNo} dated {date} for {amount}.\n\nKind regards,\n{company}' },
  statement: { subject: '{docNo} · {company}', body: 'Dear {contact},\n\nPlease find your statement ({date}). Balance: {amount}.\n\nAccounts team, {company}' },
  purchase_order: { subject: 'Purchase order {docNo}', body: 'Dear {contact},\n\nPlease find attached our purchase order {docNo} dated {date}. Kindly confirm the delivery date.\n\nKind regards,\n{user}\n{company}' },
}
const SAMPLE: TemplateVars = { party: 'Gulf Spark Contracting LLC', contact: 'Rashid Al Amiri', docNo: 'INV-2026-00042', date: '21 Dec 2026', amount: 'AED 1,050.00', dueDate: '20 Jan 2027', company: 'Your company', user: 'Your name' }
const FIELD_HELP: Record<string, string> = { party: 'customer or supplier', contact: 'contact person', docNo: 'document number', date: 'document date', amount: 'total', dueDate: 'due or valid-until date', company: 'your company', user: 'the sender' }

export function MailTemplatesSection({ admin }: { admin: boolean }) {
  const [rows, setRows] = useState<MailTemplate[] | null>(null)
  const [kind, setKind] = useState<MailDocType>('quotation')
  const [f, setF] = useState(STANDARD.quotation)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<RichBox>(null)
  const own = rows?.find(r => r.docType === kind)
  const startOf = (k: MailDocType, rs: MailTemplate[] | null) => { const o = rs?.find(r => r.docType === k); return o ? { subject: o.subject, body: o.body } : STANDARD[k] }
  useLoadOnce(() => { mailTemplatesOnServer().then(rs => { setRows(rs); setF(startOf('quotation', rs)) }, () => setRows([])) }, [])
  const pick = (k: MailDocType) => { setKind(k); setF(startOf(k, rows)); setMsg(null) }
  const dirty = JSON.stringify(f) !== JSON.stringify(startOf(kind, rows))
  useOnRefresh(() => { if (!dirty) mailTemplatesOnServer().then(rs => { setRows(rs); setF(startOf(kind, rs)) }, () => { /* the last ones stay */ }) })
  const save = async () => {
    setBusy(true); setMsg(null)
    try { const r = await saveMailTemplateOnServer(kind, { subject: f.subject.trim(), body: f.body.trim() }); setRows(rs => [...(rs ?? []).filter(x => x.docType !== kind), r]); setMsg({ ok: true, text: tx('Saved. The Email popup of this kind of document now starts with this wording.') }) }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const reset = async () => {
    setBusy(true); setMsg(null)
    try { await resetMailTemplateOnServer(kind); const rs = (rows ?? []).filter(x => x.docType !== kind); setRows(rs); setF(STANDARD[kind]); setMsg({ ok: true, text: tx('Back to the standard wording.') }) }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }
  if (!rows) return null
  return <Section title={<span><FileText size={16} aria-hidden /> {tx('Message templates')}</span>}>
    <div data-testid="mail-templates">
      <p className="small muted">{tx('The subject and message each kind of document starts with in the Email popup. Fields in braces are filled in from the document; the sender can still change the text before sending.')}</p>
      <div className="seg" role="tablist" aria-label={tx('Kind of document')} style={{ flexWrap: 'wrap' }}>
        {KINDS.map(k => <button key={k.id} role="tab" aria-selected={kind === k.id} className={`seg-btn${kind === k.id ? ' on' : ''}`} onClick={() => pick(k.id)} data-testid={`mt-kind-${k.id}`}>
          {tx(k.label)}{rows.some(r => r.docType === k.id) ? ' ●' : ''}</button>)}
      </div>
      <p className="small" data-testid="mt-state">{own ? <>{tx('Your own wording')}{own.updatedBy ? ` · ${own.updatedBy}, ${own.updatedAt}` : ''}</> : tx('Standard wording (not changed yet)')}</p>
      <div className="form-grid">
        <Field label="Subject" wide><input value={f.subject} maxLength={200} disabled={!admin} onChange={e => setF({ ...f, subject: e.target.value })} data-testid="mt-subject" /></Field>
      </div>
      <Field label="Message" wide><RichText key={kind} rows={8} value={f.body} maxLength={5000} readOnly={!admin} box={box} onChange={body => setF(x => ({ ...x, body }))} data-testid="mt-body" /></Field>
      {admin && <p className="small" data-testid="mt-fields">{tx('Add a field')}: {TEMPLATE_FIELDS.map(k => <button key={k} type="button" className="chip-lite" title={tx(FIELD_HELP[k] ?? '')} onClick={() => box.current ? box.current.insert(`{${k}}`) : setF({ ...f, body: `${f.body}{${k}}` })} data-testid={`mt-field-${k}`}>{`{${k}}`}</button>)}</p>}
      <div className="card" style={{ padding: 12, display: 'grid', gap: 14 }} data-testid="mt-preview"><b>{fillTemplate(f.subject, SAMPLE)}</b><RichView text={fillTemplate(f.body, SAMPLE)} /></div>
      <p className="small muted">{tx('Preview with sample values.')}</p>
      {admin && <div className="inline-form">
        <Btn variant="primary" icon={<Save size={15} />} disabled={busy || !dirty || !f.subject.trim() || !f.body.trim()} onClick={() => void save()} data-testid="mt-save">Save template</Btn>
        {own && <Btn icon={<RotateCcw size={15} />} disabled={busy} onClick={() => void reset()} data-testid="mt-reset">Back to standard</Btn>}
      </div>}
      {msg && <p className={`small ${msg.ok ? '' : 'bad-text'}`} role="status" data-testid="mt-msg">{msg.text}</p>}
    </div>
  </Section>
}
