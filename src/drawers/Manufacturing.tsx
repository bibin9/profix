import { useLineUndo } from '../lib/lineUndo'
import { ProgressStrip, type OwnStep } from './ProgressPanel'
import { firstStore } from '../components/CrmFields'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { tf, t as tx, tAttr } from '../lib/i18n'
import { ItemOptions } from '../components/LazyOptions'
import { useState, useRef } from 'react'
import { ItemLink } from '../components/ProfileLink'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { Plus, Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow } from '../components/ui'
import { Btn, Actions, Postings } from './common'
import { History } from '../components/Approvals'
import { addBOM, setDefaultBOM, bomCost, opsMinutes, createWorkOrder, woNeeds, produced, produce, requestShortages, cancelWorkOrder, closeShort } from '../lib/manufacturing'
import { fmtAED, fmtDate, today } from '../lib/util'
import { RecordDetails } from '../components/RecordDetails'

export function BOMView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer } = useApp()
  const b = (idx.data.boms ?? []).find(x => x.id === id)
  if (!b) return <Drawer title="BOM not found"><p>This bill of materials no longer exists.</p></Drawer>
  const c = bomCost(idx, b)
  const it = idx.items.get(b.sku)
  return (
    <Drawer wide title={<>{b.no} <StatusBadge status={b.isDefault ? 'Default' : b.active ? 'Active' : 'Inactive'} /></>} subtitle={<>Makes {b.qty} × {b.sku} · {it?.name}</>}
      aside={<AsideBlock title="Cost per unit"><AsideRow label="Materials">{fmtAED(c.materials)}</AsideRow><AsideRow label="Operations">{fmtAED(c.ops)}</AsideRow><AsideRow label="Total">{fmtAED(c.unit)}</AsideRow><AsideRow label="Sells at">{fmtAED(it?.price ?? 0)}</AsideRow></AsideBlock>}
      footer={<Actions>{!b.isDefault && <Btn perm={['manufacturing', 'post']} disabled={busy} onClick={() => act(d => setDefaultBOM(d, b.id, user.id), `${b.no} is now the default for ${b.sku}.`)}>Make default</Btn>}
        <Btn perm={['manufacturing', 'create']} variant="primary" onClick={() => openDrawer({ kind: 'wo-new', bomId: b.id })} data-testid="bom-make">Make this</Btn></Actions>}>
      <Section title="Components">
        <table className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit cost')}</th><th className="num">{tx('Cost per unit made')}</th></tr></thead>
          <tbody>{c.lines.map(l => <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} /><td data-stack-label={tx('Qty')} className="num">{l.qty}</td><td data-stack-label={tx('Unit cost')} className="num">{fmtAED(l.unit)}</td><td data-stack-label={tx('Cost per unit made')} className="num">{fmtAED(l.cost)}</td></tr>)}</tbody></table>
      </Section>
      <Section title={`Operations (${opsMinutes(b)} minutes)`}>
        <table className="dt dt-stack"><thead><tr><th>{tx('Step')}</th><th className="num">{tx('Minutes')}</th><th className="num">{tx('Rate per hour')}</th><th className="num">{tx('Cost')}</th></tr></thead>
          <tbody>{b.operations.map(o => <tr key={o.name}><td>{o.name}</td><td data-stack-label={tx('Minutes')} className="num">{o.minutes}</td><td data-stack-label={tx('Rate per hour')} className="num">{fmtAED(o.ratePerHour)}</td><td data-stack-label={tx('Cost')} className="num">{fmtAED(o.minutes / 60 * o.ratePerHour)}</td></tr>)}</tbody></table>
      </Section>
      <History docId={b.id} />
    </Drawer>
  )
}

export function BOMNew({ start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const cf = (start ?? {}) as Partial<{ sku: string; qty: string; lines: { sku: string; qty: string }[]; ops: { name: string; minutes: string; rate: string }[] }>
  const { idx, act, user, busy, openDrawer } = useApp()
  const [sku, setSku] = useState(cf.sku ?? idx.data.items[0]?.sku ?? '')
  const [qty, setQty] = useState(cf.qty ?? '1')
  const [lines, setLines] = useState(cf.lines?.length ? cf.lines : [{ sku: '', qty: '1' }])
  const grid = useRef<HTMLTableElement>(null); useLineUndo(lines, setLines, grid)
  const [ops, setOps] = useState(cf.ops ?? [{ name: 'Assemble', minutes: '30', rate: '60' }])
  const save = () => { let id = ''; if (act(d => { id = addBOM(d, { sku, qty: Number(qty), lines: lines.map(l => ({ sku: l.sku, qty: Number(l.qty) })), operations: ops.map(o => ({ name: o.name, minutes: Number(o.minutes) || 0, ratePerHour: Number(o.rate) || 0 })) }, user.id).id }, 'Bill of materials saved.')) openDrawer({ kind: 'bom', id }, true) }
  const items = idx.data.items
  return (
    <Drawer wide title="New bill of materials" subtitle="What goes into an item you make, and the work it takes."
      footer={<Actions><Btn perm={['manufacturing', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="bom-save">Save BOM</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Item made"><MasterSelect kind="item" value={sku} onChange={v => setSku(v)} testid="bom-sku"><ItemOptions items={items} value={sku} /></MasterSelect></Field>
        <Field label="Quantity this makes"><input type="number" min={1} value={qty} onChange={e => setQty(e.target.value)} /></Field>
      </div>
      <Section title="Components">
        <table className="dt jv-table" ref={grid}><tbody>{lines.map((l, i) => <tr key={i}>
          <td><WrapSelect value={l.sku} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, sku: e.target.value } : x))} aria-label={`Component ${i + 1}`} data-testid={`bom-line-${i}`} data-rec-kind="item"><option value="">{tx('Choose…')}</option>{items.filter(x => x.sku !== sku).map(x => <option key={x.sku} value={x.sku}>{x.sku} · {x.name}</option>)}</WrapSelect></td>
          <td className="num"><input type="number" min={0} className="amt" value={l.qty} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} aria-label={`Quantity ${i + 1}`} data-testid={`bom-qty-${i}`} /></td>
          <td className="lc-remove">{lines.length > 1 && <button className="icon-btn" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label={`Remove component ${i + 1}`}><Trash2 size={16} /></button>}</td></tr>)}</tbody></table>
        <button className="link small" data-grid-add="" onClick={() => setLines(ls => [...ls, { sku: '', qty: '1' }])} data-testid="bom-add-line"><Plus size={13} /> Add component</button>
      </Section>
      <Section title="Operations">
        <table className="dt jv-table"><thead><tr><th>{tx('Step')}</th><th className="num">{tx('Minutes')}</th><th className="num">{tx('AED per hour')}</th><th /></tr></thead><tbody>{ops.map((o, i) => <tr key={i}>
          <td><input value={o.name} onChange={e => setOps(os => os.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} aria-label={`Operation ${i + 1}`} /></td>
          <td className="num"><input type="number" min={0} className="amt" value={o.minutes} onChange={e => setOps(os => os.map((x, j) => j === i ? { ...x, minutes: e.target.value } : x))} aria-label={`Minutes ${i + 1}`} /></td>
          <td className="num"><input type="number" min={0} className="amt" value={o.rate} onChange={e => setOps(os => os.map((x, j) => j === i ? { ...x, rate: e.target.value } : x))} aria-label={`Rate ${i + 1}`} /></td>
          <td><button className="icon-btn" onClick={() => setOps(os => os.filter((_, j) => j !== i))} aria-label={`Remove operation ${i + 1}`}><Trash2 size={16} /></button></td></tr>)}</tbody></table>
        <button className="link small" onClick={() => setOps(os => [...os, { name: '', minutes: '10', rate: '60' }])}><Plus size={13} /> Add operation</button>
      </Section>
    </Drawer>
  )
}

export function WOView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer } = useApp()
  const wo = (idx.data.workOrders ?? []).find(x => x.id === id)
  const [qty, setQty] = useState('')
  const [passed, setPassed] = useState(true)
  const [note, setNote] = useState('')
  if (!wo) return <Drawer title="Work order not found"><p>This work order no longer exists.</p></Drawer>
  const b = (idx.data.boms ?? []).find(x => x.id === wo.bomId)!
  const made = produced(wo), left = wo.qty - made
  const needs = woNeeds(idx.data, wo)
  const short = needs.filter(n => n.short > 0)
  const live = wo.status === 'Not started' || wo.status === 'In process'
  const q = Number(qty || left)
  const path: OwnStep[] = [{ label: 'Planned', sub: fmtDate(wo.planned), state: 'done' }, { label: 'Materials', sub: live ? short.length ? tf('{n} short', { n: short.length }) : tx('In stock') : '', state: short.length && live ? 'current' : 'done' },
    wo.status === 'Cancelled' ? { label: 'Cancelled', state: 'stopped' } : { label: 'Made', sub: tf('{done} of {all} units', { done: made, all: wo.qty }), state: live ? short.length && !made ? 'todo' : 'current' : 'done' }]
  const canMake = woNeeds(idx.data, wo, q).every(n => n.short === 0)
  return (
    <Drawer wide title={<>{wo.no} <StatusBadge status={wo.status} /></>} subtitle={<>{wo.qty} × {wo.sku} · {idx.items.get(wo.sku)?.name}</>}
      head={<ProgressStrip items={[['Planned', fmtDate(wo.planned)], ['Made', tf('{done} of {all} units', { done: made, all: wo.qty })], live && ['Materials', short.length ? `${short.length} short` : tx('In stock')], ['Materials from', idx.whs.get(wo.wh)?.name], ['Finished goods to', idx.whs.get(wo.fgWh)?.name], ['BOM', <button key="b" className="link" onClick={() => openDrawer({ kind: 'bom', id: b.id })}>{b.no}</button>]]} bar={[{ label: 'Planned', sub: fmtDate(wo.planned), state: 'done' }, { label: 'Materials', sub: short.length && live ? `${short.length} short` : 'In stock', state: short.length && live ? 'current' : 'done' }, { label: `Made ${made} of ${wo.qty}`, state: wo.status === 'Completed' ? 'done' : made ? 'current' : 'todo' }]} steps={path} testid="wo-progress" />}
      aside={<AsideBlock title="Order"><AsideRow label="Cost per unit now">{fmtAED(bomCost(idx, b).unit)}</AsideRow></AsideBlock>}
      footer={live ? <Actions>
        {!wo.entries.length && <Btn perm={['manufacturing', 'post']} variant="danger" disabled={busy} onClick={() => act(d => cancelWorkOrder(d, wo.id, user.id), `${wo.no} cancelled.`)}>Cancel</Btn>}
        {wo.entries.length > 0 && <Btn perm={['manufacturing', 'post']} disabled={busy} onClick={() => act(d => closeShort(d, wo.id, user.id), `${wo.no} closed at ${made}.`)}>Close short</Btn>}
        {short.length > 0 && <Btn perm={['manufacturing', 'create']} disabled={busy} onClick={() => act(d => requestShortages(d, wo.id, user.id), 'Material request raised for the shortages.')} data-testid="wo-request">{wo.mrIds?.length ? 'Request again' : 'Request missing materials'}</Btn>}
      </Actions> : undefined}>
      <Section title={live ? `Materials for the ${left} still to make` : 'Materials'}>
        <table className="dt dt-stack" data-testid="wo-needs"><thead><tr><th>{tx('Component')}</th><ItemHeads /><th className="num">{tx('Needed')}</th><th className="num">{tx('Free in stock')}</th><th className="num">{tx('Short')}</th></tr></thead>
          <tbody>{needs.map(n => <tr key={n.sku}><td className="nm-cell"><b>{n.sku}</b> <span className="muted">{idx.items.get(n.sku)?.name}</span></td><ItemCols sku={n.sku} /><td data-stack-label={tx('Needed')} className="num">{n.need}</td><td data-stack-label={tx('Free in stock')} className="num">{n.free}</td><td data-stack-label={tx('Short')} className="num">{n.short ? <b className="neg">{n.short}</b> : '—'}</td></tr>)}</tbody></table>
      </Section>
      {(wo.mrIds ?? []).length > 0 && <p className="small" data-testid="wo-mrs">Materials requested: {(wo.mrIds ?? []).map(id => idx.data.materialRequests.find(m => m.id === id)).filter(Boolean).map(m => <button key={m!.id} className="link" onClick={() => openDrawer({ kind: 'mr', id: m!.id })}>{m!.no} ({m!.status})</button>)}</p>}
      {live && <Section title="Book production">
        <div className="form-grid">
          <Field label="Quantity made" hint={canMake ? `Up to ${left}` : 'Not enough materials for this quantity'}><input type="number" min={1} max={left} value={qty} placeholder={String(left)} onChange={e => setQty(e.target.value)} data-testid="wo-qty" /></Field>
          <Field label="Quality inspection"><select value={passed ? 'pass' : 'fail'} onChange={e => setPassed(e.target.value === 'pass')} data-testid="wo-qc"><option value="pass">Passed</option><option value="fail">Failed</option></select></Field>
          <Field label="Inspection note"><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Insulation test 500V OK')} data-testid="wo-qc-note" /></Field>
        </div>
        <Btn perm={['manufacturing', 'post']} variant="primary" disabled={busy} onClick={() => { if (act(d => produce(d, wo.id, { qty: q, inspection: { passed, note } }, user.id), `${q} × ${wo.sku} made and received into ${idx.whs.get(wo.fgWh)?.name}.`)) setQty('') }} data-testid="wo-produce">Book {q} made</Btn>
      </Section>}
      {wo.entries.length > 0 && <Section title="Production runs">
        {wo.entries.map(e => <div key={e.id} className="wh-row small"><span><b>{e.no}</b> · {fmtDate(e.date)} · {e.qty} made at {fmtAED(e.unitCost)} each{e.inspection ? ` · QC ${e.inspection.passed ? 'passed' : 'failed'}${e.inspection.note ? `: ${e.inspection.note}` : ''}` : ''}</span><span>{fmtAED(e.qty * e.unitCost)}</span></div>)}
      </Section>}
      <RecordDetails><Section title="Finance posting"><Postings sourceId={wo.id} /></Section>
      <History docId={wo.id} /></RecordDetails>
    </Drawer>
  )
}

export function WONew({ bomId, start }: { bomId?: string; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const cf = (start ?? {}) as Partial<{ bomId: string; qty: string; wh: string }>
  const { idx, act, user, busy, openDrawer } = useApp()
  const boms = (idx.data.boms ?? []).filter(b => b.active)
  const [f, setF] = useState({ bomId: cf.bomId ?? bomId ?? boms.find(b => b.isDefault)?.id ?? '', qty: cf.qty ?? '10', wh: cf.wh ?? firstStore(idx.data.warehouses, 'all'), planned: today() })
  const save = () => { let id = ''; if (act(d => { id = createWorkOrder(d, { bomId: f.bomId, qty: Number(f.qty), wh: f.wh, planned: f.planned }, user.id).id }, 'Work order created.')) openDrawer({ kind: 'wo', id }, true) }
  return (
    <Drawer title="New work order" subtitle="Make or assemble items from their bill of materials."
      footer={<Actions><Btn perm={['manufacturing', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="wo-save">Create work order</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Bill of materials"><WrapSelect value={f.bomId} onChange={e => setF({ ...f, bomId: e.target.value })} data-testid="wo-bom" data-long-name="">{boms.map(b => <option key={b.id} value={b.id}>{b.no} · {b.sku} · {idx.items.get(b.sku)?.name}</option>)}</WrapSelect></Field>
        <Field label="Quantity to make"><input type="number" min={1} value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} data-testid="wo-new-qty" /></Field>
        <Field label="Materials from and goods to"><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF({ ...f, wh: v })}>{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Planned date"><input type="date" value={f.planned} onChange={e => setF({ ...f, planned: e.target.value })} /></Field>
      </div>
    </Drawer>
  )
}
