/* The documents behind one box of the VAT 201 return (UAT 26 Dec: a figure could not be traced to its documents). They come
   from the same lines the return adds up, so their total is always the box. A row opens its document over this panel. */
import { useEffect, useState } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Drawer } from '../components/ui'
import { DataTable } from '../components/DataTable'
import { vatBoxOnServer, type VatDoc } from '../lib/server'
import { vatBoxDocs } from '../lib/accounting'
import { t as tr, tCount } from '../lib/i18n'
import { fmtAED, fmtRange, round2 } from '../lib/util'

export const VAT_DOC_NAME: Record<VatDoc['doc'], string> = {
  invoice: 'Invoice', 'credit-note': 'Credit note', bill: 'Purchase bill', 'purchase-return': 'Debit note', deposit: 'Customer deposit', 'deposit-used': 'Deposit used or refunded', interco: 'Inter-company charge', journal: 'Journal entry',
}
export const vatDocOpens = (d: Pick<VatDoc, 'doc' | 'id'>): DrawerSpec | null => d.doc === 'invoice' ? { kind: 'invoice', id: d.id } : d.doc === 'credit-note' ? { kind: 'srn', id: d.id } : d.doc === 'bill' ? { kind: 'bill', id: d.id }
  : d.doc === 'purchase-return' ? { kind: 'prn', id: d.id } : d.doc === 'journal' ? { kind: 'journal', id: d.id } : d.doc === 'interco' ? null : { kind: 'deposit', side: 'customer', id: d.id }

export function VatBox({ from, to, box, emirate, label }: { from: string; to: string; box: string; emirate?: string; label: string }) {
  const { idx, server, openDrawer } = useApp()
  const [got, setGot] = useState<{ docs?: VatDoc[]; err?: string }>({})
  useEffect(() => {
    if (!server) return
    let live = true
    vatBoxOnServer(from, to, box, emirate).then(docs => { if (live) setGot({ docs }) }, e => { if (live) setGot({ err: (e as Error).message }) })
    return () => { live = false }
  }, [server, from, to, box, emirate, idx.data])
  const docs = server ? got.docs : vatBoxDocs(idx, from, to, box, emirate)
  const net = round2((docs ?? []).reduce((s, d) => s + d.net, 0)), vat = round2((docs ?? []).reduce((s, d) => s + d.vat, 0))
  // zero-rated and exempt supplies have an amount only
  const taxed = box !== '4' && box !== '5'
  return (
    <Drawer wide title={label} subtitle={`${fmtRange(from, to)}${docs ? ` · ${tCount(docs.length, 'document', 'documents')} · ${fmtAED(net)}${taxed ? ` · ${tr('VAT')} ${fmtAED(vat)}` : ''}` : ''}`}>
      {got.err && <p className="banner warn small" role="alert">{got.err}</p>}
      {!got.err && <div data-testid="vat-box-docs"><DataTable compact tools caption="Documents in this box" rows={(docs ?? []).map((d, i) => ({ _id: `${i}`, _doc: d, no: d.no, type: tr(VAT_DOC_NAME[d.doc]), date: d.date, party: d.party, branch: d.branch, net: d.net, vat: d.vat }))}
        onRowClick={r => { const o = vatDocOpens(r._doc as VatDoc); if (o) openDrawer(o) }} rowName={r => String(r.no)}
        cols={[{ key: 'no', label: 'Document' }, { key: 'type', label: 'Type' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'party', label: 'Customer or supplier', wrap: true }, ...(docs?.some(d => d.branch) ? [{ key: 'branch', label: 'Branch', wrap: true }] : []),
          { key: 'net', label: 'Amount before VAT', type: 'aed', total: true }, ...(taxed ? [{ key: 'vat', label: 'VAT', type: 'aed' as const, total: true }] : [])]}
        empty={docs ? 'No documents in this box for the period.' : 'Loading…'} /></div>}
      <p className="small muted">{tr('These documents add up to the box. Credit notes and returns are taken off. Click one to open it.')}</p>
    </Drawer>
  )
}
