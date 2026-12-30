import { WrapSelect } from './MasterSelect'
import { useApp } from '../lib/store'
import { attrHelp } from '../lib/help/fields'
import { comboCount, effectiveAttrs, familyRows, MAX_AXES, MAX_PREVIEW, previewProblems, specValue, type FamilyBase, type FamilyState, type VariantAxis, type VariantRow } from '../lib/catalogue'
import { simpleUnits } from '../lib/units'
import { Field } from './ui'
import { DescBox } from './DescBox'
import { t as tx, tf, tAttr } from '../lib/i18n'

/* The item form's catalogue parts (BR-16, BR-19, BR-20): the attributes its category asks for, the Simple / With variants
   choice, and for a family, what varies and the preview of the variants to make, each ticked, with its own code, name,
   barcode, unit, cost and price, before anything is saved. */

/** Simple item or item with variants (a new item only). */
export function ItemModeChoice({ mode, onChange }: { mode: 'simple' | 'variants'; onChange: (m: 'simple' | 'variants') => void }) {
  return <Field label="Create as" wide hint={mode === 'simple' ? 'One item with its own stock and price' : 'A product family: one item for each colour, size or other value you pick, each with its own stock, code and price'}>
    <span className="seg" role="radiogroup" aria-label={tAttr('Create as')} data-testid="item-mode">
      {([['simple', 'Simple item'], ['variants', 'Item with variants']] as const).map(([k, l]) =>
        <label key={k} className="check-row inline"><input type="radio" name="item-mode" checked={mode === k} onChange={() => onChange(k)} data-testid={`item-mode-${k}`} /> {tx(l)}</label>)}
    </span>
  </Field>
}

/** The attributes the chosen category asks for, as inputs. In a family, the ones it varies by are filled per variant. */
export function ItemAttributes({ catId, spec, onChange, varying = [] }: { catId?: string; spec?: Record<string, string>; onChange: (spec: Record<string, string>) => void; varying?: string[] }) {
  const { idx } = useApp()
  const eff = effectiveAttrs(idx.data, catId).filter(a => !varying.some(v => v.toLowerCase() === a.name.toLowerCase()))
  if (!catId || !eff.length) return null
  const set = (name: string, v: string) => {
    const out = Object.fromEntries(Object.entries(spec ?? {}).filter(([k]) => k.toLowerCase() !== name.toLowerCase()))
    if (v.trim()) out[name] = v
    onChange(out)
  }
  return <>
    <h3 className="form-sub">Product attributes</h3>
    <p className="small muted">Asked for by the category{varying.length ? `; ${varying.join(', ')} ${varying.length === 1 ? 'is' : 'are'} set on each variant below` : ''}. Search and filters find the item by them.</p>
    <div className="form-grid" data-testid="item-attrs">
      {eff.map(a => {
        const v = specValue(spec, a.name)
        const label = a.unit ? `${a.name} (${a.unit})` : a.name
        return <Field key={a.id} label={label} required={a.required} hint={a.from ? `From ${a.from}` : undefined} helpId={`attr:${a.name}`} help={attrHelp(a)}>
          {a.kind === 'list'
            ? <select value={v} onChange={e => set(a.name, e.target.value)} data-testid={`item-attr-${a.name}`}><option value="">{tx('Not set')}</option>{a.options.map(o => <option key={o}>{o}</option>)}</select>
            : <input type={a.kind === 'number' ? 'number' : 'text'} step="any" value={v} onChange={e => set(a.name, e.target.value)} data-testid={`item-attr-${a.name}`} />}
        </Field>
      })}
    </div>
  </>
}

/** What the family varies by, and the preview of its variants. */
export function VariantBuilder({ catId, fam, state, onChange }: { catId?: string; fam: FamilyBase; state: FamilyState; onChange: (s: FamilyState) => void }) {
  const { idx } = useApp()
  const d = idx.data
  const lists = effectiveAttrs(d, catId).filter(a => a.kind === 'list')
  const rows = familyRows(fam, state)
  const problems = previewProblems(rows, d, fam.sku)
  const axis = (name: string) => state.axes.find(a => a.name.toLowerCase() === name.toLowerCase())
  const setAxes = (axes: VariantAxis[]) => onChange({ ...state, axes })
  const toggleAxis = (name: string, on: boolean) => setAxes(on ? [...state.axes, { name, values: [] }] : state.axes.filter(a => a.name.toLowerCase() !== name.toLowerCase()))
  const toggleValue = (name: string, v: string, on: boolean) => setAxes(state.axes.map(a => a.name.toLowerCase() === name.toLowerCase() ? { ...a, values: on ? [...a.values, v] : a.values.filter(x => x !== v) } : a))
  const own = state.axes.filter(a => !lists.some(l => l.name.toLowerCase() === a.name.toLowerCase()))
  const full = state.axes.length >= MAX_AXES, count = comboCount(state.axes)
  return <div data-testid="variant-builder">
    <h3 className="form-sub">{tx('What varies')}</h3>
    <p className="small muted">{tx('Tick what changes from one variant to the next and the values that exist. Add as many attributes as you need, up to ten. Only the combinations you leave ticked in the preview are made.')}</p>
    {lists.map(a => {
      const ax = axis(a.name)
      return <div key={a.id} className="var-axis" data-testid={`axis-${a.name}`}>
        <label className="check-row"><input type="checkbox" checked={!!ax} disabled={!ax && full} onChange={e => toggleAxis(a.name, e.target.checked)} data-testid={`axis-on-${a.name}`} /> <span>{tx('Varies by')} <b>{a.name}</b></span></label>
        {ax && <span className="chips">{a.options.map(o => <label key={o} className="check-row inline"><input type="checkbox" checked={ax.values.includes(o)} onChange={e => toggleValue(a.name, o, e.target.checked)} data-testid={`axis-val-${a.name}-${o}`} /> {o}</label>)}</span>}
      </div>
    })}
    {own.map((a, i) => <div key={i} className="form-grid var-axis" data-testid={`axis-own-${i}`}>
      <Field label="Attribute"><input value={a.name} maxLength={30} onChange={e => setAxes(state.axes.map(x => x === a ? { ...x, name: e.target.value } : x))} placeholder={tAttr('e.g. Pack size')} data-testid={`axis-own-name-${i}`} /></Field>
      <Field label="Values" wide hint="Separate with commas, e.g. 1x12, 1x50"><input defaultValue={a.values.join(', ')} onBlur={e => setAxes(state.axes.map(x => x === a ? { ...x, values: [...new Set(e.target.value.split(',').map(v => v.trim().slice(0, 30)).filter(Boolean))].slice(0, 20) } : x))} data-testid={`axis-own-values-${i}`} /></Field>
      <button type="button" className="link small" onClick={() => setAxes(state.axes.filter(x => x !== a))}>{tx('Remove')}</button>
    </div>)}
    {!full && <button type="button" className="link small" onClick={() => setAxes([...state.axes, { name: '', values: [] }])} data-testid="axis-add">{tx('Add another attribute')}</button>}
    <VariantPreview axes={state.axes} count={count} rows={rows} problems={problems} edits={state.edits} onEdits={edits => onChange({ ...state, edits })} />
  </div>
}

/** The variants to make, each ticked, with its own code, name, barcode, unit, cost and price: for a new family and for one that gets more. */
export function VariantPreview({ axes, count, rows, problems, edits, onEdits, empty }: { axes: VariantAxis[]; count: number; rows: VariantRow[]; problems: Record<string, string>; edits: FamilyState['edits']; onEdits: (e: FamilyState['edits']) => void; empty?: string }) {
  const { idx } = useApp()
  const d = idx.data
  const edit = (key: string, p: Partial<VariantRow>) => onEdits({ ...edits, [key]: { ...edits[key], ...p } })
  return <>
    <h3 className="form-sub">{tx('Variants to make')} <span className="muted small">{tf('{n} of {all} ticked', { n: rows.filter(r => r.on).length, all: rows.length })}</span></h3>
    {count > MAX_PREVIEW ? <p className="small field-error-msg" role="note" data-testid="variant-too-many">{tf('These values make {count} combinations. Untick some values so there are {max} or fewer, then tick the ones to make.', { count: count.toLocaleString('en-US'), max: MAX_PREVIEW.toLocaleString('en-US') })}</p> : rows.length === 0 ? <p className="small muted" data-testid="variant-preview-empty">{empty ?? tx('Pick at least one value above to see the variants.')}</p> :
      <div className="table-wrap"><table className="dt compact-table" data-testid="variant-preview"><thead><tr>
        <th data-label={tx('Tick all')}><input type="checkbox" aria-label={tx('Tick all')} checked={rows.every(r => r.on)} onChange={e => onEdits({ ...edits, ...Object.fromEntries(rows.map(r => [r.key, { ...edits[r.key], on: e.target.checked }])) })} data-testid="variant-all" /></th>
        {axes.filter(a => a.values.length).map(a => <th key={a.name}>{a.name}</th>)}
        <th>{tx('SKU / Part Number')}</th><th className="var-name">{tx('Item name')}</th><th className="var-desc">{tx('Description')}</th><th>{tx('Barcode')}</th><th>{tx('Unit')}</th><th className="num">{tx('Cost')}</th><th className="num">{tx('Price')}</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.key} className={r.on ? undefined : 'muted'} data-testid={`variant-row-${i}`}>
          <td><input type="checkbox" checked={r.on} onChange={e => edit(r.key, { on: e.target.checked })} aria-label={`Make ${r.name}`} data-testid={`variant-on-${i}`} /></td>
          {axes.filter(a => a.values.length).map(a => <td key={a.name} className="var-val" data-label={a.name}>{r.values[a.name]}</td>)}
          <td className="var-sku" data-label={tx('SKU / Part Number')}><input value={r.sku} title={r.sku} disabled={!r.on} onChange={e => edit(r.key, { sku: e.target.value.toUpperCase() })} aria-label={`SKU of ${r.name}`} data-testid={`variant-sku-${i}`} />
            {r.on && problems[r.key] && <span className="field-error-msg" role="note" data-testid={`variant-problem-${i}`}>{problems[r.key]}</span>}</td>
          <td className="var-name" data-label={tx('Item name')}><input value={r.name} title={r.name} disabled={!r.on} onChange={e => edit(r.key, { name: e.target.value })} aria-label={`Name of ${r.key}`} data-testid={`variant-name-${i}`} /></td>
          <td className="var-desc" data-label={tx('Description')}><DescBox input value={r.description} title={r.description} name={r.name} disabled={!r.on} onChange={v => edit(r.key, { description: v })} label={`${tx('Description')}: ${r.name}`} testid={`variant-desc-${i}`} /></td>
          <td data-label={tx('Barcode')}><input value={r.barcode} disabled={!r.on} onChange={e => edit(r.key, { barcode: e.target.value })} aria-label={`Barcode of ${r.name}`} data-testid={`variant-barcode-${i}`} style={{ width: 110 }} /></td>
          <td data-label={tx('Unit')}><WrapSelect value={r.uom} disabled={!r.on} onChange={e => edit(r.key, { uom: e.target.value })} aria-label={`Unit of ${r.name}`} data-testid={`variant-uom-${i}`}>{simpleUnits(d).map(u => <option key={u.code} value={u.code}>{u.code}</option>)}</WrapSelect></td>
          <td className="num" data-label={tx('Cost')}><input type="number" min={0} step={0.01} value={r.cost} disabled={!r.on} onChange={e => edit(r.key, { cost: e.target.value })} aria-label={`Cost of ${r.name}`} data-testid={`variant-cost-${i}`} style={{ width: 80 }} /></td>
          <td className="num" data-label={tx('Price')}><input type="number" min={0} step={0.01} value={r.price} disabled={!r.on} onChange={e => edit(r.key, { price: e.target.value })} aria-label={`Price of ${r.name}`} data-testid={`variant-price-${i}`} style={{ width: 80 }} /></td>
        </tr>)}</tbody></table></div>}
  </>
}
