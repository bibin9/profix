/* CRM › Forecast & Targets, and CRM › Lead Scoring & Assignment. */
import { getLang, plainAttr, tAttr } from '../lib/i18n'
import { WrapSelect } from '../components/MasterSelect'
import { useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Gauge, Pencil, Plus, Route, Save, Target, TrendingUp, Trophy, Users } from 'lucide-react'
import { useApp } from '../lib/store'
import { committedWords, isCommitted, openStages, ownerWord, stageShown, stageWord } from '../lib/stages'
import { leadRoutingOnServer, salesTargetOnServer } from '../lib/server'
import { CRM_OWNERS, LEAD_INDUSTRIES, LEAD_SOURCES, leads } from '../lib/crm'
import { copyTargets, forecast, leadScore, loadByOwner, monthsFrom, routing, saveRouting, setTarget, targetFor, type LeadRule, type RoutingMode } from '../lib/crmplus'
import { gradeTone } from '../drawers/Crm'
import { NO_BRANCH, NO_TEAM, rollUp, type RollBy } from '../lib/goals'
import { GoalsSection } from './crm/Goals'
import { DataTable } from '../components/DataTable'
import { Btn, Modal, PageHeader, Section, Badge, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtAED, monthYear, today, uid } from '../lib/util'
import { t as tr, tf } from '../lib/i18n'

// 27 Dec: an Arabic screen names the month in Arabic ("ديسمبر 2026"); English stays "December 2026"
const monthLabel = (m: string) => getLang() === 'ar' ? monthYear(m) : new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
/** 27 Dec: a reason in a lead's score in the screen's language ("Rated Warm" is "التقييم: دافئ"); English is as it was. */
const scoreWords = (label: string) => {
  if (getLang() !== 'ar') return label
  let m = /^Rated (.+)$/.exec(label); if (m) return tf('Rated {rating}', { rating: tr(m[1]!) })
  m = /^Came by (.+)$/.exec(label); if (m) return tf('Came by {source}', { source: tr(m[1]!) })
  m = /^Estimated value AED (.+)$/.exec(label); if (m) return tf('Estimated value AED {n}', { n: m[1]! })
  m = /^(\d+) calls? or meetings? held$/.exec(label); if (m) return tf('Calls or meetings held: {n}', { n: m[1]! })
  return tr(label === 'Email and phone both known' ? 'Both email and phone known' : label)
}
const pctText = (p: number | null) => (p === null ? tr('no target') : `${Math.round(p * 100)}%`)

/* ================= Forecast & Targets ================= */
export function ForecastPage() {
  const { idx, act, user, busy, can, openDrawer, server, serverAct } = useApp()
  const d = idx.data
  const m0 = today().slice(0, 7)
  const months = monthsFrom(m0, 4)
  const prevM = (() => { const [y, mm] = m0.split('-').map(Number); const t = new Date(Date.UTC(y, mm - 2, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}` })()
  const [month, setMonth] = useState(m0)
  const [edit, setEdit] = useState<Record<string, string> | null>(null)
  const teams = d.salesGoalTeams ?? [], [by, setBy] = useState<RollBy>('owner')
  const people = forecast(d, month), rows = by === 'owner' ? people : rollUp(d, month, by, teams)
  const tot = people.reduce((s, r) => ({ target: s.target + r.target, won: s.won + r.won, commit: s.commit + r.commit, best: s.best + r.best, weighted: s.weighted + r.weighted }), { target: 0, won: 0, commit: 0, best: 0, weighted: 0 })
  // one set of targets (CRM stage 0): on the server they are the salesmen's own, the same as in Sales Performance, set with the same right
  const sellers = (d.salesmen ?? []).filter(s => s.active !== false)
  const canEdit = server ? can('sales', 'create') && can('sales', 'post') : can('crm', 'post')
  const owners = server ? sellers.map(s => s.name) : [...new Set([...CRM_OWNERS(d), ...people.map(r => r.owner)])].sort()
  const startEdit = () => setEdit(Object.fromEntries(owners.map(o => [o, String(targetFor(d, o, month) || '')])))
  const sellerId = (name: string) => sellers.find(s => s.name === name)!.id
  const saveOnServer = async () => {
    const jobs = Object.entries(edit!).filter(([o, v]) => Number(v || 0) !== targetFor(d, o, month))
    if (await serverAct(async () => { for (const [o, v] of jobs) await salesTargetOnServer(sellerId(o), month, Number(v || 0)); return jobs.length }, `Targets for ${monthLabel(month)} saved.`) !== undefined) setEdit(null)
  }
  const copyOnServer = () => {
    // a month that already has a target of its own keeps it
    const jobs = sellers.flatMap(s => { const amount = targetFor(d, s.name, month); return amount ? later.filter(m => !(d.salesmanTargets ?? []).some(t => t.salesmanId === s.id && t.month === m)).map(m => [s.id, m, amount] as const) : [] })
    void serverAct(async () => { for (const [id, m, v] of jobs) await salesTargetOnServer(id, m, v); return jobs.length }, copied(jobs.length))
  }
  const copied = (n: number) => n ? `${n} targets copied to the next 3 months (months that already had a target kept theirs).` : 'The next 3 months already have targets: nothing to copy.'
  const saveAll = () => { if (edit && server) { void saveOnServer(); return } if (edit && act(dd => { for (const [o, v] of Object.entries(edit)) if (v !== '' || targetFor(dd, o, month)) setTarget(dd, o, month, Number(v || 0), user.id) }, `Targets for ${monthLabel(month)} saved.`)) setEdit(null) }
  const later = monthsFrom(month, 4).slice(1)
  const [sel, setSel] = useState<string | null>(null)
  const selRow = rows.find(r => r.owner === sel)

  return (
    <div>
      <PageHeader title="Forecast & Targets" subtitle={<span className="muted">A monthly sales target for each salesperson, and how the month is shaping up: what is already won, what is committed (deals in a stage marked as committed, closing this month), the best case (every open deal closing this month) and the weighted pipeline (each deal times its stage probability).</span>}
        actions={<>
          <label className="tf inline"><span>{tr('Month')}</span><select value={month} onChange={e => { setMonth(e.target.value); setEdit(null); setSel(null) }} data-testid="fc-month">{[prevM, ...months].map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>
          {canEdit && !edit && <Btn variant="primary" icon={<Target size={16} />} onClick={startEdit} data-testid="fc-set-targets">Set targets</Btn>}
          {canEdit && !edit && <Btn icon={<Copy size={16} />} disabled={busy} onClick={() => { if (server) { copyOnServer(); return } let n = 0; act(dd => { n = copyTargets(dd, month, later, user.id) }, () => copied(n)) }} data-testid="fc-copy">Copy to next 3 months</Btn>}
        </>} />
      <div className="kpis kpis-4" data-testid="fc-kpis">
        <Kpi icon={<Target size={18} />} label="Team target" value={fmtAED(tot.target)} sub={monthLabel(month)} />
        <Kpi icon={<Trophy size={18} />} label="Won so far" value={fmtAED(tot.won)} sub={tot.target ? tf('{pct}% of target', { pct: Math.round(tot.won / tot.target * 100) }) : 'no target set'} tone={tot.target && tot.won >= tot.target ? 'green' : 'teal'} />
        <Kpi icon={<TrendingUp size={18} />} label="Won + committed" value={fmtAED(tot.won + tot.commit)} sub={tf('if every {stage} deal closes', { stage: (getLang() === 'ar' ? openStages(d).filter(x => x.committed).map(x => stageWord(x.label)).join(' و') : committedWords(d)) || tr('committed') })} />
        <Kpi icon={<Gauge size={18} />} label="Gap to target" value={fmtAED(Math.max(0, tot.target - tot.won))} sub={tf('weighted pipeline {amt}', { amt: fmtAED(tot.weighted) })} tone={tot.target - tot.won > tot.weighted ? 'amber' : 'teal'} />
      </div>

      {edit && <Section title={tf('Targets for {month}', { month: monthLabel(month) })} actions={<><Btn variant="primary" disabled={busy} icon={<Save size={14} />} onClick={saveAll} data-testid="fc-save">Save targets</Btn><Btn onClick={() => setEdit(null)}>Cancel</Btn></>}>
        <p className="small muted">{tr('The amount each salesperson should win this month, before VAT. Leave a box empty for someone with no target.')}</p>
        <div className="form-grid" data-testid="fc-target-form">{owners.map(o => <Field key={o} label={o} helpId="sales-target-person" help={tf('What {name} should win this month, before VAT. The forecast compares their won deals with it. Leave empty for no target.', { name: o })}><input inputMode="decimal" value={edit[o] ?? ''} onChange={e => setEdit({ ...edit, [o]: e.target.value })} data-testid={`fc-target-${o}`} /></Field>)}</div>
      </Section>}

      <Section title={by === 'team' ? tf('{month} by team', { month: monthLabel(month) }) : by === 'branch' ? tf('{month} by branch', { month: monthLabel(month) }) : tf('{month} by salesperson', { month: monthLabel(month) })}
        actions={(teams.length > 0 || d.branches.length > 1) && <div className="seg" role="tablist" aria-label={tr('Show by')}>{([['owner', 'Salesperson'], ...(teams.length ? [['team', 'Team']] : []), ...(d.branches.length > 1 ? [['branch', 'Branch']] : [])] as [RollBy, string][]).map(([k, l]) => <button key={k} role="tab" aria-selected={by === k} className={`seg-btn${by === k ? ' on' : ''}`} onClick={() => { setBy(k); setSel(null) }} data-testid={`fc-by-${k}`}>{tr(l)}</button>)}</div>}>
        <div data-testid="fc-table"><DataTable tools cols={[
          { key: 'owner', label: by === 'team' ? 'Team' : by === 'branch' ? 'Branch' : 'Salesperson', render: r => by !== 'owner' && (r.owner === NO_TEAM || r.owner === NO_BRANCH) ? tr(String(r.owner)) : String(r.owner) }, { key: 'target', label: 'Target', type: 'aed', total: true }, { key: 'won', label: 'Won', type: 'aed', total: true },
          { key: 'bar', label: 'Progress', render: r => <div className={`fc-bar${Number(r.won) >= Number(r.target) && Number(r.target) > 0 ? ' done' : ''}`} title={plainAttr(tf('won {pct}; with committed deals {with}%', { pct: pctText(r.pct as number | null), with: Number(r.target) ? Math.round((Number(r.won) + Number(r.commit)) / Number(r.target) * 100) : 0 }))}>
            <i className="w" style={{ width: `${Math.min(100, Number(r.target) ? (Number(r.won) + Number(r.commit)) / Number(r.target) * 100 : 0)}%` }} /><i style={{ width: `${Math.min(100, Number(r.target) ? Number(r.won) / Number(r.target) * 100 : 0)}%` }} /></div> },
          { key: 'pctT', label: '% of target', render: r => <Badge tone={r.pct === null ? 'neutral' : Number(r.pct) >= 1 ? 'green' : Number(r.pct) >= 0.6 ? 'teal' : 'amber'}>{pctText(r.pct as number | null)}</Badge> },
          { key: 'commit', label: 'Committed', type: 'aed', total: true }, { key: 'best', label: 'Best case', type: 'aed', total: true }, { key: 'weighted', label: 'Weighted', type: 'aed', total: true },
          { key: 'gap', label: 'Still to win', type: 'aed', total: true },
        ]} rows={rows.map(r => ({ _id: r.owner, ...r, deals: r.deals.length }))} onRowClick={r => setSel(String(r._id))} rowName={r => String(r.owner)}
          empty="No deals or targets for this month. Set targets, or pick another month." /></div>
        <p className="small muted">{tr('The light part of each bar is won plus committed; the solid part is won. Click a row to see the deals behind it.')}</p>
        {by !== 'owner' && <p className="small muted" data-testid="fc-by-note">{tr(by === 'team' ? 'Someone in two teams counts in both, so the teams can add up to more than the company.' : 'A deal counts in its own branch, a salesperson\'s target in the branch they are set up in.')}</p>}
      </Section>

      {selRow && <Section title={tf('{name}: deals in {month}', { name: by !== 'owner' && (selRow.owner === NO_TEAM || selRow.owner === NO_BRANCH) ? tr(selRow.owner) : selRow.owner, month: monthLabel(month) })} actions={<Btn onClick={() => setSel(null)}>Close</Btn>}>
        <div data-testid="fc-deals"><DataTable compact cols={[{ key: 'no', label: 'Deal' }, { key: 'title', label: 'Title' }, { key: 'stage', label: 'Stage', render: r => <Badge tone={r.stage === 'Won' ? 'green' : isCommitted(d, String(r.key)) ? 'teal' : 'blue'}>{String(r.stage)}</Badge> }, { key: 'close', label: 'Expected close', type: 'date' }, { key: 'amount', label: 'Amount', type: 'aed', total: true }]}
          rows={selRow.deals.map(x => ({ _id: x.id, no: x.no, title: x.title, key: x.stage, stage: stageShown(d, x.stage), close: x.expectedClose, amount: x.lines.reduce((s, l) => s + l.qty * l.price, 0) }))} onRowClick={r => openDrawer({ kind: 'deal', id: String(r._id) })} /></div>
      </Section>}

      <GoalsSection />
    </div>
  )
}

/* ================= Lead Scoring & Assignment ================= */
const MODES: [RoutingMode, string, string][] = [
  ['manual', 'Manual', 'Whoever adds a lead picks the owner. Leads with no owner stay unassigned.'],
  ['round-robin', 'In turn (round robin)', 'Each new lead with no owner goes to the next salesperson in the list, so everyone gets the same number.'],
  ['by-city', 'By city, then in turn', 'Leads from a city with a rule go to that salesperson; the rest go in turn.'],
]
const swapped = <T,>(list: T[], i: number, j: number) => { const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; return n }
/** A rule in words, as the list and the form say it. */
const ruleWords = (r: LeadRule, branch: (id: string) => string) => [r.sources.length ? `${tr('Source')}: ${r.sources.map(x => tr(x)).join(', ')}` : '', r.industries.length ? `${tr('Industry')}: ${r.industries.map(x => tr(x)).join(', ')}` : '', r.cities.length ? `${tr('City')}: ${r.cities.join(', ')}` : '',
  r.branchIds.length ? `${tr('Branch')}: ${r.branchIds.map(branch).join(', ')}` : '', r.minValue != null ? tf('from AED {n}', { n: r.minValue.toLocaleString('en-US') }) : '', r.owners.length ? tf(r.owners.length > 1 ? 'goes in turn to {names}' : 'goes to {names}', { names: r.owners.join(', ') }) : ''].filter(Boolean).join(' · ')
/** One assignment rule (CRM stage 2a): what the lead must have, and who gets it. */
function RulePop({ first, isNew, people, branches, onClose, onSave }: { first: LeadRule; isNew: boolean; people: string[]; branches: { id: string; name: string }[]; onClose: () => void; onSave: (r: LeadRule) => void }) {
  const [r, setR] = useState(first), [cities, setCities] = useState(first.cities.join(', '))
  const tog = (list: string[], x: string) => list.includes(x) ? list.filter(y => y !== x) : [...list, x]
  const next = { ...r, name: r.name.trim(), cities: [...new Set(cities.split(',').map(c => c.trim()).filter(Boolean))] }
  const any = !!(next.sources.length || next.industries.length || next.cities.length || next.branchIds.length || next.minValue != null)
  const problem = !next.name ? tr('Give the rule a name.') : !any ? tr('Choose at least one condition.') : !next.owners.length ? tr('Choose who gets these leads.') : ''
  const ticks = (label: string, all: { id: string; name: string }[], on: string[], set: (v: string[]) => void, testid: string) => <div className="field field-wide" role="group" aria-label={tr(label)}><span className="field-label">{tr(label)}</span>
    <div className="chips">{all.map(x => <label key={x.id} className="check"><input type="checkbox" checked={on.includes(x.id)} onChange={() => set(tog(on, x.id))} data-testid={`${testid}-${x.name}`} /> {tr(x.name)}</label>)}</div></div>
  const words = (list: readonly string[]) => list.map(x => ({ id: x, name: x }))
  return <Modal help="crm:lead-rules#Choose how leads are assigned" title={isNew ? 'New assignment rule' : 'Assignment rule'} onClose={onClose} testid="lr-rule-form" actions={<><Btn onClick={onClose}>Cancel</Btn>
    <Btn variant="primary" disabled={!!problem} title={problem || undefined} onClick={() => onSave(next)} data-testid="lr-rule-ok">{isNew ? 'Add' : 'Done'}</Btn></>}>
    <div className="form-grid">
      <Field label="Rule name" required><input value={r.name} maxLength={80} onChange={e => setR({ ...r, name: e.target.value })} data-testid="lr-rule-name" /></Field>
      <Field label="Estimated value from (AED)"><input type="number" min={0} value={r.minValue ?? ''} onChange={e => setR({ ...r, minValue: e.target.value === '' || !(Number(e.target.value) >= 0) ? null : Number(e.target.value) })} data-testid="lr-rule-value" /></Field>
      <Field label="Cities" hint={tr('One or more, with a comma between them')} wide><input value={cities} maxLength={400} onChange={e => setCities(e.target.value)} data-testid="lr-rule-cities" /></Field>
      {ticks('Lead sources', words(LEAD_SOURCES), r.sources, v => setR({ ...r, sources: v }), 'lr-rule-src')}
      {ticks('Industries', words(LEAD_INDUSTRIES), r.industries, v => setR({ ...r, industries: v }), 'lr-rule-ind')}
      {branches.length > 1 && ticks('Branches', branches, r.branchIds, v => setR({ ...r, branchIds: v }), 'lr-rule-branch')}
      {ticks('Goes to', words(people), r.owners, v => setR({ ...r, owners: v }), 'lr-rule-to')}
    </div>
    <p className="small muted" data-testid="lr-rule-says">{problem || ruleWords(next, id => branches.find(b => b.id === id)?.name ?? id)}</p>
  </Modal>
}
export function LeadRulesPage() {
  const { idx, act, user, busy, can, openDrawer, server, serverAct } = useApp()
  const d = idx.data
  const r = routing(d)
  // on the server the salespeople are the company's own (full test, 9 Dec); the demo keeps its sample names
  const all = [...new Set([...(server ? (d.crmSetup?.people ?? (d.salesmen ?? []).filter(s => s.active !== false)).map(s => s.name) : ['Aisha', 'Rohan', 'Fatima', 'Layla']), ...CRM_OWNERS(d), ...r.owners])].sort()
  // a rule is for people who still work here
  const staff = server ? (d.crmSetup?.people ?? []).map(p => p.name).sort() : all
  const [f, setF] = useState({ mode: r.mode, owners: r.owners, cities: Object.entries(r.cityOwners).map(([city, owner]) => ({ city, owner })), rules: r.rules ?? [] })
  const [rule, setRule] = useState<{ r: LeadRule; i: number } | null>(null)
  const load = loadByOwner(d)
  const open = leads(d).filter(l => !['Converted', 'Unqualified'].includes(l.status)).map(l => ({ l, s: leadScore(d, l) })).sort((a, b) => b.s.score - a.s.score)
  const grades = (['A', 'B', 'C', 'D'] as const).map(g => open.filter(x => x.s.grade === g).length)
  const canEdit = can('crm', 'post')
  const okMsg = 'Lead assignment rules saved. They apply to the next lead added with no owner.'
  const save = () => server
    ? void serverAct(() => leadRoutingOnServer({ mode: f.mode, owners: f.owners, cityOwners: Object.fromEntries(f.cities.map(c => [c.city, c.owner])), rules: f.rules }), okMsg)
    : act(dd => saveRouting(dd, { mode: f.mode, owners: f.owners, cityOwners: Object.fromEntries(f.cities.map(c => [c.city, c.owner])), rules: f.rules }, user.id), okMsg)
  const nextUp = r.mode !== 'manual' && r.owners.length ? r.owners[r.next % r.owners.length] : null

  return (
    <div>
      <PageHeader title="Lead Scoring & Assignment" subtitle={<span className="muted">Every lead gets a score from 0 to 100, so the team calls the best ones first. New leads added with no owner are given to a salesperson automatically, by city or in turn, so no lead waits for someone to pick it up.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Gauge size={18} />} label="Grade A leads" value={String(grades[0])} sub="score 60 or more: call today" tone="green" testid="lr-grade-a" />
        <Kpi icon={<Gauge size={18} />} label="Grade B" value={String(grades[1])} sub="40 to 59" />
        <Kpi icon={<Gauge size={18} />} label="Grade C and D" value={String(grades[2] + grades[3])} sub="under 40: nurture or close" tone="amber" />
        <Kpi icon={<Route size={18} />} label="Assignment" value={tr(MODES.find(m => m[0] === r.mode)![1])} sub={nextUp ? tf('next lead goes to {name}', { name: nextUp }) : r.rules?.length ? 'by the rules, the rest by hand' : 'owners picked by hand'} />
      </div>

      <div className="two-col">
        <Section title="Assignment rules">
          <div data-testid="lr-form">
            <h4>{tr('First, these rules, from the top')}</h4>
            {!f.rules.length ? <p className="small muted">{tr('None yet. Add one to give leads out by source, industry, city, branch or value.')}</p>
              : <ol className="ps-list lr-rules" data-testid="lr-rules">{f.rules.map((x, i) => <li key={x.id} data-testid={`lr-rule-${x.name}`}>
                <div><b dir="auto">{x.name}</b><div className="small muted">{ruleWords(x, id => d.branches.find(b => b.id === id)?.name ?? id)}</div></div>
                {canEdit && <span className="row-btns">
                  <Btn size="sm" variant="ghost" icon={<ArrowUp size={14} />} disabled={i === 0} aria-label={tf('Move {name} up', { name: x.name })} onClick={() => setF({ ...f, rules: swapped(f.rules, i, i - 1) })} data-testid={`lr-rule-up-${i}`} />
                  <Btn size="sm" variant="ghost" icon={<ArrowDown size={14} />} disabled={i === f.rules.length - 1} aria-label={tf('Move {name} down', { name: x.name })} onClick={() => setF({ ...f, rules: swapped(f.rules, i, i + 1) })} data-testid={`lr-rule-down-${i}`} />
                  <Btn size="sm" variant="ghost" icon={<Pencil size={14} />} aria-label={tf('Edit {name}', { name: x.name })} onClick={() => setRule({ r: x, i })} data-testid={`lr-rule-edit-${i}`} />
                  <Btn size="sm" variant="ghost" onClick={() => setF({ ...f, rules: f.rules.filter((_, j) => j !== i) })} data-testid={`lr-rule-del-${i}`}>Remove</Btn></span>}
              </li>)}</ol>}
            {canEdit && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setRule({ i: -1, r: { id: uid('lr'), name: '', sources: [], industries: [], cities: [], branchIds: [], minValue: null, owners: [] } })} data-testid="lr-rule-add">Add a rule</Btn>}
            <h4>{tr('Then, for every other lead')}</h4>
            <div className="radio-list">{MODES.map(([k, label, help]) => <label key={k} className="check"><input type="radio" name="mode" checked={f.mode === k} disabled={!canEdit} onChange={() => setF({ ...f, mode: k })} data-testid={`lr-mode-${k}`} /> <span><b>{tr(label)}</b><br /><span className="small muted">{tr(help)}</span></span></label>)}</div>
            {f.mode !== 'manual' && <>
              <h4>{tr('Salespeople who receive leads')}</h4>
              <div className="chips">{all.map(o => <label key={o} className="check"><input type="checkbox" disabled={!canEdit} checked={f.owners.includes(o)} onChange={e => setF({ ...f, owners: e.target.checked ? [...f.owners, o] : f.owners.filter(x => x !== o) })} data-testid={`lr-owner-${o}`} /> {o} <span className="muted small">({tf('{n} open', { n: load.get(o) ?? 0 })})</span></label>)}</div>
            </>}
            {f.mode === 'by-city' && <>
              <h4>{tr('City rules')}</h4>
              <table className="dt line-table" data-testid="lr-cities"><thead><tr><th>{tr('City / emirate')}</th><th>{tr('Goes to')}</th><th aria-label={tAttr('Remove')} /></tr></thead><tbody>
                {f.cities.map((c, i) => <tr key={i}>
                  <td><input value={c.city} disabled={!canEdit} onChange={e => setF({ ...f, cities: f.cities.map((x, j) => j === i ? { ...x, city: e.target.value } : x) })} aria-label={plainAttr(tf('City {n}', { n: i + 1 }))} data-testid={`lr-city-${i}`} /></td>
                  <td><WrapSelect value={c.owner} disabled={!canEdit} onChange={e => setF({ ...f, cities: f.cities.map((x, j) => j === i ? { ...x, owner: e.target.value } : x) })} aria-label={plainAttr(tf('Owner {n}', { n: i + 1 }))} data-testid={`lr-city-owner-${i}`}>{all.map(o => <option key={o}>{o}</option>)}</WrapSelect></td>
                  <td>{canEdit && <Btn size="sm" variant="ghost" onClick={() => setF({ ...f, cities: f.cities.filter((_, j) => j !== i) })}>Remove</Btn>}</td>
                </tr>)}
              </tbody></table>
              {canEdit && <Btn size="sm" onClick={() => setF({ ...f, cities: [...f.cities, { city: '', owner: all[0] }] })} data-testid="lr-add-city">Add a city rule</Btn>}
            </>}
            {canEdit && <div className="inline-form"><Btn variant="primary" disabled={busy} icon={<Save size={14} />} onClick={save} data-testid="lr-save">Save rules</Btn></div>}
          </div>
        </Section>
        <Section title="How the score is worked out">
          <DataTable compact cols={[{ key: 'what', label: 'What we look at', render: x => tr(String(x.what)) }, { key: 'pts', label: 'Points', render: x => tr(String(x.pts)) }]} rows={[
            ['Rating: Hot / Warm / Cold', '+30 / +15 / 0'], ['Estimated value: 100k+ / 50k+ / 20k+', '+20 / +12 / +6'], ['Source: referral or partner / exhibition or website / other / cold call', '+12 / +8 / +4 / 0'],
            ['Both email and phone known', '+5'], ['Job title known', '+3'], ['Status: Qualified / Contacted', '+20 / +8'], ['Each call or meeting held (up to 3)', '+5 each'],
            ['Talked in the last 2 weeks', '+10'], ['Next step booked', '+5'], ['Follow-up overdue', '−10'], ['No contact for a month', '−10'], ['Never contacted after a week', '−15'],
          ].map(([what, pts], i) => ({ _id: String(i), what, pts }))} />
          <p className="small muted">{tr('Grades: A is 60 or more, B 40 to 59, C 20 to 39, D under 20. A lead\'s page shows exactly where its points came from.')}</p>
        </Section>
      </div>

      {rule && <RulePop first={rule.r} isNew={rule.i < 0} people={[...new Set([...staff, ...rule.r.owners])]} branches={d.branches} onClose={() => setRule(null)}
        onSave={x => { setF({ ...f, rules: rule.i < 0 ? [...f.rules, x] : f.rules.map((y, j) => j === rule.i ? x : y) }); setRule(null) }} />}

      <Section title={<><Users size={16} aria-hidden /> {tr('Open leads, best first')}</>}>
        <div data-testid="lr-leads"><DataTable tools cols={[
          { key: 'score', label: 'Score', type: 'num', render: x => <Badge tone={gradeTone(String(x.grade))}>{String(x.score)} · {String(x.grade)}</Badge> }, { key: 'no', label: 'Lead' }, { key: 'name', label: 'Name' }, { key: 'company', label: 'Company' },
          { key: 'city', label: 'City' }, { key: 'owner', label: 'Owner', render: x => ownerWord(String(x.owner)) }, { key: 'why', label: 'Top reasons', render: x => (x.whyParts as string[]).map(scoreWords).join('; ') },
        ]} rows={open.map(({ l, s }) => ({ _id: l.id, score: s.score, grade: s.grade, no: l.no, name: l.name, company: l.company, city: l.city, owner: l.owner, why: [...s.parts].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, 2).map(p => p.label).join('; '), whyParts: [...s.parts].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, 2).map(p => p.label) }))}
          onRowClick={x => openDrawer({ kind: 'lead', id: String(x._id) })} rowName={x => String(x.no)} empty="No open leads." /></div>
      </Section>
    </div>
  )
}
