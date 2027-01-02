import { useState } from 'react'
import { Copy, Pencil, Plus, Send, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { Badge, Btn, Field, Modal } from '../../components/ui'
import { t as tx, tf } from '../../lib/i18n'
import { removeLinkOnServer, saveLinkOnServer, testLinkOnServer, type OutsideLink, type Setup } from '../../lib/process'

/* Workflow Studio, Phase 3 step 6 (23 Dec): the outside systems PROfixs tells when a document reaches a step. The address and the
   key are kept on the server: the key is shown once, when it is made, and the address only as the name of its server. */

/** One outside system. After saving a new one it stays open, to copy the key and send a test. */
export function LinkPop({ link, onClose, onSaved }: { link?: OutsideLink; onClose: () => void; onSaved: (id: string) => Promise<unknown> | void }) {
  const { toast } = useApp()
  const [saved, setSaved] = useState(link), [key, setKey] = useState('')
  const [f, setF] = useState({ name: link?.name ?? '', url: '', details: link?.details ?? false, active: link?.active ?? true })
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null), [err, setErr] = useState('')
  const changed = !saved || f.name.trim() !== saved.name || !!f.url.trim() || f.details !== saved.details || f.active !== saved.active
  const problem = f.name.trim().length < 2 ? tx('Give the outside system a name.') : !saved && !f.url.trim() ? tx('Enter the address the other system gave you.') : ''
  const save = async (newKey = false) => {
    setBusy(true); setErr(''); setSaid(null)
    try {
      const r = await saveLinkOnServer({ ...(saved ? { id: saved.id } : {}), name: f.name.trim(), url: f.url.trim(), details: f.details, active: f.active, ...(newKey ? { newKey } : {}) })
      const first = !saved
      setSaved(r.link); setF(x => ({ ...x, url: '' })); if (r.key) setKey(r.key)
      await onSaved(r.link.id); toast('ok', tf('{name} saved.', { name: r.link.name }))
      if (!first && !newKey) onClose()
    } catch (e) { setErr(tx((e as Error).message)) } finally { setBusy(false) }
  }
  const test = async () => {
    setBusy(true); setSaid(null)
    try { const r = await testLinkOnServer(saved!.id); setSaid({ ok: r.ok, text: r.ok ? tf('{name} received the test message.', { name: saved!.name }) : tf('Not received: {why}.', { why: tx(r.problem ?? '') }) }) } catch (e) { setSaid({ ok: false, text: tx((e as Error).message) }) } finally { setBusy(false) }
  }
  const copy = async () => { try { await navigator.clipboard.writeText(key); toast('ok', tx('Key copied.')) } catch { toast('err', tx('Select the key and copy it.')) } }
  return <Modal title={saved ? tf('Outside system: {name}', { name: saved.name }) : tx('New outside system')} onClose={onClose} actions={<>
    {changed && <Btn variant="primary" disabled={busy || !!problem} title={problem || undefined} onClick={() => void save()} data-testid="ps-link-save">{tx('Save')}</Btn>}<Btn onClick={onClose} data-testid="ps-link-close">{tx(changed ? 'Cancel' : 'Close')}</Btn></>}>
    <div className="ps-pop" data-testid="ps-link-pop">
      <Field label="Name of the other system" required wide><input value={f.name} maxLength={60} placeholder={tx('e.g. Delivery company')} onChange={e => setF({ ...f, name: e.target.value })} data-testid="ps-link-name" /></Field>
      <Field label="Address to send to" required={!saved} wide hint={saved ? tf('Sends to {host}. Leave empty to keep it.', { host: saved.host }) : tx('The other system gives it to you, often called a webhook address. It starts with https://')}><input type="url" inputMode="url" autoComplete="off" value={f.url} maxLength={1000} placeholder={tx('https://')} onChange={e => setF({ ...f, url: e.target.value })} data-testid="ps-link-url" /></Field>
      <div className="ps-checks"><label className="ps-check"><input type="checkbox" checked={f.details} onChange={() => setF({ ...f, details: !f.details })} data-testid="ps-link-details" /> {tx('Also send the customer, supplier or employee name and the total')}</label>
        {saved && <label className="ps-check"><input type="checkbox" checked={f.active} onChange={() => setF({ ...f, active: !f.active })} data-testid="ps-link-active" /> {tx('Switched on')}</label>}</div>
      <p className="small muted">{tx('It is always told the kind of document, its number, its branch and what happened. It can change nothing in PROfixs.')}</p>
      {key && <div className="ps-link-key" data-testid="ps-link-key-box"><Field label="Signing key" wide hint={tx('Shown only now. Give it to the other system, so that it can check that a message is from PROfixs.')}><input readOnly value={key} onFocus={e => e.target.select()} data-testid="ps-link-key" /></Field><Btn size="sm" icon={<Copy size={14} />} onClick={() => void copy()} data-testid="ps-link-copy">{tx('Copy')}</Btn></div>}
      {saved && !changed && <div className="ps-acts"><Btn size="sm" icon={<Send size={14} />} disabled={busy} onClick={() => void test()} data-testid="ps-link-test">{tx('Send a test message')}</Btn>
        {!key && <button type="button" className="link small" disabled={busy} onClick={() => void save(true)} data-testid="ps-link-newkey">{tx('Make a new key (the old one stops working)')}</button>}</div>}
      {said && <p className={`small ${said.ok ? 'ps-link-ok' : 'ps-problems'}`} role="status" data-testid="ps-link-said">{said.text}</p>}
      {err && <p className="small ps-problems" role="alert" data-testid="ps-link-err">{err}</p>}
    </div>
  </Modal>
}

/** All of them, with what can be done to each. */
export function LinksPop({ setup, reload, onClose }: { setup: Setup; reload: () => Promise<unknown>; onClose: () => void }) {
  const { serverAct, busy } = useApp()
  const [pop, setPop] = useState<OutsideLink | 'new' | null>(null)
  return <Modal title={tx('Outside systems')} onClose={onClose} actions={<Btn onClick={onClose}>{tx('Close')}</Btn>}>
    <div className="ps-pop" data-testid="ps-links">
      <p className="small muted">{tx('PROfixs can tell another system, such as a delivery company or your website, that a document reached a step. Add it here, then choose it in an automatic task.')}</p>
      {!setup.links.length ? <p className="small muted" data-testid="ps-links-empty">{tx('None yet.')}</p> : <ul className="ps-list">{setup.links.map(l => <li key={l.id} className={l.active ? undefined : 'off'} data-testid={`ps-link-${l.name}`}>
        <div><b dir="auto">{l.name}</b>{!l.active && <> <Badge tone="neutral">{tx('Off')}</Badge></>}<div className="small" dir="ltr">{l.host}</div></div>
        {setup.canEdit && <span className="ps-row-acts"><button className="btn btn-sm btn-edit" aria-label={tf('Edit {name}', { name: l.name })} onClick={() => setPop(l)} data-testid={`ps-link-edit-${l.name}`}><Pencil size={15} /></button><button className="btn btn-ghost" disabled={busy} aria-label={tf('Remove {name}', { name: l.name })} onClick={() => void serverAct(() => removeLinkOnServer(l.id), tf('{name} removed.', { name: l.name })).then(reload)} data-testid={`ps-link-del-${l.name}`}><Trash2 size={15} /></button></span>}
      </li>)}</ul>}
      {setup.canEdit && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setPop('new')} data-testid="ps-link-new">{tx('New outside system')}</Btn>}
    </div>
    {pop && <LinkPop link={pop === 'new' ? undefined : pop} onClose={() => setPop(null)} onSaved={reload} />}
  </Modal>
}
