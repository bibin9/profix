import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { comboCount, effectiveAttrs, extendRows, MAX_AXES, MAX_VARIANTS, previewProblems, specValue, type FamilyState, type VariantAxis } from '../lib/catalogue'
import { catAttrUpdateOnServer, extendFamilyOnServer, templateOnServer, type STemplate } from '../lib/server'
import { ItemAttributes, VariantPreview } from '../components/ItemCatalogue'
import { Drawer, Field } from '../components/ui'
import type { CatAttr } from '../lib/types'
import { Actions, Btn } from './common'

/* More on a product family that is already there (27 Dec): new values of what it varies by, attributes its category got since,
   the value the variants made so far take for those, and the new variants, all in one panel. The variants made so far keep
   their code, name, price and stock, so a report by family counts the old and the new ones together. */

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const listOf = (s: string) => [...new Map(s.split(',').map(v => v.trim().slice(0, 30)).filter(Boolean).map(v => [v.toLowerCase(), v])).values()]

export function FamilyExtendForm({ sku }: { sku: string }) {
  const [t, setT] = useState<STemplate | null | undefined>()
  useEffect(() => { templateOnServer(sku).then(setT, () => setT(null)) }, [sku])
  if (t === undefined) return <Drawer title={tx('Add attributes or variants')} subtitle={sku}><p className="muted">{tx('Loading…')}</p></Drawer>
  return t ? <Extend t={t} /> : <Drawer title="Item not found"><p className="muted">{tx('This item no longer exists.')}</p></Drawer>
}

function Extend({ t }: { t: STemplate }) {
  const { idx, serverAct, closeDrawer } = useApp()
  const d = idx.data
  const eff = effectiveAttrs(d, t.catId)
  // what is added: values for each attribute, by its name; `fresh` are the attributes the family did not have
  const [more, setMore] = useState<Record<string, string[]>>({})
  const [fresh, setFresh] = useState<VariantAxis[]>([])
  const [own, setOwn] = useState<{ name: string; values: string }[]>([])
  const [given, setGiven] = useState<Record<string, Record<string, string>>>({})
  const [edits, setEdits] = useState<FamilyState['edits']>({})
  const [spec, setSpec] = useState<Record<string, string>>(t.spec)
  const catAttr = (name: string) => eff.find(a => same(a.name, name))

  // the values the variants made so far already carry for an attribute join its list
  const carried = (name: string) => [...new Map(t.variants.map(v => specValue(v.values, name) || specValue(v.spec, name)).filter(Boolean).map(v => [v.toLowerCase(), v])).values()]
  const axes: VariantAxis[] = [
    ...t.attributes.map(a => ({ name: a.name, values: [...a.values.map(v => v.value), ...(more[a.name] ?? [])] })),
    ...[...fresh, ...own.map(o => ({ name: o.name.trim(), values: listOf(o.values) }))].filter(a => a.name && a.values.length).map(a => ({ name: a.name, values: [...a.values, ...carried(a.name).filter(c => !a.values.some(v => same(v, c)))] })),
  ]
  const names = axes.map(a => a.name.toLowerCase()), twice = names.some((x, i) => names.indexOf(x) !== i)
  const has = (sku: string, axis: string) => { const v = t.variants.find(x => x.sku === sku)!; return specValue(v.values, axis) || specValue(v.spec, axis) }
  const valuesOf = (sku: string) => Object.fromEntries(axes.map(a => [a.name, a.values.includes(given[sku]?.[a.name] ?? '') ? given[sku]![a.name]! : has(sku, a.name)]))
  // the attributes some variant has no value for yet
  const unset = axes.filter(a => t.variants.some(v => !has(v.sku, a.name)))
  // all: every variant and value is shown, to put right one picked by mistake
  const [all, setAllShown] = useState(false)
  const open = all ? axes : unset
  const lacking = all ? t.variants : t.variants.filter(v => open.some(a => !has(v.sku, a.name)))
  const rows = twice ? [] : extendRows(t, t.uom, axes, t.variants.map(v => valuesOf(v.sku)), edits)
  const problems = previewProblems(rows, d, t.sku)
  const ticked = rows.filter(r => r.on)
  const newAttrs = axes.slice(t.attributes.length)
  const existing = t.variants.map(v => ({ sku: v.sku, values: Object.fromEntries(axes.map(a => [a.name, valuesOf(v.sku)[a.name]!]).filter(([k, x]) => x && x !== has(v.sku, k!))) })).filter(e => Object.keys(e.values).length)
  const changed = newAttrs.length > 0 || Object.values(more).some(v => v.length > 0) || existing.length > 0 || ticked.length > 0
  const full = t.attributes.length + fresh.length + own.length >= MAX_AXES
  const setAll = (axis: string, value: string) => setGiven(g => ({ ...g, ...Object.fromEntries(t.variants.filter(v => !has(v.sku, axis)).map(v => [v.sku, { ...g[v.sku], [axis]: value }])) }))
  const wrong = twice ? tx('Each attribute name can appear once.')
    : ticked.length > MAX_VARIANTS ? tf('{count} variants are ticked. Up to {max} can be made at once.', { count: ticked.length, max: MAX_VARIANTS })
    : ticked.some(r => problems[r.key]) ? tx('Some codes, names or barcodes below need a change first.') : ''

  const save = () => void serverAct(() => extendFamilyOnServer(t.sku, {
    attributes: [...t.attributes.map(a => ({ name: a.name, values: more[a.name] ?? [] })).filter(a => a.values.length), ...newAttrs],
    existing, spec: Object.fromEntries(Object.entries(spec).filter(([k, v]) => v.trim() && !axes.some(a => same(a.name, k)))),
    variants: ticked.map(r => ({ values: r.values, sku: r.sku.trim().toUpperCase(), name: r.name.trim(), ...(r.barcode.trim() ? { barcode: r.barcode.trim() } : {}), uom: r.uom, cost: String(Number(r.cost) || 0), price: String(Number(r.price) || 0), description: r.description })),
  }), r => r.waiting ? r.waiting.message : r.made.length ? tf('{n} variants added to {sku}.', { n: r.made.length, sku: t.sku }) : tf('{sku} saved.', { sku: t.sku })).then(r => { if (r) closeDrawer() })

  const chips = (axis: string, options: string[], on: string[], set: (v: string[]) => void, fixed: string[] = []) => <span className="chips">
    {fixed.map(o => <label key={o} className="check-row inline muted"><input type="checkbox" checked disabled readOnly /> {o}</label>)}
    {options.map(o => <label key={o} className="check-row inline"><input type="checkbox" checked={on.includes(o)} onChange={e => set(e.target.checked ? [...on, o] : on.filter(x => x !== o))} data-testid={`ext-val-${axis}-${o}`} /> {o}</label>)}
  </span>

  return <Drawer full cancel title={tx('Add attributes or variants')} subtitle={`${t.sku} · ${t.name}`} dirty={changed}
    footer={<Actions><Btn perm={['inventory', 'create']} variant="primary" disabled={!changed || !!wrong} onClick={save} data-testid="ext-save">Save</Btn>{wrong && <span className="small field-error-msg" role="note" data-testid="ext-wrong">{wrong}</span>}</Actions>}>
    <div className="fam-extend" data-testid="family-extend">
      <p className="small muted">{tx('Everything here stays in this family. The variants made so far keep their code, name, price and stock.')}</p>

      <h3 className="form-sub">{tx('Attributes this family has')}</h3>
      {t.attributes.map(a => {
        const c = catAttr(a.name), now = a.values.map(v => v.value), left = c?.kind === 'list' ? c.options.filter(o => !now.some(v => same(v, o))) : null
        return <div key={a.name} className="var-axis" data-testid={`ext-axis-${a.name}`}>
          <b>{a.name}</b>
          {chips(a.name, left ?? [], more[a.name] ?? [], v => setMore(m => ({ ...m, [a.name]: v })), now)}
          {c?.kind === 'list' ? <NewOption attr={c} onAdded={v => setMore(m => ({ ...m, [a.name]: [...(m[a.name] ?? []), v] }))} />
            : <Values axis={a.name} number={c?.kind === 'number'} onChange={v => setMore(m => ({ ...m, [a.name]: v.filter(x => !now.some(n => same(n, x))) }))} />}
        </div>
      })}

      <h3 className="form-sub">{tx('New attributes')}</h3>
      <p className="small muted">{tx('Tick an attribute its category asks for, or add another one.')}</p>
      {eff.filter(a => !t.attributes.some(x => same(x.name, a.name))).map(a => {
        const on = fresh.find(f => same(f.name, a.name)), set = (v: string[]) => setFresh(f => f.map(x => same(x.name, a.name) ? { ...x, values: v } : x))
        return <div key={a.id} className="var-axis" data-testid={`ext-new-${a.name}`}>
          <label className="check-row"><input type="checkbox" checked={!!on} disabled={!on && full} onChange={e => setFresh(f => e.target.checked ? [...f, { name: a.name, values: [] }] : f.filter(x => !same(x.name, a.name)))} data-testid={`ext-on-${a.name}`} /> <span>{tx('Varies by')} <b>{a.name}{a.unit ? ` (${a.unit})` : ''}</b></span></label>
          {on && (a.kind === 'list' ? <>{chips(a.name, a.options, on.values, set)}<NewOption attr={a} onAdded={v => set([...on.values, v])} /></> : <Values axis={a.name} number={a.kind === 'number'} onChange={set} />)}
        </div>
      })}
      {own.map((o, i) => <div key={i} className="form-grid var-axis" data-testid={`ext-own-${i}`}>
        <Field label="Attribute"><input value={o.name} maxLength={30} onChange={e => setOwn(x => x.map((y, j) => j === i ? { ...y, name: e.target.value } : y))} placeholder={tAttr('e.g. Pack size')} data-testid={`ext-own-name-${i}`} /></Field>
        <Field label="Values" wide hint="Separate with commas, e.g. 1x12, 1x50"><input value={o.values} onChange={e => setOwn(x => x.map((y, j) => j === i ? { ...y, values: e.target.value } : y))} data-testid={`ext-own-values-${i}`} /></Field>
        <button type="button" className="link small" onClick={() => setOwn(x => x.filter((_, j) => j !== i))}>{tx('Remove')}</button>
      </div>)}
      {!full && <button type="button" className="link small" onClick={() => setOwn(x => [...x, { name: '', values: '' }])} data-testid="ext-own-add">{tx('Add another attribute')}</button>}

      {!twice && t.variants.length > 0 && <div data-testid="ext-existing">
        <h3 className="form-sub">{tx('The variants made so far')}</h3>
        <label className="check-row small"><input type="checkbox" checked={all} onChange={e => setAllShown(e.target.checked)} data-testid="ext-show-all" /> <span>{tx('Show every value, to correct one')}</span></label>
        {open.length > 0 && <><p className="small muted">{tx('Say which value each one is. Left on Not set, it can be filled in here later.')}</p>
        <div className="table-wrap"><table className="dt compact-table" data-phone="stack" data-testid="ext-existing-table"><thead><tr><th>{tx('SKU / Part Number')}</th><th>{tx('Item name')}</th>{open.map(a => <th key={a.name}>{a.name}</th>)}</tr></thead><tbody>
          {unset.length > 0 && t.variants.filter(v => unset.some(a => !has(v.sku, a.name))).length > 1 && <tr><td colSpan={2}><b>{tf('All {n} without a value', { n: t.variants.filter(v => unset.some(a => !has(v.sku, a.name))).length })}</b></td>{open.map(a => <td key={a.name} data-label={a.name}>{unset.includes(a) && <select value="" onChange={e => setAll(a.name, e.target.value)} aria-label={tf('{name} of all of them', { name: a.name })} data-testid={`ext-all-${a.name}`}><option value="">{tx('Set all to…')}</option>{a.values.map(v => <option key={v}>{v}</option>)}</select>}</td>)}</tr>}
          {lacking.map(v => <tr key={v.sku}><td data-label={tx('SKU / Part Number')}>{v.sku}</td><td className="wrap" data-label={tx('Item name')}>{v.name}</td>{open.map(a => <td key={a.name} data-label={a.name}>{!all && has(v.sku, a.name) || <select value={valuesOf(v.sku)[a.name]} onChange={e => setGiven(g => ({ ...g, [v.sku]: { ...g[v.sku], [a.name]: e.target.value } }))} aria-label={`${a.name}: ${v.sku}`} data-testid={`ext-set-${v.sku}-${a.name}`}>{!has(v.sku, a.name) && <option value="">{tx('Not set')}</option>}{a.values.map(x => <option key={x}>{x}</option>)}</select>}</td>)}</tr>)}
        </tbody></table></div></>}
      </div>}

      <ItemAttributes catId={t.catId ?? undefined} spec={spec} onChange={setSpec} varying={axes.map(a => a.name)} />
      <VariantPreview axes={axes} count={twice ? 0 : comboCount(axes)} rows={rows} problems={problems} edits={edits} onEdits={setEdits} empty={tx('Every combination of these values is already made. Add a value or an attribute above.')} />
    </div>
  </Drawer>
}

/** Values typed for an attribute with no list in the category. */
function Values({ axis, number, onChange }: { axis: string; number?: boolean; onChange: (v: string[]) => void }) {
  const [text, setText] = useState('')
  return <Field label="New values" wide hint={number ? 'Numbers, separated with commas' : 'Separate with commas'}><input value={text} onChange={e => { setText(e.target.value); onChange(listOf(e.target.value)) }} data-testid={`ext-values-${axis}`} /></Field>
}

/** A value the category's list does not have yet: added to the category and ticked here, without leaving the panel. */
function NewOption({ attr, onAdded }: { attr: CatAttr; onAdded: (v: string) => void }) {
  const { idx, serverAct } = useApp()
  const [v, setV] = useState<string | null>(null)
  if (!idx.data.catalogue?.canEdit) return null
  if (v === null) return <button type="button" className="link small" onClick={() => setV('')} data-testid={`ext-option-${attr.name}`}>{tx('+ New value')}</button>
  const value = v.trim(), dup = attr.options.some(o => same(o, value))
  const add = () => { if (value && !dup) void serverAct(() => catAttrUpdateOnServer(attr, { options: [...attr.options, value] }), tf('{value} added to {name}.', { value, name: attr.name })).then(r => { if (r) { onAdded(value); setV(null) } }) }
  return <span className="inline-form">
    <input autoFocus value={v} maxLength={30} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} aria-label={tf('New value for {name}', { name: attr.name })} data-testid={`ext-option-name-${attr.name}`} />
    <Btn size="sm" disabled={!value || dup} onClick={add} data-testid={`ext-option-save-${attr.name}`}>Add</Btn>
    <button type="button" className="link small" onClick={() => setV(null)}>{tx('Cancel')}</button>
    {dup && <span className="small field-error-msg" role="note">{tf('{value} is already in the list.', { value })}</span>}
  </span>
}
