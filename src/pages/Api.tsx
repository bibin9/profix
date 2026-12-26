import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { KeyRound, Webhook as WebhookIcon, Send, Copy, Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { API_RESOURCES, ENDPOINTS, WEBHOOK_EVENTS, apiCall, addWebhook, createApiKey, deliveries, revokeApiKey, toggleWebhook, type ApiResponse, type Scope, type WebhookEvent } from '../lib/api'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, Badge } from '../components/ui'
import { fmtDate, cx } from '../lib/util'

export function ApiPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const keys = d.apiKeys ?? []
  const hooks = d.webhooks ?? []
  const admin = can('settings', 'create')
  const [nk, setNk] = useState<{ name: string; scopes: Scope[] } | null>(null)
  const [shown, setShown] = useState<{ name: string; key: string; secret: string } | null>(null)
  const [wh, setWh] = useState<{ event: WebhookEvent; url: string }>({ event: 'invoice.created', url: '' })
  const [openHook, setOpenHook] = useState<string | null>(hooks[0]?.id ?? null)
  const toggle = (s: Scope) => nk && setNk({ ...nk, scopes: nk.scopes.includes(s) ? nk.scopes.filter(x => x !== s) : [...nk.scopes, s] })
  const create = () => { if (!nk) return; let out: { key: { name: string; key: string }; secret: string } | undefined
    if (act(dd => { out = createApiKey(dd, nk, user.id) }, 'Key created. Copy the secret now: it is not shown again.') && out) { setShown({ name: out.key.name, key: out.key.key, secret: out.secret }); setNk(null) } }
  const hook = hooks.find(h => h.id === openHook)
  return (
    <div>
      <PageHeader title="API & Webhooks" subtitle={<span className="muted">Connect a web shop, BI tool or partner system. Keys carry only the permissions you tick; webhooks push events to another system as they happen. In this demo the API answers inside the browser and nothing is sent out.</span>}
        actions={admin && !nk ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setNk({ name: '', scopes: ['items:read', 'stock:read'] })} data-testid="key-new">New API key</Btn> : undefined} />
      {shown && <div className="api-secret" data-testid="key-secret" role="status">
        <b>{shown.name}</b>: use <code>token {shown.key}:{shown.secret}</code> in the Authorization header. The secret is shown only this once.
        <button className="link small" onClick={() => { void navigator.clipboard?.writeText(`token ${shown.key}:${shown.secret}`) }}><Copy size={13} aria-hidden /> Copy</button>
        <button className="link small" onClick={() => setShown(null)}>Done</button>
      </div>}
      {nk && <Section title="New API key">
        <Field label="Used by"><input value={nk.name} onChange={e => setNk({ ...nk, name: e.target.value })} placeholder={tAttr('e.g. Shopify store')} data-testid="key-name" /></Field>
        <table className="api-scopes"><thead><tr><th>Data</th><th>Read</th><th>Write</th></tr></thead><tbody>
          {API_RESOURCES.map(r => <tr key={r}><td>{r.replace('-', ' ')}</td>
            <td><input type="checkbox" checked={nk.scopes.includes(`${r}:read`)} onChange={() => toggle(`${r}:read`)} aria-label={`${r} read`} data-testid={`scope-${r}-read`} /></td>
            <td>{r === 'sales-orders' ? <input type="checkbox" checked={nk.scopes.includes(`${r}:write`)} onChange={() => toggle(`${r}:write`)} aria-label={`${r} write`} data-testid={`scope-${r}-write`} /> : <span className="muted small">—</span>}</td></tr>)}
        </tbody></table>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={create} data-testid="key-create">Create key</Btn><Btn onClick={() => setNk(null)}>Cancel</Btn></div>
      </Section>}
      <Section title={<span><KeyRound size={16} aria-hidden /> API keys</span>}>
        <DataTable compact cols={[{ key: 'name', label: 'Used by' }, { key: 'key', label: 'Key', render: r => <code>{String(r.key)}</code> }, { key: 'scopes', label: 'Permissions' }, { key: 'calls', label: 'Calls', type: 'num' }, { key: 'last', label: 'Last used', type: 'date' },
          { key: 'status', label: 'Status', render: r => r.revoked ? <Badge tone="red">Revoked</Badge> : <Badge tone="green">Active</Badge> },
          ...(admin ? [{ key: 'x', label: '', noSort: true, noCsv: true, render: (r: Row) => r.revoked ? null : <button className="link small" onClick={() => act(dd => revokeApiKey(dd, String(r._id), user.id), 'Key revoked: calls with it now fail.')} data-testid={`revoke-${r.name}`}>Revoke</button> }] : [])]}
          rows={keys.map(k => ({ _id: k.id, name: k.name, key: `${k.key.slice(0, 7)}…  ••••${k.secretLast4}`, scopes: k.scopes.join(', '), calls: k.calls ?? 0, last: k.lastUsed ?? '', revoked: k.revoked ?? '' }))} empty="No keys yet." />
      </Section>
      <Explorer />
      <Section title={<span><WebhookIcon size={16} aria-hidden /> Webhooks</span>}>
        {admin && <div className="inline-form api-wh" data-testid="wh-form">
          <select value={wh.event} onChange={e => setWh({ ...wh, event: e.target.value as WebhookEvent })} aria-label={tAttr('Event')} data-testid="wh-event">{WEBHOOK_EVENTS.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select>
          <input value={wh.url} onChange={e => setWh({ ...wh, url: e.target.value })} placeholder="https://your-system.com/hook" aria-label={tAttr('Address')} data-testid="wh-url" />
          <Btn variant="primary" disabled={busy} onClick={() => { let id = ''; if (act(dd => { id = addWebhook(dd, wh, user.id).id }, 'Webhook added.')) { setWh({ ...wh, url: '' }); setOpenHook(id) } }} data-testid="wh-add">Add webhook</Btn>
        </div>}
        <DataTable compact cols={[{ key: 'event', label: 'Event' }, { key: 'url', label: 'Sends to' }, { key: 'since', label: 'Since', type: 'date' }, { key: 'sent', label: 'Deliveries', type: 'num' },
          { key: 'active', label: 'Status', render: r => <button className="link small" onClick={e => { e.stopPropagation(); if (admin) act(dd => toggleWebhook(dd, String(r._id), user.id), 'Webhook updated.') }}>{r.active ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>}</button> }]}
          rows={hooks.map(h => ({ _id: h.id, event: WEBHOOK_EVENTS.find(e => e.id === h.event)?.label ?? h.event, url: h.url, since: h.createdOn, sent: deliveries(d, h).length, active: h.active }))}
          onRowClick={r => setOpenHook(String(r._id))} highlight={r => r._id === openHook} empty="No webhooks yet." />
        {hook && <div data-testid="wh-log"><h4 className="sub-head">Delivery log: {hook.url}</h4>
          <DataTable compact cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'no', label: 'Document' }, { key: 'amount', label: 'Amount', type: 'aed' }, { key: 'status', label: 'Response', render: r => r.status ? <Badge tone="green">200 OK</Badge> : <Badge>Paused</Badge> }]}
            rows={deliveries(d, hook).slice(0, 15).map(x => ({ _id: x.no, ...x }))} empty={`Nothing since ${fmtDate(hook.createdOn)}.`} /></div>}
      </Section>
    </div>
  )
}

function Explorer() {
  const { idx, act } = useApp()
  const d = idx.data
  const keys = (d.apiKeys ?? []).filter(k => !k.revoked)
  const [ep, setEp] = useState(0)
  const [param, setParam] = useState('LED-12')
  const [auth, setAuth] = useState('')
  const [body, setBody] = useState(ENDPOINTS[5].sample ?? '')
  const [res, setRes] = useState<ApiResponse | null>(null)
  const e = ENDPOINTS[ep]
  const path = e.path.replace(/\{[a-z]+\}/, encodeURIComponent(param.trim()))
  const send = () => { let out: ApiResponse | null = null; act(dd => { out = apiCall(dd, auth, e.method, path, body) }); setRes(out) }
  const preview = res ? JSON.stringify(res.body, null, 2) : ''
  return (
    <Section title={<span><Send size={16} aria-hidden /> Try the API</span>}>
      <div className="form-grid">
        <Field label="Endpoint"><select value={ep} onChange={ev => { const i = Number(ev.target.value); setEp(i); if (ENDPOINTS[i].sample) setBody(ENDPOINTS[i].sample!); setRes(null) }} data-testid="api-endpoint">
          {ENDPOINTS.map((x, i) => <option key={i} value={i}>{x.method} {x.path}: {x.note}</option>)}</select></Field>
        {e.path.includes('{') && <Field label={e.path.match(/\{([a-z]+)\}/)![1]} helpId="api-path-value"><input value={param} onChange={ev => setParam(ev.target.value)} data-testid="api-param" /></Field>}
        <Field label="Authorization" hint={keys.length ? `Paste token key:secret. Keys here: ${keys.map(k => k.name).join(', ')}` : undefined}><input value={auth} onChange={ev => setAuth(ev.target.value)} placeholder={tAttr('token qk_…:secret')} data-testid="api-auth" /></Field>
      </div>
      {e.method === 'POST' && <Field label="Body (JSON)"><textarea rows={6} value={body} onChange={ev => setBody(ev.target.value)} className="api-body" data-testid="api-body" /></Field>}
      <div className="inline-form"><code className="api-line">{e.method} {path}</code><Btn variant="primary" icon={<Send size={16} />} onClick={send} data-testid="api-send">Send</Btn></div>
      {res && <div className="api-res" data-testid="api-res">
        <span className={cx('api-status', res.status < 300 ? 'ok' : 'bad')} data-testid="api-status">{res.status} {res.status === 200 ? 'OK' : res.status === 201 ? 'Created' : res.status === 401 ? 'Unauthorized' : res.status === 403 ? 'Forbidden' : res.status === 404 ? 'Not found' : 'Error'}</span>
        <pre>{preview.length > 6000 ? preview.slice(0, 6000) + '\n…' : preview}</pre>
      </div>}
      <p className="small muted">Responses follow the same rules a live server would: unknown or revoked keys get 401, missing permissions 403. Amounts are in AED.</p>
    </Section>
  )
}
