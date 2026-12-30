import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Plus, ChevronLeft, ChevronRight, CalendarClock, FileText, Search } from 'lucide-react'
import { useApp } from '../lib/store'
import { dealValue, moveDeal, convertDeal } from '../lib/engine'
import { convertDealOnServer, dealStageOnServer } from '../lib/server'
import { type Deal, type DealStage } from '../lib/types'
import { boardStages, isOpenStage, openStages, stageLabel, stageProb, stageWord, ownerWord } from '../lib/stages'
import { Badge, Btn, PageHeader } from '../components/ui'
import { DataTable } from '../components/DataTable'
import { useBranchName } from '../components/CrmFields'
import { dealQuietDays, dealTouched, isOwn, liveQuote } from '../lib/crm'
import { fmtFx } from '../lib/currency'
import { listComma, plainAttr, t, tf, tAttr } from '../lib/i18n'

type Show = 'all' | 'mine' | 'inactive' | 'late'
const VIEW_KEY = 'profix.pipeline.view'
const savedView = (): 'board' | 'list' => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'board' } catch { return 'board' } }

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
import { cx, daysBetween, fmtAED, fmtAEDShort, fmtDate, round2, shortDate, today } from '../lib/util'
import { customerStage } from '../lib/partyStage'

const initials = (n: string) => n.split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase()

export function Pipeline() {
  const { idx, act, openDrawer } = useApp()
  const [owner, setOwner] = useState('all')
  const [q, setQ] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<DealStage | null>(null)
  const owners = [...new Set(idx.data.deals.map(d => d.owner))].sort()
  const { user } = useApp(), branchName = useBranchName()
  const [show, setShow] = useState<Show>('all')
  const [view, setView] = useState<'board' | 'list'>(savedView)
  // PF8-007: while the stages are wider than the screen, the board itself takes the keyboard, so its arrows scroll it even with no deal in it
  const boardRef = useRef<HTMLDivElement>(null)
  const [boardWide, setBoardWide] = useState(false)
  useEffect(() => {
    const el = boardRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const check = () => setBoardWide(el.scrollWidth > el.clientWidth + 1)
    const ro = new ResizeObserver(check)
    ro.observe(el); check()
    return () => ro.disconnect()
  }, [view])
  const pickView = (v: 'board' | 'list') => { setView(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* private window: not kept */ } }
  const deals = useMemo(() => idx.data.deals.filter(d => (owner === 'all' || d.owner === owner) &&
    (show === 'all' || (show === 'mine' ? isOwn(d, user) || !!d.members?.includes(user.id) : show === 'inactive' ? dealQuietDays(idx.data, d) > 0 : isOpenStage(d.stage) && d.expectedClose < today())) &&
    (!q.trim() || `${d.no} ${d.title} ${idx.customers.get(d.customerId)?.name}`.toLowerCase().includes(q.trim().toLowerCase()))), [idx, owner, q, show, user])
  const open = deals.filter(d => isOpenStage(d.stage))
  const openValue = open.reduce((s, d) => s + dealValue(d), 0)
  const weighted = open.reduce((s, d) => s + dealValue(d) * stageProb(idx.data, d.stage), 0)
  // the columns: the company's own stages (CRM Settings), then Won and Lost
  const columns = boardStages(idx.data), named = (k?: DealStage) => stageWord(columns.find(c => c.key === k)?.label ?? '')
  const won = deals.filter(d => d.stage === 'Won'), lost = deals.filter(d => d.stage === 'Lost')
  const winRate = won.length + lost.length ? won.length / (won.length + lost.length) : 0
  const { can, server, serverAct } = useApp()
  const multi = server && idx.data.branches.length > 1
  const rows = view === 'list' ? deals.map(d => { const v = dealValue(d), quiet = dealQuietDays(idx.data, d)
    return { _id: d.id, no: d.no, title: d.title, customer: idx.customers.get(d.customerId)?.name ?? '', key: d.stage, stage: stageWord(stageLabel(idx.data, d.stage)), value: v, cur: d.fx ? fmtFx(round2(v / d.fx.rate), d.fx.currency) : '', weighted: isOpenStage(d.stage) ? round2(v * stageProb(idx.data, d.stage)) : 0,
      close: d.expectedClose, late: isOpenStage(d.stage) && d.expectedClose < today(), owner: d.owner, branch: branchName(d.branchId), next: d.nextStep ?? '', quote: idx.data.quotations.find(x => x.id === d.quoteId)?.no ?? '', touched: dealTouched(idx.data, d), quiet } }) : []
  const move = (d: Deal, stage: DealStage) => { if (!can('crm', 'post')) return; if (d.stage !== stage) { if (server) { if (!d.soId) void serverAct(() => dealStageOnServer(d.id, stage), tf('{no} moved to {stage}.', { no: d.no, stage: named(stage) })) } else act(x => moveDeal(x, d.id, stage), tf('{no} moved to {stage}.', { no: d.no, stage: named(stage) })) } }

  return (
    <div>
      <PageHeader title="Sales Pipeline" subtitle={<span className="muted">Drag deals between stages, or use the arrows. Won deals convert into sales orders.</span>}
        actions={<Btn perm={['crm', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'deal-new' })} data-testid="new-deal">New deal</Btn>} />
      <div className="pipe-kpis">
        <div><span>{t('Open pipeline')}</span><b data-testid="pipe-open">{fmtAED(openValue)}</b><small>{tf('{n} open deals', { n: open.length })}</small></div>
        <div><span>{t('Weighted forecast')}</span><b>{fmtAED(weighted)}</b><small>{t('Value × stage probability')}</small></div>
        <div><span>{stageWord('Won')}</span><b>{fmtAED(won.reduce((s, d) => s + dealValue(d), 0))}</b><small>{tf('{n} deals · {m} awaiting sales order', { n: won.length, m: won.filter(d => !d.soId).length })}</small></div>
        <div><span>{t('Win rate')}</span><b>{Math.round(winRate * 100)}%</b><small>{tf('{n} won · {m} lost', { n: won.length, m: lost.length })}</small></div>
      </div>
      <div className="toolbar slim">
        <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Filter deals…')} aria-label={tAttr('Filter deals')} /></label>
        <label className="tf inline"><span>{t('Owner')}</span><select value={owner} onChange={e => setOwner(e.target.value)}><option value="all">{t('Everyone')}</option>{owners.map(o => <option key={o}>{o}</option>)}</select></label>
        <label className="tf inline"><span>{t('Show')}</span><select value={show} onChange={e => setShow(e.target.value as Show)} data-testid="pipe-show"><option value="all">{t('All deals')}</option><option value="mine">{t('Mine and those I work on')}</option><option value="inactive">{tf('Inactive for {n} days or more', { n: idx.data.crmSetup?.inactiveDays ?? 14 })}</option><option value="late">{t('Past the expected close')}</option></select></label>
        <div className="seg" role="tablist" aria-label={t('View')}>{([['board', 'Board'], ['list', 'List']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => pickView(k)} data-testid={`pipe-view-${k}`}>{t(l)}</button>)}</div>
        <span className="chips-count">{tf('Values exclude VAT · probability: {list}', { list: openStages(idx.data).map(s => `${stageWord(s.label)} ${s.probability}%`).join(listComma()) })}</span>
      </div>
      {view === 'list' && <div className="card table-card" data-testid="deal-list"><DataTable rows={rows} onRowClick={r => openDrawer({ kind: 'deal', id: String(r._id) })} rowName={r => String(r.no)} empty={<span>{t('No deals here. Change the filters, or add one with New deal.')}</span>}
        cols={[{ key: 'no', label: 'Deal' }, { key: 'title', label: 'Title' }, { key: 'customer', label: 'Customer' },
          { key: 'stage', label: 'Stage', render: r => <Badge tone={r.key === 'Won' ? 'green' : r.key === 'Lost' ? 'red' : 'blue'}>{String(r.stage)}</Badge> },
          { key: 'value', label: 'Value', type: 'aed', total: true, render: r => <>{fmtAED(Number(r.value))}{r.cur ? <span className="muted small nowrap"> {String(r.cur)}</span> : null}</> }, { key: 'weighted', label: 'Weighted', type: 'aed', total: true },
          { key: 'close', label: 'Expected close', type: 'date', render: r => <span className={r.late ? 'neg' : ''}>{fmtDate(String(r.close))}</span> }, { key: 'owner', label: 'Owner' }, ...(multi ? [{ key: 'branch', label: 'Branch' }] : []),
          { key: 'next', label: 'Next step' }, { key: 'quote', label: 'Quotation' },
          { key: 'touched', label: 'Last activity', type: 'date', render: r => <>{fmtDate(String(r.touched))}{Number(r.quiet) > 0 && <> <Badge tone="amber">{tf('{n} days quiet', { n: Number(r.quiet) })}</Badge></>}</> }]} /></div>}
      {view === 'board' && <div className="board" ref={boardRef} tabIndex={boardWide ? 0 : undefined} data-testid="pipe-board" style={{ '--cols': columns.length } as CSSProperties} role="list" aria-label={t('Pipeline stages')}>
        {columns.map(({ key: stage, label }, ci) => {
          const col = deals.filter(d => d.stage === stage).sort((a, b) => a.expectedClose.localeCompare(b.expectedClose))
          const total = col.reduce((s, d) => s + dealValue(d), 0)
          return (
            <section key={stage} role="listitem" className={cx('col', `col-${stage.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, over === stage && 'col-over')} data-testid={`stage-${stage}`} aria-label={plainAttr(tf('{stage}: {n} deals', { stage: stageWord(label), n: col.length }))}
              onDragOver={e => { e.preventDefault(); setOver(stage) }} onDragLeave={() => setOver(o => (o === stage ? null : o))}
              onDrop={e => { e.preventDefault(); setOver(null); const d = idx.data.deals.find(x => x.id === (dragId ?? e.dataTransfer.getData('text/plain'))); if (d) move(d, stage); setDragId(null) }}>
              <header className="col-head">
                <div className="col-title"><b>{stageWord(label)}</b><span className="col-count">{col.length}</span></div>
                <div className="col-total" data-testid={`total-${stage}`}>{fmtAEDShort(total)}</div>
                {isOpenStage(stage) && <div className="col-sub">{tf('{pct}% · weighted {amt}', { pct: Math.round(stageProb(idx.data, stage) * 100), amt: fmtAEDShort(total * stageProb(idx.data, stage)) })}</div>}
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
                      onClick={() => openDrawer({ kind: 'deal', id: d.id })} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) openDrawer({ kind: 'deal', id: d.id }) }}>
                      <div className="deal-top"><span className="deal-no">{d.no}</span><span className="avatar" title={plainAttr(ownerWord(d.owner))}>{initials(d.owner)}</span></div>
                      <div className="deal-title">{d.title}</div>
                      <div className="deal-cust">{cust?.name}{cust && customerStage(cust) !== 'Customer' ? <span className="muted"> · {t(customerStage(cust))}</span> : null}</div>
                      <div className="deal-foot">
                        <b className="deal-value">{fmtAED(dealValue(d))}</b>
                        <span className={cx('deal-date', late && 'neg')} title={tAttr('Expected close')}><CalendarClock size={12} /> {shortDate(d.expectedClose)}{late ? ` · ${tf('{n}d late', { n: daysBetween(d.expectedClose, today()) })}` : ''}</span>
                      </div>
                      {dealQuietDays(idx.data, d) > 0 && <div className="deal-quiet"><Badge tone="amber">{tf('Inactive for {n} days', { n: dealQuietDays(idx.data, d) })}</Badge></div>}
                      {d.stage === 'Won' && (d.soId
                        ? <button className="link small" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'so', id: d.soId! }) }}>{tf('{no} created', { no: idx.data.salesOrders.find(s => s.id === d.soId)?.no ?? '' })}</button>
                        : liveQuote(idx.data, d) ? <button className="link small" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'quote', id: d.quoteId! }) }}>{tf('Open {no}', { no: liveQuote(idx.data, d)!.no })}</button>
                        : <Btn perm={['crm', 'post']} size="sm" variant="primary" icon={<FileText size={14} />} data-testid={`convert-${d.no}`} onClick={e => { e.stopPropagation(); if (server) { void serverAct(() => convertDealOnServer({ id: d.id, customerId: d.customerId, wh: d.wh, lines: d.lines }), r => `${d.no} converted into sales order ${r.docNo}.`).then(r => { if (r) openDrawer({ kind: 'so', id: r.id }) }); return } let id = ''; if (act(x => { id = convertDeal(x, d.id).id }, `${d.no} converted into a sales order.`)) openDrawer({ kind: 'so', id }) }}>Create sales order</Btn>)}
                      {!d.soId && <div className="deal-move" onClick={e => e.stopPropagation()}>
                        <button className="icon-btn" aria-label={plainAttr(tf('Move {no} back to {stage}', { no: d.no, stage: stageWord(back?.label ?? '') }))} disabled={!back} onClick={() => back && move(d, back.key)}><ChevronLeft size={15} /></button>
                        <button className="icon-btn" aria-label={plainAttr(tf('Move {no} forward to {stage}', { no: d.no, stage: stageWord(fwd?.label ?? '') }))} disabled={!fwd} onClick={() => fwd && move(d, fwd.key)} data-testid={`fwd-${d.no}`}><ChevronRight size={15} /></button>
                      </div>}
                    </article>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>}
    </div>
  )
}
