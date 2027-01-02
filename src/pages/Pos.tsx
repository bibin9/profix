import { unitOfBarcode } from '../lib/barcodes'
import { t as tx } from '../lib/i18n'
import { DocWhatsApp } from '../components/WhatsApp'
import { ItemFacts } from '../components/ItemFacts'
import { useMemo, useState } from 'react'
import { tf, tAttr } from '../lib/i18n'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { compoundHint, factorOf, findByCode, unitPrice } from '../lib/units'
import { ScanLine, Minus, Plus, Trash2, Banknote, CreditCard, Lock, Unlock, Receipt, Store, Printer, Layers, Pencil } from 'lucide-react'
import { useApp } from '../lib/store'
import { balance, notBelowZero } from '../lib/engine'
import { BatchPick } from '../components/BatchPick'
import { fitPick } from '../lib/batchPick'
import { basket, closeShift, openShift, posSale, shiftSummary, startShift, terminals, type PosLine } from '../lib/pos'
import { createTemplate, makeVariants, repriceVariants, stockMatrix, templatesOf, variantsOf } from '../lib/variants'
import { printHtml } from '../lib/printDoc'
import { logoTag, receiptQr } from '../lib/letterhead'
import { RoundOff, TotalDiscount, useAdjust } from '../components/Adjust'
import { posTerminalOnServer, posTerminalEditOnServer, posOpenShiftOnServer, posSaleOnServer, posCloseShiftOnServer } from '../lib/server'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtAED, fmtDate, cx, round4 } from '../lib/util'
import type { Item } from '../lib/types'

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

export function PosPage() {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const d = idx.data
  const tills = terminals(d)
  const [tillPick, setTill] = useState(tills[0]?.id ?? '')
  // on the server the tills arrive after the page opens: fall back to the first one
  const till = tills.some(x => x.id === tillPick) ? tillPick : tills[0]?.id ?? ''
  const t = tills.find(x => x.id === till)
  const [newTill, setNewTill] = useState({ name: '', wh: '' })
  /** Edit of the till shown, between its shifts. */
  const [edTill, setEdTill] = useState<{ id: string; name: string; wh: string } | null>(null)
  const canSetUpTill = can('settings', 'create') || can('finance', 'post')
  const sh = t ? openShift(d, t.id) : undefined
  const [float, setFloat] = useState('500')
  const [q, setQ] = useState('')
  const [cart, setCart] = useState<(PosLine & { /** what the scanned packs come to at their own prices; dropped once the quantity is changed by hand */ worth?: number })[]>([])
  const [cash, setCash] = useState('')
  const [card, setCard] = useState('')
  const [cardRef, setCardRef] = useState('')
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [closing, setClosing] = useState(false)
  const [last, setLast] = useState<string | null>(null)
  const canSell = can('sales', 'create')
  // client 26 Dec: a discount on the whole bill and a round-off, each to its own ledger
  const adj = useAdjust()
  const b = basket(cart, undefined, server ? adj : undefined)
  const stock = (sku: string) => (t ? notBelowZero(balance(d, sku, t.wh)) : 0)
  const sellable = d.items.filter(i => !i.hasVariants)
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = s ? sellable.filter(i => !!unitOfBarcode(i, s) || i.sku.toLowerCase().includes(s) || i.name.toLowerCase().includes(s)) : sellable.filter(i => stock(i.sku) > 0).sort((a, b) => a.name.localeCompare(b.name))
    return list.slice(0, 20)
  }, [q, d, till]) // eslint-disable-line react-hooks/exhaustive-deps
  // a pack's own barcode (a box of 24) rings up the whole pack at the pack's price
  const add = (it: Item, uom?: string) => {
    const f = factorOf(it, uom), price = f > 1 ? round4(unitPrice(it, uom!) / f) : it.price
    setCart(c => c.some(l => l.sku === it.sku) ? c.map(l => {
      if (l.sku !== it.sku) return l
      // a carton, then a box: each at its own price, so the line's price is what they come to per piece
      const qty = l.qty + f, worth = (l.worth ?? l.qty * l.price) + f * (f > 1 ? unitPrice(it, uom!) / f : it.price)
      return { ...l, qty, price: Math.abs(l.price - price) < 0.00005 ? l.price : round4(worth / qty), worth }
    }) : [...c, { sku: it.sku, qty: f, price, discPct: 0, worth: f > 1 ? unitPrice(it, uom!) : it.price }])
    setQ('')
  }
  const scan = () => { const hit = findByCode(sellable, q); if (hit) add(hit.it, hit.uom === hit.it.uom ? undefined : hit.uom); else if (hits.length === 1) add(hits[0]) }
  const setLine = (sku: string, patch: Partial<PosLine>) => setCart(c => c.map(l => l.sku === sku ? { ...l, ...patch, ...('qty' in patch ? { worth: undefined } : {}) } : l).filter(l => l.qty > 0))
  const change = Math.max(0, (Number(cash) || 0) + (Number(card) || 0) - b.total)
  const charge = () => {
    const okMsg = change ? `Paid. Give change of ${fmtAED(change)}.` : 'Paid.'
    if (server) {
      if (sh) void serverAct(() => posSaleOnServer({ shiftId: sh.id, docDisc: adj.docDisc, roundOff: adj.roundOff, lines: cart.map(l => ({ ...l, batches: fitPick(l.batches, l.qty, t?.wh) })), cash: Number(cash) || 0, card: Number(card) || 0, cardRef: Number(card) ? cardRef : undefined }), r => Number(r.change) ? `Paid. Give change of ${fmtAED(Number(r.change))}.` : okMsg)
        .then(r => { if (r) { setCart([]); adj.setForm({}); setCash(''); setCard(''); setCardRef(''); setLast(r.id) } })
      return
    }
    let no = ''
    if (sh && act(dd => { no = posSale(dd, { shiftId: sh.id, lines: cart, cash: Number(cash) || 0, card: Number(card) || 0, cardRef: Number(card) ? cardRef : undefined }, user.id).id }, change ? `Paid. Give change of ${fmtAED(change)}.` : 'Paid.')) { setCart([]); setCash(''); setCard(''); setCardRef(''); setLast(no) }
  }
  const lastSale = (d.posSales ?? []).find(s => s.id === last)
  const printReceipt = () => {
    if (!lastSale) return
    const inv = d.invoices.find(i => i.id === lastSale.invoiceId)
    printHtml(`<div style="font-family:monospace;max-width:300px;margin:auto">${logoTag(d.company.logo, 'display:block;margin:0 auto 8px;max-height:70px;max-width:200px;object-fit:contain')}<h3 style="text-align:center">${esc(d.company.name)}</h3><p style="text-align:center">${esc(t?.name ?? '')}<br>TRN ${esc(d.company.trn ?? '')}<br>Tax invoice ${esc(inv?.no ?? '')} · ${esc(lastSale.no)}<br>${fmtDate(lastSale.date)}</p><table style="width:100%">${lastSale.lines.map(l => `<tr><td>${l.qty} × ${esc(idx.items.get(l.sku)?.name ?? l.sku)}${l.discPct ? ` (−${l.discPct}%)` : ''}</td><td style="text-align:right">${l.net.toFixed(2)}</td></tr>`).join('')}</table><hr><p>${lastSale.docDiscount ? `Total discount −${lastSale.docDiscount.toFixed(2)}<br>` : ''}Net ${lastSale.net.toFixed(2)}<br>VAT ${lastSale.vat.toFixed(2)}<br>${lastSale.roundOff ? `Round off ${lastSale.roundOff < 0 ? '−' : '+'}${Math.abs(lastSale.roundOff).toFixed(2)}<br>` : ''}<b>Total ${fmtAED(lastSale.total)}</b><br>Cash ${lastSale.cash.toFixed(2)} · Card ${lastSale.card.toFixed(2)}${lastSale.change ? `<br>Change ${lastSale.change.toFixed(2)}` : ''}</p><p style="text-align:center">Thank you</p>${receiptQr(d.company) ? `<style>.cq{margin:8px auto;width:27mm;text-align:center;font-size:10px}.cq svg{width:27mm;height:27mm}.cq figcaption{margin-top:2px}</style>${receiptQr(d.company)}` : ''}</div>`, 'receipt')
  }
  const x = sh ? shiftSummary(d, sh.id) : null
  const closed = (d.posShifts ?? []).filter(s => s.terminalId === till && s.status === 'Closed').sort((a, b2) => (b2.closedOn ?? '').localeCompare(a.closedOn ?? '') || b2.no.localeCompare(a.no))

  return (
    <div>
      <PageHeader title="Point of Sale" subtitle={<span className="muted">Scan or tap items, take cash or card, and close the shift by counting the drawer. Every sale is a tax invoice to the walk-in customer, so stock and VAT update straight away.</span>}
        actions={<>{tills.length > 1 && <select value={till} onChange={e => { setTill(e.target.value); setEdTill(null) }} aria-label={tAttr('Till')}>{tills.map(x2 => <option key={x2.id} value={x2.id}>{x2.name}</option>)}</select>}
          {server && t && !sh && canSetUpTill && !edTill && <Btn icon={<Pencil size={15} />} onClick={() => setEdTill({ id: t.id, name: t.name, wh: t.wh })} data-testid="pos-till-edit">Edit till</Btn>}</>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Store size={18} />} label="Till" value={t?.name ?? 'None'} sub={d.warehouses.find(w => w.id === t?.wh)?.name ?? ''} />
        <Kpi icon={sh ? <Unlock size={18} /> : <Lock size={18} />} label="Shift" value={sh ? sh.no : 'Closed'} sub={sh ? `opened ${fmtDate(sh.openedOn)} · float ${fmtAED(sh.float)}` : 'open a shift to sell'} testid="pos-shift" />
        <Kpi icon={<Receipt size={18} />} label="Sales this shift" value={x ? fmtAED(x.total) : '—'} sub={x ? `${x.count} receipts · average ${fmtAED(x.avg)}` : ''} />
        <Kpi icon={<Banknote size={18} />} label="Cash in drawer" value={x ? fmtAED(x.expected) : '—'} sub={x ? `card ${fmtAED(x.card)}` : ''} />
      </div>

      {server && !tills.length && <Section title="Set up a till">
        {canSetUpTill ? <div className="inline-form" data-testid="pos-newtill">
          <Field label="Till name"><input value={newTill.name} onChange={e => setNewTill(v => ({ ...v, name: e.target.value }))} placeholder={tAttr('e.g. Showroom till')} data-testid="pos-till-name" /></Field>
          <Field label="Sells from"><MasterSelect kind="warehouse" newOnServer value={newTill.wh} onChange={x => setNewTill(v => ({ ...v, wh: x }))} testid="pos-till-wh"><option value="">{tx('Choose a store')}</option>{d.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <Btn variant="primary" icon={<Store size={16} />} disabled={busy || !newTill.name.trim() || !newTill.wh} onClick={() => void serverAct(() => posTerminalOnServer(newTill.name.trim(), newTill.wh), 'Till ready. Open a shift to start selling.').then(r => { if (r) { setNewTill({ name: '', wh: '' }); setTill(r.id) } })} data-testid="pos-till-add">Add till</Btn>
        </div> : <p className="muted">No till is set up for your branches yet. Ask the owner or Finance to add one.</p>}
      </Section>}

      {edTill && t && !sh && <Section title={tf('Edit {name}', { name: t.name })}>
        <div className="inline-form" data-testid="pos-edittill">
          <Field label="Till name" required><input value={edTill.name} onChange={e => setEdTill({ ...edTill, name: e.target.value })} data-testid="pos-edit-name" /></Field>
          <Field label="Sells from" required><MasterSelect kind="warehouse" newOnServer value={edTill.wh} onChange={x => setEdTill(v => v && ({ ...v, wh: x }))} testid="pos-edit-wh">{d.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <Btn variant="primary" disabled={busy || !edTill.name.trim() || !edTill.wh} onClick={() => void serverAct(() => posTerminalEditOnServer(edTill.id, edTill.name.trim(), edTill.wh), tf('{name} saved.', { name: edTill.name.trim() })).then(r => { if (r) setEdTill(null) })} data-testid="pos-edit-save">Save changes</Btn>
          <Btn onClick={() => setEdTill(null)}>Cancel</Btn>
        </div>
      </Section>}

      {t && !sh && canSell && <Section title="Open a shift">
        <div className="inline-form">
          <Field label="Opening float (cash in the drawer)"><input value={float} onChange={e => setFloat(e.target.value)} inputMode="decimal" data-testid="pos-float" /></Field>
          <Btn variant="primary" icon={<Unlock size={16} />} disabled={busy} onClick={() => server ? void serverAct(() => posOpenShiftOnServer(till, Number(float)), 'Shift open. Ready to sell.') : act(dd => startShift(dd, till, Number(float), user.id), 'Shift open. Ready to sell.')} data-testid="pos-open">Open shift</Btn>
        </div>
      </Section>}

      {sh && <div className="pos-grid">
        <Section title="Items">
          <div className="pos-search"><ScanLine size={18} aria-hidden /><input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') scan() }} placeholder={tAttr('Scan a barcode or type a name')} aria-label={tAttr('Scan or search')} data-testid="pos-scan" /></div>
          <div className="pos-tiles" data-testid="pos-tiles">{hits.map(i => <button key={i.sku} className={cx('pos-tile', stock(i.sku) <= 0 && 'pos-out')} onClick={() => add(i)} disabled={stock(i.sku) <= 0} data-testid={`pos-tile-${i.sku}`}>
            <b>{i.name}</b><span className="small muted">{i.sku}</span><span>{fmtAED(i.price)}</span><span className="small muted">{stock(i.sku)} in stock</span></button>)}</div>
        </Section>
        <Section title="Bill" className="pos-bill">
          {cart.length ? <table className="dt compact" data-testid="pos-cart"><thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Disc %</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>{b.lines.map(l => <tr key={l.sku}><td><b>{l.sku}</b><div className="small muted">{idx.items.get(l.sku)?.name} · {fmtAED(l.price)}</div>{compoundHint(idx.items.get(l.sku), l.qty) && <div className="small muted" data-testid={`pos-packs-${l.sku}`}>{compoundHint(idx.items.get(l.sku), l.qty)}</div>}<ItemFacts sku={l.sku} /><BatchPick sku={l.sku} qty={l.qty} wh={t?.wh} pick={cart.find(c => c.sku === l.sku)?.batches} onPick={batches => setLine(l.sku, { batches })} testid="pos" /></td>
              <td className="num"><span className="pos-qty"><button className="link" aria-label={tAttr('Less')} onClick={() => setLine(l.sku, { qty: l.qty - 1 })}><Minus size={14} /></button>{l.qty}<button className="link" aria-label={tAttr('More')} onClick={() => setLine(l.sku, { qty: l.qty + 1 })} data-testid={`pos-more-${l.sku}`}><Plus size={14} /></button></span></td>
              <td className="num"><input className="pos-disc" value={String(l.discPct ?? 0)} onChange={e => setLine(l.sku, { discPct: Number(e.target.value) || 0 })} inputMode="decimal" aria-label={`Discount on ${l.sku}`} data-testid={`pos-disc-${l.sku}`} /></td>
              <td className="num">{fmtAED(l.net)}</td><td><button className="link" aria-label={tAttr('Remove')} onClick={() => setLine(l.sku, { qty: 0 })}><Trash2 size={14} /></button></td></tr>)}</tbody></table>
            : <p className="muted small">Scan or tap an item to start a bill.</p>}
          <div className="pos-totals">
            {b.discount > 0 && <div><span>Discount</span><span>−{fmtAED(b.discount)}</span></div>}
            {server && cart.length > 0 && <TotalDiscount value={adj.disc} onChange={adj.setDisc} base={b.gross} testid="pos-discount" />}
            <div><span>Net</span><span>{fmtAED(b.net)}</span></div>
            <div><span>VAT</span><span>{fmtAED(b.vat)}</span></div>
            {server && cart.length > 0 && <RoundOff value={adj.ro} onChange={adj.setRo} before={b.before} testid="pos-round-off" />}
            <div className="pos-total"><span>Total</span><span data-testid="pos-total">{fmtAED(b.total)}</span></div>
          </div>
          <div className="form-grid">
            <Field label="Cash tendered"><input value={cash} onChange={e => setCash(e.target.value)} inputMode="decimal" data-testid="pos-cash" /></Field>
            <Field label="Card"><input value={card} onChange={e => setCard(e.target.value)} inputMode="decimal" data-testid="pos-card" /></Field>
            {Number(card) > 0 && <Field label="Approval code"><input value={cardRef} onChange={e => setCardRef(e.target.value)} inputMode="numeric" placeholder={tAttr('from the slip')} data-testid="pos-cardref" /></Field>}
          </div>
          <div className="inline-form">
            <Btn icon={<Banknote size={15} />} onClick={() => { setCard(''); setCash(String(b.total)) }} disabled={!cart.length}>Exact cash</Btn>
            <Btn icon={<CreditCard size={15} />} onClick={() => { setCash(''); setCard(String(b.total)) }} disabled={!cart.length} data-testid="pos-allcard">All on card</Btn>
            <Btn variant="primary" disabled={busy || !cart.length || !canSell} onClick={charge} data-testid="pos-charge">Charge {fmtAED(b.total)}</Btn>
          </div>
          {change > 0 && <p className="pos-change" data-testid="pos-change">Change {fmtAED(change)}</p>}
          {lastSale && <p className="small" data-testid="pos-last">Last: {lastSale.no} · {d.invoices.find(i => i.id === lastSale.invoiceId)?.no} · {fmtAED(lastSale.total)}{lastSale.change ? ` · change ${fmtAED(lastSale.change)}` : ''} <button className="link small" onClick={printReceipt}><Printer size={13} /> Receipt</button></p>}
          {lastSale && <DocWhatsApp key={lastSale.id} testid="pos-wa" print={printReceipt} doc={() => { const inv = d.invoices.find(i => i.id === lastSale.invoiceId); return { label: 'Receipt', no: inv?.no ?? lastSale.no, docId: lastSale.id, date: fmtDate(lastSale.date), amount: fmtAED(lastSale.total) } }} />}
        </Section>
      </div>}

      {sh && x && canSell && <Section title="Close the shift" actions={!closing && <Btn icon={<Lock size={15} />} onClick={() => setClosing(true)} data-testid="pos-close">Count the drawer</Btn>}>
        {closing && <div className="inline-form" data-testid="pos-close-form">
          <span className="small">Expected in the drawer: <b data-testid="pos-expected">{fmtAED(x.expected)}</b> (float {fmtAED(sh.float)} + cash sales {fmtAED(x.cash)})</span>
          <input value={counted} onChange={e => setCounted(e.target.value)} placeholder={tAttr('Cash counted')} inputMode="decimal" aria-label={tAttr('Cash counted')} data-testid="pos-counted" />
          <input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Note if over or short')} aria-label={tAttr('Note')} />
          <Btn variant="primary" disabled={busy} onClick={() => { const done = () => { setClosing(false); setCounted(''); setNote('') }
            if (server) { void serverAct(() => posCloseShiftOnServer(sh.id, counted, note), 'Shift closed. Takings banked.').then(r => { if (r) done() }); return }
            if (act(dd => closeShift(dd, sh.id, Number(counted), user.id, note), 'Shift closed. Takings banked.')) done() }} data-testid="pos-close-save">Close shift</Btn>
        </div>}
      </Section>}

      <Section title="Closed shifts (Z reports)">
        <div data-testid="pos-shifts"><DataTable compact cols={[
          { key: 'no', label: 'Shift' }, { key: 'closedOn', label: 'Closed', type: 'date' }, { key: 'count', label: 'Receipts', type: 'num' }, { key: 'net', label: 'Net', type: 'aed' }, { key: 'vat', label: 'VAT', type: 'aed' },
          { key: 'card', label: 'Card', type: 'aed' }, { key: 'cash', label: 'Cash sales', type: 'aed' }, { key: 'expected', label: 'Expected', type: 'aed' }, { key: 'counted', label: 'Counted', type: 'aed' },
          { key: 'variance', label: 'Over / short', render: r => Number(r.variance) === 0 ? <Badge tone="green">Balanced</Badge> : <Badge tone={Math.abs(Number(r.variance)) > 50 ? 'red' : 'amber'}>{Number(r.variance) > 0 ? '+' : ''}{Number(r.variance).toFixed(2)}</Badge> },
          { key: 'journalNo', label: 'Banked by' },
        ]} rows={closed.map(s => { const z = shiftSummary(d, s.id); return { _id: s.id, no: s.no, closedOn: s.closedOn ?? '', count: z.count, net: z.net, vat: z.vat, card: z.card, cash: z.cash, expected: s.expected ?? 0, counted: s.counted ?? 0, variance: s.variance ?? 0, journalNo: s.journalNo ?? '' } })} empty="No closed shifts yet." /></div>
      </Section>
    </div>
  )
}

export function VariantsPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const tpls = templatesOf(d)
  const [sel, setSel] = useState(tpls[0]?.sku ?? '')
  const [wh, setWh] = useState('')
  const [base, setBase] = useState('')
  const [nt, setNt] = useState<{ sku: string; name: string; category: string; cost: string; price: string; a1: string; v1: string; a2: string; v2: string } | null>(null)
  const canEdit = can('inventory', 'create')
  const m = sel ? stockMatrix(d, sel, wh || undefined) : null
  const vs = sel ? variantsOf(d, sel) : []
  const parse = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean).map(x => { const [value, delta] = x.split('+').map(y => y.trim()); return { value, code: value.replace(/[^A-Za-z0-9]/g, '').slice(0, 4), ...(delta ? { priceDelta: Number(delta) } : {}) } })
  const save = () => {
    if (!nt) return
    const attributes = [{ name: nt.a1, values: parse(nt.v1) }, ...(nt.a2.trim() ? [{ name: nt.a2, values: parse(nt.v2) }] : [])]
    if (act(dd => { createTemplate(dd, { sku: nt.sku, name: nt.name, category: nt.category, group: nt.category, uom: 'PCS', cost: Number(nt.cost), price: Number(nt.price), attributes }, user.id); makeVariants(dd, nt.sku.trim().toUpperCase(), user.id) }, 'Template and all its variants created.')) { setSel(nt.sku.trim().toUpperCase()); setNt(null) }
  }
  return (
    <div>
      <PageHeader title="Item Variants" subtitle={<span className="muted">One template item with attributes such as size, colour or wattage. Each combination is its own item with its own barcode, stock and price; orders and the till use the variants, never the template.</span>}
        actions={canEdit && !nt && <Btn icon={<Plus size={16} />} onClick={() => setNt({ sku: '', name: '', category: d.items[0]?.category ?? '', cost: '', price: '', a1: 'Size', v1: 'S, M, L, XL +5', a2: 'Colour', v2: 'Black, Grey, Navy' })} data-testid="var-new">New template</Btn>} />
      {nt && <Section title="New template">
        <div className="form-grid" data-testid="var-form">
          <Field label="Template SKU"><input value={nt.sku} onChange={e => setNt({ ...nt, sku: e.target.value })} placeholder="e.g. COV-PRO" data-testid="varf-sku" /></Field>
          <Field label="Name"><input value={nt.name} onChange={e => setNt({ ...nt, name: e.target.value })} placeholder={tAttr('e.g. Work coverall')} data-testid="varf-name" /></Field>
          <Field label="Category"><input value={nt.category} onChange={e => setNt({ ...nt, category: e.target.value })} /></Field>
          <Field label="Base cost"><input value={nt.cost} onChange={e => setNt({ ...nt, cost: e.target.value })} inputMode="decimal" data-testid="varf-cost" /></Field>
          <Field label="Base price"><input value={nt.price} onChange={e => setNt({ ...nt, price: e.target.value })} inputMode="decimal" data-testid="varf-price" /></Field>
          <Field label="Attribute 1"><input value={nt.a1} onChange={e => setNt({ ...nt, a1: e.target.value })} /></Field>
          <Field label="Values" hint="comma separated; +5 adds to the price" wide><input value={nt.v1} onChange={e => setNt({ ...nt, v1: e.target.value })} data-testid="varf-v1" /></Field>
          <Field label="Attribute 2 (optional)"><input value={nt.a2} onChange={e => setNt({ ...nt, a2: e.target.value })} /></Field>
          <Field label="Values" wide><input value={nt.v2} onChange={e => setNt({ ...nt, v2: e.target.value })} data-testid="varf-v2" /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="varf-save">Create template and variants</Btn><Btn onClick={() => setNt(null)}>Cancel</Btn></div>
      </Section>}
      <div className="kpis kpis-4">
        <Kpi icon={<Layers size={18} />} label="Templates" value={String(tpls.length)} sub={`${d.items.filter(i => i.variantOf).length} variants`} />
        <Kpi icon={<Store size={18} />} label="In stock" value={m ? String(m.total) : '—'} sub={m ? `${m.template.name}, ${wh ? d.warehouses.find(w => w.id === wh)?.name : 'all warehouses'}` : ''} testid="var-total" />
      </div>
      {m && <Section title={<>Stock by {m.rowName}{m.colName ? ` and ${m.colName}` : ''}</>} actions={<>
        <WrapSelect value={sel} onChange={e => setSel(e.target.value)} aria-label={tAttr('Template')} data-testid="var-template" data-rec-kind="item">{tpls.map(x => <option key={x.sku} value={x.sku}>{x.sku} · {x.name}</option>)}</WrapSelect>
        <select value={wh} onChange={e => setWh(e.target.value)} aria-label={tAttr('Warehouse')}><option value="">{tx('All warehouses')}</option>{d.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></>}>
        <table className="dt var-matrix" data-testid="var-matrix"><thead><tr><th>{m.rowName}</th>{m.cols.map(c => <th key={c} className="num">{c}</th>)}</tr></thead>
          <tbody>{m.rows.map(r => <tr key={r.value}><th>{r.value}</th>{r.cells.map((c, i) => <td key={i} className={cx('num', c && c.qty === 0 && 'var-zero')} title={c?.skus.join(', ')}>{c ? c.qty : <span className="muted">—</span>}</td>)}</tr>)}</tbody></table>
        <p className="small muted">A zero is a variant with no stock; a dash is a combination not set up.</p>
      </Section>}
      {sel && <Section title="Variants" actions={canEdit && <span className="inline-form"><input value={base} onChange={e => setBase(e.target.value)} placeholder={`Base price ${m?.template.price ?? ''}`} inputMode="decimal" aria-label={tAttr('New base price')} data-testid="var-base" /><Btn disabled={busy || !base} onClick={() => { if (act(dd => repriceVariants(dd, sel, Number(base), user.id), 'Variant prices updated, keeping each surcharge.')) setBase('') }} data-testid="var-reprice">Reprice all</Btn></span>}>
        <DataTable compact cols={[{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Name' }, ...(m?.template.attributes ?? []).map(a => ({ key: `a:${a.name}`, label: a.name })), { key: 'barcode', label: 'Barcode' }, { key: 'cost', label: 'Cost', type: 'aed' as const }, { key: 'price', label: 'Price', type: 'aed' as const }, { key: 'stock', label: 'Stock', type: 'qty' as const }]}
          rows={vs.map(v => ({ _id: v.sku, sku: v.sku, name: v.name, barcode: v.barcode, cost: v.cost, price: v.price, stock: d.warehouses.reduce((s, w) => s + notBelowZero(balance(d, v.sku, w.id)), 0), ...Object.fromEntries(Object.entries(v.attrs ?? {}).map(([k, val]) => [`a:${k}`, val])) }))} />
      </Section>}
    </div>
  )
}
