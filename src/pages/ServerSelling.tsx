import { inBrackets, useReading } from '../lib/useReading'
import { WrapSelect } from '../components/MasterSelect'
import { useItemRate } from '../lib/priceTax'
import { WithTax } from '../components/LinePrice'
import { Fragment, useEffect, useState } from 'react'
import { BadgePercent, Box, CheckCircle2, Layers, PackageCheck, Pencil, Plus, Tag, Target, Truck, Undo2, Wallet, AlertTriangle } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  templatesOnServer, templateOnServer, createTemplateOnServer, makeVariantsOnServer, repriceTemplateOnServer,
  commissionsOnServer, setCommissionPlanOnServer, approveCommissionsOnServer, agreeCommissionsOnServer, commissionAgreeFirstOnServer, commissionTakeBackOnServer, type CommissionBasis,
  packagesOnServer, packOnServer, shipOnServer, deliverPackageOnServer, unpackOnServer,
  type STemplate, type SCommissions, type SPackage, type SPackQueue,
} from '../lib/server'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, FormCtl, Modal } from '../components/ui'
import { RichText } from '../components/RichText'
import { toPlain } from '../lib/richText'
import { t, t as tr, tCount, tf, tAttr } from '../lib/i18n'
import { MAX_AXES, MAX_PREVIEW, MAX_VARIANTS } from '../lib/catalogue'
import { ListSelect } from '../components/ListSelect'
import { addDays, fmtAED, fmtDate, monthInFull, today } from '../lib/util'

/* Functionality list item 6 on the server: item variants, sales commissions, packages and shipments. Each screen
   does its whole job in place (forms and details open as panels on the same page); every button shows only when the
   server lists it as the next step for this user, and goes once the step is done. */

const n = (x: string | number | null | undefined) => Number(x ?? 0)
const q = (x: string | number) => { const v = Number(x); return Number.isInteger(v) ? String(v) : v.toFixed(2) }

/* ---------------- item variants ---------------- */
type TplForm = { sku: string; name: string; cost: string; price: string; reorderLevel: string; brand: string; description: string; attrs: { name: string; values: string }[] }
/** "12W, 18W +6" → values, with the surcharge after a plus sign. */
const parseValues = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean).map(x => {
  const [value, delta] = x.split('+').map(y => y.trim())
  return { value: value!, ...(delta ? { priceDelta: delta } : {}) }
})

export function ServerVariantsPage() {
  const { idx, busy, serverAct, branchesAllowed, openDrawer, can } = useApp()
  const whs = idx.data.warehouses.filter(w => branchesAllowed === 'all' || branchesAllowed.includes(w.branchId))
  const [list, setList] = useState<{ rows: { sku: string; name: string; price: string; variants: number }[]; canCreate: boolean } | null>(null)
  useReading(list === null)
  const [sel, setSel] = useState('')
  const [wh, setWh] = useState('')
  const [t, setT] = useState<STemplate | null>(null)
  const [form, setForm] = useState<TplForm | null>(null)
  const [base, setBase] = useState('')
  const rateFor = useItemRate('sell')
  const reloadList = () => templatesOnServer().then(r => { setList(r); if (!sel && r.rows[0]) setSel(r.rows[0].sku) }, () => setList({ rows: [], canCreate: false }))
  useEffect(() => { void reloadList() }, [idx.data])
  useEffect(() => { if (sel) templateOnServer(sel, wh).then(setT, () => setT(null)); else setT(null) }, [sel, wh, idx.data])
  const save = () => form && void serverAct(() => createTemplateOnServer({
    sku: form.sku, name: form.name, cost: form.cost, price: form.price, reorderLevel: form.reorderLevel || '0',
    brand: form.brand, description: form.description.trim(),
    attributes: form.attrs.filter((a, i) => i === 0 || a.name.trim()).map(a => ({ name: a.name.trim(), values: parseValues(a.values) })),
  }), r => `${r.sku} created with ${r.made?.length ?? 0} variants.`).then(r => { if (r) { setForm(null); setSel(r.sku); setT(r); void reloadList() } })
  const combos = form ? form.attrs.reduce((c, a, i) => c * (i === 0 || a.name.trim() ? Math.max(1, parseValues(a.values).length) : 1), 1) : 0
  const setAttr = (i: number, p: Partial<TplForm['attrs'][number]>) => setForm(f => f && { ...f, attrs: f.attrs.map((a, j) => j === i ? { ...a, ...p } : a) })

  return (
    <div>
      <PageHeader title="Item Variants" subtitle={<span className="muted">{tr('One template (say an LED slim panel) with attributes such as wattage and colour. Each combination is its own item with its own code, barcode, stock and price. The template itself is never stocked or sold.')}</span>}
        actions={list?.canCreate && !form ? <span className="inline-form">
          {/* item catalogue (BR-16, BR-20): a family with brand and category, made from a preview of the variants ticked */}
          <Btn variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'item-new', family: true })} data-testid="var-new-family">New product family</Btn>
          <Btn icon={<Plus size={16} />} onClick={() => setForm({ sku: '', name: '', cost: '', price: '', reorderLevel: '', brand: '', description: '', attrs: [{ name: 'Wattage', values: '' }, { name: 'Colour', values: '' }] })} data-testid="var-new">New template</Btn></span> : undefined} />
      {form && <Section title="New item template" actions={<Btn onClick={() => setForm(null)}>Cancel</Btn>}>
        <div className="form-grid">
          <Field label="Template code" required><input value={form.sku} onChange={e => setForm({ ...form, sku: e.target.value.toUpperCase() })} placeholder="e.g. LSP" data-testid="var-sku" /></Field>
          <Field label="Name" required><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tAttr('e.g. LED slim panel')} data-testid="var-name" /></Field>
          <Field label="Brand" hint={tr('Optional. Every variant takes it')}><ListSelect list="brand" noun="brand" value={form.brand} onChange={v => setForm(f => f && { ...f, brand: v || '' })} testid="var-brand" /></Field>
          <Field label="Description" wide hint={tr('The common description: every variant starts with it. One variant can have its own')}><RichText rows={2} maxLength={2000} value={form.description} onChange={v => setForm({ ...form, description: v })} data-testid="var-desc" /></Field>
          <Field label="Base cost (AED)" required><input value={form.cost} onChange={e => setForm({ ...form, cost: e.target.value })} inputMode="decimal" data-testid="var-cost" /><WithTax sku="cost" excl={form.cost.trim() === '' ? undefined : Number(form.cost)} rate={rateFor('')} onExcl={v => setForm({ ...form, cost: String(v) })} testid="var-cost-tax" /></Field>
          <Field label="Base selling price (AED)" required><input value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} inputMode="decimal" data-testid="var-price" /><WithTax sku="price" excl={form.price.trim() === '' ? undefined : Number(form.price)} rate={rateFor('')} onExcl={v => setForm({ ...form, price: String(v) })} testid="var-price-tax" /></Field>
          <Field label="Reorder level per variant"><input value={form.reorderLevel} onChange={e => setForm({ ...form, reorderLevel: e.target.value })} inputMode="decimal" data-testid="var-reorder" /></Field>
          <Field label="First attribute" required><input value={form.attrs[0].name} onChange={e => setAttr(0, { name: e.target.value })} data-testid="var-a1" /></Field>
          <Field label="Its values" wide hint="Separate with commas. Add a surcharge after a plus sign, e.g. 12W, 18W +6"><input value={form.attrs[0].values} onChange={e => setAttr(0, { values: e.target.value })} placeholder="12W, 18W +6, 24W +12" data-testid="var-v1" /></Field>
          {form.attrs.slice(1).map((a, k) => { const i = k + 1; return <Fragment key={i}>
            <Field label={i === 1 ? 'Second attribute (optional)' : 'Another attribute (optional)'}><input value={a.name} maxLength={30} onChange={e => setAttr(i, { name: e.target.value })} placeholder={i === 1 ? undefined : 'e.g. Beam angle'} data-testid={`var-a${i + 1}`} /></Field>
            <Field label="Its values" wide><input value={a.values} onChange={e => setAttr(i, { values: e.target.value })} placeholder={i === 1 ? 'Warm white, Cool white, Daylight +2' : undefined} data-testid={`var-v${i + 1}`} /></Field>
          </Fragment> })}
        </div>
        {form.attrs.length < MAX_AXES && <p><button type="button" className="link small" onClick={() => setForm(f => f && { ...f, attrs: [...f.attrs, { name: '', values: '' }] })} data-testid="var-add-attr">{tr('Add another attribute')}</button></p>}
        <div className="inline-form"><span className="small muted" data-testid="var-count">{tf(combos === 1 ? '{n} variant will be made.' : '{n} variants will be made.', { n: combos })}{combos > MAX_VARIANTS ? ` ${tf('Up to {max} at once: take out some values.', { max: MAX_VARIANTS })}` : ''}</span>
          <Btn variant="primary" disabled={busy || !form.sku || !form.name || !form.attrs[0].values.trim() || combos > MAX_VARIANTS} onClick={save} data-testid="var-save">Create template and variants</Btn></div>
      </Section>}

      <div className="toolbar slim">
        <WrapSelect value={sel} onChange={e => setSel(e.target.value)} aria-label={tAttr('Template')} data-testid="var-template" data-rec-kind="item">
          {!list?.rows.length && <option value="">{tr('No templates yet')}</option>}
          {list?.rows.map(r => <option key={r.sku} value={r.sku}>{r.sku} · {r.name} ({tf(r.variants === 1 ? '{n} variant' : '{n} variants', { n: r.variants })})</option>)}
        </WrapSelect>
        <select value={wh} onChange={e => setWh(e.target.value)} aria-label={tAttr('Warehouse')} data-testid="var-wh"><option value="">{tr('All my warehouses')}</option>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      </div>

      {t && <>
        <div className="kpis kpis-4">
          <Kpi icon={<Layers size={18} />} label="Variants" value={String(t.variants.length)} sub={t.missing ? `${t.missing} combinations not made yet` : 'every combination exists'} tone={t.missing ? 'amber' : 'teal'} testid="var-kpi-count" />
          <Kpi icon={<Box size={18} />} label="In stock" value={q(t.total)} sub={wh ? whs.find(w => w.id === wh)?.name ?? wh : 'all my warehouses'} />
          <Kpi icon={<Tag size={18} />} label="Base price" value={fmtAED(n(t.price))} sub={`cost ${fmtAED(n(t.cost))}`} />
          <Kpi icon={<CheckCircle2 size={18} />} label="Attributes" value={String(t.attributes.length)} sub={t.attributes.map(a => a.name).join(' × ')} />
        </div>
        <Section title={`${t.sku} · ${t.name}: stock by ${t.rowName}${t.colName ? ` and ${t.colName}` : ''}`}
          actions={t.canEdit && t.missing > 0 && t.missing + t.variants.length <= MAX_PREVIEW ? <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => makeVariantsOnServer(t.sku), r => `${r.made?.length ?? 0} variants made.`).then(r => r && setT(r))} data-testid="var-make">{tf('Make the {n} missing', { n: t.missing })}</Btn> : undefined}>
          <table className="dt" data-testid="var-matrix"><thead><tr><th>{t.rowName}</th>{t.cols.map(c => <th key={c} className="num">{c}</th>)}</tr></thead>
            <tbody>{t.rows.map(r => <tr key={r.value}><td><b>{r.value}</b></td>{r.cells.map((c, i) => <td key={i} className="num">{c ? <span title={c.skus.join(', ')}>{q(c.qty)}</span> : <span className="muted">–</span>}</td>)}</tr>)}</tbody></table>
        </Section>
        <Section title="Variants" edit={t.canEdit && <Btn icon={<Pencil size={16} />} onClick={() => openDrawer({ kind: 'item-edit', sku: t.sku })} data-testid="var-edit-family">{tr('Edit common details')}</Btn>} actions={t.canEdit || can('finance', 'create') ? <div className="inline-form">
          {can('finance', 'create') && <Btn onClick={() => openDrawer({ kind: 'item-ledgers', sku: t.sku, family: true, keep: true })} data-testid="var-ledgers">Ledger accounts</Btn>}
          {t.canEdit && <>
          <Btn icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'family-extend', sku: t.sku, keep: true })} data-testid="var-extend">{tr('Add attributes or variants')}</Btn>
          <input value={base} onChange={e => setBase(e.target.value)} placeholder={`New base price (now ${q(t.price)})`} inputMode="decimal" aria-label={tAttr('New base price')} data-testid="var-base" /><WithTax sku="base price" excl={base.trim() === '' ? undefined : Number(base)} rate={rateFor(t.sku)} onExcl={v => setBase(String(v))} testid="var-base-tax" />
          <Btn disabled={busy || !(n(base) > 0)} onClick={() => void serverAct(() => repriceTemplateOnServer(t.sku, base), `New base price set on all ${t.variants.length} variants; each surcharge kept.`).then(r => { if (r) { setT(r); setBase('') } })} data-testid="var-reprice">Reprice all</Btn>
          </>}
        </div> : undefined}>
          <div data-testid="var-list"><DataTable tools cols={[
            { key: 'sku', label: 'Item code' }, { key: 'name', label: 'Name' }, { key: 'brand', label: 'Brand' }, { key: 'description', label: 'Description' }, ...t.attributes.map(a => ({ key: `a_${a.name}`, label: a.name })),
            { key: 'barcode', label: 'Barcode' }, { key: 'cost', label: 'Cost', type: 'aed' as const }, { key: 'price', label: 'Price', type: 'aed' as const }, { key: 'stock', label: 'Stock', type: 'num' as const },
          ]} rows={t.variants.map(v => ({ _id: v.sku, sku: v.sku, name: v.name, brand: v.brand || '—', description: toPlain(v.description) || '—', barcode: v.barcode ?? '', cost: n(v.cost), price: n(v.price), stock: n(v.stock), ...Object.fromEntries(t.attributes.map(a => [`a_${a.name}`, v.values[a.name] ?? ''])) }))} onRowClick={r => openDrawer({ kind: 'item', sku: r._id })} empty="No variants yet." /></div>
          <p className="small muted">{tr('Click a variant to open it; its brand and description can be its own. A new common brand or description on the family goes to every variant that has not been given its own.')}</p>
          <p className="small muted">{tr('Each variant is an ordinary item: buy it, transfer it, count it and sell it by its own code or barcode.')}</p>
        </Section>
      </>}
      {list && !list.rows.length && !form && <div className="card empty-card" data-testid="var-empty">{tr('No item templates yet.')}{list.canCreate ? ` ${tr('Use New template to make one.')}` : ''}</div>}
    </div>
  )
}

/* ---------------- sales commissions ---------------- */
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const prevMonth = (m: string) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7) }

/** CRM stage 2b: what a plan's rate is taken on. */
const BASIS: Record<CommissionBasis, string> = { collections: 'Money collected', revenue: 'Sales invoiced', profit: 'Gross profit' }
export function ServerCommissionsPage() {
  const { busy, serverAct, openDrawer, idx } = useApp()
  const cur = today().slice(0, 7)
  const months = [cur]; for (let i = 0; i < 5; i++) months.push(prevMonth(months[months.length - 1]!))
  const [month, setMonth] = useState(cur)
  const [c, setC] = useState<SCommissions | null | undefined>(undefined)
  useReading(c === undefined)
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ userId: string; rate: string; target: string; bonusRate: string; basis: CommissionBasis; newCustomer: string } | null>(null)
  const [agree, setAgree] = useState<string | null>(null)
  const reload = () => commissionsOnServer(month).then(setC, () => setC(null))
  useEffect(() => { void reload() }, [month, idx.data])
  const lines = c?.lines ?? []
  const collected = lines.reduce((s, l) => s + n(l.collected), 0), other = lines.some(l => l.basis !== 'collections')
  // what counts for the rate and the target is what is left after returns (CRM stage 3d)
  const net = (l: SCommissions['lines'][number]) => Math.max(0, n(l.collected) - n(l.returned)), back = lines.some(l => n(l.returned) !== 0)
  const sel = lines.find(l => l.userId === open)
  const plan = (id: string) => c?.plans.find(p => p.userId === id)
  const canPlans = !!c?.actions.includes('plans')
  const noPlan = (c?.users ?? []).filter(u => !c?.plans.some(p => p.userId === u.id))
  const savePlan = () => edit && void serverAct(() => setCommissionPlanOnServer(edit.userId, { rate: edit.rate, target: edit.target || '0', bonusRate: edit.bonusRate || edit.rate, basis: edit.basis, newCustomer: edit.newCustomer || '0' }), 'Commission plan saved.').then(r => { if (r) { setEdit(null); void reload() } })

  return (
    <div>
      <PageHeader title="Sales Commissions" subtitle={<span className="muted">{tr('Each salesperson earns a share of what their customers actually pay, VAT taken out, with a higher rate above their monthly target. Approve a month once: it is booked as owed to the salespeople and paid with payroll.')}</span>}
        actions={<select value={month} onChange={e => { setMonth(e.target.value); setOpen(null) }} aria-label={tAttr('Month')} data-testid="com-month">{months.map(m => <option key={m} value={m}>{monthLabel(m)}{m === cur ? ' (so far)' : ''}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Wallet size={18} />} label={other ? 'Earned on' : 'Collected'} value={fmtAED(collected)} sub={other ? 'collected, invoiced or profit, as each plan says' : tf("on salespeople's invoices, {month}", { month: monthInFull(month) })} />
        <Kpi icon={<BadgePercent size={18} />} label="Commission" value={fmtAED(n(c?.total))} sub={(k => `${k} ${k === 1 ? 'salesperson' : 'salespeople'}`)(lines.filter(l => n(l.commission) > 0).length)} testid="com-total" />
        <Kpi icon={<Target size={18} />} label="On target" value={`${lines.filter(l => { const p = plan(l.userId); return p && n(p.target) > 0 && net(l) >= n(p.target) }).length} of ${c?.plans.length ?? 0}`} sub="collected at least the target" />
        <Kpi icon={<CheckCircle2 size={18} />} label={c?.run ? 'Approved' : 'Not approved yet'} value={c?.run ? c.run.docNo : '—'} sub={c?.run ? `by ${c.run.by ?? ''} on ${fmtDate(c.run.date)}; paid with payroll` : 'approve once the month is collected'} tone={c?.run ? 'green' : 'amber'} testid="com-status" />
      </div>

      <Section title={tf('Commission for {month}', { month: monthInFull(month) })} actions={c?.actions.includes('approve')
        ? <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => approveCommissionsOnServer(month), r => `Commissions ${r.docNo} approved: ${fmtAED(n(r.total))} owed to salespeople, paid with payroll.`).then(r => r && reload())} data-testid="com-approve">Approve {fmtAED(n(c.total))}</Btn>
        : c?.run ? <Badge tone="green">Approved {c.run.docNo}</Badge> : c?.actions.includes('agree') ? <Btn variant="primary" disabled={busy} onClick={() => setAgree('')} data-testid="com-agree">Agree {fmtAED(n(c.total))}</Btn>
        : c?.agreeFirst && n(c.total) > 0 && !c.agreed?.stands ? <Badge tone="amber">Waiting for the sales manager</Badge> : undefined}>
        {c?.agreed && <p className="small" data-testid="com-agreed">{tf('Agreed by {name} on {date}', { name: c.agreed.by, date: fmtDate(c.agreed.at) })}{c.agreed.note ? `: ${c.agreed.note}` : ''}{!c.agreed.stands && <> <Badge tone="amber">The figures changed since, so it has to be agreed again</Badge></>}</p>}
        {agree !== null && c && <Modal title={tf('Agree the commissions of {month}?', { month: monthLabel(month) })} onClose={() => setAgree(null)} actions={<><Btn onClick={() => setAgree(null)}>Cancel</Btn>
          <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => agreeCommissionsOnServer(month, c.total, agree), 'Commissions agreed. Finance can approve them now.').then(r => { setAgree(null); if (r !== undefined) void reload() })} data-testid="com-agree-ok">Agree {fmtAED(n(c.total))}</Btn></>}>
          <p>{t('Finance can approve the month once you agree it. If a figure changes before that, it has to be agreed again.')}</p>
          <Field label="Note"><input value={agree} maxLength={500} onChange={e => setAgree(e.target.value)} data-testid="com-agree-note" /></Field></Modal>}
        <div data-testid="com-table"><DataTable tools cols={[
          { key: 'name', label: 'Salesperson' }, { key: 'plan', label: 'Plan' },
          { key: 'collected', label: other ? 'Earned on (before VAT)' : 'Collected (before VAT)', type: 'aed', total: true }, ...(back ? [{ key: 'back', label: 'Taken back', type: 'aed' as const, total: true }] : []), { key: 'progress', label: 'Of target', type: 'pct' },
          { key: 'n', label: other ? 'Documents' : 'Payments', type: 'num' }, ...(lines.some(l => l.newCustomers > 0) ? [{ key: 'fresh', label: 'New customers', type: 'num' as const }] : []), { key: 'commission', label: 'Commission', type: 'aed', total: true },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => <button className="link small" onClick={() => setOpen(open === r._id ? null : String(r._id))} data-testid={`com-open-${r._id}`}>{open === r._id ? 'Hide' : 'Details'}</button> },
        ]} rows={lines.map(l => { const p = plan(l.userId); return { _id: l.userId, name: l.name, plan: p ? `${q(p.rate)}%${n(p.target) ? `, ${q(p.bonusRate)}% above ${fmtAED(n(p.target))}` : ''}${l.basis !== 'collections' ? ` ${t('on')} ${t(BASIS[l.basis]).toLowerCase()}` : ''}` : 'Plan removed', collected: n(l.collected), back: n(l.returned), progress: p && n(p.target) ? net(l) / n(p.target) : null, n: l.invoices.length, fresh: l.newCustomers, commission: n(l.commission) } })}
          empty={c === undefined ? 'Loading…' : 'No salespeople have a commission plan yet.'} /></div>
        {sel && <div data-testid="com-detail"><h4>{sel.name}: {sel.basis === 'collections' ? 'payments that earned commission' : t('invoices that earned commission')}</h4><DataTable compact cols={[
          ...(sel.basis === 'collections' ? [{ key: 'date', label: 'Paid on', type: 'date' as const }, { key: 'pay', label: 'Receipt' }] : [{ key: 'date', label: 'Date', type: 'date' as const }]), { key: 'inv', label: 'Invoice' }, { key: 'cust', label: 'Customer' }, { key: 'net', label: sel.basis === 'collections' ? 'Collected (before VAT)' : t(BASIS[sel.basis]), type: 'aed', total: true },
        ]} rows={sel.invoices.map((x, i) => ({ _id: String(i), invId: x.invoiceId, date: x.date, pay: x.receiptNo, inv: x.invoiceNo, cust: x.customer, net: n(x.net) }))} onRowClick={r => openDrawer({ kind: 'invoice', id: String(r.invId) })} empty="Nothing collected for this salesperson this month." />{sel.newCustomers > 0 && <p className="small" data-testid="com-incentive">{`${tCount(sel.newCustomers, 'new customer', 'new customers')}: ${tf('{amount} more', { amount: fmtAED(n(sel.incentive)) })}`}</p>}
          {n(sel.returned) !== 0 && <div data-testid="com-returns"><h4>{t('Taken back on returns')}</h4>{n(sel.carriedIn) > 0 && <p className="small">{tf('{amount} left from the month before', { amount: fmtAED(n(sel.carriedIn)) })}</p>}
            {!!sel.returns?.length && <DataTable compact cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'no', label: 'Credit note' }, { key: 'inv', label: 'Invoice' }, { key: 'cust', label: 'Customer' }, { key: 'net', label: 'Taken back', type: 'aed', total: true }]}
              rows={sel.returns.map(x => ({ _id: x.id, invId: x.invoiceId, date: x.date, no: x.no, inv: x.invoiceNo, cust: x.customer, net: n(x.net) }))} onRowClick={r => openDrawer({ kind: 'invoice', id: String(r.invId) })} />}
            {n(sel.carried) > 0 && <p className="small" data-testid="com-carried">{tf('{amount} is more than this month earned, so it comes off the next month', { amount: fmtAED(n(sel.carried)) })}</p>}</div>}</div>}
        <p className="small muted">{tr('Who earns it: the salesperson on the invoice. Till sales, opening balances and group companies earn none. Only money received counts, so an unpaid invoice earns nothing until it is paid.')}</p>
        {other && <p className="small muted">{t('A plan on sales or on profit counts the invoices of the month, paid or not. Profit is on what was delivered, less what it cost.')}</p>}
        {c?.returnsFrom && <p className="small muted" data-testid="com-returns-note">{t('Returns: on sales or profit, a credit note is taken back in its own month. On money collected, it is taken back when the money is refunded to the customer. A month that is approved does not change.')}</p>}
      </Section>

      <Section title="Commission plans" actions={canPlans && !edit && noPlan.length ? <Btn icon={<Plus size={15} />} onClick={() => setEdit({ userId: noPlan[0]!.id, rate: '2', target: '0', bonusRate: '', basis: 'collections', newCustomer: '' })} data-testid="com-plan-new">Add a salesperson</Btn> : undefined}>
        {edit && <div className="inline-form" style={{ flexWrap: 'wrap' }} data-testid="com-plan-edit">
          {c?.plans.some(p => p.userId === edit.userId) ? <b>{plan(edit.userId)?.name}</b>
            : <select value={edit.userId} onChange={e => setEdit({ ...edit, userId: e.target.value })} aria-label={tAttr('Salesperson')} data-testid="com-plan-user">{noPlan.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
          <label className="tf"><span>{tr('Rate %')}</span><input value={edit.rate} onChange={e => setEdit({ ...edit, rate: e.target.value })} inputMode="decimal" data-testid="com-rate" /></label>
          <label className="tf"><span>{tr('Monthly target')}</span><input value={edit.target} onChange={e => setEdit({ ...edit, target: e.target.value })} inputMode="decimal" data-testid="com-target" /></label>
          <label className="tf"><span>{tr('Rate above target %')}</span><input value={edit.bonusRate} onChange={e => setEdit({ ...edit, bonusRate: e.target.value })} inputMode="decimal" placeholder={tAttr('same as rate')} data-testid="com-bonus" /></label>
          <label className="tf"><span>{tr('Paid on')}</span><select value={edit.basis} onChange={e => setEdit({ ...edit, basis: e.target.value as CommissionBasis })} data-testid="com-basis">{(Object.keys(BASIS) as CommissionBasis[]).map(b => <option key={b} value={b}>{t(BASIS[b])}</option>)}</select></label>
          <label className="tf"><span>{tr('For each new customer (AED)')}</span><input value={edit.newCustomer} onChange={e => setEdit({ ...edit, newCustomer: e.target.value })} inputMode="decimal" placeholder="0" data-testid="com-new-customer" /></label>
          <Btn variant="primary" disabled={busy || !(n(edit.rate) >= 0) || !edit.rate} onClick={savePlan} data-testid="com-plan-save">Save plan</Btn>
          <Btn onClick={() => setEdit(null)}>Cancel</Btn>
        </div>}
        <div data-testid="com-plans"><DataTable compact cols={[
          { key: 'name', label: 'Salesperson' }, { key: 'basis', label: 'Paid on', render: r => t(BASIS[r.basis as CommissionBasis]) }, { key: 'rate', label: 'Rate', render: r => `${r.rate}%` }, { key: 'target', label: 'Monthly target', type: 'aed' }, { key: 'bonus', label: 'Rate above target', render: r => `${r.bonus}%` }, { key: 'fresh', label: 'Each new customer', type: 'aed' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => canPlans && !edit ? <button className="link small" onClick={() => setEdit({ userId: String(r._id), rate: String(r.rate), target: String(r.target), bonusRate: String(r.bonus), basis: r.basis as CommissionBasis, newCustomer: Number(r.fresh) ? String(r.fresh) : '' })} data-testid={`com-edit-${r._id}`}>{tr('Change')}</button> : null },
        ]} rows={(c?.plans ?? []).map(p => ({ _id: p.userId, name: p.name, rate: q(p.rate), target: n(p.target), bonus: q(p.bonusRate), basis: p.basis, fresh: n(p.newCustomer) }))} empty={c === undefined ? 'Loading…' : 'No plans yet.'} /></div>
        {canPlans && <label className="check"><input type="checkbox" checked={!!c?.agreeFirst} disabled={busy} onChange={e => void serverAct(() => commissionAgreeFirstOnServer(e.target.checked), 'Saved.').then(r => { if (r !== undefined) void reload() })} data-testid="com-agree-first" /> {t('The sales manager agrees each month before it is approved')}</label>}
        {canPlans && <label className="check"><input type="checkbox" checked={!!c?.returnsFrom} disabled={busy} onChange={e => void serverAct(() => commissionTakeBackOnServer(e.target.checked), 'Saved.').then(r => { if (r !== undefined) void reload() })} data-testid="com-take-back" /> {t('Commission is taken back when a sale is returned')}{c?.returnsFrom && <span className="muted small"> · {tf('from {month}', { month: monthLabel(c.returnsFrom) })}</span>}</label>}
        <p className="small muted">{tr('Example: at 2% up to AED 120,000 and 3% above, collecting AED 150,000 earns 2,400 + 900 = AED 3,300.')}</p>
      </Section>
    </div>
  )
}

/* ---------------- packages and shipments ---------------- */
type PTab = 'queue' | 'Packed' | 'Shipped' | 'Delivered' | 'all'
const stTone = (s: string, late: boolean) => (late ? 'red' : s === 'Delivered' ? 'green' : s === 'Shipped' ? 'blue' : 'amber') as 'red' | 'green' | 'blue' | 'amber'

export function ServerPackagesPage() {
  const { busy, serverAct, openDrawer, idx } = useApp()
  const [data, setData] = useState<{ queue: SPackQueue[]; packages: SPackage[]; carriers: string[]; canPack: boolean } | null>(null)
  useReading(data === null)
  const [tab, setTab] = useState<PTab>('queue')
  const [packFor, setPackFor] = useState<SPackQueue | null>(null)
  const pfBlank = { boxes: '1', weightKg: '', dims: '', notes: '' }
  const [pf, setPf] = useState(pfBlank)
  const [sel, setSel] = useState<string | null>(null)
  const [sf, setSf] = useState({ carrier: 'Own van', tracking: '', charge: '', expected: addDays(today(), 1), driver: '' })
  const [df, setDf] = useState({ receivedBy: '', note: '' })
  const reload = () => packagesOnServer().then(setData, () => setData({ queue: [], packages: [], carriers: [], canPack: false }))
  useEffect(() => { void reload() }, [idx.data])
  const all = data?.packages ?? [], queue = data?.queue ?? []
  const late = all.filter(p => p.late)
  const pk = all.find(p => p.id === sel)
  const T = today()
  const monthCharges = all.filter(p => p.shipDate && p.shipDate.slice(0, 7) === T.slice(0, 7)).reduce((s, p) => s + n(p.charge), 0)
  const shown = tab === 'all' ? all : all.filter(p => p.status === tab)
  const courier = !['Own van', 'Customer collects'].includes(sf.carrier)
  const after = (r: SPackage | undefined) => { if (r) { setSel(r.id); setTab(r.status); void reload() } }

  const pack = () => packFor && void serverAct(() => packOnServer({ deliveryId: packFor.deliveryId, boxes: Number(pf.boxes), weightKg: Number(pf.weightKg), dims: pf.dims, notes: pf.notes }), r => `${r.docNo} packed: ${r.boxes} box${r.boxes > 1 ? 'es' : ''}.`)
    .then(r => { if (r) { setPackFor(null); after(r) } })
  const ship = (k: SPackage) => void serverAct(() => shipOnServer(k.id, { carrier: sf.carrier, tracking: sf.tracking, charge: Number(sf.charge) || 0, expected: sf.expected || undefined, driver: sf.driver }), r => `${r.docNo} shipped by ${r.carrier} (${r.shipNo}).`).then(after)
  const deliver = (k: SPackage) => void serverAct(() => deliverPackageOnServer(k.id, df), r => `${r.docNo} delivered, signed by ${r.receivedBy}.`).then(r => { setDf({ receivedBy: '', note: '' }); after(r) })
  const undo = (k: SPackage) => void serverAct(() => unpackOnServer(k.id), `${k.docNo} unpacked. ${k.deliveryNo} is back in the packing queue.`).then(r => { if (r) { setSel(null); setTab('queue'); void reload() } })

  return (
    <div>
      <PageHeader title="Packages & Shipments" subtitle={<span className="muted">{tr('After a delivery is posted, pack the goods into boxes, hand them to your own van or a courier with the tracking number, and record who signed for them. Stock and accounts are not touched here: the delivery already moved the stock.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Box size={18} />} label="Waiting to be packed" value={String(queue.length)} sub="deliveries posted, not packed yet" tone={queue.length ? 'amber' : 'green'} onClick={() => setTab('queue')} testid="pkg-kpi-queue" />
        <Kpi icon={<PackageCheck size={18} />} label="Packed, not shipped" value={String(all.filter(p => p.status === 'Packed').length)} sub="ready at the dispatch bay" onClick={() => setTab('Packed')} />
        <Kpi icon={<Truck size={18} />} label="On the way" value={String(all.filter(p => p.status === 'Shipped').length)} sub={late.length ? tf('{n} past the expected date', { n: late.length }) : 'all on time'} tone={late.length ? 'red' : 'teal'} onClick={() => setTab('Shipped')} testid="pkg-kpi-transit" />
        <Kpi icon={<CheckCircle2 size={18} />} label="Shipping charges this month" value={fmtAED(monthCharges)} sub={tf('{n} delivered in all', { n: all.filter(p => p.status === 'Delivered').length })} />
      </div>
      {late.length > 0 && <div className="callout warn" data-testid="pkg-late"><AlertTriangle size={16} aria-hidden /> <span><b>{tf(late.length > 1 ? '{n} shipments are late:' : '{n} shipment is late:', { n: late.length })}</b> {late.map(p => tf('{no} to {name} (expected {date})', { no: p.docNo, name: p.customerName, date: fmtDate(p.expected ?? '') })).join(', ')}.</span></div>}

      {packFor && <Section title={tf('Pack {no} for {name}', { no: packFor.deliveryNo, name: packFor.customerName })} actions={<Btn onClick={() => setPackFor(null)}>Cancel</Btn>}>
        <div data-testid="pkg-form">
          <p className="small muted">{packFor.lines.map(l => `${q(l.qty)} × ${l.sku}`).join(', ')} · {tf('from {place}', { place: packFor.whName })}</p>
          <div className="form-grid">
            <Field label="Boxes or pallets" required><input value={pf.boxes} onChange={e => setPf({ ...pf, boxes: e.target.value })} inputMode="numeric" data-testid="pkg-boxes" /></Field>
            <Field label="Total weight (kg)" required><input value={pf.weightKg} onChange={e => setPf({ ...pf, weightKg: e.target.value })} inputMode="decimal" data-testid="pkg-weight" /></Field>
            <Field label="Size"><input value={pf.dims} onChange={e => setPf({ ...pf, dims: e.target.value })} placeholder={tAttr('e.g. 60 × 40 × 30 cm')} data-testid="pkg-dims" /></Field>
            <Field label="Notes" wide><input value={pf.notes} onChange={e => setPf({ ...pf, notes: e.target.value })} placeholder={tAttr('e.g. Fragile, keep upright')} data-testid="pkg-notes" /></Field>
          </div>
          <div className="inline-form"><Btn variant="primary" icon={<Box size={15} />} disabled={busy || !(Number(pf.boxes) >= 1) || !(Number(pf.weightKg) > 0)} onClick={pack} data-testid="pkg-save">Pack</Btn><FormCtl dirty={JSON.stringify(pf) !== JSON.stringify(pfBlank)} onReset={() => setPf(pfBlank)} onCancel={() => setPackFor(null)} /></div>
        </div>
      </Section>}

      {pk && !packFor && <Section title={<>{pk.docNo} <Badge tone={stTone(pk.status, pk.late)}>{tr(pk.late ? 'Late' : pk.status)}</Badge></>} actions={<Btn onClick={() => setSel(null)}>Close</Btn>}>
        <div data-testid="pkg-panel">
          <p className="small">{tr('To')} <b>{pk.customerName}</b> · {tr('delivery')} <button className="link" onClick={() => openDrawer(pk.invoiceId ? { kind: 'invoice', id: pk.invoiceId } : { kind: 'so', id: pk.soId ?? '' })}>{pk.deliveryNo}</button> {pk.invoiceNo ? tf('for invoice {no}', { no: pk.invoiceNo }) : tf(pk.soNo?.includes(',') ? 'for orders {no}' : 'for order {no}', { no: pk.soNo ?? '' })} · {tf('from {place}', { place: pk.whName })}</p>
          <p className="small muted">{pk.lines.map(l => `${q(l.qty)} × ${l.sku}`).join(', ')} · {tf(pk.boxes > 1 ? '{n} boxes' : '{n} box', { n: pk.boxes })}, {tf('{n} kg', { n: q(pk.weightKg) })}{pk.dims ? `, ${pk.dims}` : ''}{pk.notes ? ` · ${pk.notes}` : ''} · {tf('packed {date}', { date: fmtDate(pk.date) })}</p>
          {pk.shipNo && <p className="small" data-testid="pkg-ship-info">{tf('Shipped {date} as {no} by {carrier}', { date: fmtDate(pk.shipDate ?? ''), no: pk.shipNo, carrier: tr(pk.carrier ?? '') })}{pk.tracking ? ` · ${tf('tracking {no}', { no: pk.tracking })}` : ''}{pk.driver ? ` · ${tf('driver {name}', { name: pk.driver })}` : ''}{n(pk.charge) ? ` · ${tf('charge {amount}', { amount: fmtAED(n(pk.charge)) })}` : ''} · {tf('expected {date}', { date: fmtDate(pk.expected ?? '') })}</p>}
          {pk.status === 'Delivered' && <p className="small" data-testid="pkg-delivered-info">{tf('Delivered {date}, signed by {name}', { date: fmtDate(pk.deliveredOn ?? ''), name: pk.receivedBy ?? '' })}{pk.deliveredNote ? ` · ${pk.deliveredNote}` : ''}</p>}
          {pk.actions.includes('ship') && <div className="form-grid">
            <Field label="Carrier"><select value={sf.carrier} onChange={e => setSf({ ...sf, carrier: e.target.value })} data-testid="pkg-carrier">{data?.carriers.map(c => <option key={c} value={c}>{tr(c)}</option>)}</select></Field>
            {courier && <Field label="Tracking (airway bill) number" required><input value={sf.tracking} onChange={e => setSf({ ...sf, tracking: e.target.value })} data-testid="pkg-tracking" /></Field>}
            {sf.carrier === 'Own van' && <Field label="Driver or van" required><input value={sf.driver} onChange={e => setSf({ ...sf, driver: e.target.value })} placeholder={tAttr('e.g. Rafiq / SHJ-3391')} data-testid="pkg-driver" /></Field>}
            <Field label="Shipping charge (AED)"><input value={sf.charge} onChange={e => setSf({ ...sf, charge: e.target.value })} inputMode="decimal" data-testid="pkg-charge" /></Field>
            <Field label="Expected delivery"><input type="date" value={sf.expected} min={T} onChange={e => setSf({ ...sf, expected: e.target.value })} data-testid="pkg-expected" /></Field>
          </div>}
          {pk.actions.includes('deliver') && <div className="form-grid">
            <Field label="Received by" required><input value={df.receivedBy} onChange={e => setDf({ ...df, receivedBy: e.target.value })} placeholder={tAttr('Name as on the signed delivery note')} data-testid="pkg-received-by" /></Field>
            <Field label="Note" wide><input value={df.note} onChange={e => setDf({ ...df, note: e.target.value })} data-testid="pkg-delivered-note" /></Field>
          </div>}
          {pk.actions.length > 0 && <div className="inline-form">
            {pk.actions.includes('ship') && <Btn variant="primary" icon={<Truck size={15} />} disabled={busy || (courier && !sf.tracking.trim()) || (sf.carrier === 'Own van' && !sf.driver.trim())} onClick={() => ship(pk)} data-testid="pkg-ship">Ship</Btn>}
            {pk.actions.includes('unpack') && <Btn variant="ghost" icon={<Undo2 size={15} />} disabled={busy} onClick={() => undo(pk)} data-testid="pkg-unpack">Unpack</Btn>}
            {pk.actions.includes('deliver') && <Btn variant="primary" icon={<CheckCircle2 size={15} />} disabled={busy || df.receivedBy.trim().length < 2} onClick={() => deliver(pk)} data-testid="pkg-deliver">Mark delivered</Btn>}
          </div>}
        </div>
      </Section>}

      <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={tAttr('Show')}>{([['queue', `${tr('To pack')}${inBrackets(queue.length, data !== null)}`], ['Packed', 'Packed'], ['Shipped', 'Shipped'], ['Delivered', 'Delivered'], ['all', 'All packages']] as [PTab, string][]).map(([k, l]) =>
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-testid={`pkg-tab-${k}`}>{tr(l)}</button>)}</div>
      </div>
      {tab === 'queue' ? <Section title="Deliveries waiting to be packed">
        <div data-testid="pkg-queue"><DataTable tools cols={[
          { key: 'del', label: 'Delivery' }, { key: 'date', label: 'Delivered on', type: 'date' }, { key: 'inv', label: 'Invoice' }, { key: 'orders', label: 'Orders' }, { key: 'customer', label: 'Customer' }, { key: 'wh', label: 'From' },
          { key: 'lineCount', label: 'Lines', type: 'num' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => data?.canPack ? <Btn size="sm" variant="primary" icon={<Box size={14} />} onClick={e => { e.stopPropagation(); setPackFor(queue.find(x => x.deliveryId === r._id) ?? null); setPf({ boxes: '1', weightKg: '', dims: '', notes: '' }); setSel(null) }} data-testid={`pkg-pack-${r.del}`}>Pack</Btn> : null },
        ]} rows={queue.map(x => ({ _id: x.deliveryId, del: x.deliveryNo, date: x.date, inv: x.invoiceNo ?? '', orders: x.soNo ?? '', customer: x.customerName, wh: x.whName, items: x.lines.map(l => `${q(l.qty)} × ${l.sku}`).join(', '), lineCount: x.lines.length }))}
          empty="Nothing to pack. Every posted delivery has a package." /></div>
      </Section>
        : <Section title={tab === 'all' ? 'All packages' : tr(`${tab} packages`)}>
          <div data-testid="pkg-list"><DataTable tools cols={[
            { key: 'no', label: 'Package' }, { key: 'date', label: 'Packed', type: 'date' }, { key: 'del', label: 'Delivery' }, { key: 'customer', label: 'Customer' }, { key: 'boxes', label: 'Boxes', type: 'num' },
            { key: 'carrier', label: 'Carrier' }, { key: 'tracking', label: 'Tracking' }, { key: 'expected', label: 'Expected', type: 'date' },
            { key: 'status', label: 'Status', render: r => <Badge tone={stTone(String(r.status), !!r.late)}>{tr(r.late ? 'Late' : String(r.status))}</Badge> },
          ]} rows={shown.map(p => ({ _id: p.id, no: p.docNo, date: p.date, del: p.deliveryNo, customer: p.customerName, boxes: p.boxes, carrier: p.carrier ?? '', tracking: p.tracking ?? p.driver ?? '', expected: p.expected ?? '', status: p.status, late: p.late }))}
            onRowClick={r => { setSel(String(r._id)); setPackFor(null); setSf({ carrier: 'Own van', tracking: '', charge: '', expected: addDays(today(), 1), driver: '' }); setDf({ receivedBy: '', note: '' }) }} empty="No packages here." /></div>
        </Section>}
    </div>
  )
}
