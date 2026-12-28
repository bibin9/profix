import { onWord } from '../../lib/setupWords'
import { FindTicks } from '../../components/PagedRows'
import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { Btn, Field, Modal } from '../../components/ui'
import { listComma, t as tx, tf } from '../../lib/i18n'
import { BULK_GATES, isMaster, positionsFor, wholeCompany } from '../../lib/process'
import type { ApprovalRule, Cond, Level, Setup } from '../../lib/process'
import { WhenEditor, newGroup, whenProblem } from './Conditions'
import { GroupPop } from './Approvers'
import { MOST_LEVELS, addLevel, changeLevel, levelNo, newLevel, removeLevel, shiftLevel, stagesOf } from '../../lib/flowChart'

/* Workflow Studio: one approval rule. Its words, its checks and its form parts, shared by the Simple view (the popup) and
   the Canvas view (the settings beside the chart), so both say and allow the same. */

export const money = (n: number) => `AED ${n.toLocaleString('en-US')}`
export const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? undefined : Number(s))
export const newId = () => `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export type Names = { role: (id: string) => string; user: (id: string) => string; branch: (id: string) => string; link: (id: string) => string; group: (id: string) => string; position: (id: string) => string; when: (r: ApprovalRule) => string }
/** A condition in plain words. */
export function condWords(c: Cond, n: Names): string {
  const out: string[] = []
  if (c.amountFrom !== undefined) out.push(tf('total above {amount}', { amount: money(c.amountFrom) }))
  if (c.amountTo !== undefined) out.push(tf('total up to {amount}', { amount: money(c.amountTo) }))
  if (c.discountPctAbove !== undefined) out.push(tf('discount above {n}%', { n: c.discountPctAbove }))
  if (c.marginPctBelow !== undefined) out.push(tf('margin below {n}%', { n: c.marginPctBelow }))
  if (c.overCreditLimit) out.push(tx('customer over credit limit'))
  if (c.itemCategories?.length) out.push(tf('includes {list} items', { list: c.itemCategories.join(listComma()) }))
  if (c.branchIds?.length) out.push(tf('branch {list}', { list: c.branchIds.map(n.branch).join(listComma()) }))
  if (c.serviceOnly) out.push(tx('services only'))
  if (c.cashSale) out.push(tx('cash sale'))
  if (c.warrantyCase) out.push(tx('warranty case'))
  return out.length ? out.join(tx(' and ')) : tx('every document')
}
/** A rule's conditions in plain words: the simple ones and the grouped ones. */
export const ruleWords = (r: ApprovalRule, n: Names) => !r.when ? condWords(r.conditions, n) : Object.keys(r.conditions).length ? `${condWords(r.conditions, n)}${tx(' and ')}(${n.when(r)})` : n.when(r)
export const levelPeople = (l: Level, n: Names) => [...(l.positions ?? []).map(n.position), ...l.roles.map(n.role), ...(l.groups ?? []).map(n.group), ...l.users.map(n.user)]
export const levelWords = (l: Level, n: Names) => (l.name ? `${l.name}: ` : '') + (l.need === 'min' ? tf('at least {n} of {who}', { n: l.min ?? 0, who: levelPeople(l, n).join(listComma()) }) : levelPeople(l, n).join(tx(l.need === 'all' ? ' and ' : ' or '))) + (l.need === 'all' && levelPeople(l, n).length > 1 ? ` ${tx('(all must approve)')}` : '')
  + (l.remindAfterHours ? listComma() + (l.remindEveryHours ? tf('reminder after {n} h and every {m} h', { n: l.remindAfterHours, m: l.remindEveryHours }) : tf('reminder after {n} h', { n: l.remindAfterHours })) : '') + (l.escalateAfterHours ? listComma() + tf('escalates after {n} h to {who}', { n: l.escalateAfterHours, who: l.escalateToRole ? n.role(l.escalateToRole) : n.user(l.escalateToUser ?? '') }) : '')

/** The approvals of a rule in words, one text for each step; those asked at the same time are one step. */
export const stageWords = (levels: Level[], n: Names) => stagesOf(levels).map(s => s.length > 1 ? `${tx('at the same time')}: ${s.map(i => levelWords(levels[i]!, n)).join(' + ')}` : levelWords(levels[s[0]!]!, n))

/** Move up and Move down, for the order of approval rules and levels. Only the moves that are possible are shown. */
export function MoveBtns({ at, count, what, testid, onMove }: { at: number; count: number; what: string; testid: string; onMove: (by: -1 | 1) => void }) {
  return <>
    {at > 0 && <button type="button" className="btn btn-ghost" aria-label={tf('Move {name} up', { name: what })} title={tx('Move up')} onClick={() => onMove(-1)} data-testid={`${testid}-up`}><ArrowUp size={15} aria-hidden /></button>}
    {at < count - 1 && <button type="button" className="btn btn-ghost" aria-label={tf('Move {name} down', { name: what })} title={tx('Move down')} onClick={() => onMove(1)} data-testid={`${testid}-down`}><ArrowDown size={15} aria-hidden /></button>}
  </>
}

/* ---------------- condition fields shared by rules and skips ---------------- */
export function CondFields({ c, onChange, setup, sales, forSkip, cash, ret, money, noAmount, noBranch, at = 'incl. VAT' }: { /** a document of the whole company (payroll) */ noBranch?: boolean; /** a document with no amount (leave) */ noAmount?: boolean; /** a document without items */ money?: boolean; /** what the total is */ at?: string; c: Cond; onChange: (c: Cond) => void; setup: Setup; sales: boolean; forSkip?: boolean; cash?: boolean; ret?: boolean }) {
  const totalIs = (edge: string) => at ? tf(edge === 'above' ? 'Total above (AED, {what})' : 'Total up to (AED, {what})', { what: tx(at) }) : tx(edge === 'above' ? 'Total above (AED)' : 'Total up to (AED)')
  const put = (patch: Cond) => { const n = { ...c, ...patch }; for (const k of Object.keys(n) as (keyof Cond)[]) { const v = n[k]; if (v === undefined || v === false || (Array.isArray(v) && !v.length)) delete n[k] } onChange(n) }
  const toggle = (list: string[] | undefined, v: string) => (list ?? []).includes(v) ? (list ?? []).filter(x => x !== v) : [...(list ?? []), v]
  return <>
    {!noAmount && <div className="form-grid">
      {!forSkip && <Field label={at === 'incl. VAT' ? 'Total above (AED, incl. VAT)' : totalIs('above')} helpId="total-above" hint={tx('Leave empty for any amount')}><input inputMode="decimal" value={c.amountFrom ?? ''} onChange={e => put({ amountFrom: num(e.target.value) })} data-testid="ps-c-amountFrom" /></Field>}
      <Field label={at === 'incl. VAT' ? 'Total up to (AED, incl. VAT)' : totalIs('up to')} helpId="total-up-to" hint={tx('Leave empty for no upper limit')}><input inputMode="decimal" value={c.amountTo ?? ''} onChange={e => put({ amountTo: num(e.target.value) })} data-testid="ps-c-amountTo" /></Field>
      {sales && !forSkip && <Field label="Line discount above (%)"><input inputMode="decimal" value={c.discountPctAbove ?? ''} onChange={e => put({ discountPctAbove: num(e.target.value) })} data-testid="ps-c-discount" /></Field>}
      {sales && !forSkip && <Field label="Margin below (%)" hint={tx('On any stock line, against its cost')}><input inputMode="decimal" value={c.marginPctBelow ?? ''} onChange={e => put({ marginPctBelow: num(e.target.value) })} data-testid="ps-c-margin" /></Field>}
    </div>}
    <div className="ps-checks">
      {sales && !forSkip && <label className="ps-check"><input type="checkbox" checked={!!c.overCreditLimit} onChange={e => put({ overCreditLimit: e.target.checked })} data-testid="ps-c-credit" /> {tx('Customer is over their credit limit')}</label>}
      {sales && forSkip && <label className="ps-check"><input type="checkbox" checked={!!c.serviceOnly} onChange={e => put({ serviceOnly: e.target.checked })} data-testid="ps-c-service" /> {tx('Services only (no stock items)')}</label>}
      {sales && forSkip && cash && <label className="ps-check"><input type="checkbox" checked={!!c.cashSale} onChange={e => put({ cashSale: e.target.checked })} data-testid="ps-c-cash" /> {tx('Cash sale')}</label>}
      {ret && <label className="ps-check"><input type="checkbox" checked={!!c.warrantyCase} onChange={e => put({ warrantyCase: e.target.checked })} data-testid="ps-c-warranty" /> {tx('Warranty case (ticked on the return)')}</label>}
    </div>
    {!money && setup.categories.length > 0 && <Field label="Only when it includes items of category" wide hint={tx('None ticked means any item')}>
      <div className="ps-checks"><FindTicks items={setup.categories} text={x => x} ticked={x => (c.itemCategories ?? []).includes(x)} label="Item category" testid="ps-c-cat" row={x => <label key={x} className="ps-check"><input type="checkbox" checked={(c.itemCategories ?? []).includes(x)} onChange={() => put({ itemCategories: toggle(c.itemCategories, x) })} data-testid={`ps-c-cat-${x}`} /> {x}</label>} /></div></Field>}
    {!noBranch && setup.branches.length > 1 && <Field label="Only in branch" wide hint={tx('None ticked means every branch')}>
      <div className="ps-checks">{setup.branches.map(b => <label key={b.id} className="ps-check"><input type="checkbox" checked={(c.branchIds ?? []).includes(b.id)} onChange={() => put({ branchIds: toggle(c.branchIds, b.id) })} data-testid={`ps-c-branch-${b.code}`} /> {b.name}</label>)}</div></Field>}
  </>
}

/** What still has to be filled in before a rule can be used, in words. `taken`: the other rules' names, in small letters. */
export function ruleProblems(r: ApprovalRule, taken: string[]): string[] {
  return ruleFaults(r, taken).map(p => p.text)
}
/** The same, each with the place of its level in the rule (none: the rule itself), so the canvas shows it on that level in any language. */
export function ruleFaults(r: ApprovalRule, taken: string[]): { text: string; at?: number }[] {
  const problems: { text: string; at?: number }[] = [], no = (i: number) => levelNo(r.levels, i)
  if (!r.name.trim()) problems.push({ text: tx('Give the rule a name.') })
  else if (taken.includes(r.name.trim().toLowerCase())) problems.push({ text: tx('Another rule already has this name.') })
  if (r.conditions.amountFrom !== undefined && r.conditions.amountTo !== undefined && r.conditions.amountTo < r.conditions.amountFrom) problems.push({ text: tx('The amount range ends before it starts.') })
  r.levels.forEach((l, i) => { if (!l.roles.length && !l.users.length && !l.positions?.length && !l.groups?.length) problems.push({ text: tf('Level {no}: choose at least one approver.', { no: no(i) }), at: i }); if (l.need === 'min' && !(Number.isInteger(l.min) && l.min! >= 2 && l.min! <= 10)) problems.push({ text: tf('Level {no}: say how many people must approve (2 to 10).', { no: no(i) }), at: i }); if (l.escalateAfterHours && !l.escalateToRole && !l.escalateToUser) problems.push({ text: tf('Level {no}: choose who it escalates to.', { no: no(i) }), at: i }); if (l.remindAfterHours !== undefined && !(l.remindAfterHours > 0)) problems.push({ text: tf('Level {no}: say after how many hours the reminder is sent.', { no: no(i) }), at: i }); if (l.remindEveryHours !== undefined && !(l.remindEveryHours > 0)) problems.push({ text: tf('Level {no}: say how many hours are between reminders.', { no: no(i) }), at: i }); if (l.remindAfterHours && l.escalateAfterHours && l.remindAfterHours >= l.escalateAfterHours) problems.push({ text: tf('Level {no}: the first reminder must come before it escalates.', { no: no(i) }), at: i }) })
  if (whenProblem(r.when)) problems.push({ text: whenProblem(r.when) })
  return problems
}
/** A rule as it is kept: names trimmed, nothing left over from choices taken back. */
export const cleanRule = (r: ApprovalRule): ApprovalRule => ({ ...r, name: r.name.trim(), levels: r.levels.map((l, i) => { const n: Level = { name: l.name.trim(), need: l.need, roles: l.roles, users: l.users }; if (l.need === 'min') n.min = l.min; if (l.positions?.length) n.positions = l.positions; if (l.groups?.length) n.groups = l.groups; if (l.escalateAfterHours) { n.escalateAfterHours = l.escalateAfterHours; if (l.escalateToRole) n.escalateToRole = l.escalateToRole; else if (l.escalateToUser) n.escalateToUser = l.escalateToUser } if (l.remindAfterHours) { n.remindAfterHours = l.remindAfterHours; if (l.remindEveryHours) n.remindEveryHours = l.remindEveryHours } if (l.with && i) n.with = true; return n }) })

/** Who approves at one level, how many of them, and what happens when nobody decides in time. */
export function LevelFields({ l, no, setup, docType, onChange, onNewGroup }: { docType: string; l: Level; no: number; setup: Setup; onChange: (patch: Partial<Level>) => void; onNewGroup: () => void }) {
  const tog = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v]
  return <>
      {no > 1 && <Field label="When is it asked?" wide hint={l.with ? tx('The document goes on when all of those asked at the same time have approved.') : undefined}><select value={l.with ? 'with' : 'after'} onChange={e => onChange({ with: e.target.value === 'with' ? true : undefined })} data-testid={`ps-level-with-${no}`}><option value="after">{tx('After the approval before it')}</option><option value="with">{tx('At the same time as the approval before it')}</option></select></Field>}
      <div className="form-grid">
        <Field label="Shown as" hint={tx('Optional, e.g. Finance Manager')}><input value={l.name} onChange={e => onChange({ name: e.target.value })} maxLength={60} data-testid={`ps-level-name-${no}`} /></Field>
        <Field label="Needed"><select value={l.need} onChange={e => onChange({ need: e.target.value as Level['need'] })} data-testid={`ps-level-need-${no}`}><option value="any">{tx('Any one of them')}</option><option value="min">{tx('At least a number of them')}</option><option value="all">{tx('All of them')}</option></select></Field>
        {l.need === 'min' && <Field label="How many people" required hint={tx('Different people; if there are fewer, the Owner fills the gap')}><input type="number" min={2} max={10} value={l.min ?? ''} onChange={e => onChange({ min: num(e.target.value) })} data-testid={`ps-level-min-${no}`} /></Field>}
      </div>
      <Field label="By position" wide hint={tx('Found for each document from Approvers; one that is not set goes to the Owner')}><div className="ps-checks">{positionsFor(setup, docType).map(x => <label key={x.id} className="ps-check"><input type="checkbox" checked={!!l.positions?.includes(x.id)} onChange={() => onChange({ positions: tog(l.positions ?? [], x.id) as Level['positions'] })} data-testid={`ps-level-pos-${no}-${x.id}`} /> {x.label} <span className="muted small">({x.help})</span></label>)}</div></Field>
      <Field label="Or by role" wide><div className="ps-checks">{setup.roles.map(x => <label key={x.id} className="ps-check"><input type="checkbox" checked={l.roles.includes(x.id)} onChange={() => onChange({ roles: tog(l.roles, x.id) })} data-testid={`ps-level-role-${no}-${x.id}`} /> {x.name}</label>)}</div></Field>
      <Field label="Or by group" wide><div className="ps-checks">{setup.groups.filter(g => g.active || l.groups?.includes(g.id)).map(g => <label key={g.id} className="ps-check"><input type="checkbox" checked={!!l.groups?.includes(g.id)} onChange={() => onChange({ groups: tog(l.groups ?? [], g.id) })} data-testid={`ps-level-group-${no}-${g.name}`} /> {g.name} <span className="muted small">({g.members.length})</span></label>)}
        <button type="button" className="link small" onClick={e => { e.preventDefault(); onNewGroup() }} data-testid={`ps-level-group-new-${no}`}>{tx('+ New group')}</button></div></Field>
      <Field label="Or by named user" wide><div className="ps-checks"><FindTicks items={setup.users} text={x => `${x.name} ${setup.roles.find(q => q.id === x.roleId)?.name ?? ''}`} ticked={x => l.users.includes(x.id)} label="Or by named user" testid={`ps-level-user-${no}`} row={x => <label key={x.id} className="ps-check"><input type="checkbox" checked={l.users.includes(x.id)} onChange={() => onChange({ users: tog(l.users, x.id) })} data-testid={`ps-level-user-${no}-${x.name}`} /> {x.name} <span className="muted small">({setup.roles.find(q => q.id === x.roleId)?.name})</span></label>} /></div></Field>
      <div className="form-grid">
        <Field label="Remind after (hours)" hint={tx('Leave empty for no reminder')}><input inputMode="decimal" value={l.remindAfterHours ?? ''} onChange={e => { const v = num(e.target.value); onChange({ remindAfterHours: v, ...(v ? {} : { remindEveryHours: undefined }) }) }} data-testid={`ps-level-remind-${no}`} /></Field>
        {!!l.remindAfterHours && <Field label="Then remind every (hours)" hint={tx('Leave empty to remind once; at most 10 reminders are sent')}><input inputMode="decimal" value={l.remindEveryHours ?? ''} onChange={e => onChange({ remindEveryHours: num(e.target.value) })} data-testid={`ps-level-every-${no}`} /></Field>}
        <Field label="Escalate if not decided within (hours)" hint={tx('Leave empty for no escalation')}><input inputMode="decimal" value={l.escalateAfterHours ?? ''} onChange={e => onChange({ escalateAfterHours: num(e.target.value) })} data-testid={`ps-level-esc-${no}`} /></Field>
        {!!l.escalateAfterHours && <Field label="Escalate to" required><select value={l.escalateToRole ? `r:${l.escalateToRole}` : l.escalateToUser ? `u:${l.escalateToUser}` : ''} onChange={e => { const v = e.target.value; onChange({ escalateToRole: v.startsWith('r:') ? v.slice(2) : undefined, escalateToUser: v.startsWith('u:') ? v.slice(2) : undefined }) }} data-testid={`ps-level-escto-${no}`}>
          <option value="">{tx('Choose')}</option><optgroup label="Role">{setup.roles.map(x => <option key={x.id} value={`r:${x.id}`}>{x.name}</option>)}</optgroup><optgroup label="User">{setup.users.map(x => <option key={x.id} value={`u:${x.id}`}>{x.name}</option>)}</optgroup></select></Field>}
      </div>
      {(!!l.remindAfterHours || !!l.escalateAfterHours) && <p className="small muted" data-testid={`ps-level-hours-${no}`}>{setup.calendar.active ? tx('Only working hours are counted, and holidays are left out. See Working hours at the top.') : tx('Every hour of every day is counted. To count only when you are at work, use Working hours at the top.')}</p>}
  </>
}

/** When a rule applies: the simple conditions and the grouped ones. */
export function RuleWhen({ r, docType, setup, onChange }: { r: ApprovalRule; docType: string; setup: Setup; onChange: (r: ApprovalRule) => void }) {
  const sales = docType === 'quotation' || docType === 'sales_order' || docType === 'invoice'
  // money documents hold no items; goods received and stock entries are valued at cost
  const money = ['receipt', 'supplier_payment', 'journal', 'pdc', 'landed_cost', 'expense_claim', 'leave', 'payroll', 'commission'].includes(docType) || isMaster(docType)
  const at = docType === 'grn' ? 'before VAT' : docType === 'payroll' ? 'net to pay' : docType === 'commission' ? 'commission' : docType === 'stock_entry' || docType === 'material_request' ? 'at cost' : money && docType !== 'landed_cost' && docType !== 'expense_claim' ? '' : undefined
  const ret = docType === 'sales_return' || docType === 'purchase_return'
  const fields = setup.catalog.fields.filter(f => f.docs.includes(docType))
  return <>
    {isMaster(docType) && <p className="small muted" data-testid="ps-master-note">{tx('With no condition, every new one waits, and every change that matters: limits, terms, bank details, prices, name, tax and active or not. A change of only the phone, address or contact goes ahead, unless you choose it below.')}</p>}
    <CondFields c={r.conditions} onChange={c => onChange({ ...r, conditions: c })} setup={setup} sales={sales} ret={ret} money={money} noAmount={docType === 'leave' || isMaster(docType)} noBranch={wholeCompany(docType)} at={at} />
    {r.when ? <><p className="small muted">{Object.keys(r.conditions).length ? tx('And also:') : tx('It applies when:')}</p>
      <WhenEditor w={r.when} onChange={w => onChange({ ...r, when: w })} onRemove={() => { const n = { ...r }; delete n.when; onChange(n) }} fields={fields} setup={setup} docType={docType} /></>
      : <Btn size="sm" icon={<Plus size={14} />} onClick={() => onChange({ ...r, when: newGroup(fields) })} data-testid="ps-when-start">{tx('Add “any of” or grouped conditions')}</Btn>}
  </>
}

/** Who may not approve: the same person twice, or an Owner on their own document. */
export function RuleFlags({ r, onChange }: { r: ApprovalRule; onChange: (r: ApprovalRule) => void }) {
  return <>
    <div className="ps-checks">
      <label className="ps-check"><input type="checkbox" checked={!!r.separate} onChange={e => { const n: ApprovalRule = { ...r, separate: true }; if (!e.target.checked) delete n.separate; onChange(n) }} data-testid="ps-rule-separate" /> {tx('A different person at each level')}</label>
      <label className="ps-check"><input type="checkbox" checked={r.ownerSelf === false} onChange={e => { const n: ApprovalRule = { ...r, ownerSelf: false }; if (!e.target.checked) delete n.ownerSelf; onChange(n) }} data-testid="ps-rule-ownerself" /> {tx('An Owner may not approve their own document (unless there is no other Owner)')}</label>
      {BULK_GATES.includes(r.gate) && <label className="ps-check"><input type="checkbox" checked={!!r.bulk} onChange={e => { const n: ApprovalRule = { ...r, bulk: true }; if (!e.target.checked) delete n.bulk; onChange(n) }} data-testid="ps-rule-bulk" /> {tx('Can be approved together with others in My Tasks. Use it for small, everyday documents.')}</label>}
    </div>
  </>
}

export function RulePop({ rule, isNew, docType, setup, reload, onClose, onSave, taken }: { reload: () => Promise<unknown>; rule: ApprovalRule; isNew: boolean; docType: string; setup: Setup; onClose: () => void; onSave: (r: ApprovalRule) => void; taken: string[] }) {
  const [r, setR] = useState<ApprovalRule>(rule)
  const setLevel = (i: number, patch: Partial<Level>) => setR(x => changeLevel([x], x.id, i, patch)[0]!)
  const [groupFor, setGroupFor] = useState<number | null>(null)
  const problems = ruleProblems(r, taken)
  // which of Move up and Move down are possible, as a place in a list
  const ends = (i: number) => { const up = shiftLevel([r], r.id, i, -1) ? 1 : 0; return { at: up, count: up + (shiftLevel([r], r.id, i, 1) ? 2 : 1) } }
  return (
    <Modal help="settings:process#Add an approval rule" entry title={isNew ? tx('New approval rule') : tf('Approval rule: {name}', { name: rule.name })} onClose={onClose} actions={<>
      <Btn variant="primary" disabled={problems.length > 0} onClick={() => onSave(cleanRule(r))} data-testid="ps-rule-save">{isNew ? tx('Add rule') : tx('Save rule')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop" data-testid="ps-rule-pop">
        <div className="form-grid">
          <Field label="Rule name" required wide><input value={r.name} onChange={e => setR({ ...r, name: e.target.value })} placeholder={tx('e.g. Orders above AED 50,000')} maxLength={80} data-testid="ps-rule-name" /></Field>
          <Field label="Rule is"><select value={r.active ? 'on' : 'off'} onChange={e => setR({ ...r, active: e.target.value === 'on' })} data-testid="ps-rule-active"><option value="on">{onWord()}</option><option value="off">{tx('Off (kept, not used)')}</option></select></Field>
        </div>
        <h4>{tx('When does it apply?')}</h4>
        <p className="small muted">{tx('Every condition you fill in must hold. Leave all empty to send every document for approval.')}</p>
        <RuleWhen r={r} docType={docType} setup={setup} onChange={setR} />
        <h4>{tx('Who approves?')}</h4>
        <p className="small muted">{tx('Levels run one after the other, or at the same time where you choose so. Inside a level, choose whether one approver is enough, a number of them, or all.')}</p>
        {r.levels.map((l, i) => <div key={i} className="ps-level" data-testid={`ps-level-${i + 1}`}>
          <div className="ps-level-head"><b>{tf('Level {no}', { no: levelNo(r.levels, i) })}</b>{r.levels.length > 1 && <span className="ps-row-acts"><MoveBtns {...ends(i)} what={tf('Level {no}', { no: levelNo(r.levels, i) })} testid={`ps-level-${i + 1}`} onMove={by => setR(x => shiftLevel([x], x.id, i, by)?.rules[0] ?? x)} />
            <button className="link small" onClick={() => setR(removeLevel([r], r.id, i)[0]!)} data-testid={`ps-level-del-${i + 1}`}>{tx('Remove level')}</button></span>}</div>
          <LevelFields docType={docType} l={l} no={i + 1} setup={setup} onChange={patch => setLevel(i, patch)} onNewGroup={() => setGroupFor(i)} />
        </div>)}
        {r.levels.length < MOST_LEVELS && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setR(addLevel([r], r.id, r.levels.length, newLevel())[0]!)} data-testid="ps-level-add">{tx('Add another level')}</Btn>}
        <RuleFlags r={r} onChange={setR} />
        {problems.length > 0 && <p className="small ps-problems" data-testid="ps-rule-problems">{problems.join(' ')}</p>}
        {groupFor !== null && <GroupPop setup={setup} onClose={() => setGroupFor(null)} onSaved={async id => { await reload(); setLevel(groupFor, { groups: [...(r.levels[groupFor]?.groups ?? []), id] }); setGroupFor(null) }} />}
      </div>
    </Modal>
  )
}

