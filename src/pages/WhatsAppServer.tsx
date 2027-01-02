/* Settings › WhatsApp on the server (CRM stage 3b): the company's own WhatsApp Business number through Meta's Cloud API. Without it
   nothing changes: a message opens in the user's own WhatsApp. */
import { useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { useApp } from '../lib/store'
import { saveWaServerOnServer, useServerRead, waMessagesOnServer, waServerOnServer, waTestOnServer, type WaServer } from '../lib/crmMessages'
import { showNumber } from '../lib/whatsapp'
import { WaServerStatus, waWhen } from '../components/WaSentBefore'
import { t as tr, tf } from '../lib/i18n'
import { fmtDate } from '../lib/util'
import { Badge, Btn, EmptyState, Field, PageHeader, Section } from '../components/ui'

export function WhatsAppServerPage() {
  const { data, error, reload } = useServerRead(waServerOnServer, 'wa')
  if (!data) return error ? <EmptyState art="lock" title="WhatsApp">{error}</EmptyState> : <p className="small muted">{tr('Loading…')}</p>
  return <Form key={data.updatedAt ?? 'new'} s={data} reload={reload} />
}
function Form({ s, reload }: { s: WaServer; reload: () => Promise<void> }) {
  const { serverAct, busy } = useApp(), [f, setF] = useState({ enabled: s.enabled, phoneNumberId: s.phoneNumberId, wabaId: s.wabaId, token: '', secret: '' })
  const dis = !s.canManage || busy, dirty = f.enabled !== s.enabled || f.phoneNumberId !== s.phoneNumberId || f.wabaId !== s.wabaId || !!f.token || !!f.secret
  const save = async () => { if (await serverAct(() => saveWaServerOnServer({ enabled: f.enabled, phoneNumberId: f.phoneNumberId.trim(), wabaId: f.wabaId.trim(), ...(f.token.trim() ? { token: f.token.trim() } : {}), ...(f.secret.trim() ? { secret: f.secret.trim() } : {}) }), r => (r.ready ? tf('Connected: PROfixs sends from {number}.', { number: showNumber(r.number) }) : tr('Saved. WhatsApp is off.')))) { setF(x => ({ ...x, token: '', secret: '' })); await reload() } }
  return <div>
    <PageHeader title="WhatsApp" subtitle={<span className="muted">{tr('Your own WhatsApp Business number. Once it is connected, campaigns and messages to customers go out from PROfixs, and what customers write comes in under CRM › Conversations. Without it, WhatsApp opens on your own phone or computer as before.')}</span>}
      actions={<span data-testid="was-state">{s.ready ? <Badge tone="green">{tf('On · {number}', { number: showNumber(s.number) })}</Badge> : <Badge tone="amber">{tr('Off · opens in your own WhatsApp')}</Badge>}</span>} />
    {!s.canManage && <div className="banner info">{tr('Only an administrator can change these settings.')}</div>}
    <Section title={<span><MessageCircle size={16} aria-hidden /> {tr('WhatsApp Business account')}</span>}><div className="card pad" data-testid="was-form">
      <div className="form-grid">
        <Field label="Phone number ID" hint={tr('Meta App Dashboard › WhatsApp › API Setup.')}><input value={f.phoneNumberId} disabled={dis} inputMode="numeric" onChange={e => setF({ ...f, phoneNumberId: e.target.value })} data-testid="was-phone" /></Field>
        <Field label="WhatsApp Business Account ID" hint={tr('On the same page. Needed to bring in your templates.')}><input value={f.wabaId} disabled={dis} inputMode="numeric" onChange={e => setF({ ...f, wabaId: e.target.value })} data-testid="was-waba" /></Field>
        <Field label="Access token" hint={s.hasToken ? tf('A token is saved ({hint}). Type a new one only to change it.', { hint: s.tokenHint ?? '' }) : tr('A permanent token of a system user, with permission to send messages and manage templates.')}><input type="password" value={f.token} disabled={dis} autoComplete="new-password" onChange={e => setF({ ...f, token: e.target.value })} data-testid="was-token" /></Field>
        <Field label="App secret" hint={s.hasSecret ? tf('A secret is saved ({hint}). Type a new one only to change it.', { hint: s.secretHint ?? '' }) : tr('Meta App Dashboard › App settings › Basic. PROfixs believes only messages signed with it.')}><input type="password" value={f.secret} disabled={dis} autoComplete="new-password" onChange={e => setF({ ...f, secret: e.target.value })} data-testid="was-secret" /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.enabled} disabled={dis} onChange={e => setF({ ...f, enabled: e.target.checked })} data-testid="was-on" /> {tr('Send WhatsApp messages from PROfixs with this number')}</label>
      {s.canManage && <div className="modal-foot"><Btn variant="primary" disabled={busy || !dirty} onClick={() => void save()} data-testid="was-save">Save</Btn></div>}
      {s.updatedAt && <p className="small muted">{tf('Last changed {day} by {name}.', { day: fmtDate(s.updatedAt), name: s.updatedBy ?? '' })}</p>}
    </div></Section>
    {s.ready && <Sent canTest={s.canManage} />}
    {s.canManage && s.verifyToken && <Section title="Receiving messages"><div className="card pad" data-testid="was-hook">
      <p className="small">{tr('So that answers and delivery reports reach PROfixs, enter these two in Meta App Dashboard › WhatsApp › Configuration, and subscribe to messages.')}</p>
      <dl className="kv"><div><dt>{tr('Callback URL')}</dt><dd><code>{s.webhook}</code></dd></div><div><dt>{tr('Verify token')}</dt><dd><code>{s.verifyToken}</code></dd></div><div><dt>{tr('Last heard from WhatsApp')}</dt><dd data-testid="was-heard">{s.heardAt ? `${fmtDate(s.heardAt.slice(0, 10))} ${s.heardAt.slice(11)}` : tr('Not yet')}</dd></div></dl>
      {!s.hasSecret && <p className="small neg">{tr('Enter the app secret as well: without it nothing that comes in is believed.')}</p>}
    </div></Section>}
  </div>
}

/** A test message to your own phone, and what lately went out from the company number (campaigns are listed in CRM › Campaigns). */
function Sent({ canTest }: { canTest: boolean }) {
  const { serverAct, busy, toast } = useApp(), { data, reload } = useServerRead(waMessagesOnServer, 'wa-messages'), [to, setTo] = useState('')
  const test = async () => {
    const m = await serverAct(() => waTestOnServer(to))
    if (m) { if (m.status === 'failed') toast('err', tr(m.error ?? '')); else toast('ok', tf('Test message sent to {number}. It shows under Messages.', { number: showNumber('+' + m.to) })); await reload() }
  }
  return <Section title="Messages"><div className="card pad" data-testid="was-messages">
    {canTest && <div className="inline-form"><Field label="Send a test message to" hint={tr('Your own mobile, to see that it arrives.')}><input value={to} inputMode="tel" placeholder="+971 50 123 4567" onChange={e => setTo(e.target.value)} data-testid="was-test-to" /></Field>
      <Btn disabled={busy || !to.trim()} onClick={() => void test()} style={{ alignSelf: 'center' }} data-testid="was-test">Send test</Btn></div>}
    {!data?.length ? <p className="small muted">{tr('Nothing sent yet.')}</p> : <div className="table-wrap"><table className="dt"><thead><tr><th>{tr('Sent')}</th><th>{tr('To')}</th><th>{tr('About')}</th><th>{tr('Message')}</th><th>{tr('Status')}</th><th>{tr('By')}</th></tr></thead>
      <tbody>{data.map(m => <tr key={m.id} data-testid="was-message"><td>{waWhen(m.at)}</td><td>{m.person}<div className="small muted">{showNumber('+' + m.to)}</div></td><td>{m.docType === 'test' ? tr('Test message') : m.docNo || tr('Message')}</td><td className="msg-cell">{m.body.slice(0, 160)}{m.body.length > 160 ? '…' : ''}{m.file && <div className="small muted">{m.file}</div>}</td><td><WaServerStatus status={m.status} />{m.error && <div className="small bad-text">{tr(m.error)}</div>}</td><td>{m.by}</td></tr>)}</tbody></table></div>}
  </div></Section>
}
