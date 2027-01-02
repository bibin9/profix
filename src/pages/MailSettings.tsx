/* Settings › Email Sending (21 Dec, stationery checklist 8.8): the company's own mail account, so quotations, invoices
   and statements can be emailed from PROfixs with their PDF attached, from the company's address. Off until an
   administrator sets it up; until then the Email popup opens each user's own email program, as before.
   The password is write-only: once saved it is never shown again, only that one is saved. */
import { tAttr } from '../lib/i18n'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useState } from 'react'
import { Mail, Send, KeyRound } from 'lucide-react'
import { useApp } from '../lib/store'
import { PageHeader, Section, Btn, Badge, EmptyState, Field } from '../components/ui'
import { MailTemplatesSection } from './MailTemplates'
import { mailSettingsOnServer, saveMailSettingsOnServer, testMailOnServer, type MailSettings } from '../lib/mailServer'
import { useLoadOnce } from '../lib/useLoadOnce'

type Form = { enabled: boolean; host: string; port: string; secure: boolean; username: string; password: string; fromName: string; fromEmail: string; replyTo: string; bcc: string }
const formOf = (s: MailSettings): Form => ({ enabled: s.enabled, host: s.host, port: String(s.port), secure: s.secure, username: s.username, password: '', fromName: s.fromName, fromEmail: s.fromEmail, replyTo: s.replyTo, bcc: s.bcc })
/** Common providers, so the administrator only types the account and password. */
const PRESETS: { id: string; label: string; host: string; port: number; secure: boolean }[] = [
  { id: 'office365', label: 'Microsoft 365 / Outlook', host: 'smtp.office365.com', port: 587, secure: false },
  { id: 'gmail', label: 'Google Workspace / Gmail', host: 'smtp.gmail.com', port: 465, secure: true },
  { id: 'zoho', label: 'Zoho Mail', host: 'smtp.zoho.com', port: 465, secure: true },
]

export function MailSettingsPage() {
  const { can, toast } = useApp()
  const admin = can('settings', 'create')
  const [s, setS] = useState<MailSettings | null>(null)
  const [f, setF] = useState<Form | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [testTo, setTestTo] = useState('')
  const load = () => mailSettingsOnServer().then(r => { setS(r); setF(formOf(r)) }, e => setErr((e as Error).message))
  useLoadOnce(() => { void load() }, [])
  // typed but not saved yet: the form stays as typed
  useOnRefresh(() => { if (!s || !f || (JSON.stringify({ ...f, password: '' }) === JSON.stringify(formOf(s)) && !f.password)) void load() })
  if (err && !s) return <EmptyState art="lock" title="Email Sending">{err}</EmptyState>
  if (!s || !f) return <p className="small muted">Loading…</p>
  const set = (patch: Partial<Form>) => setF(x => x ? { ...x, ...patch } : x)
  const dirty = JSON.stringify({ ...f, password: '' }) !== JSON.stringify(formOf(s)) || !!f.password
  const save = async (clearPassword = false) => {
    const port = Number(f.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) { setMsg({ ok: false, text: 'The port is a whole number, usually 587 or 465.' }); return }
    setBusy(true); setMsg(null)
    try {
      const r = await saveMailSettingsOnServer({ enabled: clearPassword && f.username ? false : f.enabled, host: f.host.trim(), port, secure: f.secure, username: f.username.trim(), fromName: f.fromName.trim(), fromEmail: f.fromEmail.trim(), replyTo: f.replyTo.trim(), bcc: f.bcc.trim(),
        ...(f.password && !clearPassword ? { password: f.password } : {}), ...(clearPassword ? { clearPassword: true } : {}) })
      setS(r); setF(formOf(r))
      const text = clearPassword ? 'Password removed.' : r.ready ? 'Saved. Quotations, invoices and statements can now be emailed from PROfixs.' : 'Saved. Email sending is off; the Email popup opens each user\'s own email program.'
      setMsg({ ok: true, text }); toast('ok', text)
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const test = async () => {
    setBusy(true); setMsg(null)
    try { await testMailOnServer(testTo.trim()); setMsg({ ok: true, text: `Test email sent to ${testTo.trim()}. Check that inbox (and its junk folder).` }) }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const dis = !admin || busy
  return (
    <div>
      <PageHeader title="Email Sending" subtitle={<span className="muted">The company's own mail account. Once it is set up, Email on a quotation, sales order, delivery note, invoice, credit note, statement or purchase order sends it from PROfixs, from your company's address, with the PDF attached.</span>}
        actions={<span data-testid="mail-state">{s.ready ? <Badge tone="green">On · sending from {s.fromEmail}</Badge> : <Badge tone="amber">Off · Email opens each user's own email program</Badge>}</span>} />
      {!admin && <div className="banner info" data-testid="mail-readonly">Only an administrator can change these settings.</div>}
      <Section title={<span><Mail size={16} aria-hidden /> Mail account</span>}>
        <div className="card pad" data-testid="mail-form">
          <div className="toolbar small" style={{ marginBottom: 8 }}>
            <span className="muted">Fill in for:</span>
            {PRESETS.map(p => <button key={p.id} type="button" className="link small" disabled={dis} onClick={() => set({ host: p.host, port: String(p.port), secure: p.secure })} data-testid={`mail-preset-${p.id}`}>{p.label}</button>)}
          </div>
          <div className="form-grid">
            <Field label="Mail server (SMTP)" hint="For example smtp.office365.com. Your email provider gives it."><input value={f.host} disabled={dis} onChange={e => set({ host: e.target.value })} placeholder={tAttr('smtp.office365.com')} data-testid="mail-host" /></Field>
            <Field label="Port" hint="587 with STARTTLS, or 465 with SSL."><input type="number" min={1} max={65535} value={f.port} disabled={dis} onChange={e => set({ port: e.target.value })} data-testid="mail-port" /></Field>
            <Field label="Security"><select value={f.secure ? 'ssl' : 'starttls'} disabled={dis} onChange={e => set({ secure: e.target.value === 'ssl' })} data-testid="mail-secure">
              <option value="starttls">STARTTLS (port 587)</option><option value="ssl">SSL/TLS from the start (port 465)</option></select></Field>
            <Field label="Mail user name" hint="Usually the full email address of the account."><input value={f.username} disabled={dis} onChange={e => set({ username: e.target.value })} autoComplete="off" data-testid="mail-user" /></Field>
            <Field label="Mail password" hint={s.hasPassword ? 'A password is saved. Type a new one only to change it.' : 'For Microsoft 365 or Google, an app password works best.'}>
              <input type="password" value={f.password} disabled={dis} onChange={e => set({ password: e.target.value })} autoComplete="new-password" placeholder={s.hasPassword ? '••••••••' : ''} data-testid="mail-password" /></Field>
            <Field label="Sender name" hint="Shown to the customer as who the email is from."><input value={f.fromName} disabled={dis} onChange={e => set({ fromName: e.target.value })} placeholder={tAttr('Delmon Trading')} data-testid="mail-from-name" /></Field>
            <Field label="Send from" hint="The address emails come from. Most providers allow only the account's own address."><input type="email" value={f.fromEmail} disabled={dis} onChange={e => set({ fromEmail: e.target.value })} placeholder={tAttr('sales@company.ae')} data-testid="mail-from" /></Field>
            <Field label="Replies go to" hint="Optional. Leave blank for replies to come to the sending address."><input type="email" value={f.replyTo} disabled={dis} onChange={e => set({ replyTo: e.target.value })} data-testid="mail-reply-to" /></Field>
            <Field label="Copy of every email to" hint="Optional. A blind copy of each email sent from PROfixs, as the company's own record."><input type="email" value={f.bcc} disabled={dis} onChange={e => set({ bcc: e.target.value })} data-testid="mail-bcc" /></Field>
          </div>
          <label className="check" style={{ marginTop: 10 }}><input type="checkbox" checked={f.enabled} disabled={dis} onChange={e => set({ enabled: e.target.checked })} data-testid="mail-enabled" /> Send emails from PROfixs with this account</label>
          {msg && <div className={msg.ok ? 'banner' : 'banner warn'} role={msg.ok ? 'status' : 'alert'} data-testid="mail-msg">{msg.text}</div>}
          {admin && <div className="modal-foot">
            <Btn variant="primary" disabled={busy || !dirty} onClick={() => void save()} data-testid="mail-save">Save</Btn>
            {s.hasPassword && <Btn icon={<KeyRound size={15} />} disabled={busy} onClick={() => void save(true)} data-testid="mail-clear-password">Remove saved password</Btn>}
          </div>}
          {s.updatedAt && <p className="small muted" data-testid="mail-updated">Last changed {s.updatedAt.slice(0, 10)}{s.updatedBy ? ` by ${s.updatedBy}` : ''}.</p>}
        </div>
      </Section>
      {admin && s.ready && <Section title={<span><Send size={16} aria-hidden /> Send a test email</span>}>
        <div className="inline-form" data-testid="mail-test">
          <label className="tf"><span>To</span><input type="email" value={testTo} onChange={e => setTestTo(e.target.value)} placeholder={tAttr('you@company.ae')} data-testid="mail-test-to" /></label>
          <Btn icon={<Send size={15} />} disabled={busy || dirty || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testTo.trim())} onClick={() => void test()} data-testid="mail-test-send">Send test email</Btn>
          {dirty && <span className="small muted">Save the changes first.</span>}
        </div>
      </Section>}
      <MailTemplatesSection admin={admin} />
    </div>
  )
}
