import { madeWord } from '../../lib/setupWords'
import { useEffect, useState } from 'react'
import { ListTodo, Pencil, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { Badge, Btn, EmptyState, Field, Modal, Section } from '../../components/ui'
import { t as tx, tf } from '../../lib/i18n'
import { companyWhen } from '../../lib/when'
import { actionRunsOnServer, retryActionOnServer, type ActionTrigger, type Automation, type Flow, type Setup, type TodoRow } from '../../lib/process'
import { GroupPop } from './Approvers'
import { LinkPop, LinksPop } from './Links'
import { PartyPick } from './Conditions'
import { newId, type Names } from './Rules'

/* Workflow Studio, Phase 3 step 4 (23 Dec): what PROfixs does by itself, one sentence each. When a document waits at a step, a task
   for someone, the next document prepared as a draft, or a message to an outside system. Part of the setup, so it is a draft until published. */

/** What is usually asked at each step, and of whom: the form opens with it, and all of it can be changed. */
const USUAL: Record<string, { title: string; roles?: string[]; maker?: true; days?: number; act?: 'followup' | 'notify'; positions?: Automation['positions'] }> = {
  // CRM stage 2a: these are the salesperson's own follow-ups, so they are planned in the CRM; the sales manager is only told
  'crm:ticket_new': { title: 'A new complaint waits', positions: ['sales_manager'], days: 1, act: 'notify' }, 'crm:ticket_late': { title: 'A complaint is past its time', maker: true, act: 'followup' },
  'crm:lead': { title: 'A new lead has not been contacted yet', positions: ['sales_manager'], days: 1, act: 'notify' }, 'crm:lead_open': { title: 'Follow up the lead', maker: true, days: 7, act: 'followup' },
  'crm:deal_quiet': { title: 'Follow up the deal', maker: true, days: 7, act: 'followup' }, 'crm:deal_late': { title: 'Ask the customer when they decide', maker: true, act: 'followup' },
  'crm:deal_lost': { title: 'Ask the customer why we lost', maker: true, days: 1, act: 'followup' }, 'crm:quote_expiring': { title: 'Follow up the quotation before it expires', maker: true, days: 3, act: 'followup' },
  'crm:invoice_overdue': { title: 'Ask the customer for the overdue payment', roles: ['finance'] }, 'crm:customer_quiet': { title: 'Win the customer back', maker: true, days: 90, act: 'followup' },
  'sales:quotation': { title: 'Follow up the quotation with the customer', maker: true, days: 3 }, 'sales:sales_order': { title: 'Confirm the order, or cancel it', maker: true, days: 2 },
  'sales:delivery_note': { title: 'Pack and deliver the goods', roles: ['warehouse'] }, 'sales:invoice': { title: 'Invoice what was delivered', roles: ['finance'] }, 'sales:invoice_first': { title: 'Invoice the order', roles: ['finance'] },
  'sales:payment': { title: 'Ask the customer for the payment', roles: ['finance'], days: 30 },
  'purchase:material_request': { title: 'Decide the purchase request', roles: ['purchaser'], days: 1 }, 'purchase:rfq': { title: 'Ask the suppliers for their prices', maker: true, days: 3 }, 'purchase:purchase_order': { title: 'Confirm the purchase order, or cancel it', maker: true, days: 2 },
  'purchase:goods_receipt': { title: 'Ask the supplier when the goods come', maker: true, days: 7 }, 'purchase:bill': { title: 'Enter the supplier’s bill', roles: ['finance'], days: 2 }, 'purchase:payment': { title: 'Plan the payment to the supplier', roles: ['finance'], days: 25 },
  'transfer:dispatch': { title: 'Send the goods', roles: ['warehouse'] }, 'transfer:receive': { title: 'Count and receive the goods', roles: ['warehouse'], days: 1 },
  'books:expense_claim': { title: 'Decide the expense claim', roles: ['finance'], days: 1 }, 'books:expense_paid': { title: 'Pay the expense claim', roles: ['finance'], days: 2 }, 'books:leave': { title: 'Decide the leave request', roles: ['hr'], days: 1 },
}
/** 'Call' alone is a service call elsewhere, and reads so in Arabic. */
const kindName = (k: string) => tx(k === 'Call' ? 'Phone call' : k)
const usual = (t: ActionTrigger, setup: Setup): Pick<Automation, 'title' | 'roles' | 'maker' | 'days' | 'act' | 'followUp' | 'positions'> => { const u = USUAL[`${t.flow}:${t.id}`]; return { title: tx(u?.title ?? ''), roles: (u?.roles ?? []).filter(r => setup.roles.some(x => x.id === r)), maker: !!u?.maker, days: u?.days ?? 0, positions: u?.positions ?? [], act: u?.act ?? 'task', followUp: u?.act === 'followup' ? 'Call' : undefined } }
const people = (a: Automation, n: Names, flow: Flow) => [a.maker ? tx(flow === 'crm' ? 'the salesperson' : 'the person who made it') : '', ...a.positions.map(x => tx(n.position(x))), ...a.roles.map(n.role), ...a.groups.map(n.group), ...a.users.map(n.user)].filter(Boolean).join(', ')
/** One of them in words, as the list, the summary of a version and a comparison say it. */
export function actionWords(a: Automation, triggers: ActionTrigger[], flow: Flow, n: Names, party: (id: string) => string): string {
  const t = triggers.find(t => t.flow === flow && t.id === a.on), when = tx((a.act === 'send' && !a.days ? t?.said : t?.label) ?? a.on)
  return [`${when}, ${t?.before ? a.days === 1 ? tx('1 day before') : tf('{n} days before', { n: a.days }) : a.days ? a.days === 1 ? tx('after 1 day') : tf('after {n} days', { n: a.days }) : tx('at once')}`,
    a.act === 'send' ? tf('tell {name}', { name: n.link(a.link ?? '') }) : a.act === 'draft' ? tf('prepare the draft and ask {who}', { who: people(a, n, flow) }) : a.act === 'followup' ? tf('plan a follow-up ({kind}) for {who}', { kind: kindName(a.followUp ?? 'Call'), who: people(a, n, flow) }) : a.act === 'notify' ? tf('tell {name}', { name: people(a, n, flow) }) : tf('a task for {who}', { who: people(a, n, flow) }),
    a.due === undefined ? '' : a.due === 0 ? tx('due the same day') : a.due === 1 ? tx('due in 1 day') : tf('due in {n} days', { n: a.due }), a.amountFrom === undefined ? '' : tf('only from a total of AED {n}', { n: a.amountFrom.toLocaleString('en-US') }), a.branchIds?.length ? tf('only in {names}', { names: a.branchIds.map(n.branch).join(', ') }) : '',
    a.partyIds?.length ? tf('only for {names}', { names: a.partyIds.map(party).join(', ') }) : '', a.email ? tx('also by email') : '', a.stays ? tx('stays until it is marked done') : '', a.active ? '' : tx('switched off')].filter(Boolean).join(' · ')
}

export function ActionsSection({ list, own, isCompany, ro, setup, flow, names, reload, onChange }: { list: Automation[]; own: boolean; isCompany: boolean; ro: boolean; setup: Setup; flow: Flow; names: Names; reload: () => Promise<unknown>; onChange: (l: Automation[] | null) => void }) {
  const { idx } = useApp()
  const [edit, setEdit] = useState<{ a: Automation; index: number } | null>(null)
  const [log, setLog] = useState(false), [systems, setSystems] = useState(false)
  const triggers = setup.catalog.triggers.filter(t => t.flow === flow)
  if (!triggers.length) return null
  const party = (id: string) => [...idx.data.customers, ...idx.data.suppliers, ...setup.parties].find(p => p.id === id)?.name ?? tx('a former customer or supplier')
  const start = () => { const t = triggers.find(x => !list.some(a => a.on === x.id)) ?? triggers[0]!; setEdit({ index: -1, a: { id: newId(), active: true, on: t.id, users: [], groups: [], ...usual(t, setup) } }) }
  return (
    <Section title={<><ListTodo size={15} aria-hidden /> {tx(flow === 'crm' ? 'Automatic actions' : 'Automatic tasks')}</>} actions={!ro && <Btn size="sm" icon={<Plus size={14} />} onClick={start} data-testid="ps-auto-new">{tx('Add')}</Btn>}>
      <p className="small muted">{tx(flow === 'crm' ? 'PROfixs plans a follow-up for the salesperson, asks someone to act, or tells them, when a lead, deal or customer is left waiting. It counts from the day you publish. It never sends anything to a customer.' : 'PROfixs asks someone to act when a document waits, prepares the next document as a draft, or tells an outside system. It never posts, approves or pays.')}</p>
      {!isCompany && <p className="small muted" data-testid="ps-auto-from">{own ? <>{tx('This branch has its own automatic tasks.')} <button className="link small" disabled={ro} onClick={() => onChange(null)} data-testid="ps-auto-company">{tx('Use the company’s instead')}</button></> : tx('These come from the company setup.')}</p>}
      {!list.length ? <p className="small muted" data-testid="ps-auto-empty">{tx('None yet. Everyone finds their own next step, as today.')}</p>
        : <ul className="ps-list" data-testid="ps-auto-list">{list.map((a, i) => <li key={a.id} className={a.active ? undefined : 'off'} data-testid={`ps-auto-${a.title}`}>
          <div><b dir="auto">{a.title}</b>{!a.active && <> <Badge tone="neutral">{tx('Off')}</Badge></>}<div className="small">{actionWords({ ...a, active: true }, triggers, flow, names, party)}</div></div>
          {!ro && <span className="ps-row-acts"><button className="btn btn-sm btn-edit" aria-label={tf('Edit {name}', { name: a.title })} onClick={() => setEdit({ a, index: i })} data-testid={`ps-auto-edit-${a.title}`}><Pencil size={15} /></button><button className="btn btn-ghost" aria-label={tf('Remove {name}', { name: a.title })} onClick={() => onChange(list.filter((_, j) => j !== i))} data-testid={`ps-auto-del-${a.title}`}><Trash2 size={15} /></button></span>}
        </li>)}</ul>}
      <span className="ps-auto-links"><button className="link small" onClick={() => setLog(true)} data-testid="ps-auto-log">{tx('What PROfixs did')}</button>{setup.canEdit && <button className="link small" onClick={() => setSystems(true)} data-testid="ps-auto-systems">{tx('Outside systems')}</button>}</span>
      {systems && <LinksPop setup={setup} reload={reload} onClose={() => setSystems(false)} />}
      {edit && <ActionPop first={edit.a} isNew={edit.index < 0} triggers={triggers} setup={setup} flow={flow} names={names} party={party} isCompany={isCompany} reload={reload} onClose={() => setEdit(null)}
        onSave={a => { onChange(edit.index < 0 ? [...list, a] : list.map((x, j) => j === edit.index ? a : x)); setEdit(null) }} />}
      {log && <LogPop flow={flow} canEdit={setup.canEdit} onClose={() => setLog(false)} />}
    </Section>
  )
}

const tog = <T,>(list: T[], x: T) => list.includes(x) ? list.filter(y => y !== x) : [...list, x]
const whole = (v: string) => { const n = Math.floor(Number(v)); return v.trim() === '' || !Number.isFinite(n) || n < 0 ? undefined : Math.min(n, 365) }

/** One automatic task: when, what, for whom. What is seldom needed is under More choices. */
function ActionPop({ first, isNew, triggers, setup, flow, names, party, isCompany, reload, onClose, onSave }: { first: Automation; isNew: boolean; triggers: ActionTrigger[]; setup: Setup; flow: Flow; names: Names; party: (id: string) => string; isCompany: boolean; reload: () => Promise<unknown>; onClose: () => void; onSave: (a: Automation) => void }) {
  const [a, setA] = useState<Automation>(first)
  const [lateSet, setLate] = useState(first.days > 0)
  const [group, setGroup] = useState(false), [link, setLink] = useState<'new' | 'edit' | null>(null)
  const crm = flow === 'crm', plan = a.act === 'followup', told = a.act === 'notify', send = a.act === 'send', to = setup.links.find(l => l.id === a.link)
  // someone's own words, or people they chose, stay when another step is picked
  const [touched, setTouched] = useState({ title: !isNew, who: !isNew, days: !isNew, act: !isNew })
  const set = (patch: Partial<Automation>) => setA(x => ({ ...x, ...patch }))
  const t = triggers.find(x => x.id === a.on)!, late = lateSet || !!t.before
  const nobody = !a.maker && !a.roles.length && !a.users.length && !a.positions.length && !a.groups.length
  const who = (patch: Partial<Automation>) => { setTouched(x => ({ ...x, who: true })); set(patch) }
  const pick = (id: string) => {
    const n = triggers.find(x => x.id === id)!, u = usual(n, setup)
    set({ on: id, ...(touched.title ? {} : { title: u.title }), ...(touched.who ? {} : { roles: u.roles, maker: u.maker, positions: u.positions }), ...(crm && !touched.act && a.act !== 'send' ? { act: u.act, followUp: u.followUp } : {}), ...(touched.days ? {} : { days: u.days }), ...(n.draft || a.act === 'send' || crm ? {} : { act: 'task' as const }), ...(n.amount ? {} : { amountFrom: undefined }), ...(n.party ? {} : { partyIds: undefined }) })
    if (!touched.days) setLate(u.days > 0)
  }
  const act = (x: Partial<Automation>) => { setTouched(v => ({ ...v, act: true })); set({ followUp: undefined, ...x }) }
  const save = () => { const { followUp, due, amountFrom, branchIds, partyIds, email, stays, link: _l, ...rest } = a
    // a message has a name of its own and nobody to do it
    if (send) return onSave({ ...rest, link: to!.id, title: tf('Tell {name}: {what}', { name: to!.name, what: tx(late ? t.label : t.said) }).slice(0, 120), days: late ? a.days : 0, maker: false, roles: [], users: [], positions: [], groups: [], ...(amountFrom === undefined ? {} : { amountFrom }), ...(branchIds?.length ? { branchIds } : {}), ...(partyIds?.length ? { partyIds } : {}) })
    onSave({ ...rest, title: a.title.trim(), days: late ? a.days : 0, ...(plan ? { followUp: followUp ?? 'Call' } : {}), ...(due === undefined || told ? {} : { due }), ...(amountFrom === undefined ? {} : { amountFrom }), ...(branchIds?.length ? { branchIds } : {}), ...(partyIds?.length ? { partyIds } : {}), ...(email ? { email } : {}), ...(stays && !told && !plan ? { stays } : {}) }) }
  const problem = send ? !to ? tx('Choose the outside system.') : late && !a.days ? tx('Enter after how many days.') : '' : a.title.trim().length < 3 ? tx('Say what is to be done.') : nobody ? tx('Choose who gets it.') : late && !a.days ? tx(t.before ? 'Enter how many days before.' : 'Enter after how many days.') : ''
  const [more] = useState(() => { const a = first; return !!(a.amountFrom !== undefined || a.branchIds?.length || a.partyIds?.length || a.email || a.stays || a.groups.length || a.users.length) })
  const check = (on: boolean, label: React.ReactNode, act: () => void, testid: string, key?: string) => <label key={key ?? testid} className="ps-check"><input type="checkbox" checked={on} onChange={act} data-testid={testid} /> {label}</label>
  return (
    <Modal help={crm ? 'crm:settings#Set what follows a call or a visit' : 'settings:process#Set the business rules and notifications'} entry title={tx(crm ? isNew ? 'New automatic action' : 'Automatic action' : isNew ? 'New automatic task' : 'Automatic task')} onClose={onClose} actions={<><Btn variant="primary" disabled={!!problem} title={problem || undefined} onClick={save} data-testid="ps-auto-save">{tx('Save')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop ps-auto-pop" data-testid="ps-auto-pop">
        <Field label="When" required wide><select value={a.on} onChange={e => pick(e.target.value)} data-testid="ps-auto-on">{triggers.map(x => <option key={x.id} value={x.id}>{tx(send && !late ? x.said : x.label)}</option>)}</select></Field>
        {t.before ? <Field label="Days before" required hint={tx('How many days before the date PROfixs acts.')}><input type="number" min={1} max={365} value={a.days || ''} onChange={e => { setTouched(x => ({ ...x, days: true })); set({ days: whole(e.target.value) ?? 0 }) }} data-testid="ps-auto-days" /></Field> : <Field label="How soon" wide><div className="ps-auto-soon">
          <label className="ps-check"><input type="radio" name="soon" checked={!late} onChange={() => { setTouched(x => ({ ...x, days: true })); setLate(false) }} data-testid="ps-auto-now" /> {tx('As soon as it happens')}</label>
          <label className="ps-check"><input type="radio" name="soon" checked={late} onChange={() => { setTouched(x => ({ ...x, days: true })); setLate(true); if (!a.days) set({ days: 1 }) }} data-testid="ps-auto-later" /> {tx('Only if it still waits after')}</label>
          <span className="ps-auto-days"><input type="number" min={1} max={365} disabled={!late} value={late ? a.days || '' : ''} onChange={e => { setTouched(x => ({ ...x, days: true })); set({ days: whole(e.target.value) ?? 0 }) }} aria-label={tx('Days')} data-testid="ps-auto-days" /> {tx('days')}</span></div></Field>}
        <Field label="What PROfixs does" wide><div className="ps-checks">
          {crm && <label className="ps-check"><input type="radio" name="act" checked={plan} onChange={() => act({ act: 'followup', followUp: 'Call' })} data-testid="ps-auto-act-followup" /> {tx('Plan a follow-up for the salesperson, in the CRM')}</label>}
          <label className="ps-check"><input type="radio" name="act" checked={a.act === 'task'} onChange={() => act({ act: 'task' })} data-testid="ps-auto-act-task" /> {tx(crm ? 'Ask someone to do it, in My Tasks' : 'Ask someone to do it')}</label>
          {crm && <label className="ps-check"><input type="radio" name="act" checked={told} onChange={() => act({ act: 'notify' })} data-testid="ps-auto-act-notify" /> {tx('Only tell someone, in the bell')}</label>}
          {t.draft && <label className="ps-check"><input type="radio" name="act" checked={a.act === 'draft'} onChange={() => set({ act: 'draft' })} data-testid="ps-auto-act-draft" /> {tx(t.draft === 'delivery' ? 'Prepare the delivery note as a draft, and ask someone to check and submit it' : 'Prepare the invoice as a draft, and ask someone to check and submit it')}</label>}
          <label className="ps-check"><input type="radio" name="act" checked={send} onChange={() => { act({ act: 'send', link: a.link ?? (setup.links.length === 1 ? setup.links[0]!.id : undefined) }); if (!touched.days) setLate(false) }} data-testid="ps-auto-act-send" /> {tx('Tell an outside system, such as a delivery company or your website')}</label></div></Field>
        {send && <Field label="Outside system" required wide hint={to && !to.active ? tx('It is switched off, so nothing is sent.') : undefined}><div className="ps-link-pick"><select value={a.link ?? ''} onChange={e => e.target.value === '+' ? setLink('new') : set({ link: e.target.value || undefined })} data-testid="ps-auto-link"><option value="">{tx('Choose')}</option>{setup.links.map(l => <option key={l.id} value={l.id}>{l.name}{l.active ? '' : ` (${tx('off')})`}</option>)}<option value="+">+ {tx('New outside system')}</option></select>
          {to && <Btn size="sm" onClick={() => setLink('edit')} data-testid="ps-auto-link-edit">{tx('Open')}</Btn>}</div></Field>}
        {plan && <Field label="Kind of follow-up"><select value={a.followUp} onChange={e => set({ followUp: e.target.value as Automation['followUp'] })} data-testid="ps-auto-kind">{(['Call', 'Visit', 'Meeting', 'Email', 'Task'] as const).map(k => <option key={k} value={k}>{kindName(k)}</option>)}</select></Field>}
        {!send && <><Field label={told ? 'What they are told' : 'What is to be done'} required wide><input value={a.title} maxLength={120} onChange={e => { setTouched(x => ({ ...x, title: true })); set({ title: e.target.value }) }} data-testid="ps-auto-title" /></Field>
        <Field label="Who gets it" required wide hint={tx(plan ? 'It goes to the salesperson. Anyone else chosen gets it only when there is no salesperson, or they do not work in that branch.' : told ? 'All of them are told. Only people who work in its branch.' : 'Any one of them can do it. Only people who work in the document’s branch are asked.')}><div className="ps-checks">
          {check(a.maker, tx(crm ? 'The salesperson' : 'The person who made the document'), () => who({ maker: !a.maker }), 'ps-auto-maker')}
          {setup.roles.map(r => check(a.roles.includes(r.id), r.name, () => who({ roles: tog(a.roles, r.id) }), `ps-auto-role-${r.id}`))}
          {[...(crm ? setup.catalog.crmPositions ?? [] : []), ...setup.catalog.positions].map(x => check(a.positions.includes(x.id), <>{tx(x.label)} <span className="muted small">({tx(x.help)})</span></>, () => who({ positions: tog(a.positions, x.id) }), `ps-auto-pos-${x.id}`))}</div></Field>
        {!told && <Field label="Finish within (days)" hint={tx(plan ? 'Leave empty: due the same day.' : 'Leave empty for no date. It then shows as overdue once the date has passed.')}><input type="number" min={0} max={365} value={a.due ?? ''} onChange={e => set({ due: whole(e.target.value) })} data-testid="ps-auto-due" /></Field>}</>}
        <details open={more || undefined} data-testid="ps-auto-more"><summary>{tx('More choices')}</summary>
          {!send && <><Field label="Or by group" wide><div className="ps-checks">{setup.groups.filter(g => g.active || a.groups.includes(g.id)).map(g => check(a.groups.includes(g.id), <>{g.name} <span className="muted small">({g.members.length})</span></>, () => who({ groups: tog(a.groups, g.id) }), `ps-auto-group-${g.name}`, g.id))}
            <button type="button" className="link small" onClick={e => { e.preventDefault(); setGroup(true) }} data-testid="ps-auto-group-new">{tx('+ New group')}</button></div></Field>
          <Field label="Or by named user" wide><div className="ps-checks">{setup.users.map(u => check(a.users.includes(u.id), <>{u.name} <span className="muted small">({setup.roles.find(q => q.id === u.roleId)?.name})</span></>, () => who({ users: tog(a.users, u.id) }), `ps-auto-user-${u.name}`, u.id))}</div></Field></>}
          {t.amount && <Field label="Only from a total of (AED)" hint={tx(t.kind === 'crm_lead' ? 'The estimated value. Leave empty for every lead' : 'Leave empty for every document')}><input inputMode="decimal" value={a.amountFrom ?? ''} onChange={e => { const n = Number(e.target.value); set({ amountFrom: e.target.value.trim() === '' || !Number.isFinite(n) || n < 0 ? undefined : n }) }} data-testid="ps-auto-amount" /></Field>}
          {isCompany && setup.branches.length > 1 && <Field label="Only in these branches" wide hint={tx('None chosen: every branch')}><div className="ps-checks">{setup.branches.map(b => check(!!a.branchIds?.includes(b.id), b.name, () => set({ branchIds: tog(a.branchIds ?? [], b.id) }), `ps-auto-branch-${b.id}`))}</div></Field>}
          {t.party && <Field label={flow === 'purchase' ? 'Only for these suppliers' : 'Only for these customers'} wide hint={tx('None chosen: all of them')}><PartyPick vals={a.partyIds ?? []} onPick={v => set({ partyIds: tog(a.partyIds ?? [], v) })} docType={flow === 'purchase' ? 'purchase_order' : 'sales_order'} setup={setup} id="auto" /></Field>}
          <div className="ps-checks">{!send && check(!!a.email, <>{tx('Also tell them by email')}{setup.mailReady ? '' : ` (${tx('waits until email sending is on in Settings')})`}</>, () => set({ email: a.email ? undefined : true }), 'ps-auto-email')}
            {!send && !plan && !told && check(!!a.stays, tx('Keep it open until someone marks it done, even when the document has moved on'), () => set({ stays: a.stays ? undefined : true }), 'ps-auto-stays')}
            {check(!a.active, tx('Switched off for now'), () => set({ active: !a.active }), 'ps-auto-off')}</div>
        </details>
        <p className="ps-auto-says" data-testid="ps-auto-says">{problem ? <span className="ps-problems">{problem}</span> : actionWords({ ...a, days: late ? a.days : 0 }, triggers, flow, names, party)}</p>
      </div>
      {link && <LinkPop link={link === 'edit' ? to : undefined} onClose={() => setLink(null)} onSaved={async id => { await reload(); set({ link: id }) }} />}
      {group && <GroupPop setup={setup} onClose={() => setGroup(false)} onSaved={async id => { await reload(); who({ groups: [...a.groups, id] }); setGroup(false) }} />}
    </Modal>
  )
}

const WORD: Record<TodoRow['status'], [string, 'amber' | 'green' | 'neutral' | 'red']> = { open: ['Open', 'amber'], done: ['Done', 'green'], moved: ['Closed by itself', 'neutral'], failed: ['Not made', 'red'], sending: ['Being sent', 'amber'], sent: ['Sent', 'green'] }
/** Every task made lately and what became of it; one that could not be made says why and can be tried again. */
function LogPop({ flow, canEdit, onClose }: { flow: Flow; canEdit: boolean; onClose: () => void }) {
  const { serverAct, busy } = useApp()
  const [got, setGot] = useState<{ rows: TodoRow[]; err?: string } | null>(null)
  const load = () => actionRunsOnServer(flow).then(r => setGot({ rows: r.rows }), e => setGot({ rows: [], err: (e as Error).message }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [flow])
  return <Modal wide title={tx('What PROfixs did')} onClose={onClose} actions={<Btn onClick={onClose}>{tx('Close')}</Btn>}>
    <div className="pa-stack" data-testid="ps-auto-runs">{!got ? <p className="muted">{tx('Loading…')}</p> : got.err ? <p className="ps-problems" role="alert">{got.err}</p>
      : !got.rows.length ? <EmptyState title={tx('Nothing yet')}>{tx('Once an automatic task is published, each one made appears here.')}</EmptyState>
      : <table className="dt dt-stack"><thead><tr><th>{tx('Document')}</th><th>{tx('Task')}</th><th>{tx('For')}</th><th>{madeWord()}</th><th>{tx('Status')}</th><th /></tr></thead><tbody>{got.rows.map(r => <tr key={r.id} data-testid={`ps-auto-run-${r.docNo}`}>
        <td><b>{r.docNo}</b></td><td data-stack-label={tx('Task')}><div dir="auto">{r.title}{(r.problem || r.draftNote || r.note) && <div className={r.problem ? 'small ps-problems' : 'small muted'}>{r.problem || r.draftNote || r.note}</div>}</div></td><td data-stack-label={tx('For')}>{r.who || '–'}</td>
        <td data-stack-label={madeWord()}>{companyWhen(r.madeAt, { year: false })}</td><td data-stack-label={tx('Status')}><div><Badge tone={WORD[r.status][1]}>{tx(r.status === 'failed' && r.message ? 'Not sent' : WORD[r.status][0])}</Badge>{r.closedBy && <div className="small muted">{r.closedBy}</div>}</div></td>
        <td>{r.status === 'failed' && canEdit && <Btn size="sm" icon={<RotateCw size={14} />} disabled={busy} onClick={() => void serverAct(() => retryActionOnServer(r.id), x => x.status === 'sending' ? tf('The message about {no} is being sent again.', { no: r.docNo }) : x.status === 'open' ? tf('The task for {no} is made.', { no: r.docNo }) : x.status === 'moved' ? tf('{no} has moved on, so there is nothing left to do.', { no: r.docNo }) : tf('Still not made. {why}', { why: x.problem ?? '' })).then(load)} data-testid={`ps-auto-retry-${r.docNo}`}>{tx('Try again')}</Btn>}</td></tr>)}</tbody></table>}</div>
  </Modal>
}
