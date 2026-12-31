import { t, t as tx, tf, tAttr } from '../lib/i18n'
import { useState } from 'react'
import { Plus, Trash2, GitBranch, ArrowRight, SlidersHorizontal } from 'lucide-react'
import { useApp } from '../lib/store'
import { CF_DOCTYPES, WF_DOCTYPES, addCustomField, removeCustomField, saveWorkflow, wfStatus, type CFDoctype, type CFType, type WFDoctype, type Workflow } from '../lib/customize'
import { customFieldAdd, customFieldRemove } from '../lib/extrasServer'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, EmptyState, Field, Badge, Modal } from '../components/ui'
import { fmtAED, fmtDate, today, cx } from '../lib/util'

const TYPES: { id: CFType; label: string }[] = [{ id: 'text', label: 'Text' }, { id: 'number', label: 'Number' }, { id: 'date', label: 'Date' }, { id: 'select', label: 'Choice list' }, { id: 'check', label: 'Yes / No' }]

/* ---------------- custom fields ---------------- */
export function CustomFieldsPage() {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const [doctype, setDoctype] = useState<CFDoctype>('customer')
  const blank = { label: '', type: 'text' as CFType, options: '', required: false, showInList: false, hint: '' }
  const [f, setF] = useState(blank)
  const all = idx.data.customFields ?? []
  const fields = all.filter(x => x.doctype === doctype)
  const filled = (id: string) => Object.entries(idx.data.customValues ?? {}).filter(([k, v]) => k.startsWith(`${doctype}:`) && v[id] !== undefined && v[id] !== '').length
  const rows: Row[] = fields.map(x => ({ _id: x.id, label: x.label, type: tx(TYPES.find(t => t.id === x.type)?.label ?? x.type), options: x.options?.join(', ') ?? '', flags: [x.required && tx('Required'), x.showInList && tx('In list')].filter(Boolean).join(' · '), filled: filled(x.id) }))
  const editable = can('settings', 'create')
  const typed = () => ({ doctype, label: f.label, type: f.type, options: f.options.split(','), required: f.required, showInList: f.showInList, hint: f.hint || undefined })
  const add = () => {
    if (server) void serverAct(() => customFieldAdd(typed()), tf('{name} added.', { name: f.label.trim() })).then(r => { if (r) setF(blank) })
    else if (act(d => addCustomField(d, typed(), user.id), `${f.label} added.`)) setF(blank)
  }
  // what was filled in goes with the field, so a field in use asks first
  const [drop, setDrop] = useState<Row | null>(null)
  const remove = (r: Row) => {
    if (server) void serverAct(() => customFieldRemove(String(r._id)), 'Field removed.').then(x => { if (x) setDrop(null) })
    else if (act(d => removeCustomField(d, String(r._id), user.id), 'Field removed.')) setDrop(null)
  }
  return (
    <div>
      <PageHeader title="Custom Fields" subtitle={<span className="muted">Add your own fields to customers, items, orders and more. No code, no upgrade: they show on the record, can be required, and can appear as a list column.</span>} />
      <div className="login-chips cf-tabs" role="tablist" aria-label={tAttr('Record type')}>
        {CF_DOCTYPES.map(t => { const n = all.filter(x => x.doctype === t.id).length
          return <button key={t.id} role="tab" aria-selected={doctype === t.id} className={cx('chip-toggle', doctype === t.id && 'on')} onClick={() => setDoctype(t.id)} data-testid={`cf-type-${t.id}`}>{tx(t.label)}{n ? ` · ${n}` : ''}</button> })}
      </div>
      <Section title={tf('Fields on {record}', { record: tx(CF_DOCTYPES.find(t => t.id === doctype)?.label ?? '') })}>
        {fields.length ? <DataTable compact cols={[
          { key: 'label', label: 'Field' }, { key: 'type', label: 'Type' }, { key: 'options', label: 'Choices' }, { key: 'flags', label: 'Rules' }, { key: 'filled', label: 'Records filled', type: 'num' },
          ...(editable ? [{ key: 'x', label: '', noSort: true, noCsv: true, render: (r: Row) => <button className="link small danger-text" onClick={() => server && Number(r.filled) > 0 ? setDrop(r) : remove(r)} aria-label={`Remove ${r.label}`} data-testid={`cf-remove-${r.label}`}><Trash2 size={14} aria-hidden /> {tx('Remove')}</button> }] : []),
        ]} rows={rows} /> : <EmptyState title="No custom fields here yet">Add one below and it appears on every record of this type.</EmptyState>}
      </Section>
      {editable && <Section title="Add a field">
        <div className="form-grid" data-testid="cf-new">
          <Field label="Field name" required><input value={f.label} onChange={e => setF({ ...f, label: e.target.value })} placeholder={tAttr('e.g. Account manager')} data-testid="cfn-label" /></Field>
          <Field label="Type"><select value={f.type} onChange={e => setF({ ...f, type: e.target.value as CFType })} data-testid="cfn-type">{TYPES.map(t => <option key={t.id} value={t.id}>{tx(t.label)}</option>)}</select></Field>
          {f.type === 'select' && <Field label="Choices" hint="Separate with commas"><input value={f.options} onChange={e => setF({ ...f, options: e.target.value })} placeholder={tAttr('Gold, Silver, Bronze')} data-testid="cfn-options" /></Field>}
          <Field label="Help text"><input value={f.hint} onChange={e => setF({ ...f, hint: e.target.value })} placeholder={tAttr('Optional')} /></Field>
          <Field label="Rules"><span className="inline-form">
            <label className="check"><input type="checkbox" checked={f.required} onChange={e => setF({ ...f, required: e.target.checked })} data-testid="cfn-required" /> {tx('Required')}</label>
            <label className="check"><input type="checkbox" checked={f.showInList} onChange={e => setF({ ...f, showInList: e.target.checked })} data-testid="cfn-list" /> {tx('Show in list')}</label>
          </span></Field>
        </div>
        <Btn variant="primary" icon={<Plus size={16} />} disabled={busy} onClick={add} data-testid="cfn-add">Add field</Btn>
      </Section>}
      {drop && <Modal ask title={tf('Remove {name}?', { name: String(drop.label) })} onClose={() => setDrop(null)} actions={<>
        <Btn variant="danger" disabled={busy} onClick={() => remove(drop)} data-testid="cf-remove-yes">{t('Remove')}</Btn><Btn onClick={() => setDrop(null)}>Cancel</Btn></>}>
        <p className="small">{tf('Records filled in: {n}. What was filled in is removed with it.', { n: String(drop.filled) })}</p></Modal>}
    </div>
  )
}

/* ---------------- workflows ---------------- */
type Draft = Omit<Workflow, 'id'> & { id?: string }
export function WorkflowsPage() {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const list = d.workflows ?? []
  const [draft, setDraft] = useState<Draft | null>(null)
  const roleName = (r: string) => d.roles.find(x => x.id === r)?.name ?? r
  const editable = can('settings', 'create')
  const docs = (w: Workflow) => {
    const ids = w.doctype === 'so' ? d.salesOrders.map(x => x.id) : w.doctype === 'po' ? d.pos.map(x => x.id) : (d.claims ?? []).map(x => x.id)
    return ids.map(id => ({ id, s: wfStatus(d, w.doctype, id) })).filter(x => x.s && x.s.wf.id === w.id)
  }
  const waiting = list.flatMap(w => docs(w).filter(x => !x.s!.done && !x.s!.rejected).map(x => ({ w, ...x })))
  const save = () => { if (draft && act(dd => saveWorkflow(dd, draft, user.id), 'Workflow saved.')) setDraft(null) }
  const setStep = (i: number, p: Partial<{ name: string; role: string }>) => draft && setDraft({ ...draft, steps: draft.steps.map((s, j) => j === i ? { ...s, ...p } : s) })
  return (
    <div>
      <PageHeader title="Workflows" subtitle={<span className="muted">Set the approval stages a document must pass, who approves each one, and from what amount. Delivery, receiving or approval stays blocked until every stage is approved.</span>}
        actions={editable && !draft ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setDraft({ name: '', doctype: 'po', minAmount: 0, activeFrom: today(), active: true, steps: [{ name: '', role: 'finance' }] })} data-testid="wf-new">New workflow</Btn> : undefined} />
      {draft && <Section title={draft.id ? `Edit ${draft.name}` : 'New workflow'}>
        <div className="form-grid" data-testid="wf-form">
          <Field label="Name"><input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder={tAttr('e.g. Big purchase orders')} data-testid="wff-name" /></Field>
          <Field label="Applies to"><select value={draft.doctype} onChange={e => setDraft({ ...draft, doctype: e.target.value as WFDoctype })} data-testid="wff-doctype">{WF_DOCTYPES.map(t => <option key={t.id} value={t.id}>{t.label} (blocks {t.gate})</option>)}</select></Field>
          <Field label="From amount (AED)" hint="0 means every document"><input type="number" min={0} value={draft.minAmount} onChange={e => setDraft({ ...draft, minAmount: Number(e.target.value) })} data-testid="wff-min" /></Field>
          <Field label="Documents dated from"><input type="date" value={draft.activeFrom} onChange={e => setDraft({ ...draft, activeFrom: e.target.value })} /></Field>
          <Field label="Status"><label className="check"><input type="checkbox" checked={draft.active} onChange={e => setDraft({ ...draft, active: e.target.checked })} data-testid="wff-active" /> Active</label></Field>
        </div>
        <h4 className="sub-head">Stages, in order</h4>
        {draft.steps.map((s, i) => <div key={i} className="inline-form wf-stage-row">
          <span className="wf-num">{i + 1}</span>
          <input value={s.name} onChange={e => setStep(i, { name: e.target.value })} placeholder={tAttr('Stage name, e.g. Finance review')} aria-label={`Stage ${i + 1} name`} data-testid={`wff-step-${i}`} />
          <select value={s.role} onChange={e => setStep(i, { role: e.target.value })} aria-label={`Stage ${i + 1} approver`} data-testid={`wff-role-${i}`}>{d.roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          {draft.steps.length > 1 && <button className="link small" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })} aria-label={`Remove stage ${i + 1}`}><Trash2 size={14} aria-hidden /></button>}
        </div>)}
        <button className="link small" onClick={() => setDraft({ ...draft, steps: [...draft.steps, { name: '', role: 'owner' }] })} data-testid="wff-add-step"><Plus size={14} aria-hidden /> Add stage</button>
        <div className="inline-form" style={{ marginTop: 12 }}><Btn variant="primary" disabled={busy} onClick={save} data-testid="wff-save">Save workflow</Btn><Btn onClick={() => setDraft(null)}>Cancel</Btn></div>
      </Section>}
      {list.length === 0 && !draft && <EmptyState title="No workflows yet" art="empty">Create one to require approvals before delivery, receiving or claim approval.</EmptyState>}
      <div className="wf-cards">
        {list.map(w => { const ds = docs(w); const open = ds.filter(x => !x.s!.done && !x.s!.rejected).length
          return <Section key={w.id} className="wf-card" title={<span><GitBranch size={16} aria-hidden /> {w.name}</span>}
            actions={<span className="inline-form">{w.active ? <Badge tone="green">Active</Badge> : <Badge>Off</Badge>}
              {editable && <button className="btn btn-sm btn-edit" onClick={() => setDraft({ ...w })} data-testid={`wf-edit-${w.name}`}>Edit</button>}
              {editable && <button className="link small" onClick={() => act(dd => saveWorkflow(dd, { ...w, active: !w.active }, user.id), w.active ? 'Workflow switched off.' : 'Workflow switched on.')} data-testid={`wf-toggle-${w.name}`}>{w.active ? 'Switch off' : 'Switch on'}</button>}</span>}>
            <p className="small muted">{WF_DOCTYPES.find(t => t.id === w.doctype)?.label}s {w.minAmount ? `from ${fmtAED(w.minAmount)}` : 'of any amount'}, dated from {fmtDate(w.activeFrom)}. Blocks {WF_DOCTYPES.find(t => t.id === w.doctype)?.gate} until approved.</p>
            <div className="wf-flow" data-testid="wf-flow">
              <span className="wf-chip start">Draft</span>
              {w.steps.map((s, i) => <span key={i} className="wf-flow-item"><ArrowRight size={14} aria-hidden /><span className="wf-chip"><b>{s.name}</b><br /><span className="small muted">{roleName(s.role)}</span></span></span>)}
              <span className="wf-flow-item"><ArrowRight size={14} aria-hidden /><span className="wf-chip end">Approved</span></span>
            </div>
            <p className="small">{ds.length} document{ds.length === 1 ? '' : 's'} in this workflow · {open} waiting</p>
          </Section> })}
      </div>
      {waiting.length > 0 && <Section title={<span><SlidersHorizontal size={16} aria-hidden /> Waiting for approval</span>}>
        <DataTable compact cols={[{ key: 'no', label: 'Document' }, { key: 'wf', label: 'Workflow' }, { key: 'amount', label: 'Amount', type: 'aed' }, { key: 'stage', label: 'Waiting for' }, { key: 'role', label: 'Approver' }]}
          rows={waiting.map(x => ({ _id: x.id, no: x.s!.doc.no, wf: x.w.name, amount: x.s!.doc.amount, stage: x.s!.next!.name, role: roleName(x.s!.next!.role), kind: x.w.doctype }))}
          onRowClick={r => openDrawer(r.kind === 'so' ? { kind: 'so', id: String(r._id) } : r.kind === 'po' ? { kind: 'po', id: String(r._id) } : { kind: 'claim', id: String(r._id) })} />
      </Section>}
    </div>
  )
}
