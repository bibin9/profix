import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { itemWords } from '../lib/itemFacts'
import { usePages } from '../components/PagedRows'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Upload, History, Pencil, CalendarX, Trash2, FileSpreadsheet } from 'lucide-react'
import { useApp } from '../lib/store'
import { DataTable } from '../components/DataTable'
import { Btn, Field, Modal } from '../components/ui'
import { CustomerGroupForm } from './CustomerGroups'
import { MasterSelect } from '../components/MasterSelect'
import { ItemOptions } from '../components/LazyOptions'
import { customerPricesOnServer, customerPriceNewOnServer, customerPriceEditOnServer, customerPriceEndOnServer, customerPriceDeleteOnServer, customerPriceHistoryOnServer, customerPriceImportOnServer,
  type SCustomerPrice, type SCustomerPriceEvent, type CustomerPriceSheetRow } from '../lib/server'
import { xlsxRows } from '../lib/bankformats'
import { parseDelimited } from '../lib/dataimport'
import { downloadBytes, writeSheet } from '../lib/xlsx'
import { allowedCurrencies } from '../lib/currency'
import { t, tf } from '../lib/i18n'
import { cx, fmtDate, today, currencyCode } from '../lib/util'
import '../components/CustomerPrices.css'

/*
 * BR-103: fixed customer prices. Kept in one place, shown in two: the Customer prices section of Sales › Price Lists (every
 * customer) and the Prices section on a customer (that customer only). "+ New customer price" and Edit open the full
 * form as a popup, Import reads an Excel sheet; End sets the last day; History shows every change with who and when.
 * 22 Dec: a price may be for a customer group: everyone in it gets it for the dates, unless they have their own.
 * Who sets them: Owner, Finance and sales staff who raise quotations and orders (the server checks it too).
 */
type Row = SCustomerPrice & { status: 'active' | 'upcoming' | 'ended' }
type Show = 'current' | 'ended' | 'all'
const money = (cur: string, v: string | number) => `${cur} ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
const STATUS: Record<Row['status'], string> = { active: 'Active', upcoming: 'Starts later', ended: 'Ended' }

export function CustomerPrices({ customerId }: { customerId?: string }) {
  const { can, idx } = useApp()
  const edit = can('sales', 'create') || can('finance', 'create')
  const [show, setShow] = useState<Show>('current')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [form, setForm] = useState<{ cur?: Row } | null>(null)
  const [hist, setHist] = useState<Row | null>(null)
  const [ending, setEnding] = useState<Row | null>(null)
  const [importing, setImporting] = useState(false)
  const load = useCallback(() => {
    customerPricesOnServer({ customerId, status: show }).then(r => { setRows(r); setErr('') }, (e: Error) => setErr(e.message))
  }, [customerId, show])
  useEffect(() => { load() }, [load])
  useOnRefresh(load)
  const { serverAct } = useApp()
  // on a customer's own record their group's prices are shown only: a change there would change them for the whole group
  const mine = (r: object) => edit && !(customerId && (r as Row).customerGroupId)
  const remove = (r: Row) => void serverAct(() => customerPriceDeleteOnServer(r.id), tf('The price for {sku} is removed. Its history is kept.', { sku: r.sku })).then(x => { if (x) load() })
  return (
    <div data-testid={customerId ? 'cp-customer' : 'cp-all'}>
      <div className="cp-tools">
        <div className="seg" role="group" aria-label={t('Show')}>
          {(['current', 'ended', 'all'] as Show[]).map(s => <button key={s} type="button" className={show === s ? 'on' : ''} aria-pressed={show === s} onClick={() => setShow(s)} data-testid={`cp-show-${s}`}>
            {t(s === 'current' ? 'Active and coming' : s === 'ended' ? 'Ended' : 'All')}</button>)}
        </div>
        {edit && <Btn icon={<Upload size={15} />} onClick={() => setImporting(true)} data-testid="cp-import">{t('Import from Excel')}</Btn>}
        {edit && <Btn variant="primary" icon={<Plus size={15} />} onClick={() => setForm({})} data-testid="cp-new">{t('New customer price')}</Btn>}
      </div>
      {err && <p className="error small">{err}</p>}
      {rows && <DataTable tools caption={t('Customer prices')} rows={rows.map(r => ({ ...r, ...itemWords(idx.items.get(r.sku)), _id: r.id, item: `${r.sku} ${r.itemName}`, priceNum: Number(r.price) }))}
        empty={<span data-testid="cp-empty">{t(show === 'ended' ? 'No ended customer prices.' : 'No customer prices yet. A customer price is used on their sales lines instead of the price list, for the dates you set.')}</span>}
        cols={[
          ...(customerId ? [] : [{ key: 'customerName', label: 'Customer or group', render: (r: Record<string, unknown>) => <>{String(r.customerName)}{r.customerGroupId ? <> <span className="cp-status cp-group" data-testid={`cp-group-${r.sku}`}>{t('Group')}</span></> : null}</> }]),
          { key: 'item', label: 'Item', render: r => <><b>{String(r.sku)}</b> <span className="muted small">{String(r.itemName)}</span>{customerId && r.customerGroupId ? <> <span className="cp-status cp-group" data-testid={`cp-group-${r.sku}`}>{tf('Group: {name}', { name: String(r.customerName) })}</span></> : null}</> },
          { key: 'brand', label: 'Brand' }, { key: 'description', label: 'Description' },
          { key: 'uom', label: 'Unit' },
          { key: 'priceNum', label: 'Price', render: r => <b data-testid={`cp-price-${r.sku}-${r.uom}`}>{money(String(r.currency), String(r.price))}</b> },
          { key: 'validFrom', label: 'Valid from', type: 'date' },
          { key: 'validTo', label: 'Valid to', render: r => r.validTo ? fmtDate(String(r.validTo)) : <span className="muted">{t('No end date')}</span> },
          { key: 'status', label: 'Status', render: r => <span className={cx('cp-status', `cp-${r.status}`)} data-testid={`cp-status-${r.sku}-${r.uom}`}>{t(STATUS[r.status as Row['status']])}</span> },
          { key: 'setByName', label: 'Set by' },
          { key: 'note', label: 'Note' },
        ]}
        rowName={r => `${r.customerName} ${r.sku}`}
        rowActions={[
          { label: t('Edit'), icon: <Pencil size={14} />, show: r => mine(r) && r.status !== 'ended', onClick: r => setForm({ cur: r as unknown as Row }) },
          { label: t('End'), icon: <CalendarX size={14} />, show: r => mine(r) && r.status === 'active', onClick: r => setEnding(r as unknown as Row) },
          { label: t('History'), icon: <History size={14} />, onClick: r => setHist(r as unknown as Row) },
          { label: t('Remove'), icon: <Trash2 size={14} />, show: r => mine(r) && r.status === 'upcoming', onClick: r => remove(r as unknown as Row) },
        ]} />}
      {form && <CustomerPriceForm cur={form.cur} customerId={customerId} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />}
      {ending && <EndPrice row={ending} onClose={() => setEnding(null)} onDone={() => { setEnding(null); load() }} />}
      {hist && <PriceHistory row={hist} onClose={() => setHist(null)} />}
      {importing && <ImportPrices onClose={() => setImporting(false)} onDone={() => { setImporting(false); load() }} />}
    </div>
  )
}

/** The full customer price form, as a popup: new (customer or customer group, item, unit, price, currency, dates, note) or a change to one. */
export function CustomerPriceForm({ cur, customerId, onClose, onSaved }: { cur?: Row; customerId?: string; onClose: () => void; onSaved: (r: SCustomerPrice) => void }) {
  const { idx, serverAct, can } = useApp()
  const [grp, setGrp] = useState(!!cur?.customerGroupId)
  const [newGrp, setNewGrp] = useState<{ typed?: string } | null>(null)
  const grpRef = useRef<HTMLSelectElement>(null)
  const [f, setF] = useState({ customerId: cur?.customerId ?? customerId ?? '', groupId: cur?.customerGroupId ?? '', sku: cur?.sku ?? '', uom: cur?.uom ?? '', price: cur ? String(Number(cur.price)) : '', currency: cur?.currency ?? '',
    validFrom: cur?.validFrom ?? today(), validTo: cur?.validTo ?? '', note: cur?.note ?? '' })
  const [busy, setBusy] = useState(false)
  const it = f.sku ? idx.items.get(f.sku) : undefined
  const units = useMemo(() => it ? [it.uom, ...(it.uoms ?? []).map(u => u.uom)] : [], [it])
  const cust = grp ? undefined : idx.data.customers.find(c => c.id === f.customerId)
  // 26 Dec: a customer is priced only in one of their allowed currencies (a group in the base currency)
  const currencies = [...new Set([...(allowedCurrencies(cust) ?? [currencyCode()]), ...(cur ? [cur.currency] : [])])]
  const curNow = currencies.includes(f.currency) ? f.currency : currencies[0]
  const rateFor = useItemRate('sell', grp ? undefined : f.customerId)
  const ready = !!(grp ? f.groupId : f.customerId) && !!f.sku && Number(f.price) > 0 && !!f.validFrom && (!f.validTo || f.validTo >= f.validFrom)
  const save = async () => {
    setBusy(true)
    const r = await serverAct(() => cur
      ? customerPriceEditOnServer(cur.id, { price: f.price, validFrom: f.validFrom, validTo: f.validTo || null, note: f.note, version: cur.version })
      : customerPriceNewOnServer({ ...(grp ? { customerGroupId: f.groupId } : { customerId: f.customerId }), sku: f.sku, uom: f.uom || undefined, price: f.price, currency: curNow, validFrom: f.validFrom, validTo: f.validTo || null, note: f.note }),
    x => cur ? tf('Customer price for {sku} saved.', { sku: x.sku }) : x.customerGroupId ? tf('Everyone in {group} now buys {sku} at {price}.', { group: x.customerName, sku: x.sku, price: money(x.currency, x.price) }) : tf('{customer} now buys {sku} at {price}.', { customer: x.customerName, sku: x.sku, price: money(x.currency, x.price) }))
    setBusy(false)
    if (r) onSaved(r)
  }
  return (
    <Modal entry title={cur ? `${t('Customer price')}: ${cur.customerName} · ${cur.sku}` : t('New customer price')} onClose={onClose} testid="cp-form"
      actions={<><Btn onClick={onClose}>{t('Cancel')}</Btn><Btn variant="primary" disabled={busy || !ready} onClick={() => void save()} data-testid="cp-save">{t('Save')}</Btn></>}>
      {!cur && !customerId && <div className="seg cp-for" role="group" aria-label={t('Price for')}>
        {[false, true].map(g => <button key={String(g)} type="button" className={grp === g ? 'on' : ''} aria-pressed={grp === g} onClick={() => setGrp(g)} data-testid={g ? 'cp-for-group' : 'cp-for-customer'}>{t(g ? 'A customer group' : 'One customer')}</button>)}
      </div>}
      {grp ? <Field label="Customer group" required helpId="price-for-group"><span className="ms-pick"><select ref={grpRef} value={f.groupId} disabled={!!cur} onChange={e => {
        if (e.target.value === '__new__') { setNewGrp({ typed: e.target.dataset.typed?.trim() }); return }
        setF({ ...f, groupId: e.target.value })
      }} data-testid="cp-group"><option value="">{t('Choose…')}</option>{can('sales', 'create') && <option value="__new__">{t('+ New customer group…')}</option>}{(idx.data.customerGroups ?? []).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></span>
        {newGrp && <CustomerGroupForm typed={newGrp.typed} onClose={() => { setNewGrp(null); setTimeout(() => grpRef.current?.focus(), 0) }} onSaved={id => { setNewGrp(null); setF(x => ({ ...x, groupId: id })) }} />}</Field>
      : <Field label="Customer" required>
        <MasterSelect kind="customer" newOnServer value={f.customerId} onChange={v => setF({ ...f, customerId: v })} disabled={!!cur || !!customerId} testid="cp-customer">
          <option value="">{t('Choose…')}</option>{idx.data.customers.filter(c => !c.inactive || c.id === f.customerId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>}
      <Field label="Item" required>
        <MasterSelect kind="item" newOnServer value={f.sku} onChange={v => setF({ ...f, sku: v, uom: '' })} disabled={!!cur} testid="cp-item">
          <option value="">{t('Choose…')}</option><ItemOptions items={idx.data.items.filter(i => !i.inactive || i.sku === f.sku)} value={f.sku} /></MasterSelect></Field>
      <div className="cp-grid">
      <Field label="Unit" hint={it && units.length > 1 ? t('A price for a pack unit is used when the line is in that unit.') : undefined}>
          <select value={f.uom || it?.uom || ''} onChange={e => setF({ ...f, uom: e.target.value })} disabled={!!cur || !it} data-testid="cp-uom">
            {units.length ? units.map(u => <option key={u} value={u}>{u}</option>) : <option value="">—</option>}</select></Field>
        <Field label="Currency">
          <select value={curNow} onChange={e => setF({ ...f, currency: e.target.value })} disabled={!!cur || currencies.length < 2} data-testid="cp-currency">
            {currencies.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
        <Field label="Price" required><input type="number" min={0} step={0.01} inputMode="decimal" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} data-testid="cp-price" autoFocus={!!cur} /><WithTax sku={f.sku} excl={f.price === '' ? undefined : Number(f.price)} rate={rateFor(f.sku)} onExcl={v => setF({ ...f, price: String(v) })} testid="cp-price-tax" /></Field>
        <Field label="Valid from" required><input type="date" value={f.validFrom} onChange={e => setF({ ...f, validFrom: e.target.value })} data-testid="cp-from" /></Field>
        <Field label="Valid to" hint={t('Leave empty for no end date. After the last day, sales lines start from the price list again.')}>
          <input type="date" value={f.validTo} min={f.validFrom} onChange={e => setF({ ...f, validTo: e.target.value })} data-testid="cp-to" /></Field>
      </div>
      {f.validTo && f.validTo < f.validFrom && <p className="error small" data-testid="cp-dates-wrong">{t('Valid to must be on or after valid from.')}</p>}
      <Field label="Note"><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={t('e.g. Contract 2027, agreed by email')} data-testid="cp-note" /></Field>
      <p className="small muted">{grp ? t('Whoever sells to a customer in this group gets this price on their quotations, orders, deliveries and invoices for these dates, and may still change it on the line; discount limits and approvals then apply. A customer\'s own fixed price or price list comes first.') : t('Whoever sells to this customer gets this price on their quotations, orders, deliveries and invoices for these dates, and may still change it on the line; discount limits and approvals then apply.')}</p>
    </Modal>
  )
}

function EndPrice({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const { serverAct, busy } = useApp()
  const [last, setLast] = useState(today() < row.validFrom ? row.validFrom : today())
  const end = () => void serverAct(() => customerPriceEndOnServer(row.id, row.version, last), tf('The price for {sku} ends on {date}.', { sku: row.sku, date: fmtDate(last) })).then(r => { if (r) onDone() })
  return (
    <Modal title={`${t('End customer price')}: ${row.customerName} · ${row.sku}`} onClose={onClose} testid="cp-end-form"
      actions={<><Btn onClick={onClose}>{t('Cancel')}</Btn><Btn variant="primary" disabled={busy || !last} onClick={end} data-testid="cp-end-save">{t('End price')}</Btn></>}>
      <Field label="Last day"><input type="date" value={last} min={row.validFrom} max={row.validTo ?? undefined} onChange={e => setLast(e.target.value)} data-testid="cp-end-date" /></Field>
      <p className="small muted">{t('The price applies up to and including this day. From the next day, sales lines start from the price list again.')}</p>
    </Modal>
  )
}

const ACTION: Record<SCustomerPriceEvent['action'], string> = { set: 'Set', changed: 'Changed', ended: 'Ended', removed: 'Removed', imported: 'Imported' }
function PriceHistory({ row, onClose }: { row: Row; onClose: () => void }) {
  const [ev, setEv] = useState<SCustomerPriceEvent[] | null>(null)
  useEffect(() => { customerPriceHistoryOnServer(row.id).then(setEv, () => setEv([])) }, [row.id])
  useOnRefresh(() => void customerPriceHistoryOnServer(row.id).then(setEv, () => undefined))
  const said = (e: SCustomerPriceEvent) => {
    const b = e.before ?? {}, a = e.after ?? {}
    const bits: string[] = []
    if (e.oldPrice && e.newPrice && Number(e.oldPrice) !== Number(e.newPrice)) bits.push(tf('price {from} to {to}', { from: money(row.currency, e.oldPrice), to: money(row.currency, e.newPrice) }))
    else if (!e.oldPrice && e.newPrice) bits.push(money(row.currency, e.newPrice))
    if ('validFrom' in a && b.validFrom !== a.validFrom && e.action === 'changed') bits.push(tf('from {d}', { d: fmtDate(String(a.validFrom)) }))
    if ('validTo' in a && b.validTo !== a.validTo) bits.push(a.validTo ? tf('until {d}', { d: fmtDate(String(a.validTo)) }) : t('no end date'))
    if ('note' in a && b.note !== a.note && e.action === 'changed') bits.push(tf('note "{n}"', { n: String(a.note) }))
    return bits.join(', ')
  }
  return (
    <Modal title={`${t('Price history')}: ${row.customerName} · ${row.sku} (${row.uom})`} onClose={onClose} testid="cp-history" actions={<Btn onClick={onClose}>{t('Close')}</Btn>}>
      {!ev ? <p className="muted small" role="status">{t('Loading…')}</p>
        : <ul className="cp-hist">{ev.map((e, i) => <li key={i} data-testid="cp-history-row"><b>{t(ACTION[e.action])}</b> {said(e)} <span className="muted">· {e.userName ?? t('Someone')}, {new Date(e.at).toLocaleString()}</span></li>)}</ul>}
    </Modal>
  )
}

const HEAD = ['Customer', 'Customer group', 'Item', 'Unit', 'Price', 'Currency', 'Valid from', 'Valid to', 'Note']
const KEYS: (keyof CustomerPriceSheetRow)[] = ['customer', 'customerGroup', 'sku', 'uom', 'price', 'currency', 'validFrom', 'validTo', 'note']
/** The sheet's rows under its heading row (the first row that says Customer), as the server takes them. */
function sheetToRows(cells: string[][]): CustomerPriceSheetRow[] {
  const h = cells.findIndex(r => r.some(c => /^customer\b/i.test(String(c).trim())))
  if (h < 0) return []
  const head = cells[h]!.map(c => String(c).trim().toLowerCase().replace(/\s*\*$/, ''))
  const col = (name: string) => head.findIndex(c => c === name.toLowerCase() || (name === 'Item' && /^(item|sku|item code)$/.test(c)))
  return cells.slice(h + 1).filter(r => r.some(c => String(c ?? '').trim())).map(r => Object.fromEntries(KEYS.map((k, i) => {
    const at = col(HEAD[i]!)
    return [k, at < 0 ? '' : String(r[at] ?? '').trim()]
  }).filter(([, v]) => v !== '')) as CustomerPriceSheetRow)
}

function ImportPrices({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { serverAct } = useApp()
  const [rows, setRows] = useState<CustomerPriceSheetRow[] | null>(null)
  const preview = usePages(rows ?? [], 'Import customer prices from Excel')
  const [name, setName] = useState('')
  const [res, setRes] = useState<{ ok: boolean; errors: { row: number; message: string }[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const read = async (file?: File) => {
    if (!file) return
    setErr(''); setRes(null)
    try {
      if (/\.xls$/i.test(file.name)) throw new Error(t('Old .xls files cannot be read. In Excel use Save As › Excel Workbook (.xlsx) or CSV.'))
      const bytes = new Uint8Array(await file.arrayBuffer())
      const r = sheetToRows(bytes[0] === 0x50 && bytes[1] === 0x4b ? xlsxRows(bytes) : parseDelimited(new TextDecoder().decode(bytes)))
      if (!r.length) throw new Error(t('No rows found under a heading row that starts with Customer.'))
      setRows(r); setName(file.name)
      // checked straight away: nothing is saved until Import
      setBusy(true)
      setRes(await customerPriceImportOnServer(r, true))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const go = async () => {
    if (!rows) return
    setBusy(true)
    const r = await serverAct(() => customerPriceImportOnServer(rows), x => x.ok ? tf('{n} customer prices imported.', { n: x.saved }) : t('Nothing was imported.'))
    setBusy(false)
    if (r?.ok) onDone(); else if (r) setRes(r)
  }
  return (
    <Modal wide title={t('Import customer prices from Excel')} onClose={onClose} testid="cp-import-form"
      actions={<><Btn onClick={onClose}>{t('Cancel')}</Btn><Btn variant="primary" disabled={busy || !rows || !res?.ok} onClick={() => void go()} data-testid="cp-import-save">{rows && res?.ok ? tf('Import {n} prices', { n: rows.length }) : t('Import')}</Btn></>}>
      <p className="small">{t('One row per price: Customer (code or name) or Customer group (name), Item (SKU), Unit, Price, Currency, Valid from, Valid to, Note. Unit and Currency may be left empty for the item\'s own unit and the base currency; Valid to for no end date. All rows are checked first; nothing is saved while any row is wrong.')}</p>
      <div className="cp-tools">
        <Btn icon={<FileSpreadsheet size={15} />} onClick={() => downloadBytes('profixs-customer-prices.xlsx', writeSheet('Customer prices', [], HEAD, [{ cells: ['C-001', '', 'SKU-001', '', '4.50', '', today(), '', ''] }, { cells: ['', 'Schools', 'SKU-001', '', '4.75', '', today(), '', ''] }]))} data-testid="cp-template">{t('Download template (.xlsx)')}</Btn>
        <label className="btn btn-primary"><Upload size={15} aria-hidden /> {t('Choose Excel or CSV file')}<input type="file" accept=".xlsx,.csv,.txt,.tsv,.xls" hidden onChange={e => { void read(e.target.files?.[0]); e.target.value = '' }} data-testid="cp-file" /></label>
      </div>
      {err && <p className="error small" data-testid="cp-import-error">{err}</p>}
      {busy && <p className="muted small" role="status">{t('Checking…')}</p>}
      {rows && res && <div data-testid="cp-import-result">
        {res.ok ? <p className="small"><b>{tf('{n} rows from {file} are ready to import.', { n: rows.length, file: name })}</b></p>
          : <><p className="small error"><b>{tf('{n} of {total} rows need a fix. Nothing has been saved.', { n: res.errors.length, total: rows.length })}</b></p>
            <ul className="cp-import-errors">{res.errors.map(e => <li key={e.row} data-testid={`cp-import-err-${e.row}`}>{tf('Row {n}', { n: e.row })}: {e.message}</li>)}</ul></>}
        <div className="cp-preview pa-stack"><table className="dt dt-stack"><thead><tr>{HEAD.map(h => <th key={h}>{t(h)}</th>)}</tr></thead>
          <tbody>{preview.rows.map((r, i) => <tr key={i}>{KEYS.map((k, n) => <td key={k} data-stack-label={t(HEAD[n]!)}>{r[k] ?? ''}</td>)}</tr>)}</tbody></table></div>
        {preview.pager}
      </div>}
    </Modal>
  )
}
