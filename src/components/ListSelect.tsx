import { listHelpAt } from '../lib/help/formHelp'
import { useRef, useState, type SelectHTMLAttributes } from 'react'
import { t, tf } from '../lib/i18n'
import { useApp } from '../lib/store'
import { listValueOnServer } from '../lib/server'
import type { Data, ListValue } from '../lib/types'
import { Btn, Field, Modal } from './ui'
import { listCreated, newOptionText } from '../lib/masterSave'
import { currencyDp } from '../lib/currency'
import { WrapSelect } from './MasterSelect'

const NEW = '__new__'
export const listDef = (d: Data, list: string) => d.lists?.defs.find(x => x.list === list)
/** The active values of a list (optionally under one parent), plus the current value even when it was since switched off. */
export function listValues(d: Data, list: string, parent?: string | null, keep?: string) {
  return (d.lists?.values ?? []).filter(v => v.list === list && (v.active || v.code === keep) && (parent === undefined || !parent || v.parent === parent))
}
export const listName = (d: Data, list: string, code?: string | null) => (code ? (d.lists?.values.find(v => v.list === list && v.code === code)?.name ?? code) : '')

/**
 * A dropdown filled from a server value list (stock category, stock group, cost centre, brand, country, your own lists …).
 * "+ New …" at the bottom, for those allowed to add to the list, opens a small popup; the new value is saved to the list's
 * master and picked straight away, so the form is never left.
 */
export function ListSelect({ list, value, onChange, parent, testid, blank = 'Not set', noun, extra, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  list: string; value: string; onChange: (v: string) => void; parent?: string | null; testid?: string; blank?: string | false; /** What one value is called on this form, e.g. stock group. */ noun?: string
  /** Built-in [code, name] values the form always offered, kept in the list next to the master's own (e.g. countries of origin). */
  extra?: [string, string][]
}) {
  const { idx, serverAct } = useApp()
  const d = idx.data
  const def = listDef(d, list)
  // a currency also takes the currency master's symbol and decimal places (decimals follow the ISO code until changed)
  type Adding = { name: string; code: string; symbol?: string; decimals?: string; dpSet?: boolean }
  const [adding, setAddingState] = useState<Adding | null>(null)
  // closing the small popup puts the cursor back on this list (8 Dec)
  const selRef = useRef<HTMLSelectElement>(null)
  const setAdding = (v: Adding | null) => { setAddingState(v); if (!v) setTimeout(() => selRef.current?.focus(), 0) }
  const own = listValues(d, list, parent, value)
  const opts = extra ? [...own, ...extra.filter(([c]) => !own.some(v => v.code === c)).map(([code, name]) => ({ code, name, active: true }))] : own
  const label = (def?.label ?? list).toLowerCase()
  const one = noun ?? label.replace(/ies$/, 'y').replace(/s$/, '')
  const parentDef = def?.parent ? listDef(d, def.parent) : undefined
  const save = () => {
    if (!adding) return
    void serverAct(() => listValueOnServer(list, { name: adding.name, code: def?.enterCode ? adding.code : undefined, parent: def?.parent ? parent : undefined,
      ...(list === 'currency' ? { symbol: adding.symbol, decimals: Number(adding.decimals ?? currencyDp(adding.code.trim().toUpperCase())) } : {}) }), (r: ListValue) => listCreated(label, r.name))
      .then(r => { if (r) { setAdding(null); onChange(r.code) } })
  }
  return (
    <span className="ms-pick">
      <WrapSelect {...rest} selRef={selRef} value={value} data-testid={testid} title={def?.canCreate ? tf('Alt+C: add to {what}', { what: t(label) }) : undefined}
        onKeyDown={e => { if (e.altKey && e.code === 'KeyC' && def?.canCreate) { e.preventDefault(); setAdding({ name: '', code: '' }) } rest.onKeyDown?.(e) }}
        onChange={e => { if (e.target.value === NEW) setAdding({ name: e.target.dataset.typed?.trim() ?? '', code: '' }); else onChange(e.target.value) }}>
        {blank !== false && <option value="">{t(blank)}</option>}
        {/* "+ New …" at the top, under the blank line (or the first value, where there is no blank), so a long list never buries it (8 Dec) */}
        {(() => {
          const rows = opts.map(v => <option key={v.code} value={v.code}>{v.name}{v.code !== v.name ? ` (${v.code})` : ''}{v.active ? '' : ' (inactive)'}</option>)
          if (def?.canCreate) rows.splice(blank === false ? Math.min(1, rows.length) : 0, 0, <option key={NEW} value={NEW}>{newOptionText(one)}</option>)
          return rows
        })()}
      </WrapSelect>
      {adding && <Modal help={listHelpAt(list)} title={`New ${one}`} onClose={() => setAdding(null)} actions={<>
        <Btn onClick={() => setAdding(null)}>Cancel</Btn>
        <Btn variant="primary" disabled={!adding.name.trim() || (def?.enterCode && !adding.code.trim()) || (!!def?.parent && !parent)} onClick={save} data-testid={testid ? `${testid}-new-save` : 'lv-new-save'}>Add</Btn>
      </>}>
        <div className="form-grid flat" data-testid={testid ? `${testid}-new` : 'lv-new'}>
          {def?.enterCode && <Field label="Code" required hint={list === 'country' ? 'Two letters, e.g. OM' : list === 'currency' ? 'Three letters, e.g. EUR' : 'Short code, e.g. PRJ1'}>
            <input autoFocus value={adding.code} onChange={e => { const code = e.target.value.toUpperCase(); setAdding({ ...adding, code, ...(list === 'currency' && !adding.dpSet ? { decimals: String(currencyDp(code)) } : {}) }) }} data-testid={testid ? `${testid}-new-code` : 'lv-new-code'} /></Field>}
          <Field label="Name" required><input autoFocus={!def?.enterCode} value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} data-testid={testid ? `${testid}-new-name` : 'lv-new-name'} /></Field>
          {list === 'currency' && <>
            <Field label="Symbol"><input value={adding.symbol ?? ''} maxLength={8} onChange={e => setAdding({ ...adding, symbol: e.target.value })} data-testid={testid ? `${testid}-new-symbol` : 'lv-new-symbol'} /></Field>
            <Field label="Decimal places" required hint="2 for most currencies, 3 for KWD, BHD and OMR, 0 for JPY"><select value={adding.decimals ?? '2'}
              onChange={e => setAdding({ ...adding, decimals: e.target.value, dpSet: true })} data-testid={testid ? `${testid}-new-decimals` : 'lv-new-decimals'}>{[0, 1, 2, 3].map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
          </>}
          {parentDef && <p className="small muted">{parent ? `Under ${listName(d, parentDef.list, parent)}.` : `Choose the ${parentDef.label.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '')} first.`}</p>}
        </div>
      </Modal>}
    </span>
  )
}
