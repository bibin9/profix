import { docPictures } from '../components/ItemPicture'
import { DocNotes } from '../components/DocNotes'
import { lotGap } from '../lib/lots'
import { BatchesShown } from '../components/BatchPanel'
import { qtyInPacks } from '../lib/units'
import { Eye } from 'lucide-react'
import { printView } from '../lib/printDoc'
import { stockEntryView } from '../lib/officePaper'
import { firstStore } from '../components/CrmFields'
import { RelatedDocs } from './Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { draftTitle } from '../lib/draftTitle'
import { useEffect, useMemo, useState } from 'react'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { NameInput } from '../components/NameInput'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { useApp } from '../lib/store'
import { openProjectsOnServer, stockEntryOnServer, landedCostOnServer, asDraft, type DraftEdit } from '../lib/server'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow, DocFacts } from '../components/ui'
import { Btn, LineEditor, Postings, Actions, type EditLine, lineDesc } from './common'
import { History } from '../components/Approvals'
import { createStockEntry, createLandedCost, landedAmounts, landedReceipts, tracking, STOCK_ACC } from '../lib/stock'
import { balance, notBelowZero, reservedQty } from '../lib/engine'
import { DAMAGE_TYPES, controlsOf } from '../lib/trade'
import { fmtAED, fmtDate, fmtQty, fmtRate, round2, today } from '../lib/util'
import { RecordDetails } from '../components/RecordDetails'
import { ServerPostings, landedSaid } from './AnyStage'
import { useLandedCharges, type ReviewCharge } from './LandedCharges'

export function STEView({ id }: { id: string }) {
  const { idx, can } = useApp()
  const e = (idx.data.stockEntries ?? []).find(x => x.id === id)
  const tr = useMemo(() => tracking(idx), [idx])
  if (!e) return <Drawer title="Stock entry not found"><p>This stock entry no longer exists.</p></Drawer>
  const mv = idx.sorted.filter(m => m.docId === e.id)
  const value = round2(mv.reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
  const count = e.purpose === 'Stock Count'
  const acc = idx.data.accounts.find(a => a.code === e.account)
  return (
    <Drawer wide linesWide aside={docPictures(idx, e.lines)} top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, stockEntryView(e))} data-testid="ste-print">{tx('Preview / PDF')}</Btn>} del={{ type: 'stock_adjustment', id: e.id }} title={<>{e.no} <StatusBadge status={e.purpose} /></>} subtitle={<>{e.damageType ? `${e.damageType} · ` : ''}{e.reason}</>}
      head={<DocFacts items={[['Date', fmtDate(e.date)], ['Warehouse', idx.whs.get(e.wh)?.name], [count ? 'Net difference' : 'Stock value', fmtAED(value)], ['Posted to', acc ? `${acc.code} ${acc.name}` : e.account], !!e.projectId && ['Project', <span key="p" data-testid="ste-project-of">{e.projectName ?? (idx.data.projects ?? []).find(p => p.id === e.projectId)?.name ?? ''}</span>], ['By', idx.data.users.find(u => u.id === e.by)?.name ?? '']]} />}>
      <table data-qcols={count ? '4 5 6' : '4'} className="dt dt-stack lines-lead"><thead><tr><th>{tx('Item')}</th><ItemHeads />{count && <th className="num">{tx('System')}</th>}{count && <th className="num">{tx('Counted')}</th>}<th className="num">{tx(count ? 'Difference' : 'Quantity')}</th><th className="num">{tx('Unit cost')}</th><th className="num">{tx('Value')}</th><th>{tx('Lots / serials')}</th></tr></thead>
        <tbody>{e.lines.map(l => { const ms = mv.filter(x => x.sku === l.sku), m = ms[0] // goods that came in as several batches moved once for each
          const worth = round2(ms.reduce((s, x) => s + Math.abs(x.qty) * (idx.movCost.get(x.id) ?? 0), 0)), c = ms.length > 1 ? worth / ms.reduce((s, x) => s + Math.abs(x.qty), 0) : m ? idx.movCost.get(m.id) ?? 0 : 0
          const lots = ms.flatMap(x => tr.lotsByMovement.get(x.id) ?? []).map(x => ({ batchNo: x.batch, qty: x.qty, expiryDate: x.expiry })), units = ms.flatMap(x => tr.unitsByMovement.get(x.id) ?? [])
          return <tr key={l.sku} className={count && l.qty ? 'row-warn' : undefined}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} />
            {count && <td data-stack-label={tx('System')} className="num">{fmtQty(l.book ?? 0)}</td>}{count && <td data-stack-label={tx('Counted')} className="num">{fmtQty(l.counted ?? 0)}</td>}
            <td data-stack-label={tx(count ? 'Difference' : 'Quantity')} className="num">{count ? (l.qty > 0 ? '+' : '') + fmtQty(l.qty) : fmtQty(l.qty)}</td><td data-stack-label={tx('Unit cost')} className="num">{m ? fmtAED(c) : ''}</td><td data-stack-label={tx('Value')} className="num">{m ? fmtAED(worth) : ''}</td>
            <td data-stack-label={tx('Lots / serials')} className="small">{lots.length > 1 ? <BatchesShown sku={l.sku} batches={lots} testid={`ste-lot-${l.sku}`} /> : lots[0] ? `${lots[0].batchNo} × ${qtyInPacks(idx.items.get(l.sku), lots[0].qty)}` : (units.length ? units.slice(0, 3).join(', ') + (units.length > 3 ? ` +${units.length - 3}` : '') : '')}</td></tr> })}</tbody></table>
      <Attachments docType="adjustment" docId={e.id} canAdd={can('inventory', 'create')} />
      <DocNotes kind="adjustment" id={e.id} />
      <RecordDetails><Section title="Finance posting"><Postings sourceId={e.id} /></Section>
      <History docId={e.id} kind="adjustment" /></RecordDetails>
    </Drawer>
  )
}

export function STENew({ purpose, draft, projectId, branchId, start }: { purpose: 'Material Issue' | 'Material Receipt' | 'Damage'; draft?: DraftEdit; projectId?: string; branchId?: string; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const { idx, act, user, openDrawer, busy, server, serverAct } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ wh: string; lines: EditLine[]; reason: string; type: string; account: string; project: string }>
  const damage = purpose === 'Damage'
  const issue = purpose === 'Material Issue' || damage
  const [wh, setWh] = useState(df.wh ?? ((branchId && firstStore(idx.data.warehouses.filter(w => w.branchId === branchId), 'all')) || (idx.data.warehouses[0]?.id ?? '')))
  const [lines, setLines] = useState<EditLine[]>(df.lines ?? [])
  const [reason, setReason] = useState(df.reason ?? '')
  const [type, setType] = useState(df.type ?? '')
  // goods issued for a job, or brought back from it, go on the cost of the project
  const [project, setProject] = useState(df.project ?? projectId ?? '')
  const [projects, setProjects] = useState<{ id: string; no: string; name: string; branchId: string }[]>(() => server ? [] : (idx.data.projects ?? []).filter(p => p.status === 'Open'))
  useEffect(() => { if (server && !damage) openProjectsOnServer().then(setProjects, () => {}) }, [server, damage])
  const pr = damage ? undefined : projects.find(p => p.id === project)
  // BRD v1.3, BR-79: photos of the damage or a signed issue note, attached while the entry is made
  const att = usePendingFiles('stock')
  const accounts = idx.data.accounts.filter(a => issue ? a.type === 'Expense' && !['5000', ...(server ? [] : [STOCK_ACC.adjust]), '6900'].includes(a.code) : (a.type === 'Income' || a.type === 'Equity') && a.code !== '4000')
  // server mode: the server's chart has Stock Adjustments (5100) and Other Income (4100) as the usual accounts
  const usual = issue ? '5100' : '4100'
  const [account, setAccount] = useState<string>(df.account ?? (server ? usual : damage ? STOCK_ACC.damage : issue ? STOCK_ACC.consumed : STOCK_ACC.received))
  const neg = controlsOf(idx.data).negativeStock === 'allow'
  const value = round2(lines.reduce((s, l) => s + l.qty * (idx.avgTimeline.get(l.sku)?.at(-1)?.avg ?? idx.items.get(l.sku)?.cost ?? 0), 0))
  const gap = server && !issue ? lotGap(idx.data, idx.items, lines) : ''
  const save = () => {
    if (server) {
      // PROfix save concept (BR-104 stage 3): Save keeps a draft; Submit moves the stock
      void serverAct(() => asDraft({ docType: 'stock_entry', form: { purpose, wh, lines, reason, type, account, project }, summary: { party: idx.whs.get(wh)?.name ?? '', amount: value || null, date: today(), text: [purpose, pr?.no, reason.trim(), lines.map(l => `${l.qty} × ${l.sku}`).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
        () => stockEntryOnServer({ purpose, wh, account, ...(account === usual ? { accountDefault: true } : {}), reason, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.amount, lot: l.lot, ...lineDesc(l) })), ...(damage ? { damageType: type } : {}), ...(pr ? { projectId: pr.id } : {}) })),
        r => damage ? `Damage ${r.docNo} written off. Stock is down and the cost is charged to the P&L.` : issue ? `Goods issued on ${r.docNo}. Stock is down and the cost is booked to the account you chose.` : `Goods received into stock on ${r.docNo}.`)
        .then(async r => { if (r) { await att.uploadTo('adjustment', r.id); openDrawer({ kind: 'ste', id: r.id }, true) } })
      return
    }
    let id = ''
    if (act(d => { id = createStockEntry(d, { purpose, wh, account, reason, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.amount, ...lineDesc(l) })), ...(damage ? { damageType: type } : {}), ...(pr ? { projectId: pr.id } : {}) }, user.id).id }, damage ? 'Damage written off. Stock is down and the cost is charged to the P&L.' : issue ? 'Goods issued. Stock is down and the cost is booked to the account you chose.' : 'Goods received into stock.')) openDrawer({ kind: 'ste', id }, true)
  }
  return (
    <Drawer wide title={draftTitle(draft, damage ? 'damage entry' : issue ? 'material issue' : 'material receipt', damage ? 'Damage entry' : issue ? 'Material issue' : 'Material receipt')} subtitle={damage ? 'Write off goods that are broken, expired, water-damaged or missing. The cost comes off stock and is charged to the profit and loss.' : issue ? 'Take goods out of stock for use: a site job, showroom display, repairs or samples given away' : 'Bring goods into stock without a purchase order: free samples, goods found, returns from a site'}
      footer={<Actions><Btn perm={['inventory', 'post']} variant="primary" title={gap || undefined} disabled={busy || !!gap} onClick={save} data-testid="ste-save">{server ? 'Save' : damage ? `Write off${value ? ' ' + fmtAED(value) : ''}` : issue ? 'Issue goods' : 'Receive goods'}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Warehouse"><MasterSelect kind="warehouse" value={wh} onChange={v => setWh(v)} testid="ste-wh">{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        {damage && <Field label="What happened"><select value={type} onChange={e => setType(e.target.value)} data-testid="ste-damage-type"><option value="">{tx('Choose…')}</option>{DAMAGE_TYPES.map(t => <option key={t}>{t}</option>)}</select></Field>}
        <Field label={damage ? 'P&L account charged' : issue ? 'Cost goes to' : 'Value comes from'}><MasterSelect kind="account" value={account} onChange={v => setAccount(v)} testid="ste-account">{accounts.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</MasterSelect></Field>
        {!damage && projects.length > 0 && <Field label={issue ? 'For project' : 'Back from project'} hint={pr && (issue ? 'The cost of the goods is added to this project.' : 'The value of the goods comes off the cost of this project.')}><WrapSelect value={pr?.id ?? ''} onChange={e => setProject(e.target.value)} data-testid="ste-project"><option value="">{tx('No project')}</option>{projects.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>)}</WrapSelect></Field>}
        <Field label={damage ? 'Details' : issue ? 'Used for' : 'Where from'} wide><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr(damage ? 'Carton dropped from rack B-03, found in count, rain leak in bay 4…' : issue ? 'Site job at Al Barsha villa, showroom display…' : 'Free samples from supplier, found in count…')} data-testid="ste-reason" /></Field>
      </div>
      {damage && <p className="small muted">Posting: debit {account} {idx.data.accounts.find(a => a.code === account)?.name}, credit 1300 Inventory, at average cost. If an insurer or supplier will pay for it, book their claim later with a journal.</p>}
      {server && account === usual && lines.some(l => idx.items.get(l.sku)?.ledgers?.stock_adjust) && <p className="small muted" data-testid="ste-own-ledger">{tf('{skus}: posts to the stock adjustment account chosen on the item.', { skus: [...new Set(lines.filter(l => idx.items.get(l.sku)?.ledgers?.stock_adjust).map(l => l.sku))].join(', ') })}</p>}
      <LineEditor lots={!issue} wh={wh} lines={lines} onChange={setLines} amountLabel={issue ? undefined : 'Unit cost'} defaultAmount={it => it.cost}
        info={(sku, qty) => { const onHand = notBelowZero(balance(idx.data, sku, wh)); const free = damage ? onHand : notBelowZero(balance(idx.data, sku, wh) - reservedQty(idx.data, sku, wh)); return issue ? <span className={qty > free ? 'bad-text' : 'muted'}>{free} {damage ? 'on hand' : 'free here'}{qty > free && neg ? ' · stock will go negative' : ''}</span> : <span className="muted">{onHand} on hand</span> }} />
      {att.picker}
    </Drawer>
  )
}

export function LCVView({ id }: { id: string }) {
  const { idx, openDrawer, server, can } = useApp()
  const l = (idx.data.landedCosts ?? []).find(x => x.id === id)
  if (!l) return <Drawer title="Landed cost not found"><p>This landed cost no longer exists.</p></Drawer>
  const po = idx.data.pos.find(p => p.id === l.poId)
  // 26 Dec: a receipt of several orders, or without one, takes landed costs too: the goods supplier is the receipt's own
  const orders = l.poNo || po?.no || '', goods = l.goodsSupplierId || (po?.supplierId ?? '')
  const total = round2(l.charges.reduce((s, c) => s + c.amount, 0))
  // 22 Dec: who the goods came from and who billed the charges are often two suppliers; each is named for what it is, and the
  // charges bill is shown with what is owed on it, as Payables has it
  const bill = idx.data.bills.find(b => b.id === l.billId), added = landedAmounts(l)
  // 27 Dec: a voucher for each supplier invoice; the others on the same receipt are named, and the new unit cost counts them all
  const others = (idx.data.landedCosts ?? []).filter(x => x.id !== l.id && (l.receiptId ? x.receiptId === l.receiptId : x.receiptNo === l.receiptNo))
  const lineKey = (v: typeof l, a: typeof l.alloc[number]) => v.receiptId ? `${a.poId ?? ''}|${a.poLineNo ?? ''}|${a.lineNo ?? ''}|${a.sku}` : a.movementId
  const alsoOn = (a: typeof l.alloc[number]) => others.reduce((s, v) => s + (v.alloc.find(b => lineKey(v, b) === lineKey(l, a))?.perUnit ?? 0), 0)
  const owedOn = l.payableAccount ? `${l.payableAccount} · ${idx.data.accounts.find(a => a.code === l.payableAccount)?.name ?? ''}` : ''
  return (
    <Drawer wide del={{ type: 'landed_cost', id: l.id }} title={<>{l.no} · Landed cost <StatusBadge status="Posted" /></>} subtitle={<>{l.receiptNo}{orders ? <> on {orders}</> : <> · {tx('Without an order')}</>} · {tx('Goods supplier')}: <ProfileLink type="suppliers" id={goods} /></>}
      head={<DocFacts items={[['Date', fmtDate(l.date)], ['Goods receipt', l.receiptNo], ['Purchase orders', orders || tx('None: received without an order')], ['Goods supplier', idx.suppliers.get(goods)?.name ?? '—'], l.payableAccount ? ['Charges owed on', owedOn] : ['Charges billed by', idx.suppliers.get(l.supplierId)?.name ?? '—'], [l.payableAccount ? 'Reference' : 'Charges invoice number', l.supplierRef || '—']]} />}
      aside={<AsideBlock title="Charges"><AsideRow label="Total">{fmtAED(total)}</AsideRow><AsideRow label="Spread by">{l.method === 'qty' ? 'Quantity' : 'Value'}</AsideRow>{l.payableAccount
        ? <AsideRow label="Owed on"><span data-testid="lcv-owed-on">{owedOn}</span></AsideRow>
        : <AsideRow label="Charges billed by"><span data-testid="lcv-billed-by">{idx.suppliers.get(l.supplierId)?.name ?? ''}</span></AsideRow>}</AsideBlock>}>
      {bill && <p className="muted small" data-testid="lcv-bill-line">{tf('The charges are bill {no}: {total} incl. VAT, owed to {supplier} and due {due}. The goods are billed separately by {goods}.', { no: bill.no, total: fmtAED(bill.total), supplier: idx.suppliers.get(bill.supplierId)?.name ?? '', due: fmtDate(bill.dueDate), goods: idx.suppliers.get(goods)?.name ?? '' })}</p>}
      <p>{po ? <button className="link" onClick={() => openDrawer({ kind: 'po', id: po.id })}>{tf('Open {no}', { no: po.no })}</button> : l.receiptId && <button className="link" onClick={() => openDrawer({ kind: 'grn', id: l.receiptId! })}>{tf('Open {no}', { no: l.receiptNo ?? '' })}</button>}{bill && <> · <button className="link" onClick={() => openDrawer({ kind: 'bill', id: l.billId })} data-testid="lcv-open-bill">{tx('Open the charges bill')}</button></>}</p>
      {others.length > 0 && <p className="small" data-testid="lcv-others">{tx('Other landed costs on this receipt, counted in the new unit cost:')} {others.map((v, i) => <span key={v.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'lcv', id: v.id })}>{v.no}</button> ({v.payableAccount ? tf('owed on {account}', { account: v.payableAccount }) : idx.suppliers.get(v.supplierId)?.name ?? ''})</span>)}</p>}
      <Section title="Charges"><table className="dt dt-stack"><thead><tr><th>{tx('Charge')}</th><th>{tx('VAT')}</th><th className="num">{tx('Amount')}</th></tr></thead><tbody>{l.charges.map((c, i) => <tr key={i}><td>{c.label}</td><td data-stack-label={tx('VAT')}>{c.vat ? '5%' : 'None'}</td><td data-stack-label={tx('Amount')} className="num">{fmtAED(c.amount)}</td></tr>)}</tbody></table></Section>
      <Section title="Added to the cost of each item" className="lines-lead"><table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty received')}</th><th className="num">{tx('Purchase cost')}</th><th className="num">{tx('Charges added')}</th><th className="num">{tx('Landed cost per unit')}</th><th className="num">{tx('New unit cost')}</th></tr></thead>
        <tbody>{l.alloc.map((a, i) => { const m = idx.data.movements.find(x => x.id === a.movementId), was = a.unitCost ?? m?.unitCost ?? 0; return <tr key={a.movementId}><td className="nm-cell">{a.sku} <span className="muted">{idx.items.get(a.sku)?.name}</span></td><ItemCols sku={a.sku} /><td data-stack-label={tx('Qty received')} className="num">{fmtQty(a.qty)}</td><td data-stack-label={tx('Purchase cost')} className="num">{fmtRate(was)}</td><td data-stack-label={tx('Charges added')} className="num" data-testid={`lcv-added-${a.sku}`}>{fmtAED(added[i]!)}</td><td data-stack-label={tx('Landed cost per unit')} className="num">+{fmtRate(a.perUnit)}</td><td data-stack-label={tx('New unit cost')} className="num"><b data-testid={`lcv-new-cost-${a.sku}`}>{fmtRate(was + a.perUnit + alsoOn(a))}</b></td></tr> })}</tbody>
        <tfoot><tr><td><b>{tx('Total')}</b></td><td /><td /><td /><td /><td className="num" data-stack-label={tx('Charges added')}><b data-testid="lcv-added-total">{fmtAED(round2(added.reduce((s, x) => s + x, 0)))}</b></td><td /><td /></tr></tfoot></table></Section>
      {/* 17 Dec: a landed cost posts (the charges onto stock), so it shows its ledger entries like every posted document */}
      <RelatedDocs type="landed" id={l.id} />
      <DocNotes kind="landed_cost" id={l.id} />
      <RecordDetails ledger={!server || can('finance', 'view')}>{(!server || can('finance', 'view')) && <Section title="Finance posting">{server ? <ServerPostings sourceId={l.id} /> : <Postings sourceId={l.id} />}</Section>}
        <History docId={l.id} /></RecordDetails>
    </Drawer>
  )
}

/** The charges a new landed cost starts with. */
const FIRST_CHARGES: ReviewCharge[] = [['Freight', true], ['Customs duty', false], ['Clearing and handling', true]].map(([label, vat]) => ({ label: label as string, vat: vat as boolean, supplierId: '', supplierInvoiceNo: '', amount: '' }))

export function LCVNew({ receiptNo, draft, start }: { receiptNo?: string; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const { idx, act, user, openDrawer, busy, server, serverAct } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved. A draft kept before 27 Dec has one
  // supplier and invoice for all its charges, and its amounts as numbers.
  const df = (draft?.form ?? start ?? {}) as Partial<{ rno: string; sup: string; ref: string; method: 'value' | 'qty'; charges: (Partial<ReviewCharge> & { label: string; amount: number | string; vat: boolean })[] }>
  const open = landedReceipts(idx.data)
  const [rno, setRno] = useState(df.rno ?? receiptNo ?? open[0]?.r.no ?? '')
  const sel = open.find(x => x.r.no === rno)
  // 27 Dec (client): each charge has its own supplier and invoice, as on the goods receipt. The supplier and invoice at the top fill every charge.
  const landed = useLandedCharges({ on: true, ids: 'lcv', start: FIRST_CHARGES, shared: { supplierId: df.sup ?? '', supplierInvoiceNo: df.ref ?? '' }, lines: (sel?.r.lines ?? []).map((l, i) => ({ key: String(i), ...l })),
    initial: df.charges && { allocateBy: df.method ?? 'value', charges: df.charges.map(c => ({ ...c, supplierId: c.supplierId ?? df.sup ?? '', supplierInvoiceNo: c.supplierInvoiceNo ?? df.ref ?? '', amount: Number(c.amount) ? String(c.amount) : '' })) } })
  const { total, value, shared } = landed
  const save = () => {
    if (!value) return
    // on the server: a voucher and a bill for each supplier invoice, and the cost spread, are posted there in one step
    // PROfix save concept (BR-104 stage 3): Save keeps a draft; Submit adds the cost to the goods and raises the charges bills
    if (server) { if (!sel?.r.id) return; const party = [...new Set(value.charges.map(c => idx.suppliers.get(c.supplierId)?.name).filter(Boolean))].join(', ')
      void serverAct(() => asDraft({ docType: 'landed_cost', form: { rno, sup: shared.supplierId, ref: shared.supplierInvoiceNo, method: landed.spreadBy, charges: landed.rows }, summary: { party, amount: total, date: today(), text: [rno, ...new Set(value.charges.map(c => c.supplierInvoiceNo.trim())), value.charges.map(c => c.label).join(', ')].filter(Boolean).join(' · ') }, edit: draft },
      () => landedCostOnServer(sel.r.id!, value)),
      r => r.vouchers.length > 1 ? landedSaid(r.vouchers).trim() : r.chargeBillNo ? `Landed cost ${r.docNo} added. The goods now carry the freight and duty in their cost, and the charges are bill ${r.chargeBillNo}.` : `Landed cost ${r.docNo} added. The goods now carry the freight and duty in their cost.`).then(r => { if (r) openDrawer({ kind: 'lcv', id: r.id }, true) }); return }
    let id = ''; if (act(d => {
      const bills = new Map<string, ReviewCharge[]>()
      for (const c of value.charges) { const k = `${c.supplierId}|${c.supplierInvoiceNo.trim().toLowerCase()}`; bills.set(k, [...(bills.get(k) ?? []), c]) }
      for (const cs of bills.values()) { const made = createLandedCost(d, { poId: sel?.poId ?? '', receiptNo: rno, supplierId: cs[0]!.supplierId, supplierRef: cs[0]!.supplierInvoiceNo, charges: cs.map(c => ({ label: c.label, amount: Number(c.amount), vat: c.vat })), method: landed.spreadBy, together: !!id }, user.id).id; id ||= made }
    }, 'Landed cost added. The goods now carry the freight and duty in their cost, and the charges are a supplier bill.')) openDrawer({ kind: 'lcv', id }, true) }
  return (
    <Drawer wide title={draftTitle(draft, 'landed cost', 'Add landed cost')} subtitle="Freight, customs duty and clearing on a shipment become part of what the goods cost"
      footer={<Actions><Btn perm={['procurement', 'post']} variant="primary" title={landed.gap || undefined} disabled={busy || !sel || !value || !!landed.gap} onClick={save} data-testid="lcv-save">{server ? tf('Save landed cost of {amt}', { amt: fmtAED(total) }) : <>Add {fmtAED(total)} to the goods</>}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Goods receipt"><WrapSelect value={rno} onChange={e => setRno(e.target.value)} data-testid="lcv-receipt" data-long-name="">{!rno && <option value="">{tx('Choose…')}</option>}{open.map(x => <option key={x.r.no} value={x.r.no}>{x.r.no} · {x.poNo || tx('Without an order')} · {idx.suppliers.get(x.supplierId)?.name} · {fmtDate(x.r.date)}</option>)}</WrapSelect></Field>
        <Field label="Charges billed by" hint="Fills every charge below. Change it on a charge that another supplier bills."><MasterSelect kind="supplier" value={shared.supplierId} onChange={v => landed.setShared({ supplierId: v })} testid="lcv-supplier"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect></Field>
        {sel && <Field label="Goods supplier"><NameInput twoWide readOnly value={idx.suppliers.get(sel.supplierId)?.name ?? ''} data-testid="lcv-goods-supplier" /></Field>}
        <Field label="Charges invoice number"><input value={shared.supplierInvoiceNo} maxLength={60} onChange={e => landed.setShared({ supplierInvoiceNo: e.target.value })} data-testid="lcv-ref" /></Field>
        {landed.spreadField()}
      </div>
      <Section title="Charges" actions={landed.addButton('Add a charge')}>{landed.table()}
        {total > 0 || landed.gap ? landed.note('{total} of landed costs go into the cost of these goods. Each supplier invoice becomes its own bill.') : <p className="muted small" data-testid="lcv-note">{tx('Enter the amount of at least one charge.')}</p>}</Section>
      {landed.typePopup()}
      {sel && <Section title={tf('Goods on {no}', { no: sel.r.no })}><table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit cost')}</th></tr></thead><tbody>{sel.r.lines.map((l, i) => <tr key={i}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} /><td data-stack-label={tx('Qty')} className="num">{fmtQty(l.qty)}</td><td data-stack-label={tx('Unit cost')} className="num">{fmtAED(l.cost)}</td></tr>)}</tbody></table></Section>}
    </Drawer>
  )
}
