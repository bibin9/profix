import { WrapSelect } from '../components/MasterSelect'
import { t as tx } from '../lib/i18n'
import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { ItemOptions } from '../components/LazyOptions'
import { Calculator, Layers, Plus, Scale, FileStack, Boxes } from 'lucide-react'
import { useApp } from '../lib/store'
import { paperSampleOnServer } from '../lib/server'
import { SAMPLE_PAPER, SHEET_SIZES, addSamplePaper, fromSheets, paperFacts, paperItems, pricePerSheet, pricesFrom, toSheets, type PaperSpec, type PaperUnit } from '../lib/paper'
import { balance, notBelowZero } from '../lib/engine'
import { Kpi } from '../components/Kpi'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, KV } from '../components/ui'
import { fmtAED } from '../lib/util'

const UNITS: { id: PaperUnit; label: string }[] = [{ id: 'SHT', label: 'Sheets' }, { id: 'REAM', label: 'Reams' }, { id: 'PLT', label: 'Pallets' }, { id: 'KG', label: 'Kilograms' }, { id: 'MT', label: 'Tonnes (MT)' }]
const n = (v: number, dp = 2) => v.toLocaleString('en-US', { maximumFractionDigits: dp })

/** Paper and board: the items kept with GSM and sheet size, and a calculator between sheets, reams, pallets, kilos and tonnes. */
export function PaperPage() {
  const { idx, act, user, openDrawer, can, server, serverAct } = useApp()
  const items = paperItems(idx.data)
  const [sku, setSku] = useState(items[0]?.sku ?? '')
  const [custom, setCustom] = useState<PaperSpec>({ gsm: 300, widthCm: 70, lengthCm: 100, sheetsPerReam: 100, reamsPerPallet: 40 })
  const it = items.find(i => i.sku === sku)
  const spec = it?.paper ?? custom
  const [qty, setQty] = useState('2')
  const [unit, setUnit] = useState<PaperUnit>('MT')
  const [price, setPrice] = useState(it ? String(it.price) : '3200')
  const [per, setPer] = useState<'SHT' | 'REAM' | 'KG' | 'MT'>(it ? 'SHT' : 'MT')
  const ok = spec.gsm > 0 && spec.widthCm > 0 && spec.lengthCm > 0 && spec.sheetsPerReam > 0
  let res: ReturnType<typeof fromSheets> | undefined, err = ''
  try { if (ok) res = fromSheets(spec, toSheets(spec, Number(qty) || 0, unit)) } catch (e) { err = (e as Error).message }
  const f = ok ? paperFacts(spec) : undefined
  const prices = ok && Number(price) > 0 ? pricesFrom(spec, pricePerSheet(spec, Number(price), per)) : undefined
  const pick = (v: string) => { setSku(v); const x = items.find(i => i.sku === v); if (x) { setPrice(String(x.price)); setPer('SHT') } }
  const setC = (k: keyof PaperSpec) => (e: React.ChangeEvent<HTMLInputElement>) => setCustom(c => ({ ...c, [k]: Number(e.target.value) }))
  const total = (s: string) => idx.data.warehouses.reduce((t, w) => t + notBelowZero(balance(idx.data, s, w.id)), 0)

  return (
    <div>
      <PageHeader title="Paper & Board" subtitle={<span className="muted">Paper is kept in sheets but bought by the tonne and sold by the ream. With the paper weight (GSM) and sheet size, every quantity converts by formula: one sheet weighs GSM × width × length ÷ 1000 kg.</span>}
        actions={can('inventory', 'create') && SAMPLE_PAPER.some(x => !idx.data.items.some(i => i.sku === x.sku)) && <Btn icon={<Plus size={16} />} onClick={() => server ? void serverAct(() => paperSampleOnServer(), 'Sample paper and board added with opening stock.').then(r => { if (r) setSku(r.added[0]!) }) : act(d => { const a = addSamplePaper(d, user.id); setSku(a[0]) }, 'Sample paper and board added with opening stock.')} data-testid="paper-sample">Add sample paper items</Btn>} />

      <Section title={<span><Calculator size={16} aria-hidden /> Converter</span>}>
        <div className="form-grid" data-testid="paper-calc">
          <Field label="Paper"><WrapSelect value={sku} onChange={e => pick(e.target.value)} data-testid="pc-item" data-rec-kind="item"><option value="">{tx('Custom size and weight')}</option><ItemOptions items={items} value={sku} /></WrapSelect></Field>
          {!it && <>
            <Field label="GSM"><input type="number" min={20} value={custom.gsm || ''} onChange={setC('gsm')} data-testid="pc-gsm" /></Field>
            <Field label="Standard size"><select value={SHEET_SIZES.find(z => z.w === custom.widthCm && z.l === custom.lengthCm)?.name ?? ''} onChange={e => { const z = SHEET_SIZES.find(x => x.name === e.target.value); if (z) setCustom(c => ({ ...c, widthCm: z.w, lengthCm: z.l })) }} data-dflt="70 × 100 cm" data-testid="pc-size"><option value="">{tx('Custom')}</option>{SHEET_SIZES.map(z => <option key={z.name}>{z.name}</option>)}</select></Field>
            <Field label="Width (cm)"><input type="number" min={1} step={0.1} value={custom.widthCm || ''} onChange={setC('widthCm')} data-testid="pc-w" /></Field>
            <Field label="Length (cm)"><input type="number" min={1} step={0.1} value={custom.lengthCm || ''} onChange={setC('lengthCm')} data-testid="pc-l" /></Field>
            <Field label="Sheets a ream"><input type="number" min={1} value={custom.sheetsPerReam || ''} onChange={setC('sheetsPerReam')} data-testid="pc-ream" /></Field>
            <Field label="Reams a pallet"><input type="number" min={0} value={custom.reamsPerPallet || ''} onChange={setC('reamsPerPallet')} /></Field>
          </>}
          <Field label="Quantity"><span className="inline-form"><input type="number" min={0} step="any" value={qty} onChange={e => setQty(e.target.value)} data-testid="pc-qty" aria-label={tAttr('Quantity')} />
            <select value={unit} onChange={e => setUnit(e.target.value as PaperUnit)} data-testid="pc-unit" aria-label={tAttr('Unit')}>{UNITS.map(u => <option key={u.id} value={u.id}>{u.label}</option>)}</select></span></Field>
        </div>
        {f && <p className="small muted">{spec.gsm} gsm, {spec.widthCm} × {spec.lengthCm} cm: one sheet {f.sheetGrams} g, a ream of {spec.sheetsPerReam} weighs {f.reamKg} kg, {n(f.sheetsPerKg, 3)} sheets a kilo.</p>}
        {err ? <p className="bad-text small">{err}</p> : res && <div className="kpis kpis-4 paper-out" data-testid="pc-result">
          <Kpi icon={<FileStack size={18} />} label="Sheets" value={n(res.sheets, 0)} sub="stock unit" testid="pc-sheets" />
          <Kpi icon={<Layers size={18} />} label="Reams" value={n(res.reams, 2)} sub={`of ${spec.sheetsPerReam} sheets`} testid="pc-reams" />
          <Kpi icon={<Scale size={18} />} label="Weight (kg)" value={n(res.kg)} sub={`${n(res.tonnes, 3)} MT`} testid="pc-kg" />
          <Kpi icon={<Boxes size={18} />} label="Pallets" value={res.pallets != null ? n(res.pallets, 2) : '–'} sub={spec.reamsPerPallet ? `of ${spec.reamsPerPallet} reams` : 'set reams a pallet'} />
        </div>}
        <div className="form-grid">
          <Field label="Price (AED)"><span className="inline-form"><input type="number" min={0} step="any" value={price} onChange={e => setPrice(e.target.value)} data-testid="pc-price" aria-label={tAttr('Price')} />
            <select value={per} onChange={e => setPer(e.target.value as typeof per)} data-testid="pc-per" aria-label={tAttr('Price per')}><option value="SHT">a sheet</option><option value="REAM">a ream</option><option value="KG">a kg</option><option value="MT">a tonne</option></select></span></Field>
        </div>
        {prices && <KV items={[['A sheet', fmtAED(prices.sheet)], ['A ream', fmtAED(prices.ream)], ['A kilogram', fmtAED(prices.kg)], ['A tonne', fmtAED(prices.tonne)]]} />}
        {prices && res && <p className="small" data-testid="pc-value">{n(res.sheets, 0)} sheets at that price: <b>{fmtAED(res.sheets * prices.sheet)}</b></p>}
      </Section>

      <Section title={<span><Layers size={16} aria-hidden /> Paper items</span>}>
        <DataTable compact cols={[{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item' }, { key: 'gsm', label: 'GSM', type: 'num' }, { key: 'size', label: 'Sheet (cm)' }, { key: 'ream', label: 'Sheets a ream', type: 'num' },
          { key: 'reamKg', label: 'kg a ream', type: 'num' }, { key: 'onHand', label: 'On hand (sheets)', type: 'qty' }, { key: 'reams', label: 'Reams', type: 'num' }, { key: 'kg', label: 'Weight (kg)', type: 'num' }, { key: 'perKg', label: 'Price a kg', type: 'aed' }]}
          rows={items.map(i => { const p = i.paper!; const oh = total(i.sku); const fx = paperFacts(p)
            return { _id: i.sku, sku: i.sku, name: i.name, gsm: p.gsm, size: `${p.widthCm} × ${p.lengthCm}`, ream: p.sheetsPerReam, reamKg: fx.reamKg, onHand: oh, reams: Math.round(oh / p.sheetsPerReam * 100) / 100, kg: Math.round(oh * fx.sheetKg * 10) / 10, perKg: pricesFrom(p, i.price).kg } })}
          onRowClick={r => openDrawer({ kind: 'item', sku: String(r._id) })}
          empty="No items are set up with paper weight and sheet size. The converter above works for any size and weight." />
        <p className="small muted">On any order, receipt or transfer line for a paper item you can type the quantity as “10 REAM”, “2 PLT”, “250 KG” or “1.5 MT”; it is turned into whole sheets.</p>
      </Section>
    </div>
  )
}
