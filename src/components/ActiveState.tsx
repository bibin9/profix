import { useState } from 'react'
import { Power, EyeOff } from 'lucide-react'
import { useApp } from '../lib/store'
import { setActiveOnServer } from '../lib/server'
import { Badge, Btn, Modal } from './ui'
import { t, tf } from '../lib/i18n'

type Kind = 'items' | 'customers' | 'suppliers'
const PERM = { items: ['inventory', 'create'], customers: ['crm', 'create'], suppliers: ['crm', 'create'] } as const
const one = { items: 'item', customers: 'customer', suppliers: 'supplier' }

/** Server mode: switch an item, customer or supplier off (or on again), from its own screen. */
export function ActiveToggle({ kind, id, name, inactive, merged }: { kind: Kind; id: string; name: string; inactive?: boolean; /** merged into another customer: it stays inactive */ merged?: boolean }) {
  const { server, serverAct, can } = useApp()
  const [ask, setAsk] = useState(false)
  if (!server) return null
  const [m, a] = PERM[kind]
  const may = can(m, a) || (kind === 'customers' && can('sales', 'create')) || (kind === 'suppliers' && can('procurement', 'create'))
  if (inactive) return <>{<Badge tone="amber">Inactive</Badge>}{may && !merged && <Btn icon={<Power size={15} />} onClick={() => void serverAct(() => setActiveOnServer(kind, id, true), `${name} is active again.`)} data-testid="active-on">Make active</Btn>}</>
  if (!may) return null
  return <>
    <Btn icon={<EyeOff size={15} />} onClick={() => setAsk(true)} data-testid="active-off">Make inactive</Btn>
    {ask && <Modal ask title={`Make ${name} inactive?`} onClose={() => setAsk(false)} actions={<>
      <Btn onClick={() => setAsk(false)}>Cancel</Btn>
      <Btn variant="primary" data-testid="active-off-confirm" onClick={() => void serverAct(() => setActiveOnServer(kind, id, false), `${name} is inactive. It no longer shows in lists or on new documents.`).then(r => { if (r !== undefined) setAsk(false) })}>Make inactive</Btn></>}>
      <p className="small">The {one[kind]} leaves the {one[kind]} list and can't be picked on new documents. Its history stays: old documents, ledgers and reports still show it{kind === 'items' ? ', and any stock it has stays counted' : ', and open balances can still be paid'}. You can make it active again at any time from the Inactive list.</p>
    </Modal>}
  </>
}

/** Server mode: the inactive ones of a master list, in a popup, to open or switch back on. */
export function InactiveList({ kind }: { kind: Kind }) {
  const { server, data, openDrawer, serverAct, can } = useApp()
  const [open, setOpen] = useState(false)
  if (!server) return null
  const rows = (kind === 'items' ? data.inactiveItems : kind === 'customers' ? data.inactiveCustomers : data.inactiveSuppliers) ?? []
  if (!rows.length) return null
  const [m, a] = PERM[kind]
  const may = can(m, a) || (kind === 'customers' && can('sales', 'create')) || (kind === 'suppliers' && can('procurement', 'create'))
  const key = (r: (typeof rows)[number]) => 'sku' in r ? r.sku : r.id
  const label = (r: (typeof rows)[number]) => 'sku' in r ? `${r.sku} · ${r.name}` : `${r.code} · ${r.name}`
  return <>
    <Btn icon={<EyeOff size={16} />} onClick={() => setOpen(true)} data-testid="inactive-list">{tf('Inactive ({n})', { n: rows.length })}</Btn>
    {open && <Modal title={t(`Inactive ${kind}`)} onClose={() => setOpen(false)} actions={<Btn onClick={() => setOpen(false)}>Close</Btn>}>
      <p className="small muted">{t('Not shown in lists or on new documents. Their history and reports are unchanged.')}</p>
      <div data-testid="inactive-rows">{rows.map(r => <div key={key(r)} className="wh-row">
        <button className="link" onClick={() => { setOpen(false); openDrawer('sku' in r ? { kind: 'item', sku: r.sku } : { kind: 'party', type: kind as 'customers' | 'suppliers', id: r.id }) }}>{label(r)}</button>
        {'mergedInto' in r && r.mergedInto ? <span className="muted small">{tf('Merged into {name}', { name: data.customers.concat(data.inactiveCustomers ?? []).find(c => c.id === r.mergedInto)?.name ?? '' })}</span> : may && <Btn size="sm" onClick={() => void serverAct(() => setActiveOnServer(kind, key(r), true), `${r.name} is active again.`)} data-testid={`inactive-on-${key(r)}`}>Make active</Btn>}
      </div>)}</div>
    </Modal>}
  </>
}
