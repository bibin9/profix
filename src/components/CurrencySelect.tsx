import { useRef, useState, type SelectHTMLAttributes } from 'react'
import { tAttr } from '../lib/i18n'
import { useApp } from '../lib/store'
import { listValueOnServer } from '../lib/server'
import { currencyOptions, currencyDp } from '../lib/currency'
import type { ListValue } from '../lib/types'
import { Btn, Field, Modal } from './ui'
import { currencyCode } from '../lib/util'

const NEW = '__new__'
/**
 * A currency dropdown. Lists the built-in currencies and those in the Currencies master. On the server, a role that may
 * add to that master gets "+ New currency…": a popup over the form with the master's fields (code, name, symbol and
 * decimal places, which follow the ISO code until changed: 3 for KWD, 0 for JPY);
 * the new currency is saved and picked straight away, and the cursor goes back to the dropdown.
 */
export function CurrencySelect({ value, onChange, base, label, testid, choices, noNew, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: string; onChange: (code: string) => void
  /** The first row: how AED (the books' currency) is shown, with its value ('AED', or '' for "no foreign currency"). */
  base?: { value: string; label: string }
  /** How each foreign currency is shown: code only, or code and name (the default). */
  label?: 'code' | 'full'; testid?: string
  /** Offer only these (a customer's allowed currencies); left out, every currency. */
  choices?: { code: string; name: string }[]
  /** No "+ New currency…": a currency added here could not be used on this document. */
  noNew?: boolean
}) {
  const { idx, server, serverAct } = useApp()
  const d = idx.data
  const def = d.lists?.defs.find(x => x.list === 'currency')
  const canAdd = server && !noNew && !!def?.canCreate
  type Adding = { code: string; name: string; symbol?: string; decimals?: string; dpSet?: boolean }
  const [adding, setAdding] = useState<Adding | null>(null)
  const ref = useRef<HTMLSelectElement>(null)
  const opts = currencyOptions(d), shown = choices ?? opts
  const close = () => { setAdding(null); setTimeout(() => ref.current?.focus(), 0) }
  const save = () => {
    if (!adding) return
    const code = adding.code.trim().toUpperCase()
    if (opts.some(c => c.code === code) || code === currencyCode()) { onChange(code); close(); return }
    void serverAct(() => listValueOnServer('currency', { name: adding.name, code, symbol: adding.symbol, decimals: Number(adding.decimals ?? currencyDp(code)) }), (r: ListValue) => `${r.name} (${r.code}) added to currencies.`)
      .then(r => { if (r) { onChange(r.code); close() } })
  }
  return (
    <span className="ms-pick">
      <select ref={ref} {...rest} value={value} data-testid={testid} title={canAdd ? tAttr('Alt+C: add a currency') : rest.title}
        onKeyDown={e => { if (canAdd && e.altKey && e.code === 'KeyC') { e.preventDefault(); setAdding({ code: '', name: '', decimals: '2' }) } rest.onKeyDown?.(e) }}
        onChange={e => {
          if (e.target.value !== NEW) { onChange(e.target.value); return }
          // text typed in the dropdown's search (data-typed) starts the new currency: a 3-letter code, or its name
          const typed = (e.target.dataset.typed ?? '').trim()
          setAdding(/^[a-z]{3}$/i.test(typed) ? { code: typed.toUpperCase(), name: '', decimals: String(currencyDp(typed.toUpperCase())) } : { code: '', name: typed, decimals: '2' })
        }}>
        {canAdd && <option value={NEW}>+ New currency…</option>}
        {base && <option value={base.value}>{base.label}</option>}
        {shown.map(c => <option key={c.code} value={c.code}>{label === 'code' ? c.code : `${c.code} · ${c.name}`}</option>)}
        {value && value !== base?.value && !shown.some(c => c.code === value) && <option value={value}>{value}</option>}
      </select>
      {adding && <Modal help="finance:currencies#Set a rate" title="New currency" onClose={close} actions={<>
        <Btn onClick={close}>Cancel</Btn>
        <Btn variant="primary" disabled={!/^[A-Z]{3}$/.test(adding.code.trim().toUpperCase()) || !adding.name.trim()} onClick={save} data-testid={testid ? `${testid}-new-save` : 'cur-new-save'}>Add</Btn>
      </>}>
        <div className="form-grid flat" data-testid={testid ? `${testid}-new` : 'cur-new'}>
          <Field label="Code" required hint="Three letters, e.g. KWD"><input autoFocus={!adding.code} maxLength={3} value={adding.code}
            onChange={e => { const code = e.target.value.toUpperCase(); setAdding({ ...adding, code, decimals: adding.dpSet ? adding.decimals : String(currencyDp(code)) }) }} data-testid={testid ? `${testid}-new-code` : 'cur-new-code'} /></Field>
          <Field label="Name" required><input autoFocus={!!adding.code} value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} data-testid={testid ? `${testid}-new-name` : 'cur-new-name'} /></Field>
          <Field label="Symbol"><input value={adding.symbol ?? ''} maxLength={8} onChange={e => setAdding({ ...adding, symbol: e.target.value })} data-testid={testid ? `${testid}-new-symbol` : 'cur-new-symbol'} /></Field>
          <Field label="Decimal places" required hint="2 for most currencies, 3 for KWD, BHD and OMR, 0 for JPY"><select value={adding.decimals ?? '2'}
            onChange={e => setAdding({ ...adding, decimals: e.target.value, dpSet: true })} data-testid={testid ? `${testid}-new-decimals` : 'cur-new-decimals'}>{[0, 1, 2, 3].map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
          <p className="small muted">Set its exchange rate on the document, or under Currencies &amp; Rates.</p>
        </div>
      </Modal>}
    </span>
  )
}
