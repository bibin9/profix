/* CRM stage 4: suggestions with their reasons. One line each, one main step, and "Not now". Nothing shows while they are switched
   off or there is nothing to suggest, and a suggestion goes by itself once its next step is taken. */
import { useEffect, useRef, useState } from 'react'
import { BellOff, CalendarClock, FileText, Lightbulb } from 'lucide-react'
import { useApp } from '../lib/store'
import { activities } from '../lib/crm'
import { useServerRead } from '../lib/crmMessages'
import { t as tr, tCount, tf } from '../lib/i18n'
import { followOn, hideSuggestionOnServer, SUGGEST_TITLE, suggestionsOnServer, suggestSubject, suggestWhy, type Suggestion } from '../lib/suggestions'
import { fmtAED } from '../lib/util'
import { Badge, Section } from './ui'

const TONE = { quiet: 'red', repeat: 'teal', drop: 'amber', margin: 'amber', together: 'blue', pace: 'amber' } as const

/** Read again when a follow-up, a quotation or an order was added or closed. */
function useSuggestions(q: { customer?: string; deal?: string; who?: string }) {
  const { idx, server } = useApp(), d = idx.data, on = server && !!d.crmSetup?.suggestions
  const r = useServerRead(on ? () => suggestionsOnServer(q) : null, `sug:${on}:${JSON.stringify(q)}`), { reload } = r
  const sig = `${activities(d).filter(a => a.status === 'Open').length}:${d.quotations.length}:${d.salesOrders.length}`, was = useRef(sig)
  useEffect(() => { if (was.current !== sig) { was.current = sig; void reload() } }, [sig, reload])
  return { on, ...r }
}

function SuggestionList({ rows, named, reload }: { rows: Suggestion[]; /** the customer is said: on My Work */ named?: boolean; reload: () => Promise<void> }) {
  const { openDrawer, can, serverAct, busy } = useApp()
  const hide = async (s: Suggestion) => { if (await serverAct(() => hideSuggestionOnServer(s), r => tf('Hidden for {n} days, for you only.', { n: r.days })) !== undefined) await reload() }
  return <ul className="act-list" data-testid="sug-list">{rows.map(s => <li key={`${s.kind}:${s.id}`} className="act-item" data-testid={`sug-${s.kind}`}>
    <span className="act-ico"><Lightbulb size={14} /></span>
    <div className="act-body">
      <div>{named && <><button type="button" className="link" onClick={() => openDrawer({ kind: 'party', type: 'customers', id: s.customerId })}><b>{s.name}</b></button> </>}<Badge tone={TONE[s.kind]}>{tr(SUGGEST_TITLE[s.kind])}</Badge></div>
      <div className="muted small" data-testid="sug-why">{suggestWhy(s)}{followOn(s) && ` ${followOn(s)}.`}</div>
    </div>
    <span className="rem-acts">
      {can('crm', 'create') && <button type="button" className="link small" onClick={() => openDrawer({ kind: 'activity-new', type: 'Call', due: s.on, subject: suggestSubject(s), related: s.kind === 'pace' ? { kind: 'deal', id: s.id } : { kind: 'customer', id: s.customerId } })} data-testid="sug-plan"><CalendarClock size={13} /> {tr('Plan a call')}</button>}
      {(s.kind === 'repeat' || s.kind === 'together') && can('sales', 'create') && <button type="button" className="link small" onClick={() => openDrawer({ kind: 'quote-new', customerId: s.customerId, items: s.items?.map(i => ({ sku: i.sku, qty: i.qty })) })} data-testid="sug-quote"><FileText size={13} /> {tr('New quotation')}</button>}
      <button type="button" className="link small" disabled={busy} onClick={() => void hide(s)} data-testid="sug-hide"><BellOff size={13} /> {tr('Not now')}</button></span>
  </li>)}</ul>
}

/** On a customer or a deal. */
export function SuggestionPanel({ about }: { about: { kind: 'customer' | 'deal'; id: string } }) {
  const { can } = useApp(), { on, data, reload } = useSuggestions({ [about.kind]: about.id })
  if (!on || !can('crm', 'view') || !data?.rows.length) return null
  return <Section title="Suggestions"><div className="card pad" data-testid="sug-panel"><SuggestionList rows={data.rows} reload={reload} /></div></Section>
}

/** On My Work: the first three, the rest when asked for. */
export function WorkSuggestions({ who }: { who: string }) {
  const [all, setAll] = useState(false), { data, error, reload } = useSuggestions({ who })
  if (error) return <Section title="Suggestions"><p className="small neg">{error}</p></Section>
  if (!data) return null
  const rows = all ? data.rows : data.rows.slice(0, 3)
  return <Section title="Suggestions"><div data-testid="mw-suggestions">
    {!!data.soon?.customers && <p className="muted small" data-testid="sug-soon">{tf('Repeat orders expected in the next 30 days: about {amount}, from {customers}.', { amount: fmtAED(Math.round(Number(data.soon.amount))), customers: tCount(data.soon.customers, 'customer', 'customers') })}</p>}
    {!rows.length ? <p className="muted small">{tr('Nothing to suggest now.')}</p> : <div className="card pad"><SuggestionList rows={rows} named reload={reload} /></div>}
    {!all && data.rows.length > 3 && <button type="button" className="link small" onClick={() => setAll(true)} data-testid="sug-all">{tf('Show all {n}', { n: data.rows.length })}</button>}
    {all && data.more > 0 && <p className="muted small">{tf('{n} more show as these are done.', { n: data.more })}</p>}
  </div></Section>
}
