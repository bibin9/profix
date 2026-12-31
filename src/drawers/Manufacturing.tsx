import { useLineUndo } from '../lib/lineUndo'
import { ProgressStrip, type OwnStep } from './ProgressPanel'
import { firstStore } from '../components/CrmFields'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { tf, t as tx, tAttr } from '../lib/i18n'
import { ItemOptions } from '../components/LazyOptions'
import { useMemo, useState, useRef } from 'react'
import { ItemLink } from '../components/ProfileLink'
import { MasterSelect } from '../components/MasterSelect'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow } from '../components/ui'
import { Btn, Actions, Postings } from './common'
import { History } from '../components/Approvals'
import { addBOM, setDefaultBOM, bomCost, opsMinutes, createWorkOrder, changeWorkOrder, submitWorkOrder, woNeeds, woActions, woEnough, woLive, woRequests, produced, produce, requestShortages, cancelWorkOrder, closeShort } from '../lib/manufacturing'
import { bomSave, bomDefault, woSave, woStep, woRequest, woProduce } from '../lib/mfgServer'
import { lotBody } from '../lib/server'
import { lotGap, type Lot } from '../lib/lots'
import { useRun } from '../lib/useRun'
import { BatchBoxes, LotGapNote } from '../components/BatchBoxes'
import type { Data } from '../lib/types'
import { fmtAED, fmtDate, today } from '../lib/util'
import { DocNotes } from '../components/DocNotes'
import { RecordDetails } from '../components/RecordDetails'

export function BOMView({ id }: { id: string }) {
  const { idx, user, busy, openDrawer } = useApp()
  const run = useRun()
  const b = (idx.data.boms ?? []).find(x => x.id === id)
  if (!b) return <Drawer title="BOM not found"><p>This bill of materials no longer exists.</p></Drawer>
  const c = bomCost(idx, b)
  const it = idx.items.get(b.sku)
  return (
    <Drawer wide del={{ type: 'bom', id: b.id }} title={<>{b.no} <StatusBadge status={b.isDefault ? 'Default' : b.active ? 'Active' : 'Inactive'} /></>} subtitle={<>Makes {b.qty} × {b.sku} · {it?.name}</>}
      aside={!b.noCost && <AsideBlock title="Cost per unit"><AsideRow label="Materials">{fmtAED(c.materials)}</AsideRow><AsideRow label="Operations">{fmtAED(c.ops)}</AsideRow><AsideRow label="Total">{fmtAED(c.unit)}</AsideRow><AsideRow label="Sells at">{fmtAED(it?.price ?? 0)}</AsideRow></AsideBlock>}
      footer={<Actions>{!b.isDefault && <Btn perm={['manufacturing', 'post']} disabled={busy} onClick={() => void run(d => setDefaultBOM(d, b.id, user.id), () => bomDefault(b.id), tf('{no} is now the default for {sku}.', { no: b.no, sku: b.sku }))} data-testid="bom-default">Make default</Btn>}
        <Btn perm={['manufacturing', 'create']} variant="primary" onClick={() => openDrawer({ kind: 'wo-new', bomId: b.id })} data-testid="bom-make">Make this</Btn></Actions>}>
      <Section title="Components">
        <table className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th>{!b.noCost && <><th className="num">{tx('Unit cost')}</th><th className="num">{tx('Cost per unit made')}</th></>}</tr></thead>
          <tbody>{c.lines.map(l => <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} /><td data-stack-label={tx('Qty')} className="num">{l.qty}</td>{!b.noCost && <><td data-stack-label={tx('Unit cost')} className="num">{fmtAED(l.unit)}</td><td data-stack-label={tx('Cost per unit made')} className="num">{fmtAED(l.cost)}</td></>}</tr>)}</tbody></table>
      </Section>
      <Section title={`Operations (${opsMinutes(b)} minutes)`}>
        <table className="dt dt-stack"><thead><tr><th>{tx('Step')}</th><th className="num">{tx('Minutes')}</th><th className="num">{tx('Rate per hour')}</th><th className="num">{tx('Cost')}</th></tr></thead>
          <tbody>{b.operations.map((o, i) => <tr key={i}><td>{o.name}</td><td data-stack-label={tx('Minutes')} className="num">{o.minutes}</td><td data-stack-label={tx('Rate per hour')} className="num">{fmtAED(o.ratePerHour)}</td><td data-stack-label={tx('Cost')} className="num">{fmtAED(o.minutes / 60 * o.ratePerHour)}</td></tr>)}</tbody></table>
      </Section>
      <DocNotes kind="bom" id={b.id} />
      <History docId={b.id} kind="bom" />
    </Drawer>
  )
}

export function BOMNew({ start, pick }: { /** opened with "+ New" from a list, which then selects it */ pick?: string; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const cf = (start ?? {}) as Partial<{ sku: string; qty: string; lines: { sku: string; qty: string }[]; ops: { name: string; minutes: string; rate: string }[] }>
  const { idx, user, busy, openDrawer, closeDrawer, setPicked } = useApp()
  const run = useRun()
  // only goods kept in stock can be made or used: a service, a non-stock item and a template of variants cannot
  const items = useMemo(() => idx.data.items.filter(i => i.kind !== 'service' && i.kind !== 'nonstock' && !i.hasVariants), [idx.data.items])
  const [sku, setSku] = useState(cf.sku ?? '')
  const [qty, setQty] = useState(cf.qty ?? '1')
  const [lines, setLines] = useState(cf.lines?.length ? cf.lines : [{ sku: '', qty: '1' }])
  const grid = useRef<HTMLTableElement>(null); useLineUndo(lines, setLines, grid)
  const parts = useMemo(() => items.filter(x => x.sku !== sku), [items, sku])
  const [ops, setOps] = useState(cf.ops ?? [{ name: 'Assemble', minutes: '30', rate: '60' }])
  const save = async () => {
    let id = ''
    // a line nobody filled in is left out, as on every document
    const body = { sku, qty: Number(qty), lines: lines.filter(l => l.sku).map(l => ({ sku: l.sku, qty: Number(l.qty) })), operations: ops.filter(o => o.name.trim() || Number(o.minutes) > 0).map(o => ({ name: o.name, minutes: Number(o.minutes) || 0, ratePerHour: Number(o.rate) || 0 })) }
    if (!await run(d => { id = addBOM(d, body, user.id).id }, async () => { id = (await bomSave(body)).id }, 'Bill of materials saved.')) return
    if (pick) { setPicked(pick, id); closeDrawer() } else openDrawer({ kind: 'bom', id }, true)
  }
  return (
    <Drawer wide title="New bill of materials" subtitle="What goes into an item you make, and the work it takes."
      footer={<Actions><Btn perm={['manufacturing', 'create']} variant="primary" disabled={busy} onClick={() => void save()} data-testid="bom-save">Save BOM</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Item made" required><MasterSelect kind="item" value={sku} onChange={v => setSku(v)} testid="bom-sku"><option value="">{tx('Choose item…')}</option><ItemOptions items={items} value={sku} /></MasterSelect></Field>
        <Field label="Quantity this makes" required><input type="number" min={0} step="any" value={qty} onChange={e => setQty(e.target.value)} data-testid="bom-qty" /></Field>
      </div>
      <Section title="Components">
        <table className="dt jv-table bom-lines" ref={grid}><thead><tr><th>{tx('Component')}</th><th className="num">{tx('Qty')}</th><th aria-label={tAttr('Remove')} /></tr></thead><tbody>{lines.map((l, i) => <tr key={i}>
          <td><MasterSelect kind="item" noOpen value={l.sku} onChange={v => setLines(ls => ls.map((x, j) => j === i ? { ...x, sku: v } : x))} aria-label={`Component ${i + 1}`} testid={`bom-line-${i}`}><option value="">{tx('Choose…')}</option><ItemOptions items={parts} value={l.sku} /></MasterSelect></td>
          <td className="num"><input type="number" min={0} step="any" className="amt" value={l.qty} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} aria-label={`Quantity ${i + 1}`} data-testid={`bom-qty-${i}`} /></td>
          <td className="lc-remove">{lines.length > 1 && <button className="icon-btn" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label={`Remove component ${i + 1}`}><Trash2 size={16} /></button>}</td></tr>)}</tbody></table>
        <button className="link small" data-grid-add="" onClick={() => setLines(ls => [...ls, { sku: '', qty: '1' }])} data-testid="bom-add-line"><Plus size={13} /> Add component</button>
      </Section>
      <Section title="Operations">
        <table className="dt jv-table bom-ops"><thead><tr><th>{tx('Step')}</th><th className="num">{tx('Minutes')}</th><th className="num">{tx('AED per hour')}</th><th /></tr></thead><tbody>{ops.map((o, i) => <tr key={i}>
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
  const { idx, user, busy, openDrawer } = useApp()
  const run = useRun()
  const wo = (idx.data.workOrders ?? []).find(x => x.id === id)
  const [qty, setQty] = useState('')
  const [passed, setPassed] = useState(true)
  const [note, setNote] = useState('')
  const [lot, setLot] = useState<Lot>()
  if (!wo) return <Drawer title="Work order not found"><p>This work order no longer exists.</p></Drawer>
  const b = (idx.data.boms ?? []).find(x => x.id === wo.bomId)
  const made = produced(wo), left = wo.qty - made
  const needs = woNeeds(idx.data, wo)
  const short = needs.filter(n => n.short > 0)
  const live = woLive(wo), draft = wo.status === 'Draft', acts = woActions(idx.data, wo), mrs = woRequests(idx.data, wo), noCost = !b || !!b.noCost
  const q = Number(qty || left)
  const path: OwnStep[] = [{ label: 'Planned', sub: fmtDate(wo.planned), state: draft ? 'current' : 'done' }, { label: 'Materials', sub: live ? short.length ? tf('{n} short', { n: short.length }) : tx('In stock') : '', state: draft ? 'todo' : short.length && live ? 'current' : 'done' },
    wo.status === 'Cancelled' ? { label: 'Cancelled', state: 'stopped' } : { label: 'Made', sub: tf('{done} of {all} units', { done: made, all: wo.qty }), state: draft ? 'todo' : live ? short.length && !made ? 'todo' : 'current' : 'done' }]
  const canMake = woEnough(idx.data, wo, q)
  const gap = lotGap(idx.data, idx.items, [{ sku: wo.sku, qty: q, lot }])
  const step = (s: 'submit' | 'cancel' | 'close', local: (d: Data) => unknown, ok: string) => void run(local, () => woStep(wo.id, s), ok)
  const book = async () => { if (await run(d => produce(d, wo.id, { qty: q, inspection: { passed, note } }, user.id), () => woProduce(wo.id, { qty: q, passed, note, ...lotBody({ qty: q, lot }) }), tf('{q} × {sku} made and received into {wh}.', { q, sku: wo.sku, wh: idx.whs.get(wo.fgWh)?.name ?? wo.fgWh }))) { setQty(''); setNote(''); setLot(undefined) } }
  return (
    <Drawer wide del={{ type: 'work_order', id: wo.id }} edit={acts.includes('edit') && <Btn icon={<Pencil size={16} />} perm={['manufacturing', 'create']} onClick={() => openDrawer({ kind: 'wo-new', edit: wo.id })} data-testid="wo-edit">Edit</Btn>} title={<>{wo.no} <StatusBadge status={wo.status} /></>} subtitle={<>{wo.qty} × {wo.sku} · {idx.items.get(wo.sku)?.name}</>}
      head={<ProgressStrip items={[['Planned', fmtDate(wo.planned)], ['Made', tf('{done} of {all} units', { done: made, all: wo.qty })], live && ['Materials', short.length ? tf('{n} short', { n: short.length }) : tx('In stock')], ['Materials from', idx.whs.get(wo.wh)?.name], ['Finished goods to', idx.whs.get(wo.fgWh)?.name], b && ['BOM', <button key="b" className="link" onClick={() => openDrawer({ kind: 'bom', id: b.id })}>{b.no}</button>]]} bar={[{ label: 'Planned', sub: fmtDate(wo.planned), state: draft ? 'current' : 'done' }, { label: 'Materials', sub: short.length && live ? tf('{n} short', { n: short.length }) : 'In stock', state: draft ? 'todo' : short.length && live ? 'current' : 'done' }, { label: `Made ${made} of ${wo.qty}`, state: wo.status === 'Completed' ? 'done' : made ? 'current' : 'todo' }]} steps={path} testid="wo-progress" />}
      aside={!noCost && <AsideBlock title="Order"><AsideRow label="Cost per unit now">{fmtAED(bomCost(idx, b!).unit)}</AsideRow></AsideBlock>}
      footer={acts.some(a => ['submit', 'cancel', 'close_short', 'request'].includes(a)) ? <Actions>
        {acts.includes('cancel') && <Btn perm={['manufacturing', 'post']} variant="danger" disabled={busy} onClick={() => step('cancel', d => cancelWorkOrder(d, wo.id, user.id), tf('{no} cancelled.', { no: wo.no }))} data-testid="wo-cancel">Cancel</Btn>}
        {acts.includes('close_short') && <Btn perm={['manufacturing', 'post']} disabled={busy} onClick={() => step('close', d => closeShort(d, wo.id, user.id), tf('{no} closed at {n}.', { no: wo.no, n: made }))} data-testid="wo-close">Close short</Btn>}
        {acts.includes('request') && <Btn perm={['manufacturing', 'create']} disabled={busy} onClick={() => void run(d => requestShortages(d, wo.id, user.id), () => woRequest(wo.id), 'Material request raised for the shortages.')} data-testid="wo-request">{mrs.length ? 'Request again' : 'Request missing materials'}</Btn>}
        {acts.includes('submit') && <Btn perm={['manufacturing', 'create']} variant="primary" disabled={busy} onClick={() => step('submit', d => submitWorkOrder(d, wo.id, user.id), tf('{no} submitted.', { no: wo.no }))} data-testid="wo-submit">Submit</Btn>}
      </Actions> : undefined}>
      <Section title={live || draft ? tf('Materials for the {n} still to make', { n: left }) : 'Materials'}>
        <table className="dt dt-stack" data-testid="wo-needs"><thead><tr><th>{tx('Component')}</th><ItemHeads /><th className="num">{tx('Needed')}</th><th className="num">{tx('Free in stock')}</th><th className="num">{tx('Short')}</th></tr></thead>
          <tbody>{needs.map(n => <tr key={n.sku}><td className="nm-cell"><b>{n.sku}</b> <span className="muted">{idx.items.get(n.sku)?.name}</span></td><ItemCols sku={n.sku} /><td data-stack-label={tx('Needed')} className="num">{n.need}</td><td data-stack-label={tx('Free in stock')} className="num">{n.free}</td><td data-stack-label={tx('Short')} className="num">{n.short ? <b className="neg">{n.short}</b> : '—'}</td></tr>)}</tbody></table>
      </Section>
      {mrs.length > 0 && <p className="small" data-testid="wo-mrs">{tx('Materials requested:')} {mrs.map((m, i) => <span key={m.id}>{i > 0 && ', '}<button className="link" onClick={() => openDrawer({ kind: 'mr', id: m.id })}>{m.no} ({tx(m.status)})</button></span>)}</p>}
      {acts.includes('produce') && <Section title="Book production">
        <div className="form-grid">
          <Field label="Quantity made" hint={canMake ? tf('Up to {n}', { n: left }) : 'Not enough materials for this quantity'}><input type="number" min={0} max={left} step="any" value={qty} placeholder={String(left)} onChange={e => setQty(e.target.value)} data-testid="wo-qty" /><BatchBoxes sku={wo.sku} qty={q} lot={lot} onChange={setLot} testid="wo" /></Field>
          <Field label="Quality inspection"><select value={passed ? 'pass' : 'fail'} onChange={e => setPassed(e.target.value === 'pass')} data-testid="wo-qc"><option value="pass">Passed</option><option value="fail">Failed</option></select></Field>
          <Field label="Inspection note"><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Insulation test 500V OK')} data-testid="wo-qc-note" /></Field>
        </div>
        <LotGapNote gap={gap} testid="wo-lot-gap" />
        <Btn perm={['manufacturing', 'post']} variant="primary" disabled={busy || !(q > 0) || !canMake || !!gap} onClick={() => void book()} data-testid="wo-produce">{tf('Book {n} made', { n: q })}</Btn>
      </Section>}
      {wo.entries.length > 0 && <Section title="Production runs">
        {wo.entries.map(e => <div key={e.id} className="wh-row small"><span><b>{e.no}</b> · {fmtDate(e.date)} · {e.qty} {e.noCost ? tx('made') : tf('made at {cost} each', { cost: fmtAED(e.unitCost) })}{e.inspection ? ` · ${tx(e.inspection.passed ? 'QC passed' : 'QC failed')}${e.inspection.note ? `: ${e.inspection.note}` : ''}` : ''}</span>{!e.noCost && <span>{fmtAED(e.qty * e.unitCost)}</span>}</div>)}
      </Section>}
      <DocNotes kind="work_order" id={wo.id} />
      <RecordDetails><Section title="Finance posting"><Postings sourceId={wo.id} /></Section>
      <History docId={wo.id} kind="work_order" /></RecordDetails>
    </Drawer>
  )
}

export function WONew({ bomId, start, edit }: { bomId?: string; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; /** a draft opened to change */ edit?: string }) {
  const cf = (start ?? {}) as Partial<{ bomId: string; qty: string; wh: string }>
  const { idx, user, busy, openDrawer } = useApp()
  const run = useRun()
  const was = edit ? (idx.data.workOrders ?? []).find(w => w.id === edit) : undefined
  const boms = (idx.data.boms ?? []).filter(b => b.active)
  const [f, setF] = useState(was ? { bomId: was.bomId, qty: String(was.qty), wh: was.wh, planned: was.planned } : { bomId: cf.bomId ?? bomId ?? '', qty: cf.qty ?? '', wh: cf.wh ?? firstStore(idx.data.warehouses, 'all'), planned: today() })
  const save = async () => {
    let id = edit ?? ''
    const body = { bomId: f.bomId, qty: Number(f.qty), wh: f.wh, planned: f.planned }
    if (await run(d => { if (edit) changeWorkOrder(d, edit, body, user.id); else id = createWorkOrder(d, { ...body, draft: true }, user.id).id },
      async () => { id = (await woSave(body, was?.srv && { id: was.id, version: was.srv.version })).id }, 'Work order saved as a draft. Submit it to start.')) openDrawer({ kind: 'wo', id }, true)
  }
  return (
    <Drawer title={was ? tf('Change {name}', { name: was.no }) : 'New work order'} subtitle="Make or assemble items from their bill of materials."
      footer={<Actions><Btn perm={['manufacturing', 'create']} variant="primary" disabled={busy} onClick={() => void save()} data-testid="wo-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Bill of materials" required><MasterSelect kind="bom" value={f.bomId} onChange={v => setF(x => ({ ...x, bomId: v }))} testid="wo-bom" data-long-name=""><option value="">{tx('Choose…')}</option>{boms.map(b => <option key={b.id} value={b.id}>{b.no} · {b.sku} · {idx.items.get(b.sku)?.name}</option>)}</MasterSelect></Field>
        <Field label="Quantity to make" required><input type="number" min={0} step="any" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} data-testid="wo-new-qty" /></Field>
        <Field label="Materials from and goods to" required><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF(x => ({ ...x, wh: v }))} testid="wo-wh">{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Planned date"><input type="date" value={f.planned} onChange={e => setF({ ...f, planned: e.target.value })} data-testid="wo-planned" /></Field>
      </div>
    </Drawer>
  )
}
