import { useLineUndo } from '../lib/lineUndo'
import { DocNotes } from '../components/DocNotes'
import { ProgressStrip, type OwnStep } from './ProgressPanel'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { useEffect, useState, useRef } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import type { Asset } from '../lib/types'
import { Drawer, Section, KV, StatusBadge, Field, AsideBlock, AsideRow } from '../components/ui'
import { Btn, Actions, Postings, SaveNeeds } from './common'
import { History } from '../components/Approvals'
import { WorkflowBar } from '../components/Customize'
import { addAsset, disposeAsset, accumulated, bookValue, monthlyDep, depreciationLeft, claimTotal, submitClaim, decideClaim, payClaim } from '../lib/control'
import { ACC } from '../lib/accounting'
import { fmtAED, fmtDate, today, round2 } from '../lib/util'
import { EmployeePopup } from '../components/EmployeeSelect'
import { draftTitle } from '../lib/draftTitle'
import { asDraft, type DraftEdit, claimEmployeesOnServer, assetEditOnServer, claimOnServer, decideClaimOnServer, payClaimOnServer, assetOnServer, disposeAssetOnServer } from '../lib/server'
import { RecordDetails } from '../components/RecordDetails'
import { ServerPostings } from './AnyStage'

export function AssetView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer, server, serverAct, can } = useApp()
  const [date, setDate] = useState(today())
  const [proceeds, setProceeds] = useState('')
  const banks = idx.data.accounts.filter(x => x.bank)
  const [bank, setBank] = useState<string>(ACC.bank)
  const a = (idx.data.assets ?? []).find(x => x.id === id)
  if (!a) return <Drawer title="Asset not found"><p>This asset no longer exists.</p></Drawer>
  const branch = idx.data.branches.find(b => b.id === a.branchId)?.name ?? a.branchId
  const left = depreciationLeft(a)
  const status = a.disposed ? 'Disposed' : left <= 0 ? 'Fully depreciated' : 'Active'
  const monthsLeft = left > 0 ? Math.ceil(left / monthlyDep(a)) : 0
  const gl = round2((Number(proceeds) || 0) - bookValue(a))
  return (
    <Drawer wide title={<>{a.no} <StatusBadge status={status} /></>} subtitle={<>{a.name} · {a.category} · {branch}</>}
      del={{ type: 'fixed_asset', id: a.id }} edit={server && a.canEdit ? <Btn icon={<Pencil size={16} />} disabled={busy} onClick={() => openDrawer({ kind: 'asset-edit', id: a.id })} data-testid="asset-edit">Edit</Btn> : undefined}
      aside={<AsideBlock title="Values"><AsideRow label="Cost">{fmtAED(a.cost)}</AsideRow><AsideRow label="Depreciated">{fmtAED(accumulated(a))}</AsideRow><AsideRow label="Book value">{fmtAED(a.disposed ? 0 : bookValue(a))}</AsideRow><AsideRow label="Salvage">{fmtAED(a.salvage)}</AsideRow></AsideBlock>}>
      <KV items={[['Bought', fmtDate(a.purchaseDate)], ['Account', idx.data.accounts.find(x => x.code === a.account)?.name ?? a.account], ['Useful life', `${a.lifeMonths} months`], ['Per month', fmtAED(monthlyDep(a))], ['Months left', a.disposed ? '—' : String(monthsLeft)], ['Cost centre', branch]]} />
      {a.disposed && <p className="banner small" data-testid="asset-disposed">Disposed on {fmtDate(a.disposed.date)} for {fmtAED(a.disposed.proceeds)}: {a.disposed.gainLoss >= 0 ? 'gain' : 'loss'} of {fmtAED(Math.abs(a.disposed.gainLoss))}. <button className="link" onClick={() => openDrawer({ kind: 'journal', id: a.disposed!.journalId })}>{tx('See the journal')}</button></p>}
      <Section title={`Depreciation schedule (${a.depreciated.length} months posted)`}>
        {a.depreciated.length === 0 ? <p className="muted small">Nothing posted yet. Depreciation starts the month after purchase.</p> :
          <div className="dt-wrap"><table className="dt compact"><thead><tr><th>{tx('Month')}</th><th className="num">{tx('Amount')}</th><th className="num">{tx('Book value after')}</th><th /></tr></thead>
            <tbody>{a.depreciated.slice().reverse().slice(0, 12).map(x => <tr key={x.month}><td>{x.month}</td><td className="num">{fmtAED(x.amount)}</td><td className="num">{fmtAED(bookValue(a, x.month))}</td><td><button className="link small" onClick={() => openDrawer({ kind: 'journal', id: x.journalId })}>{tx('Journal')}</button></td></tr>)}</tbody></table></div>}
      </Section>
      {!a.disposed && <Section title="Sell or scrap it">
        <div className="form-grid">
          <Field label="Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="asset-dispose-date" /></Field>
          <Field label="Sale proceeds (AED)" hint={`Book value ${fmtAED(bookValue(a))} · ${gl >= 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(gl))}`}><input type="number" min={0} value={proceeds} onChange={e => setProceeds(e.target.value)} placeholder="0 if scrapped" data-testid="asset-proceeds" /></Field>
          {server && Number(proceeds) > 0 && <Field label="Money received into"><MasterSelect kind="bank" value={bank} onChange={setBank} testid="asset-bank">{banks.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}</MasterSelect></Field>}
        </div>
        <Btn perm={['finance', 'post']} variant="danger" disabled={busy} onClick={() => server
          ? void serverAct(() => disposeAssetOnServer(a.id, { date, proceeds: Number(proceeds) || 0, bankAccount: bank }), `${a.no} disposed of.`)
          : act(d => disposeAsset(d, a.id, { date, proceeds: Number(proceeds) || 0, bankAccount: ACC.bank }, user.id), `${a.no} disposed of.`)} data-testid="asset-dispose">Dispose of asset</Btn>
      </Section>}
      {/* 17 Dec: ledger entries and system information in one section, as on every document */}
      <DocNotes kind="fixed_asset" id={a.id} />
      <RecordDetails ledger={!server || can('finance', 'view')}>{(!server || can('finance', 'view')) && <Section title="Finance posting">{server ? <ServerPostings sourceId={a.id} /> : <Postings sourceId={a.id} />}</Section>}
        <History docId={a.id} /></RecordDetails>
    </Drawer>
  )
}

/** A new asset, and Edit of one not yet sold or scrapped: once a month is depreciated, only its name and category. */
export function AssetNew({ editId }: { editId?: string } = {}) {
  const { idx } = useApp()
  const a = editId ? (idx.data.assets ?? []).find(x => x.id === editId) : undefined
  if (editId && !a?.canEdit) return <Drawer title="Edit asset"><p>{tx("This asset can't be changed: it is sold or scrapped, or in a branch you do not work in.")}</p></Drawer>
  return <AssetForm opened={a} />
}
function AssetForm({ opened }: { opened?: Asset }) {
  const { idx, act, user, busy, openDrawer, closeDrawer, server, serverAct, branchesAllowed, prefs } = useApp()
  // the copy the form was opened on: a save over someone else's change is refused by the server
  const [a] = useState(opened)
  // a fixed asset account: an asset account that is not a bank and not one the system posts (on the server, any such account, so a new one can be added)
  const fixed = idx.data.accounts.filter(x => x.code === a?.account || (x.type === 'Asset' && (server ? !x.bank && !x.system : x.code >= '1500' && x.code < '1590')))
  const branches = server ? idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id)) : idx.data.branches
  const [f, setF] = useState(a ? { name: a.name, category: a.category, account: a.account, branchId: a.branchId, purchaseDate: a.purchaseDate, cost: String(a.cost), lifeMonths: String(a.lifeMonths), salvage: String(a.salvage) }
    : { name: '', category: 'Equipment', account: fixed.find(x => x.code === '1500')?.code ?? fixed[0]?.code ?? '1500', branchId: (server && prefs.branch !== 'all' ? prefs.branch : branches[0]?.id) ?? '', purchaseDate: today(), cost: '', lifeMonths: '60', salvage: '0' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(s => ({ ...s, [k]: e.target.value }))
  const held = !!a?.locked, stays = held ? tx('Depreciation is already posted from it, so it stays.') : undefined
  const save = () => {
    const input = { ...f, cost: Number(f.cost), lifeMonths: Number(f.lifeMonths), salvage: Number(f.salvage) || 0 }
    if (a) { void serverAct(() => assetEditOnServer(a.id, a.rev ?? '', input), r => tf('{name} saved.', { name: r.no })).then(r => { if (r) closeDrawer() }); return }
    if (server) { void serverAct(() => assetOnServer(input), r => `${r.no} added. It depreciates from next month.`).then(r => { if (r) openDrawer({ kind: 'asset', id: r.id }, true) }); return }
    let id = ''; if (act(d => { id = addAsset(d, input, user.id).id }, 'Asset added. It depreciates from next month.')) openDrawer({ kind: 'asset', id }, true)
  }
  return (
    <Drawer title={a ? tf('Edit {name}', { name: a.no }) : 'Add a fixed asset'} cancel={!!a} subtitle="Record something bought to use for years, not to resell. The purchase itself is booked through its bill or a journal."
      footer={<Actions><Btn perm={['finance', 'post']} variant="primary" disabled={busy} onClick={save} data-testid="asset-save">{a ? 'Save changes' : 'Add asset'}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Name" required><input value={f.name} onChange={set('name')} placeholder={tAttr('Forklift, laptop, delivery van…')} data-testid="asset-name" /></Field>
        <Field label="Category"><select value={f.category} onChange={set('category')} data-testid="asset-category">{[...new Set(['Equipment', 'Warehouse equipment', 'Vehicles', 'Furniture', 'IT equipment', 'Buildings', f.category])].map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Account" required hint={stays}>{held ? <input value={`${f.account} · ${idx.data.accounts.find(x => x.code === f.account)?.name ?? ''}`} disabled data-testid="asset-account" /> : <MasterSelect kind="account" accountType="Asset" newOnServer value={f.account} onChange={v => setF(s => ({ ...s, account: v }))} testid="asset-account">{fixed.map(x => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</MasterSelect>}</Field>
        <Field label="Cost centre" required hint={stays}>{held ? <input value={idx.data.branches.find(b => b.id === f.branchId)?.name ?? f.branchId} disabled data-testid="asset-branch" /> : <MasterSelect kind="branch" newOnServer value={f.branchId} onChange={v => setF(s => ({ ...s, branchId: v }))} testid="asset-branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect>}</Field>
        <Field label="Bought on" required hint={stays}><input type="date" value={f.purchaseDate} disabled={held} max={server ? today() : undefined} onChange={set('purchaseDate')} data-testid="asset-date" /></Field>
        <Field label="Cost (AED)" required hint={stays}><input type="number" min={0} value={f.cost} disabled={held} onChange={set('cost')} data-testid="asset-cost-in" /></Field>
        <Field label="Useful life (months)" required hint={stays}><input type="number" min={1} value={f.lifeMonths} disabled={held} onChange={set('lifeMonths')} data-testid="asset-life" /></Field>
        <Field label="Salvage value (AED)" hint={stays ?? (Number(f.cost) > 0 ? `${fmtAED(round2((Number(f.cost) - (Number(f.salvage) || 0)) / (Number(f.lifeMonths) || 1)))} a month` : undefined)}><input type="number" min={0} value={f.salvage} disabled={held} onChange={set('salvage')} data-testid="asset-salvage" /></Field>
      </div>
    </Drawer>
  )
}

export function ClaimView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer, server, serverAct, can } = useApp()
  const [note, setNote] = useState('')
  const [bank, setBank] = useState<string>(ACC.cash)
  const c = (idx.data.claims ?? []).find(x => x.id === id)
  if (!c) return <Drawer title="Claim not found"><p>This claim no longer exists.</p></Drawer>
  const emp = idx.data.employees.find(e => e.id === c.empId) ?? (c.empName ? { name: c.empName, branchId: c.branchId ?? '' } : undefined)
  const decide = (approve: boolean, ok: string) => server ? void serverAct(() => decideClaimOnServer(c.id, approve, note), ok) : act(d => decideClaim(d, c.id, approve, user.id, note), ok)
  const pay = () => server ? void serverAct(() => payClaimOnServer(c.id, bank), `${c.no} reimbursed.`) : act(d => payClaim(d, c.id, bank, user.id), `${c.no} reimbursed.`)
  const name = (u?: string) => idx.data.users?.find(x => x.id === u)?.name ?? u ?? ''
  const vat = round2(c.lines.reduce((s, l) => s + l.vat, 0))
  const steps = [{ label: 'Submitted', sub: fmtDate(c.date), state: 'done' as const },
    { label: c.status === 'Rejected' ? 'Rejected' : 'Approved', sub: c.decidedOn ? fmtDate(c.decidedOn) : '', state: c.decidedOn ? 'done' as const : 'current' as const },
    { label: 'Reimbursed', sub: c.paidOn ? fmtDate(c.paidOn) : '', state: c.paidOn ? 'done' as const : c.status === 'Approved' ? 'current' as const : 'todo' as const }]
  const path: OwnStep[] = steps.slice(0, c.status === 'Rejected' ? 2 : 3).map((s, i) => ({ ...s, who: 'Finance', ...(i === 1 && c.decidedOn ? { sub: [fmtDate(c.decidedOn), c.decidedBy ? name(c.decidedBy) : ''].filter(Boolean).join(' · ') } : {}), ...(i === 1 && c.status === 'Rejected' ? { state: 'stopped' as const } : {}) }))
  return (
    <Drawer wide del={{ type: 'expense_claim', id: c.id, noEdit: server && c.status === 'Submitted' && can('hr', 'create') ? tx('It was submitted to Finance. To change it, copy it into a new claim and delete this one.') : undefined }} title={<>{c.no} <StatusBadge status={c.status} /></>} subtitle={emp?.name} head={<ProgressStrip bar={c.status === 'Rejected' ? undefined : steps} items={[['Submitted', fmtDate(c.date)], !!c.decidedOn && [c.status === 'Rejected' ? 'Rejected' : 'Approved', fmtDate(c.decidedOn)], !!c.paidOn && ['Reimbursed', fmtDate(c.paidOn)], ['Total', fmtAED(claimTotal(c))], ['Branch', idx.data.branches.find(b => b.id === emp?.branchId)?.name ?? ''], ['Reimbursed from', c.bankAccount ? idx.data.accounts.find(a => a.code === c.bankAccount)?.name ?? '' : '—']]} steps={path} testid="claim-progress" />}
      aside={<AsideBlock title="Claim"><AsideRow label="Expenses">{fmtAED(claimTotal(c) - vat)}</AsideRow><AsideRow label="VAT recoverable">{fmtAED(vat)}</AsideRow><AsideRow label="Total">{fmtAED(claimTotal(c))}</AsideRow>{c.decidedBy ? <AsideRow label="Decided by">{name(c.decidedBy)}</AsideRow> : null}</AsideBlock>}
      footer={c.status === 'Submitted' || c.status === 'Approved' ? <Actions>
        {c.status === 'Submitted' && <><Btn perm={['finance', 'post']} variant="danger" disabled={busy} onClick={() => decide(false, `${c.no} rejected.`)} data-testid="claim-reject">Reject</Btn>
          <Btn perm={['finance', 'post']} variant="primary" disabled={busy} onClick={() => decide(true, `${c.no} approved. The expense is booked and ${fmtAED(claimTotal(c))} is owed to ${emp?.name}.`)} data-testid="claim-approve">Approve</Btn></>}
        {c.status === 'Approved' && <Btn perm={['finance', 'post']} variant="primary" disabled={busy} onClick={pay} data-testid="claim-pay">Reimburse {fmtAED(claimTotal(c))}</Btn>}
      </Actions> : undefined}>
      <WorkflowBar doctype="claim" id={c.id} />
      {c.status === 'Rejected' && <p className="banner warn small">Rejected: {c.note}</p>}
      <div className="dt-wrap"><table className="dt dt-stack"><thead><tr><th>{tx('Expense')}</th><th>{tx('Account')}</th><th className="num">{tx('Amount')}</th><th className="num">{tx('VAT')}</th></tr></thead>
        <tbody>{c.lines.map((l, i) => <tr key={i}><td>{l.description}</td><td data-stack-label={tx('Account')}>{l.account} · {idx.data.accounts.find(a => a.code === l.account)?.name}</td><td data-stack-label={tx('Amount')} className="num">{fmtAED(l.amount)}</td><td data-stack-label={tx('VAT')} className="num">{l.vat ? fmtAED(l.vat) : '—'}</td></tr>)}</tbody></table></div>
      {c.status === 'Submitted' && <Field label="Note (required to reject)"><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Receipt missing, not a business expense…')} data-testid="claim-note" /></Field>}
      {c.status === 'Approved' && <Field label="Pay from"><MasterSelect kind="bank" newOnServer value={bank} onChange={v => setBank(v)} testid="claim-bank">{idx.data.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</MasterSelect></Field>}
      {c.journalId && <p className="small"><button className="link" onClick={() => openDrawer({ kind: 'journal', id: c.journalId! })}>{tx('See the expense journal')}</button></p>}
      <DocNotes kind="expense_claim" id={c.id} />
      <RecordDetails ledger={server && can('finance', 'view') && c.status !== 'Submitted' && c.status !== 'Rejected'}>{server && can('finance', 'view') && c.status !== 'Submitted' && c.status !== 'Rejected' && <Postings sourceId={c.id} />}
      <History docId={c.id} /></RecordDetails>
    </Drawer>
  )
}

const NEW_EMP = '__new_employee'
export function ClaimNew({ draft, start }: { draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const { idx, act, user, busy, openDrawer, server, serverAct, can, prefs, branchesAllowed, refreshTick } = useApp()
  const df = (draft?.form ?? start ?? {}) as { empId?: string; lines?: { account: string; description: string; amount: string; withVat: boolean }[] }
  // server books: the employees HR may claim for come from the server (the demo keeps them in the data)
  const [srvEmps, setSrvEmps] = useState<{ id: string; name: string }[] | null>(null)
  const emps = server ? srvEmps ?? [] : idx.data.employees.filter(e => e.status !== 'Left')
  const exp = idx.data.accounts.filter(a => a.type === 'Expense' && (server ? !a.system : !['5000', '5100', '6900', '6950', '6960'].includes(a.code)))
  const [empId, setEmp] = useState(df.empId ?? emps[0]?.id ?? '')
  const [newEmp, setNewEmp] = useState(false)
  const newEmpOk = server && can('hr', 'create')
  useEffect(() => {
    if (!server) return
    let live = true
    void claimEmployeesOnServer().then(r => { if (!live) return; setSrvEmps(r); setEmp(e => e || r[0]?.id || '') }, () => { if (live) setSrvEmps([]) })
    return () => { live = false }
  }, [server, refreshTick])
  const [lines, setLines] = useState(df.lines ?? [{ account: '6200', description: '', amount: '', withVat: false }])
  const grid = useRef<HTMLTableElement>(null); useLineUndo(lines, setLines, grid)
  const set = (i: number, k: string, v: string | boolean) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const total = round2(lines.reduce((s, l) => s + (Number(l.amount) || 0) * (l.withVat ? 1.05 : 1), 0))
  const save = () => {
    // PROfixs save concept (22 Dec): Save keeps the claim as a draft; Submit sends it to Finance
    if (server) { void serverAct(() => asDraft({ docType: 'expense_claim', edit: draft, form: { empId, lines }, summary: { party: emps.find(e => e.id === empId)?.name ?? '', amount: total, date: today(), text: lines.map(l => l.description.trim()).filter(Boolean).join('; ') } },
      () => claimOnServer({ empId, lines: lines.map(l => ({ ...l, amount: Number(l.amount) || 0 })) })), 'Claim submitted for approval.').then(r => { if (r) openDrawer({ kind: 'claim', id: r.id }, true) }); return }
    let id = ''; if (act(d => { id = submitClaim(d, { empId, lines: lines.map(l => ({ ...l, amount: Number(l.amount) || 0 })) }, user.id).id }, 'Claim submitted for approval.')) openDrawer({ kind: 'claim', id }, true)
  }
  return (
    <Drawer wide title={draftTitle(draft, 'expense claim', 'New expense claim')} subtitle="One line per receipt. Tick VAT when the receipt is a tax invoice, so the 5% can be recovered."
      footer={<Actions><span>{tx('Total')} {fmtAED(total)}</span><SaveNeeds needs={[!(total > 0) && 'an amount']} /><Btn perm={['hr', 'create']} variant="primary" disabled={busy || !(total > 0)} onClick={save} data-testid="claim-save">{server ? 'Save' : 'Submit claim'}</Btn></Actions>}>
      <Field label="Employee" hint={server && srvEmps && !srvEmps.length ? (newEmpOk ? 'No current employees in your branches yet: choose + New employee.' : 'No current employees in your branches yet: add them under HR › Employees.') : undefined}><select value={empId} onChange={e => { if (e.target.value === NEW_EMP) setNewEmp(true); else setEmp(e.target.value) }} data-testid="claim-emp">{emps.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}{newEmpOk && <option value={NEW_EMP}>+ New employee…</option>}</select></Field>
      {/* a new employee is added right here, over the claim: the lines typed so far stay, and the new employee is picked (UI gap audit, 9 Dec) */}
      {newEmp && <EmployeePopup testid="claim-new-emp" branch={prefs.branch !== 'all' ? prefs.branch : (branchesAllowed === 'all' ? idx.data.branches[0]?.id : branchesAllowed[0]) ?? ''} onClose={() => setNewEmp(false)}
        onSaved={id => { setNewEmp(false); void claimEmployeesOnServer().then(r => { setSrvEmps(r); setEmp(id) }, () => setEmp(id)) }} />}
      <table className="dt jv-table line-cards" ref={grid}><thead><tr><th>{tx('What for')}</th><th>{tx('Account')}</th><th className="num">{tx('Amount (before VAT)')}</th><th>{tx('Tax invoice')}</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i}>
          <td className="lc-item" data-label={tx('What for')}><input value={l.description} onChange={e => set(i, 'description', e.target.value)} placeholder={tx('Taxi to customs')} data-testid={`claim-desc-${i}`} aria-label={tf('Description line {n}', { n: i + 1 })} /></td>
          <td className="lc-info" data-label={tx('Account')}><MasterSelect kind="account" accountType="Expense" newOnServer noOpen value={l.account} onChange={v => set(i, 'account', v)} aria-label={tf('Account line {n}', { n: i + 1 })} testid={`claim-acc-${i}`}>{exp.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></td>
          <td className="num" data-label={tx('Amount (before VAT)')}><input type="number" min={0} step="0.01" className="amt" value={l.amount} onChange={e => set(i, 'amount', e.target.value)} data-testid={`claim-amt-${i}`} aria-label={tf('Amount line {n}', { n: i + 1 })} /></td>
          <td data-label={tx('Tax invoice')}><input type="checkbox" checked={l.withVat} onChange={e => set(i, 'withVat', e.target.checked)} aria-label={tf('VAT line {n}', { n: i + 1 })} data-testid={`claim-vat-${i}`} /></td>
          <td className="lc-remove">{lines.length > 1 && <button className="icon-btn" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label={tf('Remove line {n}', { n: i + 1 })}><Trash2 size={16} /></button>}</td></tr>)}</tbody></table>
      <button className="link small" data-grid-add="" onClick={() => setLines(ls => [...ls, { account: '6700', description: '', amount: '', withVat: false }])}><Plus size={13} /> {tx('Add line')}</button>
    </Drawer>
  )
}
