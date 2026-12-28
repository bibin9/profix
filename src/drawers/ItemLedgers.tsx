import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import type { Item } from '../lib/types'
import { ledgerChanges, ledgerChoices, ledgerFieldsFor, usualLedger, type ItemLedgers } from '../lib/itemLedgers'
import { familyItemOnServer, itemLedgersOnServer } from '../lib/server'
import { MasterSelect } from '../components/MasterSelect'
import { Drawer, Field, Section } from '../components/ui'
import { Actions, Btn } from './common'

/** The accounts of an item, one for each kind of entry; "+ New" makes one in a popup and picks it. */
export function ItemLedgerFields({ kind, value, onChange, readOnly }: { kind: Item['kind']; value?: ItemLedgers; onChange: (v: ItemLedgers) => void; readOnly?: boolean }) {
  const { data } = useApp()
  return <div className="form-grid" data-testid="item-ledgers">
    {ledgerFieldsFor(kind).map(f => {
      const now = value?.[f.kind] ?? '', list = ledgerChoices(data, f), usual = usualLedger(data, f)
      const cur = now && !list.some(a => a.code === now) ? data.accounts.find(a => a.code === now) ?? { code: now, name: '' } : undefined
      // a return goes against the item's own sales account unless it names one for returns
      const own = f.kind === 'sales_return' && value?.sales ? data.accounts.find(a => a.code === value.sales) : undefined
      const blank = own ? tf('Same as sales: {account}', { account: `${own.code} ${own.name}` }) : usual ? tf('Usual: {account}', { account: `${usual.code} ${usual.name}` }) : tx('Usual account')
      return <Field key={f.kind} label={f.label} hint={tx(f.hint)} helpId={`item-ledger:${f.kind}`} help={f.help}>
        <MasterSelect kind="account" newOnServer noOpen accountType={f.types.length === 1 ? f.types[0] : undefined} groupId={f.group} value={now} disabled={readOnly} testid={`il-${f.kind}`}
          onChange={v => { const { [f.kind]: _was, ...rest } = value ?? {}; onChange(v ? { ...rest, [f.kind]: v } : rest) }}>
          <option value="">{blank}</option>
          {[...(cur ? [cur] : []), ...list].map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
        </MasterSelect>
      </Field>
    })}
  </div>
}
export const LEDGER_NOTE = 'Choose an account only where this item needs its own. Left on Usual, it posts as every other item does. Entries already posted stay where they are.'

/** On the item's own page: where its entries go, and the popup to change it (Finance has no right to edit the item itself). */
export function ItemLedgerSection({ it }: { it: Item }) {
  const { data, server, can, openDrawer } = useApp()
  if (!server || !can('finance', 'view')) return null
  const fields = ledgerFieldsFor(it.kind)
  return <Section title="Ledger accounts" actions={!it.inactive && can('finance', 'create') && <button type="button" className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'item-ledgers', sku: it.sku, keep: true })} data-testid="item-ledgers-change">{tx('Change')}</button>}>
    <table className="dt compact-table" data-testid="item-ledgers-table"><thead><tr><th>{tx('Entry')}</th><th>{tx('Posts to')}</th></tr></thead>
      <tbody>{fields.map(f => {
        const own = it.ledgers?.[f.kind] ?? (f.kind === 'sales_return' ? it.ledgers?.sales : undefined), a = own ? data.accounts.find(x => x.code === own) : usualLedger(data, f)
        return <tr key={f.kind} data-kind={f.kind}><td className="wrap">{tx(f.label)}</td><td className="wrap">{own ? <b>{own} {a?.name}</b> : <>{a ? `${a.code} ${a.name}` : ''} <span className="muted small">{tx('usual')}</span></>}</td></tr>
      })}</tbody></table>
  </Section>
}

export function ItemLedgersForm({ sku, family: isFamily }: { sku: string; family?: boolean }) {
  const { idx } = useApp()
  // a product family is read on its own: the item list has it without saying that it has variants
  const listed = isFamily ? undefined : idx.items.get(sku)
  const [family, setFamily] = useState<Item | null | undefined>()
  useEffect(() => { if (!listed) familyItemOnServer(sku).then(setFamily, () => setFamily(null)) }, [listed, sku])
  const it = listed ?? family
  if (it === undefined) return <Drawer quick big title="Ledger accounts" subtitle={sku}><p className="muted">{tx('Loading…')}</p></Drawer>
  return it ? <LedgersOf it={it} /> : <Drawer title="Item not found"><p className="muted">{tx('This item no longer exists.')}</p></Drawer>
}
function LedgersOf({ it }: { it: Item }) {
  const { serverAct, closeDrawer } = useApp()
  const sku = it.sku
  const [v, setV] = useState<ItemLedgers>(it.ledgers ?? {})
  const ledgers = ledgerChanges(it.ledgers, v, it.kind)
  const save = () => {
    if (!ledgers) { closeDrawer(); return }
    void serverAct(() => itemLedgersOnServer(sku, ledgers, !!it.hasVariants), r => r.waiting ? r.waiting.message
      : r.stockMovedOn ? tf('Ledger accounts of {sku} saved. The value of its stock moved to the new account on {no}.', { sku, no: r.stockMovedOn }) : tf('Ledger accounts of {sku} saved.', { sku }))
      .then(r => { if (r) closeDrawer() })
  }
  return <Drawer quick big title="Ledger accounts" subtitle={`${sku} · ${it.name}`}
    footer={<Actions><Btn perm={['finance', 'create']} variant="primary" disabled={!ledgers} onClick={save} data-testid="item-ledgers-save">Save</Btn></Actions>}>
    <p className="small muted">{tx(LEDGER_NOTE)}</p>
    {it.hasVariants && <p className="small muted" data-testid="item-ledgers-family">{tx('What you change here changes on every variant of this family too.')}</p>}
    <ItemLedgerFields kind={it.kind} value={v} onChange={setV} />
  </Drawer>
}
