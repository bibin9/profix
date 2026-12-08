import { useRef, useState, type SelectHTMLAttributes } from 'react'
import { useApp } from '../lib/store'
import { listValueOnServer } from '../lib/server'
import { CURRENCIES } from '../lib/currency'
import type { Data, ListValue } from '../lib/types'
import { Btn, Field, Modal } from './ui'

const NEW = '__new__'
/** Every foreign currency a document or party may use: the built-in ones, then any added to the Currencies master on the server. */
export function currencyOptions(d: Data): { code: string; name: string }[] {
  const out = CURRENCIES.map(c => ({ code: c.code, name: c.name }))
  for (const v of d.lists?.values ?? []) if (v.list === 'currency' && v.active && v.code !== 'AED' && !out.some(c => c.code === v.code)) out.push({ code: v.code, name: v.name })
  return out
}

/**
 * A currency dropdown. Lists the built-in currencies and those in the Currencies master. On the server, a role that may
 * add to that master gets "+ New currency…": a popup over the form (code and name, the master's two required fields);
 * the new currency is saved and picked straight away, and the cursor goes back to the dropdown.
 */
export function CurrencySelect({ value, onChange, base, label, testid, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: string; onChange: (code: string) => void
  /** The first row: how AED (the books' currency) is shown, with its value ('AED', or '' for "no foreign currency"). */
  base?: { value: string; label: string }
  /** How each foreign currency is shown: code only, or code and name (the default). */
  label?: 'code' | 'full'; testid?: string
}) {
  const { idx, server, serverAct } = useApp()
  const d = idx.data
  const def = d.lists?.defs.find(x => x.list === 'currency')
  const canAdd = server && !!def?.canCreate
  const [adding, setAdding] = useState<{ code: string; name: string } | null>(null)
  const ref = useRef<HTMLSelectElement>(null)
  const opts = currencyOptions(d)
  const close = () => { setAdding(null); setTimeout(() => ref.current?.focus(), 0) }
  const save = () => {
    if (!adding) return
    const code = adding.code.trim().toUpperCase()
    if (opts.some(c => c.code === code) || code === 'AED') { onChange(code); close(); return }
    void serverAct(() => listValueOnServer('currency', { name: adding.name, code }), (r: ListValue) => `${r.name} (${r.code}) added to currencies.`)
      .then(r => { if (r) { onChange(r.code); close() } })
  }
  return (
    <span className="ms-pick">
      <select ref={ref} {...rest} value={value} data-testid={testid} title={canAdd ? 'Alt+C: add a currency' : rest.title}
        onKeyDown={e => { if (canAdd && e.altKey && e.code === 'KeyC') { e.preventDefault(); setAdding({ code: '', name: '' }) } rest.onKeyDown?.(e) }}
        onChange={e => {
          if (e.target.value !== NEW) { onChange(e.target.value); return }
          // text typed in the dropdown's search (data-typed) starts the new currency: a 3-letter code, or its name
          const typed = (e.target.dataset.typed ?? '').trim()
          setAdding(/^[a-z]{3}$/i.test(typed) ? { code: typed.toUpperCase(), name: '' } : { code: '', name: typed })
        }}>
        {canAdd && <option value={NEW}>+ New currency…</option>}
        {base && <option value={base.value}>{base.label}</option>}
        {opts.map(c => <option key={c.code} value={c.code}>{label === 'code' ? c.code : `${c.code} · ${c.name}`}</option>)}
        {value && value !== base?.value && !opts.some(c => c.code === value) && <option value={value}>{value}</option>}
      </select>
      {adding && <Modal title="New currency" onClose={close} actions={<>
        <Btn onClick={close}>Cancel</Btn>
        <Btn variant="primary" disabled={!/^[A-Z]{3}$/.test(adding.code.trim().toUpperCase()) || !adding.name.trim()} onClick={save} data-testid={testid ? `${testid}-new-save` : 'cur-new-save'}>Add</Btn>
      </>}>
        <div className="form-grid flat" data-testid={testid ? `${testid}-new` : 'cur-new'}>
          <Field label="Code" required hint="Three letters, e.g. KWD"><input autoFocus={!adding.code} maxLength={3} value={adding.code}
            onChange={e => setAdding({ ...adding, code: e.target.value.toUpperCase() })} data-testid={testid ? `${testid}-new-code` : 'cur-new-code'} /></Field>
          <Field label="Name" required><input autoFocus={!!adding.code} value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} data-testid={testid ? `${testid}-new-name` : 'cur-new-name'} /></Field>
          <p className="small muted">Set its exchange rate on the document, or under Currencies &amp; Rates.</p>
        </div>
      </Modal>}
    </span>
  )
}
