/* Sales Commission Management › Commission Policies: the rules commission is worked out by. The company makes them all here. */
import { useState } from 'react'
import { Copy, FlaskConical, Pencil, Plus, Settings2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { com, datesWords, emptyConfig, frequencyWords, fromPlan, howWords, periodName, releaseWords, stepText, TEMPLATES, type Choices, type Policy, type PolicyFull, type PolicyIn, type Setting, type Template, UNITS } from '../../lib/commission'
import { fmtDate, today } from '../../lib/util'
import { t, tCount, tf } from '../../lib/i18n'
import { useOnReportBar, usePageExport } from '../../lib/exportActions'
import { DataTable } from '../../components/DataTable'
import { DocNotes, useNotesWaiting } from '../../components/DocNotes'
import { MasterSelect } from '../../components/MasterSelect'
import { Btn, Field, KV, Modal, PageHeader, Section } from '../../components/ui'
import { aed, n, ReasonPop, Status, useNames, useRead, waitText } from './parts'
import { PolicyForm } from './PolicyForm'
import { Simulator } from './Simulator'

const draftOf = (config = emptyConfig(), name = ''): PolicyIn => ({ name, priority: 10, effectiveFrom: `${today().slice(0, 7)}-01`, effectiveTo: null, config })
const asIn = (p: PolicyIn): PolicyIn => ({ name: p.name, priority: p.priority, effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo, config: p.config })

function Choose({ choices, onPick, onClose }: { choices: Choices | null; onPick: (p: PolicyIn) => void; onClose: () => void }) {
  const card = (x: Template) => <button key={x.id} type="button" className="cm-card" onClick={() => onPick(draftOf(x.config()))} data-testid={`cp-t-${x.id}`}><b>{t(x.label)}</b><span className="small muted">{t(x.blurb)}</span></button>
  return <Modal wide title="Start a commission policy" onClose={onClose} testid="cp-templates" actions={<Btn onClick={onClose}>Cancel</Btn>}>
    <p className="small muted">{t('Choose the one closest to what you pay. You fill in your own rates next, and everything can be changed.')}</p>
    <div className="cm-cards">{TEMPLATES.filter(x => !x.logic).map(card)}</div>
    <h4>{t('Custom logic')}</h4><p className="small muted">{t('Rules made of steps. Change any step, or build your own from the start.')}</p><div className="cm-cards">{TEMPLATES.filter(x => x.logic).map(card)}</div>
    {!!choices?.plans.length && <><h4>{t('From a plan in Sales Commissions')}</h4><div className="cm-cards">{choices.plans.map(p => <button key={p.userId} type="button" className="cm-card" onClick={() => onPick(draftOf(fromPlan(p), tf('Commission of {name}', { name: p.name })))} data-testid={`cp-plan-${p.userId}`}><b>{p.name}</b><span className="small muted">{howWords(fromPlan(p))}</span></button>)}</div></>}
  </Modal>
}

function SettingsPop({ s, choices, onClose, onSaved }: { s: Setting; choices: Choices | null; onClose: () => void; onSaved: () => void }) {
  const { serverAct, busy, idx } = useApp(), [f, setF] = useState(s)
  const all = [...(choices?.accounts ?? []), ...idx.data.accounts.filter(a => !choices?.accounts.some(x => x.id === a.code)).map(a => ({ id: a.code, name: a.name, type: a.type as string }))]
  const list = (type: string) => all.filter(a => a.type.toLowerCase() === type).map(a => <option key={a.id} value={a.id}>{a.id} · {a.name}</option>)
  return <Modal help="sales:commission-policies#Set how commission is booked and paid" title="Commission settings" onClose={onClose} testid="cp-settings-pop" actions={<><Btn onClick={onClose}>Cancel</Btn>
    <Btn variant="primary" disabled={busy || !f.expenseAccount || !f.payableAccount} onClick={() => void serverAct(() => com.settings({ expenseAccount: f.expenseAccount, payableAccount: f.payableAccount, stage: f.stage, settleBy: f.settleBy, auto: f.auto, version: f.version }), 'Commission settings saved.').then(r => { if (r) onSaved() })} data-testid="cp-settings-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="Commission expense account" required helpId="commission-expense-account"><MasterSelect kind="account" newOnServer noOpen value={f.expenseAccount} onChange={expenseAccount => setF({ ...f, expenseAccount })} testid="cp-expense">{list('expense')}</MasterSelect></Field>
      <Field label="Commission payable account" required helpId="commission-payable-account"><MasterSelect kind="account" newOnServer noOpen value={f.payableAccount} onChange={payableAccount => setF({ ...f, payableAccount })} testid="cp-payable">{list('liability')}</MasterSelect></Field>
      <Field label="Book the expense" helpId="commission-stage"><select value={f.stage} onChange={e => setF({ ...f, stage: e.target.value as Setting['stage'] })} data-testid="cp-stage"><option value="earned">{t('When it is earned')}</option><option value="approved">{t('When it is approved')}</option><option value="settled">{t('When it is paid')}</option></select></Field>
      <Field label="Usually paid through" helpId="commission-settle-by"><select value={f.settleBy} onChange={e => setF({ ...f, settleBy: e.target.value as Setting['settleBy'] })} data-testid="cp-settle-by"><option value="payroll">{t('Payroll')}</option><option value="payment">{t('A payment voucher')}</option></select></Field>
    </div>
    <label className="check"><input type="checkbox" checked={f.auto} onChange={e => setF({ ...f, auto: e.target.checked })} data-testid="cp-auto" /> {t('Work commission out by itself, every hour')}</label>
  </Modal>
}

function PolicyView({ id, choices, onClose, onAct, onChanged }: { id: string; choices: Choices | null; onClose: () => void; onAct: (what: 'edit' | 'duplicate' | 'test', p: PolicyFull) => void; onChanged: () => void }) {
  const { serverAct, busy } = useApp(), [p, again] = useRead(() => com.policy(id), [id]), names = useNames(choices)
  const [ask, setAsk] = useState<{ what: 'activate' | 'deactivate' | 'delete' | 'recalculate'; start?: string } | null>(null)
  if (!p) return <Modal ask title="Commission policy" onClose={onClose} actions={<Btn onClick={onClose}>Close</Btn>}><p>{t(waitText(p, ''))}</p></Modal>
  const c = p.config, s = c.scope, can = (a: string) => p.actions.includes(a), done = () => { setAsk(null); void again(); onChanged() }
  const all = (ids: string[], word: string, name: (id: string) => string) => ids.length ? ids.map(name).join(', ') : t(word)
  const limits = [n(c.minMargin) > 0 && tf('gross profit at least {n}%', { n: n(c.minMargin) }), n(c.minSales) > 0 && tf('sales of at least {amount} in the period', { amount: aed(c.minSales) }), n(c.maxCommission) > 0 && tf('no more than {amount} in the period', { amount: aed(c.maxCommission) }), n(c.conditions.minInvoice) > 0 && tf('invoices from {amount}', { amount: aed(c.conditions.minInvoice) }),
    c.conditions.maxDiscount !== null && c.conditions.maxDiscount !== '' && tf('discount up to {n}%', { n: n(c.conditions.maxDiscount) }), n(c.conditions.paidWithin) > 0 && tf('paid in full within {n} days', { n: n(c.conditions.paidWithin) }), c.conditions.newCustomers && t('first invoice of a new customer'), c.conditions.till && t('till sales count')].filter(Boolean).join('; ')
  return <Modal entry title={`${p.code} · ${p.name}`} onClose={onClose} testid="cp-view" top={can('duplicate') && <Btn icon={<Copy size={15} />} onClick={() => onAct('duplicate', p)} data-testid="cp-duplicate">Copy</Btn>}
    edit={can('edit') && <Btn icon={<Pencil size={15} />} onClick={() => onAct('edit', p)} data-testid="cp-edit">Edit</Btn>} remove={can('delete') && <Btn variant="danger" disabled={busy} onClick={() => setAsk({ what: 'delete' })} data-testid="cp-delete">Delete</Btn>} actions={<>
    {can('activate') && <Btn variant="primary" disabled={busy} onClick={() => setAsk({ what: 'activate' })} data-testid="cp-activate">Activate</Btn>}
    <Btn icon={<FlaskConical size={15} />} onClick={() => onAct('test', p)} data-testid="cp-view-test">Test it</Btn>
    {can('deactivate') && <Btn disabled={busy} onClick={() => setAsk({ what: 'deactivate' })} data-testid="cp-deactivate">Stop using it</Btn>}
    <Btn onClick={onClose}>Close</Btn></>}>
    <KV items={[['Status', <Status is={p.status} />], ['Version', String(p.versionNo)], ['Dates', datesWords(p)], ['Priority', String(p.priority)], ['How', howWords(c)], ['Worked out', frequencyWords(c)], ['Released', releaseWords(c)], ...(c.target ? [['Target', c.target.source === 'targets' ? t('Each salesman\'s own, from Sales Targets') : c.target.metric === 'quantity' ? String(n(c.target.amount)) : aed(c.target.amount)] as [string, string]] : []),
      ['Salesmen', all(s.salesmen, 'All salesmen', names.salesman)], ['Sales teams', all(s.teams, 'All teams', names.team)], ['Branches', all(s.branches, 'All branches', names.branch)], ['Customers', all(s.customers, 'All customers', names.customer)], ['Customer groups', all(s.customerGroups, 'All customer groups', names.group)], ['Items', all(s.items, 'All items', names.item)], ['Categories', all(s.categories, 'All categories', names.category)], ['Brands', all(s.brands, 'All brands', names.brand)],
      ['Limits and conditions', limits || t('None')], ['Shared with', c.sharing.length ? c.sharing.map(x => `${names.salesman(x.userId)} ${n(x.percent)}%`).join(', ') : t('Nobody')], ['With other policies', t(c.allowOthers ? 'Another policy may pay too' : 'Only one policy pays on a sale')], ...(c.description ? [['Description', c.description] as [string, string]] : [])]} />
    {c.logic && <div data-testid="cp-view-logic"><h4>{t('Steps')}</h4><DataTable compact cols={[{ key: 'no', label: 'Step', type: 'num' }, { key: 'name', label: 'Name', wrap: true, card: 'title' }, { key: 'text', label: 'How', wrap: true, render: r => <span dir="ltr">{String(r.text)}</span> }, { key: 'unit', label: 'Result' }]} rows={c.logic.steps.map((s, i) => ({ _id: String(i), no: i + 1, name: s.name, text: stepText(s), unit: t(UNITS.find(u => u.id === s.unit)!.label) }))} />
      <p className="small muted">{tf('The commission is "{step}".', { step: c.logic.earned })} {c.release.on === 'logic' && t(c.logic.held === 'carry' ? 'What is not paid is held, and paid by the next period\'s share.' : 'What is not paid is lost.')}</p></div>}
    {c.components.map((x, i) => x.method === 'slab' ? <div key={i} data-testid="cp-view-slabs"><h4>{t('Slabs')}</h4><DataTable compact cols={[{ key: 'from', label: 'From', type: 'num' }, { key: 'to', label: 'To', type: 'num', render: r => r.to === null ? t('No limit') : n(r.to as number).toLocaleString('en-US') }, { key: 'rate', label: x.pay === 'rate' ? 'Commission %' : 'Amount', type: 'num' }]} rows={x.slabs.map((y, j) => ({ _id: String(j), from: n(y.from), to: y.to === null ? null : n(y.to), rate: n(y.rate) }))} /></div>
      : x.method === 'product' ? <div key={i}><h4>{t('Product rates')}</h4><DataTable compact cols={[{ key: 'what', label: 'Item, category or brand', wrap: true }, { key: 'rate', label: 'Rate' }]} rows={[...x.rates.map((r, j) => ({ _id: String(j), what: r.by === 'item' ? names.item(r.id) : r.by === 'category' ? names.category(r.id) : names.brand(r.id), rate: r.pay === 'rate' ? `${n(r.rate)}%` : tf('{amount} per unit', { amount: aed(r.rate) }) })), ...(x.otherwise ? [{ _id: 'else', what: t('Everything else'), rate: `${n(x.otherwise)}%` }] : [])]} /></div> : null)}
    {p.periods.length > 0 && <div data-testid="cp-periods"><h4>{t('Periods worked out')}</h4><DataTable compact cols={[{ key: 'period', label: 'Period' }, { key: 'v', label: 'Version', type: 'num' }, { key: 'calc', label: 'Commission', type: 'aed' }, { key: 'appr', label: 'Approved', type: 'aed' }, { key: 'act', label: '', noSort: true, noCsv: true, render: r => r.held ? <button type="button" className="link small" onClick={() => setAsk({ what: 'recalculate', start: String(r._id) })} data-testid={`cp-recalc-${r._id}`}>{t('Use the latest version')}</button> : null }]}
      rows={p.periods.map(x => ({ _id: x.start, period: periodName(x.start, x.end), v: x.versionNo, calc: n(x.calculated), appr: n(x.approved), held: x.held }))} /><p className="small muted">{t('A period with approved commission keeps its version until you choose to work it out again.')}</p></div>}
    {p.versions.length > 1 && <details open data-testid="cp-versions"><summary>{tCount(p.versions.length, 'version', 'versions')}</summary><DataTable compact cols={[{ key: 'v', label: 'Version', type: 'num' }, { key: 'from', label: 'Applies from', type: 'date' }, { key: 'how', label: 'How', wrap: true }, { key: 'why', label: 'Reason', wrap: true }, { key: 'by', label: 'By' }]} rows={p.versions.map(v => ({ _id: String(v.versionNo), v: v.versionNo, from: v.appliesFrom, how: howWords(v.config), why: v.reason, by: v.createdByName }))} /></details>}
    {p.history.length > 0 && <details data-testid="cp-history"><summary>{t('History')}</summary><DataTable compact cols={[{ key: 'at', label: 'When' }, { key: 'what', label: 'What' }, { key: 'by', label: 'By' }, { key: 'why', label: 'Reason', wrap: true }]} rows={p.history.map((h, i) => ({ _id: String(i), at: `${fmtDate(h.at.slice(0, 10))} ${new Date(h.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`, what: h.action, by: h.by, why: String(h.after?.reason ?? '') }))} /></details>}
    <DocNotes kind="commission_policy" id={id} />
    {ask?.what === 'activate' && <Modal ask title={tf('Activate {name}?', { name: p.name })} onClose={() => setAsk(null)} testid="cp-activate-pop" actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => com.policyStep(id, 'activate'), tf('{name} is active.', { name: p.name })).then(r => { if (r) done() })} data-testid="cp-activate-ok">Activate</Btn></>}><p>{howWords(c)}. {releaseWords(c)}.</p><p>{tf('Commission is worked out on sales from {date}.', { date: fmtDate(p.effectiveFrom) })}</p></Modal>}
    {ask?.what === 'deactivate' && <ReasonPop title={tf('Stop using {name}?', { name: p.name })} text={t('Sales from tomorrow earn nothing on it. What it earned until today stays.')} button="Stop using it" busy={busy} onClose={() => setAsk(null)} onOk={reason => void serverAct(() => com.policyStep(id, 'deactivate', { reason }), tf('{name} is no longer used.', { name: p.name })).then(r => { if (r) done() })} />}
    {ask?.what === 'recalculate' && <ReasonPop title="Work this period out again?" text={t('The period moves to the latest version. Any difference from what was approved waits for a new approval.')} button="Work it out again" busy={busy} onClose={() => setAsk(null)} onOk={reason => void serverAct(() => com.policyStep(id, 'recalculate', { reason, periodStart: ask.start }), 'The period was worked out again.').then(r => { if (r) done() })} />}
    {ask?.what === 'delete' && <Modal ask title={tf('Delete {name}?', { name: p.name })} onClose={() => setAsk(null)} testid="cp-delete-pop" actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="danger" disabled={busy} onClick={() => void serverAct(() => com.removePolicy(id), tf('{name} deleted.', { name: p.name })).then(r => { if (r !== undefined) { onChanged(); onClose() } })} data-testid="cp-delete-ok">Delete</Btn></>}><p>{t('It has never paid anything, so nothing else changes.')}</p></Modal>}
  </Modal>
}

type Pop = { k: 'choose' } | { k: 'form'; first: PolicyIn; cur?: Policy } | { k: 'view'; id: string } | { k: 'settings' }
export function CommissionPolicies() {
  const onBar = useOnReportBar(), { idx } = useApp(), [list, reload] = useRead(com.policies, [idx.data]), [pop, setPop] = useState<Pop | null>(null), [test, setTest] = useState<{ draft?: PolicyIn; ids?: string[] } | null>(null)
  const rows = list?.rows ?? [], r = list?.rights, choices = list?.choices ?? null, exportBtn = usePageExport({ allow: !!r?.export, onBar, testid: 'cp-export' })
  useNotesWaiting('commission_policy', id => setPop({ k: 'view', id }))
  return <div data-testid="cp-page"><PageHeader title="Commission Policies" subtitle={<span className="muted">{t('How each salesman earns: the rate, on what, for whom, and when it is released.')}</span>} actions={<>
    {r?.policies && <Btn variant="primary" icon={<Plus size={15} />} onClick={() => setPop({ k: 'choose' })} data-testid="cp-new">New policy</Btn>}{r?.policies && rows.length > 0 && <Btn icon={<FlaskConical size={15} />} onClick={() => setTest({ ids: rows.filter(p => p.status === 'Active').slice(0, 6).map(p => p.id) })} data-testid="cp-compare">Test and compare</Btn>}
    {r?.settings && list?.setting && <Btn icon={<Settings2 size={15} />} onClick={() => setPop({ k: 'settings' })} data-testid="cp-settings">Settings</Btn>}{exportBtn}</>} />
    <Section><div data-testid="cp-table"><DataTable tools cols={[{ key: 'code', label: 'Policy no.', card: 'title' }, { key: 'name', label: 'Name', wrap: true, card: 'party' }, { key: 'how', label: 'How it pays', wrap: true }, { key: 'who', label: 'Who', wrap: true }, { key: 'release', label: 'Released', wrap: true }, { key: 'every', label: 'Worked out' }, { key: 'dates', label: 'Dates', wrap: true }, { key: 'priority', label: 'Priority', type: 'num' }, { key: 'v', label: 'Version', type: 'num' }, { key: 'status', label: 'Status', render: x => <Status is={String(x.status)} />, card: 'status' }]}
      rows={rows.map(p => { const s = p.config.scope, k = s.salesmen.length + s.teams.length; return { _id: p.id, code: p.code, name: p.name, how: howWords(p.config), who: k ? [s.salesmen.length ? tCount(s.salesmen.length, 'salesman', 'salesmen') : '', s.teams.length ? tCount(s.teams.length, 'sales team', 'sales teams') : ''].filter(Boolean).join(', ') : t('All salesmen'), release: releaseWords(p.config), every: frequencyWords(p.config), dates: datesWords(p), priority: n(p.priority), v: p.versionNo, status: p.status } })}
      onRowClick={x => setPop({ k: 'view', id: String(x._id) })} rowName={x => String(x.name)} empty={t(waitText(list, r?.policies ? 'No commission policy yet. Press New policy and start from a template.' : 'No commission policy applies to you.'))} /></div></Section>
    {pop?.k === 'choose' && <Choose choices={choices} onClose={() => setPop(null)} onPick={first => setPop({ k: 'form', first })} />}
    {pop?.k === 'form' && <PolicyForm key={pop.cur?.id ?? 'new'} first={pop.first} cur={pop.cur} choices={choices} onClose={() => setPop(null)} onTest={draft => setTest({ draft })} onSaved={p => { void reload(); setPop({ k: 'view', id: p.id }) }} />}
    {pop?.k === 'view' && <PolicyView id={pop.id} choices={choices} onClose={() => setPop(null)} onChanged={() => void reload()} onAct={(what, p) => what === 'test' ? setTest({ ids: [p.id] }) : setPop({ k: 'form', first: what === 'edit' ? asIn(p) : { ...asIn(p), name: tf('Copy of {name}', { name: p.name }) }, ...(what === 'edit' ? { cur: p } : {}) })} />}
    {pop?.k === 'settings' && list?.setting && <SettingsPop s={list.setting} choices={choices} onClose={() => setPop(null)} onSaved={() => { setPop(null); void reload() }} />}
    {test && <Simulator draft={test.draft} ids={test.ids} policies={rows} choices={choices} onClose={() => setTest(null)} />}
  </div>
}
