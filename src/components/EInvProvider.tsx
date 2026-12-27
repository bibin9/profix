import { useState } from 'react'
import { ChevronDown, ChevronRight, Unplug } from 'lucide-react'
import { useApp } from '../lib/store'
import { eInvProviderOnServer, type SEInvConfig, type SEInvConnection } from '../lib/server'
import { Btn, Badge, Field, Modal, missingFields } from './ui'
import { t, tf } from '../lib/i18n'

/* 25 Dec: the company's own e-invoicing provider (ASP), connected from Setup before or after it is chosen. Every provider's web
   API is different, so what differs is entered here from its documentation: the address, how it signs in, and where its answers
   keep the reference, the status and the reason. Usual names are filled in. The popup keeps Setup in view behind it. */
const SIGN_IN: [SEInvConfig['auth'], string][] = [['bearer', 'Key as a bearer token'], ['header', 'Key in a header of its own'], ['basic', 'ID and secret with each call (basic)'], ['oauth', 'ID and secret for a token (OAuth 2.0)']]
const XML_AS: [SEInvConfig['submitAs'], string][] = [['json-base64', 'In JSON, the XML in base64'], ['json', 'In JSON, the XML as text'], ['xml', 'The XML itself']]

export function EInvProvider({ c, canEdit }: { c: SEInvConnection; canEdit: boolean }) {
  const { busy, serverAct } = useApp()
  const [open, setOpen] = useState(false)
  const http = c.provider === 'http'
  return <>
    <div className="row gap einv-provider" data-testid="einv-provider">
      <span className="small">{t('Connected through')} <b data-testid="einv-provider-name">{t(c.providerName)}</b>{http && <> <Badge tone={c.test ? 'amber' : 'green'}>{t(c.test ? 'Sandbox' : 'Live')}</Badge> <span className="muted">{c.config.baseUrl}</span></>}</span>
      {canEdit && <Btn size="sm" disabled={busy} onClick={() => setOpen(true)} data-testid="einv-provider-open">{t(http ? 'Change the provider' : 'Connect your provider')}</Btn>}
      {canEdit && http && <Btn size="sm" variant="ghost" icon={<Unplug size={13} />} disabled={busy} onClick={() => void serverAct(() => eInvProviderOnServer({ provider: 'test', name: '', environment: 'sandbox' }), t('Back on the test connection. The provider\'s key was removed.'))} data-testid="einv-provider-test">{t('Use the test connection')}</Btn>}
    </div>
    {open && <ProviderForm c={c} onClose={() => setOpen(false)} />}
  </>
}

function ProviderForm({ c, onClose }: { c: SEInvConnection; onClose: () => void }) {
  const { busy, serverAct, toast } = useApp()
  const [name, setName] = useState(c.name)
  const [environment, setEnvironment] = useState(c.environment)
  const [f, setF] = useState<SEInvConfig>(c.config)
  const [more, setMore] = useState(false)
  const set = (k: keyof SEInvConfig, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  const origin = (u: string) => { try { return new URL(u.trim()).origin } catch { return u.trim() } }
  // the saved key belongs to one address: moving to another removes it, so say so before
  const moved = c.provider === 'http' && !!c.keyHint && (origin(f.baseUrl) !== origin(c.config.baseUrl) || environment !== c.environment || (f.auth === 'oauth' || c.config.auth === 'oauth') && (f.auth !== c.config.auth || origin(f.tokenUrl) !== origin(c.config.tokenUrl)))
  const save = () => {
    const miss = missingFields([['Provider name', name], ['API address', f.baseUrl], ...(f.auth === 'oauth' ? [['Sign-in (token) address', f.tokenUrl] as [string, unknown]] : [])])
    if (miss.length) { toast('err', tf('Fill in the required fields: {fields}.', { fields: miss.map(m => t(m)).join(', ') })); return }
    void serverAct(() => eInvProviderOnServer({ provider: 'http', name, environment, config: f }), r => t(r.keyHint && r.testOk ? 'Provider saved.' : r.keyHint ? 'Provider saved. Test the connection, then switch sending on.' : 'Provider saved. Now save its key and test the connection.')).then(r => { if (r) onClose() })
  }
  const text = (k: keyof SEInvConfig, placeholder = '') => <input dir="ltr" value={String(f[k])} onChange={e => set(k, e.target.value)} placeholder={placeholder} data-testid={`einv-p-${k}`} />
  return <Modal entry title={c.provider === 'http' ? 'Change the provider' : 'Connect your provider'} wide onClose={onClose} testid="einv-provider-form"
    actions={<><Btn variant="primary" disabled={busy} onClick={save} data-testid="einv-provider-save">{t('Save')}</Btn><Btn disabled={busy} onClick={onClose}>{t('Cancel')}</Btn></>}>
    <p className="small muted einv-intro">{t('Your provider (ASP) gives you these with its API documentation. Start with its sandbox: every status stays marked as a test until you choose Live.')}</p>
    <div className="form-grid">
      <Field label="Provider name" required><input value={name} onChange={e => setName(e.target.value)} data-testid="einv-p-name" /></Field>
      <Field label="Provider system" required><select value={environment} onChange={e => setEnvironment(e.target.value as 'sandbox' | 'live')} data-testid="einv-p-env"><option value="sandbox">{t('Sandbox (test system)')}</option><option value="live">{t('Live (real e-invoices)')}</option></select></Field>
      <Field label="API address" required wide>{text('baseUrl', 'https://api.provider.example/v1')}</Field>
      <Field label="Sign-in method" required><select value={f.auth} onChange={e => set('auth', e.target.value)} data-testid="einv-p-auth">{SIGN_IN.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></Field>
      {f.auth === 'header' && <Field label="Key header" required>{text('headerName', 'X-Api-Key')}</Field>}
      {f.auth === 'oauth' && <Field label="Sign-in (token) address" required>{text('tokenUrl', 'https://login.provider.example/oauth/token')}</Field>}
    </div>
    {moved && <p className="small warn-text" role="alert" data-testid="einv-p-moved">{t('This is another address or system, so the saved key is removed. Enter the key for it after you save.')}</p>}
    <button type="button" className="link einv-more" aria-expanded={more} onClick={() => setMore(!more)} data-testid="einv-p-more">{more ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {t('API details: paths and field names')}</button>
    {more && <div className="einv-api" data-testid="einv-p-details">
      <p className="small muted">{t('Usual names are filled in. Change what your provider\'s documentation writes differently. A field inside another is written with a dot, such as data.id.')}</p>
      <h4>{t('Sending')}</h4>
      <div className="form-grid">
        <Field label="Test path">{text('checkPath')}</Field>
        <Field label="Send path" required>{text('submitPath')}</Field>
        <Field label="How the XML is sent"><select value={f.submitAs} onChange={e => set('submitAs', e.target.value)} data-testid="einv-p-submitAs">{XML_AS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></Field>
        {f.submitAs !== 'xml' && <Field label="XML field">{text('xmlField')}</Field>}
        <Field label="Status path" required>{text('statusPath')}</Field>
        <Field label="Reference field">{text('refField')}</Field>
        <Field label="Status field">{text('statusField')}</Field>
        <Field label="Reason field">{text('reasonField')}</Field>
        <Field label="Words for accepted" required wide>{text('acceptedWords')}</Field>
        <Field label="Words for rejected" required wide>{text('rejectedWords')}</Field>
        <Field label="After a rejection" wide><label className="chk"><input type="checkbox" checked={f.newIdAfterRejection} onChange={e => set('newIdAfterRejection', e.target.checked)} data-testid="einv-p-newId" /> {t('Send the corrected document under a new e-invoice ID')}</label></Field>
      </div>
      <h4>{t('Receiving')}</h4>
      <div className="form-grid">
        <Field label="Received list path">{text('inboxPath')}</Field>
        <Field label="Received list field">{text('inboxField')}</Field>
        <Field label="Received ID field">{text('inboxIdField')}</Field>
        <Field label="Received document path">{text('inboxDocPath')}</Field>
        <Field label="Received XML field">{text('inboxXmlField')}</Field>
        <Field label="Received confirmation path">{text('inboxTakenPath')}</Field>
      </div>
    </div>}
  </Modal>
}
