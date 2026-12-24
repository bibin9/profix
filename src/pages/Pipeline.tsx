import { useMemo, useState, type CSSProperties } from 'react'
import { Plus, ChevronLeft, ChevronRight, CalendarClock, FileText, Search } from 'lucide-react'
import { useApp } from '../lib/store'
import { dealValue, moveDeal, convertDeal } from '../lib/engine'
import { convertDealOnServer, dealStageOnServer } from '../lib/server'
import { type Deal, type DealStage } from '../lib/types'
import { boardStages, isOpenStage, openStages, stageProb } from '../lib/stages'
import { Btn, PageHeader } from '../components/ui'
import { t } from '../lib/i18n'

/* a small picture and a hint for an empty stage (graphics review 11 Dec: "Drop a deal here alone looks unfinished") */
const STAGE_HINT: Record<string, string | undefined> = {
  Lead: 'New interest from a customer starts here.',
  Qualified: 'Move a lead here once the need and budget are clear.',
  Proposal: 'Deals with a quotation sent sit here.',
  Negotiation: 'Price or terms under discussion.',
  Won: 'Accepted deals land here and become orders.',
  Lost: 'Deals that did not go ahead, with the reason.',
}
function StageArt({ stage }: { stage: DealStage }) {
  const won = stage === 'Won', lost = stage === 'Lost'
  return (
    <svg className="col-art" width="44" height="36" viewBox="0 0 44 36" aria-hidden>
      <rect x="6" y="6" width="32" height="24" rx="5" className="col-art-card" />
      <rect x="11" y="12" width="16" height="3" rx="1.5" className="col-art-line" />
      <rect x="11" y="18" width="10" height="3" rx="1.5" className="col-art-line" />
      {won ? <path d="M27 19 l3 3 l6 -7" className="col-art-mark ok" /> : lost ? <path d="M28 15 l7 7 M35 15 l-7 7" className="col-art-mark no" /> : <circle cx="32" cy="20" r="3.5" className="col-art-dot" />}
    </svg>
  )
}
import { cx, daysBetween, fmtAED, fmtAEDShort, shortDate, today } from '../lib/util'
import { customerStage } from '../lib/partyStage'

const initials = (n: string) => n.split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase()

export function Pipeline() {
  const { idx, act, openDrawer } = useApp()
  const [owner, setOwner] = useState('all')
  const [q, setQ] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<DealStage | null>(null)
  const owners = [...new Set(idx.data.deals.map(d => d.owner))].sort()
  const deals = useMemo(() => idx.data.deals.filter(d => (owner === 'all' || d.owner === owner) &&
    (!q.trim() || `${d.no} ${d.title} ${idx.customers.get(d.customerId)?.name}`.toLowerCase().includes(q.trim().toLowerCase()))), [idx, owner, q])
  const open = deals.filter(d => isOpenStage(d.stage))
  const openValue = open.reduce((s, d) => s + dealValue(d), 0)
  const weighted = open.reduce((s, d) => s + dealValue(d) * stageProb(idx.data, d.stage), 0)
  // the columns: the company's own stages (CRM Settings), then Won and Lost
  const columns = boardStages(idx.data), named = (k?: DealStage) => columns.find(c => c.key === k)?.label ?? ''
  const won = deals.filter(d => d.stage === 'Won'), lost = deals.filter(d => d.stage === 'Lost')
  const winRate = won.length + lost.length ? won.length / (won.length + lost.length) : 0
  const { can, server, serverAct } = useApp()
  const move = (d: Deal, stage: DealStage) => { if (!can('crm', 'post')) return; if (d.stage !== stage) { if (server) { if (!d.soId) void serverAct(() => dealStageOnServer(d.id, stage), `${d.no} moved to ${named(stage)}.`) } else act(x => moveDeal(x, d.id, stage), `${d.no} moved to ${named(stage)}.`) } }

  return (
    <div>
      <PageHeader title="Sales Pipeline" subtitle={<span className="muted">Drag deals between stages, or use the arrows. Won deals convert into sales orders.</span>}
        actions={<Btn perm={['crm', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'deal-new' })} data-testid="new-deal">New deal</Btn>} />
      <div className="pipe-kpis">
        <div><span>Open pipeline</span><b data-testid="pipe-open">{fmtAED(openValue)}</b><small>{open.length} open deals</small></div>
        <div><span>Weighted forecast</span><b>{fmtAED(weighted)}</b><small>Value × stage probability</small></div>
        <div><span>Won</span><b>{fmtAED(won.reduce((s, d) => s + dealValue(d), 0))}</b><small>{won.length} deals · {won.filter(d => !d.soId).length} awaiting sales order</small></div>
        <div><span>Win rate</span><b>{Math.round(winRate * 100)}%</b><small>{won.length} won · {lost.length} lost</small></div>
      </div>
      <div className="toolbar slim">
        <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter deals…" aria-label="Filter deals" /></label>
        <label className="tf inline"><span>Owner</span><select value={owner} onChange={e => setOwner(e.target.value)}><option value="all">Everyone</option>{owners.map(o => <option key={o}>{o}</option>)}</select></label>
        <span className="chips-count">Values exclude VAT · probability: {openStages(idx.data).map(s => `${s.label} ${s.probability}%`).join(', ')}</span>
      </div>
      <div className="board" style={{ '--cols': columns.length } as CSSProperties} role="list" aria-label="Pipeline stages">
        {columns.map(({ key: stage, label }, ci) => {
          const col = deals.filter(d => d.stage === stage).sort((a, b) => a.expectedClose.localeCompare(b.expectedClose))
          const total = col.reduce((s, d) => s + dealValue(d), 0)
          return (
            <section key={stage} role="listitem" className={cx('col', `col-${stage.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, over === stage && 'col-over')} data-testid={`stage-${stage}`} aria-label={`${label}: ${col.length} deals`}
              onDragOver={e => { e.preventDefault(); setOver(stage) }} onDragLeave={() => setOver(o => (o === stage ? null : o))}
              onDrop={e => { e.preventDefault(); setOver(null); const d = idx.data.deals.find(x => x.id === (dragId ?? e.dataTransfer.getData('text/plain'))); if (d) move(d, stage); setDragId(null) }}>
              <header className="col-head">
                <div className="col-title"><b>{label}</b><span className="col-count">{col.length}</span></div>
                <div className="col-total" data-testid={`total-${stage}`}>{fmtAEDShort(total)}</div>
                {isOpenStage(stage) && <div className="col-sub">{Math.round(stageProb(idx.data, stage) * 100)}% · weighted {fmtAEDShort(total * stageProb(idx.data, stage))}</div>}
              </header>
              <div className="col-body">
                {col.length === 0 && <div className="col-empty" data-testid={`col-empty-${stage}`}><StageArt stage={stage} /><span>{t('Drop a deal here')}</span><small>{t(STAGE_HINT[stage] ?? 'Move a deal here when it reaches this stage.')}</small></div>}
                {col.map(d => {
                  const cust = idx.customers.get(d.customerId)
                  const late = isOpenStage(d.stage) && d.expectedClose < today()
                  const back = columns[ci - 1], fwd = columns[ci + 1]
                  return (
                    <article key={d.id} className={cx('deal', dragId === d.id && 'dragging', d.soId && 'closed')} draggable={!d.soId} data-testid={`deal-${d.no}`}
                      onDragStart={e => { setDragId(d.id); e.dataTransfer.setData('text/plain', d.id); e.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => { setDragId(null); setOver(null) }}
                      onClick={() => openDrawer({ kind: 'deal', id: d.id })} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') openDrawer({ kind: 'deal', id: d.id }) }}>
                      <div className="deal-top"><span className="deal-no">{d.no}</span><span className="avatar" title={d.owner}>{initials(d.owner)}</span></div>
                      <div className="deal-title">{d.title}</div>
                      <div className="deal-cust">{cust?.name}{cust && customerStage(cust) !== 'Customer' ? <span className="muted"> · {customerStage(cust)}</span> : null}</div>
                      <div className="deal-foot">
                        <b className="deal-value">{fmtAED(dealValue(d))}</b>
                        <span className={cx('deal-date', late && 'neg')} title="Expected close"><CalendarClock size={12} /> {shortDate(d.expectedClose)}{late ? ` · ${daysBetween(d.expectedClose, today())}d late` : ''}</span>
                      </div>
                      {d.stage === 'Won' && (d.soId
                        ? <button className="link small" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'so', id: d.soId! }) }}>{idx.data.salesOrders.find(s => s.id === d.soId)?.no} created</button>
                        : <Btn perm={['crm', 'post']} size="sm" variant="primary" icon={<FileText size={14} />} data-testid={`convert-${d.no}`} onClick={e => { e.stopPropagation(); if (server) { void serverAct(() => convertDealOnServer({ id: d.id, customerId: d.customerId, wh: d.wh, lines: d.lines }), r => `${d.no} converted into sales order ${r.docNo}.`).then(r => { if (r) openDrawer({ kind: 'so', id: r.id }) }); return } let id = ''; if (act(x => { id = convertDeal(x, d.id).id }, `${d.no} converted into a sales order.`)) openDrawer({ kind: 'so', id }) }}>Create sales order</Btn>)}
                      {!d.soId && <div className="deal-move" onClick={e => e.stopPropagation()}>
                        <button className="icon-btn" aria-label={`Move ${d.no} back to ${back?.label ?? ''}`} disabled={!back} onClick={() => back && move(d, back.key)}><ChevronLeft size={15} /></button>
                        <button className="icon-btn" aria-label={`Move ${d.no} forward to ${fwd?.label ?? ''}`} disabled={!fwd} onClick={() => fwd && move(d, fwd.key)} data-testid={`fwd-${d.no}`}><ChevronRight size={15} /></button>
                      </div>}
                    </article>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
