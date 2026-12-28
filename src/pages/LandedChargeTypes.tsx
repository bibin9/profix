import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { DataTable } from '../components/DataTable'
import { Badge, Btn, Field, Modal, PageHeader } from '../components/ui'
import { MasterSelect } from '../components/MasterSelect'
import { landedChargeTypeNewOnServer, landedChargeTypeUpdateOnServer, landedChargeTypesOnServer, type LandedChargeType } from '../lib/server'
import { t as tx } from '../lib/i18n'

/* Masters › Landed Cost Charge Types (client, 21 Dec: "Landed cost charge can be configurable and account mapping?").
   Freight, Customs duty, Insurance… Each may name the account it is owed on (for duty paid through the clearing agent:
   Customs duty payable); a charge of such a type needs no supplier on the goods receipt and raises no bill. Without an
   account the charge is billed to its supplier on Accounts Payable. Each may also carry VAT by default. */

/** The liability accounts of the company's own a charge may be owed on (control accounts keep their own ledgers). */
export function useOwedOnAccounts() {
  const { idx } = useApp()
  return idx.data.accounts.filter(a => a.type === 'Liability' && !a.purpose && !a.system)
}

/** The full form of a charge type, as a popup: on the master, and from "+ New charge type" on a goods receipt. */
export function ChargeTypeForm({ cur, onClose, onSaved }: { cur?: LandedChargeType; onClose: () => void; onSaved: (t: LandedChargeType) => void }) {
  const { serverAct } = useApp()
  const accounts = useOwedOnAccounts()
  const [f, setF] = useState({ name: cur?.name ?? '', payableAccount: cur?.payableAccount ?? '', vatDefault: cur?.vatDefault ?? false, active: cur?.active ?? true })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const r = await serverAct(() => cur ? landedChargeTypeUpdateOnServer(cur, { ...f, payableAccount: f.payableAccount || null }) : landedChargeTypeNewOnServer({ ...f, payableAccount: f.payableAccount || null }),
      x => cur ? `${x.name} saved.` : `Charge type ${x.name} added.`)
    setBusy(false)
    if (r) onSaved(r)
  }
  return (
    <Modal help="procurement:landed-charge-types#Add or change a charge type" title={cur ? `${tx('Charge type')}: ${cur.name}` : tx('New landed cost charge type')} onClose={onClose} testid="lct-form"
      actions={<><Btn onClick={onClose}>{tx('Cancel')}</Btn><Btn variant="primary" disabled={busy || !f.name.trim()} onClick={() => void save()} data-testid="lct-save">{tx('Save')}</Btn></>}>
      <Field label="Charge type" required><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus placeholder={tx('e.g. Customs duty')} data-testid="lct-name" /></Field>
      <Field label="Owed on" hint="Leave empty to bill the charge to its supplier (Accounts Payable). Choose an account, such as Customs duty payable, for a charge paid through someone else: then no supplier is needed on the goods receipt.">
        <MasterSelect kind="account" accountType="Liability" value={f.payableAccount} onChange={v => setF({ ...f, payableAccount: v })} testid="lct-account">
          <option value="">{tx("The supplier's bill (Accounts Payable)")}</option>
          {/* an account just made with "+ New" is picked before the chart reloads: keep its line (same key) so it stays chosen */}
          {(f.payableAccount && !accounts.some(a => a.code === f.payableAccount) ? [...accounts, { code: f.payableAccount, name: '' }] : accounts)
            .map(a => <option key={a.code} value={a.code}>{a.name ? `${a.code} · ${a.name}` : a.code}</option>)}
        </MasterSelect></Field>
      <label className="check"><input type="checkbox" checked={f.vatDefault} onChange={e => setF({ ...f, vatDefault: e.target.checked })} data-testid="lct-vat" /> {tx('VAT by default')}</label>
      {cur && <label className="check"><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} data-testid="lct-active" /> {tx('Active')}</label>}
    </Modal>
  )
}

export function LandedChargeTypesPage() {
  const [data, setData] = useState<{ canEdit: boolean; rows: LandedChargeType[] } | null>(null)
  const [form, setForm] = useState<{ cur?: LandedChargeType } | null>(null)
  const load = useCallback(() => { void landedChargeTypesOnServer().then(setData).catch(() => setData({ canEdit: false, rows: [] })) }, [])
  useEffect(load, [load])
  useOnRefresh(load)
  return (
    <div>
      <PageHeader title="Landed Cost Charge Types" subtitle={<span className="muted">{tx('Freight, customs duty, insurance and the other charges added to the cost of goods received. Each is billed to its supplier, or owed on an account of its own such as Customs duty payable, and may carry VAT by default.')}</span>}
        actions={data?.canEdit ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setForm({})} data-testid="lct-new">{tx('New charge type')}</Btn> : undefined} />
      <div className="card table-card" data-testid="lct-list"><DataTable tools cols={[
        { key: 'name', label: 'Charge type' }, { key: 'owed', label: 'Owed on' }, { key: 'vat', label: 'VAT by default' },
        { key: 'status', label: 'Status', render: r => r.active ? <Badge tone="green">{tx('Active')}</Badge> : <Badge>{tx('Switched off')}</Badge> }]}
        rows={(data?.rows ?? []).map(r => ({ _id: r.code, name: r.name, owed: r.payableAccount ? `${r.payableAccount} · ${r.payableAccountName ?? ''}` : tx("The supplier's bill"), vat: r.vatDefault ? tx('Yes') : tx('No'), status: r.active ? 'Active' : 'Switched off', active: r.active }))}
        onRowClick={data?.canEdit ? r => setForm({ cur: data.rows.find(x => x.code === r._id) }) : undefined} /></div>
      {form && <ChargeTypeForm cur={form.cur} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />}
    </div>
  )
}
