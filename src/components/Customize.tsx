import { t as tx, tf, tAttr } from '../lib/i18n'
import { useState } from 'react'
import { CheckCircle2, XCircle, Circle, GitBranch } from 'lucide-react'
import { useApp } from '../lib/store'
import { Section, Field, Btn, KV } from './ui'
import { fieldsFor, valuesFor, setCustomValues, showValue, wfStatus, wfAct, missingRequired, type CFDoctype, type WFDoctype } from '../lib/customize'
import { customValuesSave } from '../lib/extrasServer'
import { fmtAED, fmtDate, cx } from '../lib/util'

/** Extra fields the company added to this kind of record: shown and edited in place. */
export function CustomFieldsSection({ doctype, id, perm }: { doctype: CFDoctype; id: string; perm: Parameters<typeof Btn>[0]['perm'] }) {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const fields = fieldsFor(idx.data, doctype)
  const saved = valuesFor(idx.data, doctype, id)
  const [edit, setEdit] = useState<Record<string, string | number | boolean> | null>(null)
  if (!fields.length) return null
  const v = edit ?? saved
  const set = (k: string, x: string | boolean) => setEdit({ ...v, [k]: x })
  const missing = missingRequired(idx.data, doctype, id)
  const save = () => {
    if (server) void serverAct(() => customValuesSave(doctype, id, v), 'Saved.').then(r => { if (r) setEdit(null) })
    else if (act(d => setCustomValues(d, doctype, id, v, user.id), 'Saved.')) setEdit(null)
  }
  return (
    <Section title="More details" actions={edit ? undefined : (perm && can(perm[0], perm[1]) ? <button className="btn btn-sm btn-edit" onClick={() => setEdit({ ...saved })} data-testid="cf-edit">{tx('Edit')}</button> : undefined)}>
      {missing.length > 0 && !edit && <p className="small warn-text">Required but empty: {missing.map(f => f.label).join(', ')}</p>}
      {edit ? <>
        <div className="form-grid" data-testid="cf-form">
          {fields.map(f => <Field key={f.id} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.hint} helpId={`custom:${f.id}`} help={`${f.hint ? `${f.hint}. ` : ''}A field your company added under Settings › Custom Fields${f.required ? '; it must be filled' : ''}. It is kept with this record and can be used in reports.`}>
            {f.type === 'select' ? <select value={String(v[f.id] ?? '')} onChange={e => set(f.id, e.target.value)} data-testid={`cf-${f.label}`}><option value="">—</option>{f.options?.map(o => <option key={o}>{o}</option>)}</select>
              : f.type === 'check' ? <input type="checkbox" checked={!!v[f.id]} onChange={e => set(f.id, e.target.checked)} data-testid={`cf-${f.label}`} />
              : <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={String(v[f.id] ?? '')} onChange={e => set(f.id, e.target.value)} data-testid={`cf-${f.label}`} />}
          </Field>)}
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="cf-save">Save</Btn><Btn onClick={() => setEdit(null)}>Cancel</Btn></div>
      </> : <div data-testid="cf-values"><KV items={fields.map(f => [f.label, showValue(f, saved[f.id]) || '—'] as [string, string])} /></div>}
    </Section>
  )
}

/** Where a document stands in its approval workflow, with the next approver's buttons. */
export function WorkflowBar({ doctype, id }: { doctype: WFDoctype; id: string }) {
  const { idx, act, user, busy } = useApp()
  const [note, setNote] = useState('')
  const s = wfStatus(idx.data, doctype, id)
  if (!s) return null
  const roleName = (r: string) => idx.data.roles.find(x => x.id === r)?.name ?? r
  const mine = s.next && user.roleId === s.next.role
  const who = (u: string) => idx.data.users.find(x => x.id === u)?.name ?? u
  return (
    <div className={cx('wf-bar', s.rejected ? 'rejected' : s.done ? 'done' : 'pending')} data-testid="wf-bar">
      <div className="wf-head"><GitBranch size={16} aria-hidden /> <b>{s.wf.name}</b> <span className="muted small">· {tf('applies from {min} · this one {amount}', { min: fmtAED(s.wf.minAmount), amount: fmtAED(s.doc.amount) })}</span></div>
      <ol className="wf-steps">
        {s.wf.steps.map((st, i) => { const h = s.st.history.find(x => x.step === st.name)
          const state = h?.action === 'Rejected' ? 'rejected' : i < s.st.step ? 'done' : i === s.st.step && !s.rejected ? 'current' : 'todo'
          return <li key={st.name} className={cx('wf-step', state)}>{state === 'done' ? <CheckCircle2 size={15} aria-hidden /> : state === 'rejected' ? <XCircle size={15} aria-hidden /> : <Circle size={15} aria-hidden />}
            <span><b>{st.name}</b><br /><span className="muted small">{h ? `${h.action} by ${who(h.by)} on ${fmtDate(h.at)}${h.note ? `: ${h.note}` : ''}` : roleName(st.role)}</span></span></li> })}
      </ol>
      {s.next && <div className="wf-act">
        {mine ? <><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Note (required to reject)')} aria-label={tAttr('Workflow note')} data-testid="wf-note" />
          <Btn variant="danger" disabled={busy} onClick={() => act(d => wfAct(d, doctype, id, false, user.id, note), `${s.next!.name}: rejected.`)} data-testid="wf-reject">Reject</Btn>
          <Btn variant="primary" disabled={busy} onClick={() => { if (act(d => wfAct(d, doctype, id, true, user.id, note), `${s.next!.name}: approved.`)) setNote('') }} data-testid="wf-approve">Approve: {s.next.name}</Btn></>
          : <span className="small">Waiting for <b>{s.next.name}</b> by the {roleName(s.next.role)} role.</span>}
      </div>}
    </div>
  )
}
