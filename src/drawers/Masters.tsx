import { ss } from '../lib/tenants'
import { useState } from 'react'
import { CustomFieldsSection } from '../components/Customize'
import { CURRENCIES } from '../lib/currency'
import { useApp } from '../lib/store'
import { firstLiveWarehouse, liveWarehouses } from '../lib/locations'
import { addBranch, addItem, addParty, addWarehouse, customerExposure, dealValue, invoiceBalance, updateItem, updateParty } from '../lib/engine'
import { contacts } from '../lib/crm'
import { ActivityPanel } from './Crm'
import { postOpeningBalances } from '../lib/tax'
import { addUnit, addCompoundUnit, compoundName, compoundUnits, packSizes, resolveFactor, saveItemUnits, simpleUnits } from '../lib/units'
import { MasterSelect } from '../components/MasterSelect'
import { Trash2 } from 'lucide-react'
import { branchBlockers, branchNeverUsed, deactivateBranch, deactivateWarehouse, deleteBranch, deleteWarehouse, liveBranches, warehouseBlockers, warehouseNeverUsed } from '../lib/locations'
import type { AccountType, Data, Item, ItemUnit, LeadStage, Party } from '../lib/types'
import { Drawer, Field, Section, StatusBadge, KV } from '../components/ui'
import { Btn, Actions } from './common'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { ORIGINS, postOpeningStock, salesmenOf } from '../lib/trade'
import { BUSINESS_TYPES } from '../lib/salesperf'
import { SHEET_SIZES, paperFacts, setPaper, type PaperSpec } from '../lib/paper'
import { addAccountUnder, childGroups, createGroup, deleteGroup, groupById, groupOf, groupOptions, groupPath, updateAccount, updateGroup, type AccountGroup } from '../lib/coa'

interface OsLine { wh: string; qty: string; rate: string; batch: string; expiry: string }
export function ItemForm({ sku, pick }: { sku?: string; pick?: string }) {
  const { idx, act, openDrawer, closeDrawer, setPicked, user, can, prefs } = useApp()
  const existing = sku ? idx.items.get(sku) : undefined
  // opening stock can be entered here while the item has no stock movement yet (a new item, or one set up but never stocked)
  const stocked = !!existing && idx.data.movements.some(m => m.sku === existing.sku)
  const [osDate, setOsDate] = useState(today())
  const blankOs = (): OsLine => ({ wh: prefs.warehouse && prefs.warehouse !== 'all' ? prefs.warehouse : firstLiveWarehouse(idx.data)?.id ?? '', qty: '', rate: '', batch: '', expiry: '' })
  const [os, setOs] = useState<OsLine[]>(() => [blankOs()])
  const setOsLine = (i: number, p: Partial<OsLine>) => setOs(ls => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const [f, setF] = useState<Item>(existing ?? { sku: '', name: '', barcode: '', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', cost: 0, price: 0, reorderLevel: 10 })
  const s = (k: keyof Item) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: ['cost', 'price', 'reorderLevel'].includes(k) ? Number(e.target.value) : e.target.value }))
  const cats = [...new Set(idx.data.items.map(i => i.category))], groups = [...new Set(idx.data.items.map(i => i.group))]
  const setUnit = (i: number, p: Partial<ItemUnit>) => setF(x => ({ ...x, uoms: (x.uoms ?? []).map((u, j) => (j === i ? { ...u, ...p } : u)) }))
  const showOs = !stocked && !f.hasVariants && can('inventory', 'post')
  const osLines = showOs ? os.filter(l => Number(l.qty) > 0) : []
  const osValue = osLines.reduce((t, l) => t + Number(l.qty) * (Number(l.rate) || f.cost || 0), 0)
  const save = () => {
    const { uoms, buyUom, sellUom, ...base } = f
    const opening = (d: Data, sku: string) => { if (osLines.length) postOpeningStock(d, { date: osDate, note: 'Entered on the item', lines: osLines.map(l => ({ sku, wh: l.wh, qty: Number(l.qty), cost: Number(l.rate) || base.cost, batch: base.batchTracked ? l.batch : undefined, expiry: base.batchTracked ? l.expiry || undefined : undefined })) }, user.id) }
    const withOs = osLines.length ? ` Opening stock of ${osLines.reduce((t, l) => t + Number(l.qty), 0)} ${f.uom} posted (${fmtAED(osValue)}).` : ''
    const units = () => (d: Data, sku: string) => saveItemUnits(d, sku, (uoms ?? []).filter(u => u.uom || u.factor), buyUom, sellUom)
    const paper = (d: Data, sku: string) => { if (base.paper || existing?.paper) setPaper(d, sku, base.paper, user.id) }
    const ok = existing ? act(d => { updateItem(d, existing.sku, base); units()(d, existing.sku); paper(d, existing.sku); opening(d, existing.sku) }, `Item updated.${withOs}`) : act(d => { addItem(d, base); units()(d, f.sku.trim().toUpperCase()); paper(d, f.sku.trim().toUpperCase()); opening(d, f.sku.trim().toUpperCase()) }, `Item ${f.sku.toUpperCase()} created.${withOs}`)
    if (ok && pick) { setPicked(pick, f.sku.trim().toUpperCase()); closeDrawer() }
    else if (ok) openDrawer({ kind: 'item', sku: existing?.sku ?? f.sku.trim().toUpperCase() }, true)
  }
  return (
    <Drawer title={existing ? `Edit ${existing.sku}` : 'New item'} footer={<Actions><Btn perm={['inventory', 'create']} variant="primary" onClick={save}>{existing ? 'Save changes' : 'Create item'}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="SKU"><input value={f.sku} disabled={!!existing} onChange={s('sku')} placeholder="e.g. LED-24" /></Field>
        <Field label="Barcode" hint="Type it or scan with a keyboard-style scanner"><input value={f.barcode} onChange={s('barcode')} placeholder="e.g. 100004" /></Field>
        <Field label="Item name" wide><input value={f.name} onChange={s('name')} /></Field>
        <Field label="Stock unit" hint="The smallest unit you count, such as PCS"><MasterSelect kind="unit" noOpen value={f.uom} disabled={!!existing} onChange={v => setF(x => ({ ...x, uom: v }))} testid="item-uom">{simpleUnits(idx.data).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</MasterSelect></Field>
        <Field label="Stock category"><input list="cats" value={f.category} onChange={s('category')} /><datalist id="cats">{cats.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Stock group"><input list="groups" value={f.group} onChange={s('group')} /><datalist id="groups">{groups.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Standard cost (AED)"><input type="number" min={0} step={0.01} value={f.cost} onChange={s('cost')} /></Field>
        <Field label="List price (AED)"><input type="number" min={0} step={0.01} value={f.price} onChange={s('price')} /></Field>
        <Field label="Reorder level"><input type="number" min={0} step={1} value={f.reorderLevel} onChange={s('reorderLevel')} /></Field>
        <Field label="Bottom price (AED)" hint="Lowest price per unit it may be sold at; blank = no floor"><input type="number" min={0} step={0.01} value={f.minPrice ?? ''} onChange={e => setF(x => ({ ...x, minPrice: e.target.value === '' ? undefined : Number(e.target.value) }))} data-testid="item-min-price" /></Field>
      </div>
      <h3 className="form-sub">Reporting</h3>
      <p className="small muted">Used to group and filter the sales reports, such as Brand Wise or Department Wise.</p>
      <div className="form-grid">
        {([['brand', 'Brand'], ['division', 'Division'], ['department', 'Department'], ['itemType', 'Item type'], ['color', 'Colour'], ['finish', 'Finish'], ['size', 'Size']] as const).map(([k, label]) => {
          const opts = [...new Set(idx.data.items.map(i => i[k]).filter(Boolean))] as string[]
          return <Field key={k} label={label}><input list={`item-${k}-list`} value={f[k] ?? ''} onChange={e => setF(x => ({ ...x, [k]: e.target.value.trim() ? e.target.value : undefined }))} data-testid={`item-${k}`} /><datalist id={`item-${k}-list`}>{opts.map(o => <option key={o} value={o} />)}</datalist></Field>
        })}
      </div>
      <h3 className="form-sub">Customs</h3>
      <div className="form-grid">
        <Field label="HS code" hint="Customs tariff code, e.g. 9405.11.00"><input value={f.hsCode ?? ''} onChange={e => setF(x => ({ ...x, hsCode: e.target.value.trim() || undefined }))} placeholder="0000.00.00" data-testid="item-hs" /></Field>
        <Field label="Country of origin"><select value={f.origin ?? ''} onChange={e => setF(x => ({ ...x, origin: e.target.value || undefined }))} data-testid="item-origin"><option value="">Not set</option>{ORIGINS.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</select></Field>
      </div>
      <PaperFields spec={f.paper} uom={f.uom} onChange={paper => setF(x => ({ ...x, paper }))} />
      <h3 className="form-sub">Units: bigger packs it is bought, sold or counted in</h3>
      <p className="small muted">Stock is always kept in {f.uom || 'the stock unit'}. Add each pack with how many {f.uom} it holds, for example BOX of 24 and CTN of 240 (a carton of 10 boxes). A pack can have its own barcode and its own selling price.</p>
      <table className="dt compact-table unit-edit" data-testid="item-units"><thead><tr><th>Unit</th><th className="num">Holds ({f.uom})</th><th>Barcode</th><th className="num">Price (AED)</th><th aria-label="Remove" /></tr></thead>
        <tbody>{(f.uoms ?? []).map((u, i) => <tr key={i}>
          <td><MasterSelect kind="unit" noOpen value={u.uom} onChange={v => setUnit(i, { uom: v, ...(!u.factor && resolveFactor(idx.data, v, f.uom) ? { factor: resolveFactor(idx.data, v, f.uom)! } : {}) })} aria-label={`Unit ${i + 1}`} testid={`iu-uom-${i}`}><option value="">Choose…</option>{simpleUnits(idx.data).filter(x => x.code !== f.uom).map(x => { const ks = packSizes(idx.data, x.code, f.uom); return <option key={x.code} value={x.code}>{x.code} · {x.name}{ks.length ? ` (compound: ${ks.join(' or ')} ${f.uom})` : ''}</option> })}</MasterSelect></td>
          <td className="num"><input type="number" min={2} step={1} value={u.factor || ''} onChange={e => setUnit(i, { factor: Math.floor(Number(e.target.value)) })} aria-label={`${u.uom || 'Unit'} holds`} data-testid={`iu-factor-${i}`} list={u.uom && f.uom && packSizes(idx.data, u.uom, f.uom).length > 1 ? `iu-sizes-${i}` : undefined} />
            {u.uom && f.uom && packSizes(idx.data, u.uom, f.uom).length > 1 && <><datalist id={`iu-sizes-${i}`}>{packSizes(idx.data, u.uom, f.uom).map(k => <option key={k} value={k} />)}</datalist>
              <span className="pack-sizes" data-testid={`iu-sizes-${i}`}>{packSizes(idx.data, u.uom, f.uom).map(k => <button key={k} type="button" className={`link small${u.factor === k ? ' on' : ''}`} aria-pressed={u.factor === k} onClick={() => setUnit(i, { factor: k })} data-testid={`iu-size-${i}-${k}`}>{k}</button>)}</span></>}</td>
          <td><input value={u.barcode ?? ''} onChange={e => setUnit(i, { barcode: e.target.value })} aria-label={`${u.uom || 'Unit'} barcode`} data-testid={`iu-barcode-${i}`} /></td>
          <td className="num"><input type="number" min={0} step={0.01} value={u.price ?? ''} placeholder={u.factor ? String(Math.round(f.price * u.factor * 100) / 100) : ''} onChange={e => setUnit(i, { price: e.target.value === '' ? undefined : Number(e.target.value) })} aria-label={`${u.uom || 'Unit'} price`} data-testid={`iu-price-${i}`} /></td>
          <td><button className="icon-btn" aria-label={`Remove ${u.uom || 'unit'}`} onClick={() => setF(x => ({ ...x, uoms: (x.uoms ?? []).filter((_, j) => j !== i) }))}><Trash2 size={15} /></button></td>
        </tr>)}</tbody></table>
      <div className="inline-form"><button className="link small" onClick={() => setF(x => ({ ...x, uoms: [...(x.uoms ?? []), { uom: '', factor: 0 }] }))} data-testid="iu-add">Add a unit</button></div>
      {(f.uoms ?? []).length > 0 && <div className="form-grid">
        <Field label="Buy in" hint="Purchase orders and requests start in this unit"><select value={f.buyUom ?? f.uom} onChange={e => setF(x => ({ ...x, buyUom: e.target.value }))} data-testid="item-buy-uom">{[f.uom, ...(f.uoms ?? []).map(u => u.uom).filter(Boolean)].map(u => <option key={u}>{u}</option>)}</select></Field>
        <Field label="Sell in" hint="Quotations and sales orders start in this unit"><select value={f.sellUom ?? f.uom} onChange={e => setF(x => ({ ...x, sellUom: e.target.value }))} data-testid="item-sell-uom">{[f.uom, ...(f.uoms ?? []).map(u => u.uom).filter(Boolean)].map(u => <option key={u}>{u}</option>)}</select></Field>
      </div>}
      <h3 className="form-sub">Tracking</h3>
      <div className="form-grid">
        <label className="check-row"><input type="checkbox" checked={!!f.batchTracked} onChange={e => setF(x => ({ ...x, batchTracked: e.target.checked }))} data-testid="item-batch" /> Track by batch (lot)</label>
        <Field label="Shelf life (days)" hint="0 or blank: lots do not expire"><input type="number" min={0} value={f.shelfLifeDays ?? ''} disabled={!f.batchTracked} onChange={e => setF(x => ({ ...x, shelfLifeDays: Number(e.target.value) || 0 }))} data-testid="item-shelf" /></Field>
        <label className="check-row"><input type="checkbox" checked={!!f.serialTracked} onChange={e => setF(x => ({ ...x, serialTracked: e.target.checked }))} data-testid="item-serial" /> Track each unit by serial number</label>
        <Field label="Serial prefix"><input value={f.serialPrefix ?? ''} disabled={!f.serialTracked} placeholder={f.sku.replace(/[^A-Z0-9]/gi, '')} onChange={e => setF(x => ({ ...x, serialPrefix: e.target.value.toUpperCase() }))} /></Field>
      </div>
      {showOs && <>
        <h3 className="form-sub">Opening stock</h3>
        <p className="small muted">Stock of this item you already hold on your go-live date, by location. It is valued at the rate you enter (blank: the standard cost) and posted against Opening Balance Equity when you save. Leave it blank if you hold none. For many items at once use Inventory › Opening Stock or Settings › Data Import.</p>
        <div className="form-grid"><Field label="Opening date" hint="Your go-live date"><input type="date" value={osDate} onChange={e => setOsDate(e.target.value)} data-testid="item-os-date" /></Field></div>
        <table className="dt compact-table item-os" data-testid="item-os"><thead><tr><th>Location</th><th className="num">Quantity ({f.uom || 'units'})</th><th className="num">Rate (AED)</th>{f.batchTracked && <><th>Batch no.</th><th>Expiry</th></>}<th className="num">Value</th><th aria-label="Remove" /></tr></thead>
          <tbody>{os.map((l, i) => <tr key={i}>
            <td><select value={l.wh} onChange={e => setOsLine(i, { wh: e.target.value })} aria-label={`Opening location ${i + 1}`} data-testid={`item-os-wh-${i}`}>{liveWarehouses(idx.data, l.wh).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></td>
            <td className="num"><input type="number" min={0} step={1} value={l.qty} onChange={e => setOsLine(i, { qty: e.target.value })} aria-label={`Opening quantity ${i + 1}`} data-testid={`item-os-qty-${i}`} /></td>
            <td className="num"><input type="number" min={0} step={0.01} value={l.rate} placeholder={f.cost ? String(f.cost) : ''} onChange={e => setOsLine(i, { rate: e.target.value })} aria-label={`Opening rate ${i + 1}`} data-testid={`item-os-rate-${i}`} /></td>
            {f.batchTracked && <><td><input value={l.batch} onChange={e => setOsLine(i, { batch: e.target.value })} placeholder="e.g. LOT-2411" aria-label={`Opening batch ${i + 1}`} data-testid={`item-os-batch-${i}`} /></td>
              <td><input type="date" value={l.expiry} onChange={e => setOsLine(i, { expiry: e.target.value })} aria-label={`Opening expiry ${i + 1}`} /></td></>}
            <td className="num">{Number(l.qty) > 0 ? fmtAED(Number(l.qty) * (Number(l.rate) || f.cost || 0)) : ''}</td>
            <td>{os.length > 1 && <button className="icon-btn" aria-label={`Remove opening line ${i + 1}`} onClick={() => setOs(ls => ls.filter((_, j) => j !== i))}><Trash2 size={15} /></button>}</td>
          </tr>)}</tbody></table>
        <div className="inline-form"><button className="link small" onClick={() => setOs(ls => [...ls, blankOs()])} data-testid="item-os-add">{f.batchTracked ? 'Add another location or batch' : 'Add another location'}</button>{osLines.length > 0 && <span className="small muted"> · Total {fmtAED(osValue)}</span>}</div>
      </>}
      {stocked && !f.hasVariants && <p className="small muted" data-testid="item-os-done">This item already has stock movements. Bring in more opening stock from Inventory › Opening Stock, or correct quantities with a stock count.</p>}
    </Drawer>
  )
}

/** Paper or board: weight and sheet size, so reams, pallets and kilos convert by formula. */
function PaperFields({ spec, uom, onChange }: { spec?: PaperSpec; uom: string; onChange: (p?: PaperSpec) => void }) {
  const p = spec
  const set = (k: keyof PaperSpec) => (e: React.ChangeEvent<HTMLInputElement>) => p && onChange({ ...p, [k]: e.target.value === '' ? 0 : Number(e.target.value) })
  const ok = p && p.gsm > 0 && p.widthCm > 0 && p.lengthCm > 0 && p.sheetsPerReam > 0
  const f = ok ? paperFacts(p) : undefined
  return <>
    <h3 className="form-sub">Paper or board</h3>
    <label className="check-row"><input type="checkbox" checked={!!p} onChange={e => onChange(e.target.checked ? { gsm: 80, widthCm: 70, lengthCm: 100, sheetsPerReam: 500 } : undefined)} data-testid="item-paper" /> Paper or board kept in sheets: convert reams, pallets and kilos by GSM and sheet size</label>
    {p && <><div className="form-grid">
      <Field label="Weight (GSM)" hint="Grams per square metre"><input type="number" min={20} step={1} value={p.gsm || ''} onChange={set('gsm')} data-testid="paper-gsm" /></Field>
      <Field label="Standard size"><select value={SHEET_SIZES.find(z => z.w === p.widthCm && z.l === p.lengthCm)?.name ?? ''} onChange={e => { const z = SHEET_SIZES.find(x => x.name === e.target.value); if (z) onChange({ ...p, widthCm: z.w, lengthCm: z.l }) }} data-testid="paper-size"><option value="">Custom</option>{SHEET_SIZES.map(z => <option key={z.name}>{z.name}</option>)}</select></Field>
      <Field label="Width (cm)"><input type="number" min={1} step={0.1} value={p.widthCm || ''} onChange={set('widthCm')} data-testid="paper-w" /></Field>
      <Field label="Length (cm)"><input type="number" min={1} step={0.1} value={p.lengthCm || ''} onChange={set('lengthCm')} data-testid="paper-l" /></Field>
      <Field label="Sheets in a ream" hint="500 for paper, often 100 or 250 for board"><input type="number" min={1} step={1} value={p.sheetsPerReam || ''} onChange={set('sheetsPerReam')} data-testid="paper-ream" /></Field>
      <Field label="Reams on a pallet" hint="Blank if not sold by the pallet"><input type="number" min={0} step={1} value={p.reamsPerPallet || ''} onChange={set('reamsPerPallet')} data-testid="paper-pallet" /></Field>
    </div>
    {f && <p className="small paper-facts" data-testid="paper-facts">One sheet weighs <b>{f.sheetGrams} g</b>, a ream of {p.sheetsPerReam} <b>{f.reamKg} kg</b>{f.palletKg ? <>, a pallet <b>{f.palletKg} kg</b></> : null}. A tonne is about <b>{f.sheetsPerTonne.toLocaleString('en-US')} sheets</b> ({f.reamsPerTonne} reams). Stock stays in {uom}; REAM{p.reamsPerPallet ? ' and PLT' : ''} are added as packs, and you can type “250 KG” or “1.5 MT” on any order line.</p>}</>}
  </>
}

const STAGES: LeadStage[] = ['Lead', 'Qualified', 'Customer', 'Inactive']
export function PartyForm({ type, id, pick }: { type: 'customers' | 'suppliers'; id?: string; pick?: string }) {
  const { idx, act, openDrawer, closeDrawer, setPicked, user, can } = useApp()
  const existing = id ? idx.data[type].find(p => p.id === id) : undefined
  const [f, setF] = useState<Omit<Party, 'id' | 'code'>>(existing ?? { name: '', contact: '', phone: '', email: '', city: 'Dubai', trn: '', creditDays: 30, stage: type === 'customers' ? 'Lead' : undefined })
  const s = (k: keyof Party) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: k === 'creditDays' || k === 'creditLimit' ? Number(e.target.value) : k === 'priceListId' ? (e.target.value || undefined) : e.target.value }))
  const label = type === 'customers' ? 'customer' : 'supplier'
  const hasOpening = !!existing && (type === 'customers' ? idx.data.invoices.some(i => i.customerId === existing.id && i.opening) : idx.data.bills.some(b => b.supplierId === existing.id && b.opening))
  const [ob, setOb] = useState({ amount: 0, date: idx.data.openingBatches?.[0]?.date ?? today(), ref: '', dueDays: existing?.creditDays ?? 30 })
  const postOb = (d: Data, pid: string) => {
    if (!(ob.amount > 0)) return
    const ref = ob.ref.trim() || `OPENING-${d[type].find(x => x.id === pid)?.code ?? ''}`
    const row = { ref, date: ob.date, dueDate: addDays(ob.date, ob.dueDays), amount: ob.amount }
    postOpeningBalances(d, { date: ob.date, accounts: [], invoices: type === 'customers' ? [{ customerId: pid, ...row }] : [], bills: type === 'suppliers' ? [{ supplierId: pid, ...row }] : [] }, user.id)
  }
  const save = () => {
    let newId = id ?? ''
    const ok = existing ? act(d => { updateParty(d, type, existing.id, f); if (!hasOpening) postOb(d, existing.id) }, 'Saved.') : act(d => { newId = addParty(d, type, f).id; postOb(d, newId) }, ob.amount > 0 ? `New ${label} created with an opening balance of ${fmtAED(ob.amount)}.` : `New ${label} created.`)
    if (ok && pick) { setPicked(pick, newId); closeDrawer() }
    else if (ok) openDrawer({ kind: 'party', type, id: newId }, true)
  }
  return (
    <Drawer title={existing ? `Edit ${existing.name}` : `New ${label}`} footer={<Actions><Btn variant="primary" onClick={save}>{existing ? 'Save changes' : `Create ${label}`}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Company name" wide><input value={f.name} onChange={s('name')} /></Field>
        <Field label="Contact person"><input value={f.contact} onChange={s('contact')} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={s('phone')} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={s('email')} /></Field>
        <Field label="City / emirate"><input value={f.city} onChange={s('city')} /></Field>
        <Field label="TRN (VAT number)"><input value={f.trn} onChange={s('trn')} /></Field>
        <Field label="Credit terms (days)"><input type="number" min={0} value={f.creditDays} onChange={s('creditDays')} /></Field>
        <Field label="Billing currency" hint="New invoices or bills for this party carry the day's rate"><select value={f.currency ?? ''} onChange={e => setF(x => ({ ...x, currency: e.target.value || undefined }))} data-testid="party-currency"><option value="">AED</option>{CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></Field>
        {type === 'customers' && <Field label="Credit limit (AED, 0 = none)"><input type="number" min={0} step={1000} value={f.creditLimit ?? 0} onChange={s('creditLimit')} data-testid="party-credit-limit" /></Field>}
        {type === 'customers' && (idx.data.commissionPlans ?? []).length > 0 && <Field label="Salesperson"><select value={f.salesRep ?? ''} onChange={e => setF(x => ({ ...x, salesRep: e.target.value || undefined }))} data-testid="party-sales-rep"><option value="">None</option>{(idx.data.commissionPlans ?? []).map(p => <option key={p.empId} value={p.empId}>{idx.data.employees.find(e => e.id === p.empId)?.name}</option>)}</select></Field>}
        {type === 'customers' && <Field label="Salesman" hint="Tagged on their orders and invoices"><select value={f.salesmanId ?? ''} onChange={e => setF(x => ({ ...x, salesmanId: e.target.value || undefined }))} data-testid="party-salesman"><option value="">From the salesperson, or none</option>{salesmenOf(idx.data).filter(m => m.active).map(m => <option key={m.id} value={m.id}>{m.name} · {m.area}</option>)}</select></Field>}
        {type === 'customers' && <Field label="Price list"><select value={f.priceListId ?? ''} onChange={s('priceListId')} data-testid="party-price-list"><option value="">Standard selling</option>{(idx.data.priceLists ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
        {type === 'customers' && ([['category', 'Business type', 'Choose or type, e.g. Contractor'], ['customerType', 'Customer type', 'e.g. Key account'], ['area', 'Area', 'e.g. Al Quoz'], ['slab', 'Customer slab', 'e.g. A']] as const).map(([k, label, ph]) => {
          const opts = [...new Set([...(k === 'category' ? BUSINESS_TYPES : []), ...idx.data.customers.map(c => c[k]).filter(Boolean)])] as string[]
          return <Field key={k} label={label}><input list={`party-${k}-list`} value={f[k] ?? ''} placeholder={ph} onChange={e => setF(x => ({ ...x, [k]: e.target.value.trim() ? e.target.value : undefined }))} data-testid={`party-${k}`} /><datalist id={`party-${k}-list`}>{opts.map(o => <option key={o} value={o} />)}</datalist></Field>
        })}
        {type === 'customers' && <Field label="Lead stage"><select value={f.stage} onChange={s('stage')}>{STAGES.map(x => <option key={x}>{x}</option>)}</select></Field>}
      </div>
      {!hasOpening && can('finance', 'post') && <>
        <h3 className="form-sub">Opening balance</h3>
        <p className="small muted">{type === 'customers' ? 'What this customer owed you on your go-live date (a debit balance).' : 'What you owed this supplier on your go-live date (a credit balance).'} It is posted as an open {type === 'customers' ? 'invoice they can pay against' : 'bill you can pay'}, against Opening Balance Equity. Leave blank if none. Several old invoices can be entered one by one in Finance › Opening Balances.</p>
        <div className="form-grid">
          <Field label={type === 'customers' ? 'Amount receivable (AED, Dr)' : 'Amount payable (AED, Cr)'}><input type="number" min={0} step={0.01} value={ob.amount || ''} onChange={e => setOb({ ...ob, amount: Number(e.target.value) })} data-testid="party-ob-amount" /></Field>
          <Field label="As on (go-live date)"><input type="date" value={ob.date} onChange={e => setOb({ ...ob, date: e.target.value })} data-testid="party-ob-date" /></Field>
          <Field label="Reference" hint="Old invoice or ledger reference"><input value={ob.ref} onChange={e => setOb({ ...ob, ref: e.target.value })} placeholder="e.g. OLD-1042" /></Field>
          <Field label="Due in (days)"><input type="number" min={0} value={ob.dueDays} onChange={e => setOb({ ...ob, dueDays: Number(e.target.value) })} /></Field>
        </div>
      </>}
      {hasOpening && <p className="small muted">Opening balance already posted for this {label}. See Finance › Opening Balances.</p>}
    </Drawer>
  )
}
/** On a customer: its people, deals and the activity timeline (Zoho-style account view). */
function CustomerCrm({ id }: { id: string }) {
  const { idx, openDrawer } = useApp()
  const people = contacts(idx.data).filter(c => c.partyType === 'customer' && c.partyId === id)
  const deals = idx.data.deals.filter(x => x.customerId === id).sort((a, b) => b.created.localeCompare(a.created))
  return <>
    <Section title={`Deals (${deals.length})`}>
      {deals.length ? <table className="dt"><thead><tr><th>Deal</th><th>Stage</th><th>Owner</th><th>Expected close</th><th className="num">Value</th></tr></thead>
        <tbody>{deals.slice(0, 10).map(x => <tr key={x.id} className="clickable" onClick={() => openDrawer({ kind: 'deal', id: x.id })}><td className="link">{x.no} · {x.title}</td><td><StatusBadge status={x.stage} /></td><td>{x.owner}</td><td>{fmtDate(x.expectedClose)}</td><td className="num">{fmtAED(dealValue(x))}</td></tr>)}</tbody></table>
        : <p className="muted small">No deals yet.</p>}
    </Section>
    <Section title={`Contacts (${people.length})`}>
      {people.length ? <ul className="plain">{people.map(c => <li key={c.id}><b>{c.name}</b>{c.role ? `, ${c.role}` : ''}{c.primary ? ' · main contact' : ''} · {c.phone || c.email}{c.lastContact ? ` · last contact ${fmtDate(c.lastContact)}` : ''}</li>)}</ul> : <p className="muted small">No contacts yet. Add them under Masters › Contacts.</p>}
    </Section>
    <ActivityPanel kind="customer" id={id} />
  </>
}
export function PartyView({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const { idx, openDrawer, act } = useApp()
  const p = idx.data[type].find(x => x.id === id)
  if (!p) return <Drawer title="Not found"><p>This record no longer exists.</p></Drawer>
  const invs = type === 'customers' ? idx.data.invoices.filter(i => i.customerId === id).sort((a, b) => b.date.localeCompare(a.date)) : []
  const pos = type === 'suppliers' ? idx.data.pos.filter(x => x.supplierId === id).sort((a, b) => b.date.localeCompare(a.date)) : []
  const bal = invs.reduce((s, i) => s + invoiceBalance(i), 0)
  return (
    <Drawer wide title={<>{p.name} {p.stage && <StatusBadge status={p.stage} />}</>} subtitle={`${p.code} · ${p.city}`}
      footer={<Actions><Btn variant="primary" onClick={() => openDrawer({ kind: 'party-edit', type, id })}>Edit details</Btn>
        {type === 'customers' && <Btn perm={['crm', 'create']} onClick={() => openDrawer({ kind: 'deal-new', preset: { customerId: id } })} data-testid="party-new-deal">New deal</Btn>}
        {type === 'customers' && <Btn perm={['sales', 'create']} onClick={() => openDrawer({ kind: 'invoice-new', customerId: id })} data-testid="party-new-invoice">New invoice</Btn>}
        {type === 'customers' && bal > 0 && <Btn perm={['finance', 'post']} onClick={() => openDrawer({ kind: 'receipt-new', customerId: id })} data-testid="party-receive">Receive payment</Btn>}
        {type === 'suppliers' && <Btn perm={['finance', 'create']} onClick={() => openDrawer({ kind: 'bill-new' })}>New bill</Btn>}</Actions>}>
      <KV items={[['Contact', p.contact], ['Phone', p.phone], ['Email', p.email], ['TRN', p.trn || '—'], ['Credit terms', `${p.creditDays} days`], ...(type === 'customers' ? [['Balance due', <b key="b">{fmtAED(bal)}</b>] as [string, React.ReactNode], ['Credit limit', p.creditLimit ? `${fmtAED(p.creditLimit)} · ${fmtAED(Math.max(0, p.creditLimit - customerExposure(idx.data, p.id)))} available` : 'No limit'] as [string, React.ReactNode], ['Price list', idx.data.priceLists?.find(x => x.id === p.priceListId)?.name ?? 'Standard selling'] as [string, React.ReactNode], ...(p.salesRep ? [['Salesperson', idx.data.employees.find(e => e.id === p.salesRep)?.name ?? ''] as [string, React.ReactNode]] : []), ['Salesman', salesmenOf(idx.data).find(m => m.id === (p.salesmanId ?? salesmenOf(idx.data).find(x => x.empId === p.salesRep)?.id))?.name ?? 'None'] as [string, React.ReactNode]] : [])]} />
      {type === 'customers' && <Section title="Lead stage">
        <div className="seg" role="group" aria-label="Lead stage">{STAGES.map(s => <button key={s} className={p.stage === s ? 'on' : ''} onClick={() => act(d => updateParty(d, 'customers', id, { stage: s }), `Stage set to ${s}.`)}>{s}</button>)}</div>
      </Section>}
      {type === 'customers' && <Section title={`Invoices (${invs.length})`}>
        {invs.length ? <table className="dt"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th className="num">Total</th><th className="num">Balance</th></tr></thead>
          <tbody>{invs.slice(0, 15).map(i => <tr key={i.id} className="clickable" onClick={() => openDrawer({ kind: 'invoice', id: i.id })}><td className="link">{i.no}</td><td>{fmtDate(i.date)}</td><td>{fmtDate(i.dueDate)}</td><td className="num">{fmtAED(i.total)}</td><td className="num">{fmtAED(invoiceBalance(i))}</td></tr>)}</tbody></table>
          : <p className="muted">No invoices yet.</p>}
      </Section>}
      {type === 'customers' && <CustomerCrm id={p.id} />}
      {type === 'suppliers' && <Section title={`Purchase orders (${pos.length})`}>
        <table className="dt"><thead><tr><th>PO</th><th>Date</th><th>Status</th></tr></thead>
          <tbody>{pos.slice(0, 15).map(x => <tr key={x.id} className="clickable" onClick={() => openDrawer({ kind: 'po', id: x.id })}><td className="link">{x.no}</td><td>{fmtDate(x.date)}</td><td><StatusBadge status={x.status} /></td></tr>)}</tbody></table>
      </Section>}
      <CustomFieldsSection doctype={type === 'customers' ? 'customer' : 'supplier'} id={p.id} perm={['crm', 'create']} />
    </Drawer>
  )
}

export function WarehouseForm({ pick }: { pick?: string }) {
  const { idx, act, closeDrawer, prefs, setPicked } = useApp()
  const live = liveBranches(idx.data)
  const [f, setF] = useState({ code: '', name: '', branchId: prefs.branch !== 'all' && live.some(b => b.id === prefs.branch) ? prefs.branch : live[0]?.id ?? '' })
  return (
    <Drawer title="New warehouse" footer={<Actions><Btn variant="primary" onClick={() => { let id = ''; if (act(d => { id = addWarehouse(d, f).id }, `Warehouse ${f.name} created.`)) { if (pick) setPicked(pick, id); closeDrawer() } }}>Create warehouse</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Branch"><select value={f.branchId} onChange={e => setF({ ...f, branchId: e.target.value })}>{live.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Warehouse code"><input value={f.code} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. SHJ-IND" /></Field>
        <Field label="Warehouse name" wide><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Sharjah Industrial Area Store" /></Field>
      </div>
    </Drawer>
  )
}
export function BranchForm() {
  const { act, closeDrawer } = useApp()
  const [f, setF] = useState({ code: '', name: '', city: '' })
  return (
    <Drawer title="New branch" footer={<Actions><Btn variant="primary" onClick={() => { if (act(d => addBranch(d, f), `Branch ${f.name} created. Add a warehouse to start holding stock.`)) closeDrawer() }}>Create branch</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Branch code"><input value={f.code} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. RAK" /></Field>
        <Field label="Branch name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Ras Al Khaimah" /></Field>
        <Field label="City / emirate"><input value={f.city} onChange={e => setF({ ...f, city: e.target.value })} /></Field>
      </div>
    </Drawer>
  )
}
/** Deactivate or delete a branch or warehouse. Lists what is stopping it, each with a link to clear it from here. */
export function LocationAction({ type, id, action }: { type: 'warehouse' | 'branch'; id: string; action: 'deactivate' | 'delete' }) {
  const { data, act, closeDrawer, openDrawer, user, setPrefs, prefs } = useApp()
  const loc = type === 'warehouse' ? data.warehouses.find(w => w.id === id) : data.branches.find(b => b.id === id)
  if (!loc) return <Drawer title="Location not found"><p className="muted">This location was deleted.</p></Drawer>
  const what = type === 'warehouse' ? 'warehouse' : 'branch'
  const blockers = action === 'deactivate' ? (type === 'warehouse' ? warehouseBlockers(data, id) : branchBlockers(data, id)) : []
  const used = action === 'delete' && !(type === 'warehouse' ? warehouseNeverUsed(data, id) : branchNeverUsed(data, id))
  const lastBranch = type === 'branch' && (action === 'delete' ? data.branches.length <= 1 : data.branches.filter(b => !b.inactive).length <= 1)
  const ok = !blockers.length && !used && !lastBranch
  const go = () => {
    const fn = type === 'warehouse' ? (action === 'delete' ? deleteWarehouse : deactivateWarehouse) : (action === 'delete' ? deleteBranch : deactivateBranch)
    if (act(d => fn(d, id, user.id), `${loc.name} ${action === 'delete' ? 'deleted' : 'deactivated'}.`)) {
      // the top-bar location filter no longer points at a location that is gone or inactive
      if (type === 'warehouse' && prefs.warehouse === id) setPrefs(p => ({ ...p, warehouse: 'all' }))
      if (type === 'branch' && prefs.branch === id) setPrefs(p => ({ ...p, branch: 'all', warehouse: 'all' }))
      closeDrawer()
    }
  }
  return (
    <Drawer title={`${action === 'delete' ? 'Delete' : 'Deactivate'} ${what} ${loc.name}`} subtitle={loc.code}
      footer={<Actions><Btn onClick={closeDrawer}>Cancel</Btn>{ok && <Btn perm={['branches', 'create']} variant={action === 'delete' ? 'danger' : 'primary'} onClick={go} data-testid="loc-confirm">{action === 'delete' ? `Delete ${what}` : `Deactivate ${what}`}</Btn>}</Actions>}>
      {action === 'deactivate' && <p>A deactivated {what} stays on its old documents and in every report, but it is no longer offered on new documents. You can reactivate it at any time.</p>}
      {action === 'delete' && <p>Nothing refers to this {what}, so it can be deleted for good. This can't be undone.</p>}
      {lastBranch && <p className="small" data-testid="loc-last">This is your only {action === 'delete' ? '' : 'active '}branch. Keep at least one.</p>}
      {used && <p className="small" data-testid="loc-used">This {what} has been used on documents, so it can't be deleted. Deactivate it instead.</p>}
      {blockers.length > 0 && <Section title="Clear these first">
        <ul className="grp-list" data-testid="loc-blockers">{blockers.map((b, i) => <li key={i}>{b.open ? <button className="link" onClick={() => openDrawer(b.open as never)}>{b.label}</button> : b.label}</li>)}</ul>
      </Section>}
    </Drawer>
  )
}
export function AccountForm({ pick, type, groupId }: { pick?: string; type?: AccountType; groupId?: string }) {
  const { act, closeDrawer, setPicked, data } = useApp()
  const first = groupId ?? (type === 'Asset' ? 'g-current-assets' : type === 'Liability' ? 'g-current-liab' : type === 'Equity' ? 'g-capital' : type === 'Income' ? 'g-indirect-inc' : 'g-indirect-exp')
  const [f, setF] = useState({ code: '', name: '', groupId: first })
  const opts = groupOptions(data, type)
  const g = groupById(data, f.groupId)
  return (
    <Drawer title="New ledger account" footer={<Actions><Btn variant="primary" onClick={() => { if (act(d => addAccountUnder(d, f), 'Account created.')) { if (pick) setPicked(pick, f.code.trim()); closeDrawer() } }} data-testid="acc-save">Create account</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Ledger code"><input value={f.code} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. 6300" data-testid="acc-code" /></Field>
        <Field label="Account name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} data-testid="acc-name" /></Field>
        <Field label="Under (group)" hint={g ? `${groupPath(data, g.id).join(' › ')} · ${g.type}` : undefined}><GroupSelect opts={opts} value={f.groupId} onChange={v => setF({ ...f, groupId: v })} testid="acc-group" /></Field>
      </div>
    </Drawer>
  )
}

/** A group picker indented like the tree. */
export function GroupSelect({ opts, value, onChange, testid, exclude }: { opts: { group: AccountGroup; depth: number }[]; value: string; onChange: (v: string) => void; testid?: string; exclude?: (g: AccountGroup) => boolean }) {
  return <select value={value} onChange={e => onChange(e.target.value)} data-testid={testid}>{opts.filter(o => !exclude?.(o.group)).map(o => <option key={o.group.id} value={o.group.id}>{'\u00a0\u00a0\u00a0'.repeat(o.depth)}{o.group.name}</option>)}</select>
}

/** Account group (Tally style). New: name it and pick what it goes under. Existing (main groups too): add a sub-group
 *  straight under it, bring accounts into it, and for your own groups rename, move or delete. */
export function GroupForm({ id, parentId }: { id?: string; parentId?: string }) {
  const { act, closeDrawer, data, can, openDrawer } = useApp()
  const g = id ? groupById(data, id) : undefined
  const [f, setF] = useState({ name: g?.name ?? '', parentId: g?.parentId ?? parentId ?? 'g-indirect-exp' })
  const [sub, setSub] = useState('')
  const [bring, setBring] = useState('')
  const edit = can('finance', 'create')
  const parent = groupById(data, f.parentId)
  if (id && !g) return <Drawer title="Group not found"><p className="muted">This group was deleted.</p></Drawer>
  if (!g) return (
    <Drawer title="New account group" subtitle="A group or sub-group to file ledger accounts under, as in Tally"
      footer={<Actions><Btn perm={['finance', 'create']} variant="primary" onClick={() => { let made = ''; if (act(d => { made = createGroup(d, f).id }, `Group ${f.name.trim()} created.`)) openDrawer({ kind: 'group', id: made }) }} data-testid="grp-save">Create group</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Group name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Dubai Debtors" data-testid="grp-name" autoFocus /></Field>
        <Field label="Under" hint={parent ? `${groupPath(data, parent.id).join(' › ')}. Accounts in it will be ${parent.type.toLowerCase()} accounts.` : undefined}>
          <GroupSelect opts={groupOptions(data)} value={f.parentId} onChange={v => setF({ ...f, parentId: v })} testid="grp-parent" /></Field>
      </div>
    </Drawer>
  )
  const fixed = !!g.primary
  const inside = (x: AccountGroup) => { let y: AccountGroup | undefined = x; while (y) { if (y.id === g.id) return true; y = groupById(data, y.parentId) } return false }
  const accounts = data.accounts.filter(a => groupOf(data, a).id === g.id)
  const subs = childGroups(data, g.id)
  const others = data.accounts.filter(a => a.type === g.type && groupOf(data, a).id !== g.id)
  return (
    <Drawer title={g.name} subtitle={`${groupPath(data, g.id).join(' › ')} · ${g.type} group${fixed ? ' · main group (fixed)' : ''}`}
      footer={<Actions>
        {!fixed && <Btn perm={['finance', 'create']} onClick={() => { if (act(d => deleteGroup(d, g.id), `Group ${g.name} deleted.`)) closeDrawer() }} data-testid="grp-delete">Delete group</Btn>}
        {!fixed && <Btn perm={['finance', 'create']} variant="primary" onClick={() => { act(d => updateGroup(d, g.id, f), 'Group saved.') }} data-testid="grp-update">Save name and place</Btn>}
        {fixed && <Btn onClick={closeDrawer}>Close</Btn>}</Actions>}>
      <Section title="Add a sub-group here">
        <div className="grp-inline">
          <input value={sub} onChange={e => setSub(e.target.value)} placeholder={`e.g. a group inside ${g.name}`} disabled={!edit} data-testid="grp-sub-name" onKeyDown={e => { if (e.key === 'Enter' && sub.trim() && act(d => { createGroup(d, { name: sub, parentId: g.id }) }, `Sub-group ${sub.trim()} added under ${g.name}.`)) setSub('') }} />
          <Btn perm={['finance', 'create']} variant="primary" disabled={!sub.trim()} onClick={() => { if (act(d => { createGroup(d, { name: sub, parentId: g.id }) }, `Sub-group ${sub.trim()} added under ${g.name}.`)) setSub('') }} data-testid="grp-sub-add">Add sub-group</Btn>
        </div>
        {subs.length > 0 ? <ul className="grp-list">{subs.map(c => <li key={c.id}><button className="link" onClick={() => openDrawer({ kind: 'group', id: c.id })} data-testid={`grp-open-${c.name}`}>{c.name}</button> <span className="small muted">{childGroups(data, c.id).length} sub-groups · {data.accounts.filter(a => groupOf(data, a).id === c.id).length} accounts</span></li>)}</ul>
          : <p className="small muted">No sub-groups yet. Sub-groups can have their own sub-groups, as deep as you need.</p>}
      </Section>
      <Section title={`Accounts directly in ${g.name}`}>
        {accounts.length ? <ul className="grp-list">{accounts.map(a => <li key={a.code}><button className="link" onClick={() => openDrawer({ kind: 'account', code: a.code })}>{a.code} · {a.name}</button></li>)}</ul> : <p className="small muted">None yet.</p>}
        <div className="grp-inline">
          <select value={bring} onChange={e => setBring(e.target.value)} disabled={!edit || !others.length} data-testid="grp-bring" aria-label="Account to move here">
            <option value="">Move an account here…</option>
            {others.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name} ({groupOf(data, a).name})</option>)}</select>
          <Btn perm={['finance', 'create']} disabled={!bring} onClick={() => { if (act(d => updateAccount(d, bring, { groupId: g.id }), 'Account moved.')) setBring('') }} data-testid="grp-bring-go">Move here</Btn>
          <Btn perm={['finance', 'create']} onClick={() => openDrawer({ kind: 'account-new', groupId: g.id })} data-testid="grp-new-acc">New account here</Btn>
        </div>
      </Section>
      {fixed ? <p className="small muted">Main groups such as {g.name} are fixed, as in Tally: they can't be renamed or moved, but you can add as many sub-groups and accounts under them as you like.</p> : (
        <Section title="Name and place">
          <div className="form-grid">
            <Field label="Group name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} disabled={!edit} data-testid="grp-name" /></Field>
            <Field label="Under" hint={`Only ${g.type.toLowerCase()} groups, so its accounts keep their nature.`}>
              <GroupSelect opts={groupOptions(data, g.type)} value={f.parentId} onChange={v => setF({ ...f, parentId: v })} testid="grp-parent" exclude={inside} /></Field>
          </div>
        </Section>)}
    </Drawer>
  )
}

/** An existing ledger account: rename it or move it to another group of the same nature. */
export function AccountEditForm({ code }: { code: string }) {
  const { act, closeDrawer, data, navigate, can } = useApp()
  const a = data.accounts.find(x => x.code === code)
  const [f, setF] = useState({ name: a?.name ?? '', groupId: a ? groupOf(data, a).id : '' })
  if (!a) return <Drawer title="Account not found"><p className="muted">No account {code}.</p></Drawer>
  return (
    <Drawer title={`${a.code} · ${a.name}`} subtitle={`${groupPath(data, groupOf(data, a).id).join(' › ')} · ${a.type}${a.system ? ' · used by automatic postings' : ''}`}
      footer={<Actions><Btn onClick={() => { ss.set('qanat.glAccount', a.code); closeDrawer(); navigate({ module: 'finance', page: 'ledger' }) }} data-testid="acc-ledger">Open ledger</Btn>
        <Btn perm={['finance', 'create']} variant="primary" onClick={() => { if (act(d => updateAccount(d, a.code, f), 'Account saved.')) closeDrawer() }} data-testid="acc-update">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Account name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} disabled={!can('finance', 'create')} data-testid="acc-edit-name" /></Field>
        <Field label="Under (group)" hint={`Only ${a.type.toLowerCase()} groups: the account's nature stays ${a.type}.`}><GroupSelect opts={groupOptions(data, a.type)} value={f.groupId} onChange={v => setF({ ...f, groupId: v })} testid="acc-edit-group" /></Field>
      </div>
    </Drawer>
  )
}

export function UnitForm({ pick, compound }: { pick?: string; compound?: boolean }) {
  const { idx, act, closeDrawer, setPicked } = useApp()
  const simple = simpleUnits(idx.data)
  const [type, setType] = useState<'simple' | 'compound'>(compound ? 'compound' : 'simple')
  const [f, setF] = useState({ symbol: '', name: '', whole: true })
  const [c, setC] = useState({ first: '', factor: 0, second: '' })
  const save = () => {
    let code = ''
    if (act(d => { code = type === 'simple' ? addUnit(d, { code: f.symbol, name: f.name, whole: f.whole }) : addCompoundUnit(d, c) }, () => `Unit ${code} added.`)) { if (pick && type === 'simple') setPicked(pick, code); closeDrawer() }
  }
  const preview = c.first && c.second && c.factor > 1 ? compoundName(c) : ''
  return (
    <Drawer title="New unit" subtitle="A simple unit is one you count in, such as PCS, BOX or KG. A compound unit is made of two of them, such as BOX of 12 PCS." footer={<Actions><Btn variant="primary" onClick={save} data-testid="unit-save">Create unit</Btn></Actions>}>
      <div className="seg" role="radiogroup" aria-label="Unit type">
        <button role="radio" aria-checked={type === 'simple'} className={`seg-btn${type === 'simple' ? ' on' : ''}`} onClick={() => setType('simple')} data-testid="unit-type-simple">Simple unit</button>
        <button role="radio" aria-checked={type === 'compound'} className={`seg-btn${type === 'compound' ? ' on' : ''}`} onClick={() => setType('compound')} data-testid="unit-type-compound">Compound unit</button>
      </div>
      {type === 'simple' ? <div className="form-grid">
        <Field label="Unit" hint="As printed on documents: BOX, CTN, KG, SQM"><input value={f.symbol} onChange={e => setF({ ...f, symbol: e.target.value.toUpperCase().replace(/\s+/g, '') })} placeholder="e.g. PLT" data-testid="unit-symbol" autoFocus /></Field>
        <Field label="Description (optional)"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Pallet" data-testid="unit-name" /></Field>
        <label className="check-row"><input type="checkbox" checked={f.whole} onChange={e => setF({ ...f, whole: e.target.checked })} /> Whole units only (no 2.5 of it)</label>
      </div> : <>
        <div className="form-grid compound-grid">
          <Field label="First unit (bigger)"><select value={c.first} onChange={e => setC({ ...c, first: e.target.value })} data-testid="cu-first"><option value="">Choose…</option>{simple.filter(u => u.code !== c.second).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></Field>
          <Field label="Holds (conversion)"><input type="number" min={2} step={1} value={c.factor || ''} onChange={e => setC({ ...c, factor: Number(e.target.value) })} placeholder="e.g. 12" data-testid="cu-factor" /></Field>
          <Field label="Second unit (smaller)"><select value={c.second} onChange={e => setC({ ...c, second: e.target.value })} data-testid="cu-second"><option value="">Choose…</option>{simple.filter(u => u.code !== c.first).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></Field>
        </div>
        {c.first && c.second && compoundUnits(idx.data).some(u => u.compound!.first === c.first && u.compound!.second === c.second) && <p className="small muted" data-testid="cu-existing">Already set up: {compoundUnits(idx.data).filter(u => u.compound!.first === c.first && u.compound!.second === c.second).map(u => u.code).join(', ')}. You can add another size; only the same size twice is refused.</p>}
        <p className="small" data-testid="cu-preview">{preview ? <>This creates <b>{preview}</b>: one {c.first} = {c.factor} {c.second}. When an item counted in {c.second} gets a {c.first} pack, the {c.factor} is filled in for you.</> : <span className="muted">Pick both units from the list and how many of the second make one of the first, for example BOX of 12 PCS. A new unit can be added as a simple unit first.</span>}</p>
      </>}
    </Drawer>
  )
}
