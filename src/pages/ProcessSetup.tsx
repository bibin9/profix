import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { companyWhen } from '../lib/when'
import { ArrowDown, ArrowUp, Bell, FlaskConical, History, Lock, Pencil, Plus, ShieldCheck, SkipForward, Trash2, Users, ListChecks, Scale, X, FilePen } from 'lucide-react'
import { useApp } from '../lib/store'
import { ApiError } from '../lib/server'
import { Btn, PageHeader, Section, Badge, Field, Modal, EmptyState } from '../components/ui'
import { MasterSelect } from '../components/MasterSelect'
import {
  applyOverride, processSetupOnServer, newTemplateOnServer, saveDraftOnServer, discardDraftOnServer, publishOnServer, restoreVersionOnServer, retireTemplateOnServer, simulateOnServer, outboxOnServer, retryEmailOnServer,
  type OrderChoice, type Setup, type Template, type Flow, type Override, type Def, type StepInfo, type StepMode, type ApprovalRule, type Level, type Cond, type Skip, type Notify, type Rules, type SimResult,
} from '../lib/process'
import { WhenEditor, newGroup, whenProblem, whenWords } from './process/Conditions'
import { ApproversBody, GroupPop } from './process/Approvers'
import { StudioDocs } from './process/StudioDocs'
import { t as tx, tf } from '../lib/i18n'
import { BUY_USUAL, SALE_USUAL, chooseStandard, toggleAlso } from '../lib/docOrder'

/* Settings › Workflow Studio (server build; Process Setup until 22 Dec): one screen where an administrator sets how sales, purchase and stock
   transfers run in this company, a branch or a department. Changes are a draft until published; documents already
   in progress keep the version they started with. */

const MODE_LABEL: Record<StepMode, string> = { mandatory: 'Mandatory', optional: 'Optional', disabled: 'Off' }
const money = (n: number) => `AED ${n.toLocaleString('en-US')}`
const when = (iso: string | null) => iso ? companyWhen(iso) : ''
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? undefined : Number(s))
const newId = () => `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

type Names = { role: (id: string) => string; user: (id: string) => string; branch: (id: string) => string; group: (id: string) => string; position: (id: string) => string; when: (r: ApprovalRule) => string }
/** A condition in plain words. */
function condWords(c: Cond, n: Names): string {
  const out: string[] = []
  if (c.amountFrom !== undefined) out.push(`total above ${money(c.amountFrom)}`)
  if (c.amountTo !== undefined) out.push(`total up to ${money(c.amountTo)}`)
  if (c.discountPctAbove !== undefined) out.push(`discount above ${c.discountPctAbove}%`)
  if (c.marginPctBelow !== undefined) out.push(`margin below ${c.marginPctBelow}%`)
  if (c.overCreditLimit) out.push('customer over credit limit')
  if (c.itemCategories?.length) out.push(`includes ${c.itemCategories.join(', ')} items`)
  if (c.branchIds?.length) out.push(`branch ${c.branchIds.map(n.branch).join(', ')}`)
  if (c.serviceOnly) out.push('services only')
  if (c.cashSale) out.push('cash sale')
  if (c.warrantyCase) out.push('warranty case')
  return out.length ? out.join(' and ') : 'every document'
}
/** A rule's conditions in plain words: the simple ones and the grouped ones. */
const ruleWords = (r: ApprovalRule, n: Names) => !r.when ? condWords(r.conditions, n) : Object.keys(r.conditions).length ? `${condWords(r.conditions, n)} and (${n.when(r)})` : n.when(r)
const levelPeople = (l: Level, n: Names) => [...(l.positions ?? []).map(n.position), ...l.roles.map(n.role), ...(l.groups ?? []).map(n.group), ...l.users.map(n.user)]
const levelWords = (l: Level, n: Names) => (l.name ? `${l.name}: ` : '') + (l.need === 'min' ? `at least ${l.min} of ${levelPeople(l, n).join(', ')}` : levelPeople(l, n).join(l.need === 'all' ? ' and ' : ' or ')) + (l.need === 'all' && levelPeople(l, n).length > 1 ? ' (all must approve)' : '')
  + (l.escalateAfterHours ? `, escalates after ${l.escalateAfterHours} h to ${l.escalateToRole ? n.role(l.escalateToRole) : n.user(l.escalateToUser ?? '')}` : '')

export function ProcessSetupPage() {
  const { toast, branchesAllowed, idx } = useApp()
  void branchesAllowed
  const [setup, setSetup] = useState<Setup | null>(null)
  const [err, setErr] = useState('')
  const [flow, setFlow] = useState<Flow>('sales')
  const [tplId, setTplId] = useState('')
  const [work, setWork] = useState<Override>({})
  const [saved, setSaved] = useState<Override>({})
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<{ kind: 'step'; step: string } | { kind: 'versions' } | { kind: 'test' } | { kind: 'approvers' } | null>(null)
  const [pop, setPop] = useState<'publish' | 'scope' | null>(null)

  const load = useCallback(async (keep?: string) => {
    try {
      const s = await processSetupOnServer()
      setSetup(s); setErr('')
      return { s, keep }
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'The process setup could not be loaded.'); return null }
  }, [])
  // first read: the answer arrives later, so nothing is set while the effect itself runs
  useEffect(() => { processSetupOnServer().then(s => { setSetup(s); setErr('') }, e => setErr(e instanceof ApiError ? e.message : 'The process setup could not be loaded.')) }, [])

  // changes not saved yet stay as they are; otherwise the setup is read again
  useOnRefresh(() => { if (same(work, saved)) void load() })
  const tpls = useMemo(() => (setup?.templates ?? []).filter(t => t.flow === flow), [setup, flow])
  const tpl: Template | undefined = tpls.find(t => t.id === tplId) ?? tpls.find(t => t.scopeKind === 'company')
  // the settings being edited start from the draft when there is one, else from what is live
  const base = tpl?.draft?.definition ?? tpl?.live?.definition ?? {}
  const baseKey = `${tpl?.id}:${tpl?.draft?.id ?? ''}:${tpl?.live?.id ?? ''}:${JSON.stringify(base)}`
  const [seenKey, setSeenKey] = useState('')
  if (seenKey !== baseKey) { setSeenKey(baseKey); setWork(base); setSaved(base) }

  if (err) return <div><PageHeader title="Workflow Studio" /><EmptyState art="lock" title="Not available">{err}</EmptyState></div>
  if (!setup || !tpl) return <div><PageHeader title="Workflow Studio" /><p className="muted" style={{ padding: 20 }}>Loading…</p></div>

  const cat = setup.catalog.flows.find(f => f.id === flow)!
  const names: Names = { role: id => setup.roles.find(r => r.id === id)?.name ?? id, user: id => setup.users.find(u => u.id === id)?.name ?? 'a former user', branch: id => setup.branches.find(b => b.id === id)?.name ?? id,
    group: id => setup.groups.find(g => g.id === id)?.name ?? 'a former group', position: id => setup.catalog.positions.find(p => p.id === id)?.label ?? id,
    when: r => r.when ? whenWords(r.when, setup, id => setup.parties.find(p => p.id === id)?.name ?? [...idx.data.customers, ...idx.data.suppliers].find(p => p.id === id)?.name ?? id) : '' }
  const company = tpls.find(t => t.scopeKind === 'company')
  const isCompany = tpl.scopeKind === 'company'
  // what this scope inherits: the shipped default for the company; the company's live setup for a branch or department
  const parent: Def = isCompany ? cat.defaults : applyOverride(cat.defaults, company?.live?.definition)
  const shown: Def = applyOverride(parent, work)
  const dirty = !same(work, saved)
  const hasDraft = !!tpl.draft || dirty
  const ro = !setup.canEdit
  const scopeName = (t: Template) => t.scopeKind === 'company' ? 'Company (all branches)' : t.scopeKind === 'branch' ? `Branch: ${names.branch(t.branchId ?? '')}` : `Department: ${t.department}`
  const above = isCompany ? 'the standard flow' : 'the company setup'

  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true)
    try { const r = await fn(); if (ok) toast('ok', ok); return r }
    catch (e) { toast('err', e instanceof ApiError ? e.message : (e as Error).message); return undefined }
    finally { setBusy(false) }
  }
  const saveDraft = async (quiet = false) => {
    const r = await run(() => saveDraftOnServer(tpl.id, work), quiet ? undefined : 'Draft saved. Nothing changes for users until you publish it.')
    if (r) { setSaved(work); await load() }
    return !!r
  }
  const set = (patch: Override) => setWork(w => ({ ...w, ...patch }))
  const unset = (key: keyof Override) => setWork(w => { const n = { ...w }; delete n[key]; return n })
  // 21 Dec (client): Save makes a draft first, per document type; off, Save submits at once (same checks and approval flow)
  // 22 Dec (client): who may delete or amend a posted document of a step; the company default is the Owner and Finance
  const setPosted = (id: string, v: 'owner_finance' | 'owner' | 'off') => setWork(w => { const d = { ...(w.rules?.posted ?? {}) }; if (v === (parent.rules.posted?.[id] ?? 'owner_finance')) delete d[id]; else d[id] = v; const rules: Rules = { ...(w.rules ?? {}), posted: d }; if (!Object.keys(d).length) delete rules.posted; const n: Override = { ...w, rules }; if (!Object.keys(rules).length) delete n.rules; return n })
  const setDraft = (id: string, on: boolean) => setWork(w => { const d = { ...(w.rules?.draft ?? {}) }; if (on === (parent.rules.draft?.[id] !== false)) delete d[id]; else d[id] = on; const rules: Rules = { ...(w.rules ?? {}), draft: d }; if (!Object.keys(d).length) delete rules.draft; const n: Override = { ...w, rules }; if (!Object.keys(rules).length) delete n.rules; return n })
  const setStep = (id: string, mode: StepMode | 'inherit') => setWork(w => { const steps = { ...(w.steps ?? {}) }; if (mode === 'inherit' || mode === parent.steps[id]) delete steps[id]; else steps[id] = mode; const n: Override = { ...w, steps }; if (!Object.keys(steps).length) delete n.steps; return n })
  const setRule = <K extends keyof Rules>(k: K, v: Rules[K] | undefined) => setWork(w => { const rules = { ...(w.rules ?? {}) }; if (v === undefined || same(v, parent.rules[k])) delete rules[k]; else rules[k] = v; const n: Override = { ...w, rules }; if (!Object.keys(rules).length) delete n.rules; return n })
  // the rules another flow has for the whole company, for the counts in the Documents list
  const companyDef = (f: Flow): Def => { const t = setup.templates.find(x => x.flow === f && x.scopeKind === 'company'); return applyOverride(setup.catalog.flows.find(x => x.id === f)!.defaults, t?.draft?.definition ?? t?.live?.definition) }
  const stepInfo = panel?.kind === 'step' ? cat.steps.find(s => s.id === panel.step) : undefined

  return (
    <div className="ps" data-testid="process-setup">
      <PageHeader title="Workflow Studio" subtitle={<span className="muted">How sales, purchase and stock transfers run in your company: which steps are used, what needs approval and by whom, and the rules on the way. Set it once for the company; a branch or department can have its own. Nothing changes for users until you publish, and documents already in progress keep the setup they started with.</span>}
        actions={<>
          <Btn icon={<FlaskConical size={15} />} onClick={() => setPanel({ kind: 'test' })} data-testid="ps-test">Test a document</Btn>
          <Btn icon={<Users size={15} />} onClick={() => setPanel({ kind: 'approvers' })} data-testid="ps-approvers">Approvers</Btn>
          <Btn icon={<History size={15} />} onClick={() => setPanel({ kind: 'versions' })} data-testid="ps-versions">Versions ({tpl.versions.filter(v => v.status !== 'draft').length})</Btn>
        </>} />
      <div className="toolbar slim ps-bar">
        <div className="seg" role="tablist" aria-label="Flow">{setup.catalog.flows.map(f => <button key={f.id} role="tab" aria-selected={flow === f.id} className={flow === f.id ? 'on' : ''} disabled={dirty} title={dirty ? 'Save or discard your changes first' : undefined} onClick={() => { setFlow(f.id); setTplId(''); setPanel(null) }} data-testid={`ps-flow-${f.id}`}>{f.label}</button>)}</div>
        <label className="ps-scope"><span className="small muted">Applies to</span>
          <select value={tpl.id} disabled={dirty} title={dirty ? 'Save or discard your changes first' : undefined} onChange={e => { if (e.target.value === '+') setPop('scope'); else { setTplId(e.target.value); setPanel(null) } }} data-testid="ps-scope">
            {tpls.map(t => <option key={t.id} value={t.id}>{scopeName(t)}{t.scopeKind !== 'company' && !t.live ? ' (not in use)' : ''}</option>)}
            {!ro && <option value="+">+ New setup for a branch or department…</option>}
          </select></label>
        <span className="ps-state" data-testid="ps-state">
          {tpl.live ? <Badge tone="green">Version {tpl.live.versionNo} is live</Badge> : <Badge tone="neutral">Not in use: follows {above}</Badge>}
          {hasDraft && <Badge tone="amber">{dirty ? 'Unsaved changes' : `Draft v${tpl.draft?.versionNo} not published`}</Badge>}
        </span>
        {!ro && <span className="ps-acts">
          {dirty && <Btn disabled={busy} onClick={() => void saveDraft()} data-testid="ps-save">Save draft</Btn>}
          {hasDraft && <Btn variant="primary" disabled={busy} onClick={() => setPop('publish')} data-testid="ps-publish">Publish…</Btn>}
          {hasDraft && <Btn variant="ghost" disabled={busy} onClick={() => { if (dirty) setWork(saved); else void run(() => discardDraftOnServer(tpl.id), 'Draft discarded.').then(r => { if (r) void load() }) }} data-testid="ps-discard">{dirty ? 'Undo changes' : 'Discard draft'}</Btn>}
          {!isCompany && tpl.live && !hasDraft && <Btn variant="ghost" disabled={busy} onClick={() => void run(() => retireTemplateOnServer(tpl.id), `${scopeName(tpl)} follows the company setup again.`).then(r => { if (r) void load() })} data-testid="ps-retire">Stop using this setup</Btn>}
        </span>}
        {ro && <Badge tone="blue">View only: an administrator changes this</Badge>}
      </div>
      {tpl.live && <p className="small muted ps-live" data-testid="ps-live-note">Live: version {tpl.live.versionNo}, published by {tpl.live.publishedBy ?? 'the system'} on {when(tpl.live.publishedAt)}{tpl.live.note ? ` · “${tpl.live.note}”` : ''}</p>}

      <div className="ps-studio">
      <StudioDocs flows={setup.catalog.flows} flow={flow} step={panel?.kind === 'step' ? panel.step : null} locked={dirty}
        rulesOf={(f, gate) => (f === flow ? shown : companyDef(f)).approvals.filter(r => r.active && r.gate === gate).length}
        onPick={(f, step) => { if (f !== flow) { setFlow(f); setTplId('') } setPanel({ kind: 'step', step }) }} />
      <div className="ps-grid">
        <div className="ps-flow" data-testid="ps-steps">
          {cat.steps.map((s, i) => {
            const mode = shown.steps[s.id] ?? 'optional', own = work.steps?.[s.id] !== undefined
            const gate = s.gate?.gate
            const rules = gate ? shown.approvals.filter(r => r.gate === gate) : []
            const skips = shown.skips.filter(k => k.step === s.id)
            const fields = shown.rules.mandatoryFields[s.id] ?? []
            const canOpen = !!(s.gate || s.skippable || s.fields?.length)
            return <div key={s.id} className="ps-step-wrap">
              {i > 0 && <div className="ps-arrow" aria-hidden><ArrowDown size={16} /></div>}
              <div className={`ps-step ps-${mode}${panel?.kind === 'step' && panel.step === s.id ? ' on' : ''}`} data-testid={`ps-step-${s.id}`} data-mode={mode}>
                <div className="ps-step-head">
                  <span className="ps-no">{i + 1}</span>
                  <b>{s.label}</b>
                  {s.locked ? <span className="ps-lock" title={s.locked}><Lock size={13} aria-hidden /> Built in</span>
                    : <span className="seg ps-mode" role="group" aria-label={`${s.label} is`}>{s.modes.map(m => <button key={m} className={mode === m ? 'on' : ''} aria-pressed={mode === m} disabled={ro} onClick={() => setStep(s.id, m)} data-testid={`ps-mode-${s.id}-${m}`}>{MODE_LABEL[m]}</button>)}</span>}
                  {!s.locked && !isCompany && <span className="small muted">{own ? <button className="link small" disabled={ro} onClick={() => setStep(s.id, 'inherit')}>same as company</button> : 'from company'}</span>}
                </div>
                <div className="small muted">{s.locked ?? s.help[mode]}</div>
                <div className="ps-chips">
                  {s.gate && <button className={`chip-lite ps-chip${rules.length ? ' has' : ''}`} onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-chip-approval-${s.id}`}><ShieldCheck size={13} aria-hidden /> {rules.filter(r => r.active).length ? `${rules.filter(r => r.active).length} approval rule${rules.filter(r => r.active).length > 1 ? 's' : ''}` : 'No approval'}</button>}
                  {s.skippable && mode === 'mandatory' && <button className={`chip-lite ps-chip${skips.length ? ' has' : ''}`} onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-chip-skip-${s.id}`}><SkipForward size={13} aria-hidden /> {skips.length ? `${skips.length} allowed skip${skips.length > 1 ? 's' : ''}` : 'No skips allowed'}</button>}
                  {!!s.fields?.length && mode !== 'disabled' && <button className={`chip-lite ps-chip${fields.length ? ' has' : ''}`} onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-chip-fields-${s.id}`}><ListChecks size={13} aria-hidden /> {fields.length ? `${fields.length} mandatory field${fields.length > 1 ? 's' : ''}` : 'No extra mandatory fields'}</button>}
                  {s.draft && mode !== 'disabled' && (() => { const on = shown.rules.draft?.[s.id] !== false
                    return <button className={`chip-lite ps-chip${on ? '' : ' has'}`} aria-pressed={on} disabled={ro} onClick={() => setDraft(s.id, !on)} data-testid={`ps-draft-${s.id}`} data-on={on ? 'true' : 'false'}
                      title={on ? 'Save keeps a draft; Submit moves it on. Click to make Save submit at once.' : 'Save submits at once, through the same checks and approvals. Click to keep a draft first.'}>
                      <FilePen size={13} aria-hidden /> {on ? 'Save as draft, then Submit' : 'Save submits at once (no draft)'}</button> })()}
                  {s.posted && (() => { const v = shown.rules.posted?.[s.id] ?? 'owner_finance'
                    const next = v === 'owner_finance' ? 'owner' : v === 'owner' ? 'off' : 'owner_finance'
                    return <button className={`chip-lite ps-chip${v === 'owner_finance' ? '' : ' has'}`} disabled={ro} onClick={() => setPosted(s.id, next)} data-testid={`ps-posted-${s.id}`} data-value={v}
                      title={'Who may delete or amend it after it is posted (its posting is reversed, with a reason). Click to change.'}>
                      <Pencil size={13} aria-hidden /> {v === 'owner_finance' ? 'After posting: Owner and Finance may amend or delete' : v === 'owner' ? 'After posting: only the Owner may amend or delete' : 'After posting: no amend or delete'}</button> })()}
                  {canOpen && <button className="link small" onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-open-${s.id}`}>{ro ? 'View' : 'Set up'}</button>}
                </div>
              </div>
            </div>
          })}
        </div>

        <div className="ps-side">
          <Section title={<><Scale size={15} aria-hidden /> Business rules</>}>
            <div className="ps-rules" data-testid="ps-rules">
              {cat.rules.includes('creditLimit') && <Field label="Customer over credit limit" hint={{ block: 'The order stops on credit hold until Finance releases it (as today).', approval: 'The order is sent for approval instead of the hold.', off: 'No credit limit check on orders.' }[shown.rules.creditLimit]}>
                <select value={shown.rules.creditLimit} disabled={ro} onChange={e => setRule('creditLimit', e.target.value as Rules['creditLimit'])} data-testid="ps-rule-creditLimit"><option value="block">Stop the order (credit hold)</option><option value="approval">Send for approval</option><option value="off">Do not check</option></select></Field>}
              {([['partialDelivery', 'Part delivery of an order'], ['partialInvoice', 'Part invoicing of an order'], ['partialReceipt', 'Part receipt of a purchase order']] as const).filter(([k]) => cat.rules.includes(k)).map(([k, label]) =>
                <Field key={k} label={label} hint={shown.rules[k] ? 'Allowed: part now, the rest later.' : 'Not allowed: everything left goes in one go.'}>
                  <select value={shown.rules[k] ? 'yes' : 'no'} disabled={ro} onChange={e => setRule(k, e.target.value === 'yes')} data-testid={`ps-rule-${k}`}><option value="yes">Allowed</option><option value="no">Not allowed</option></select></Field>)}
              {cat.rules.includes('numbering') && <Field label="Document numbers" hint={shown.rules.numbering === 'branch' ? 'Each branch has its own series with its code in the number, such as SO-DXB-2026-0001.' : 'One series for the whole company (as today).'}>
                <select value={shown.rules.numbering} disabled={ro} onChange={e => setRule('numbering', e.target.value as Rules['numbering'])} data-testid="ps-rule-numbering"><option value="company">One series for the company</option><option value="branch">A series per branch</option></select></Field>}
              {cat.rules.includes('saleOrder') && tpl.scopeKind !== 'department' && <OrderOfDocs sale choices={setup.catalog.saleOrders} value={shown.rules.saleOrder ?? SALE_USUAL} ro={ro} testid="ps-order-sale" onChange={v => setRule('saleOrder', v)} />}
              {cat.rules.includes('buyOrder') && tpl.scopeKind !== 'department' && <OrderOfDocs sale={false} choices={setup.catalog.buyOrders} value={shown.rules.buyOrder ?? BUY_USUAL} ro={ro} testid="ps-order-buy" onChange={v => setRule('buyOrder', v)} />}
            </div>
            <p className="small muted">Selling below zero stock is always refused; it is not a setting.</p>
          </Section>
          <NotifySection shown={shown} parent={parent} own={work.notifications !== undefined} isCompany={isCompany} ro={ro} setup={setup} flow={flow} names={names} onChange={list => list === null ? unset('notifications') : set({ notifications: list })} />
        </div>
      </div>
      </div>

      {stepInfo && <StepPanel step={stepInfo} shown={shown} work={work} parent={parent} isCompany={isCompany} ro={ro} setup={setup} names={names} above={above} reload={() => load()}
        onClose={() => setPanel(null)} set={set} unset={unset}
        setFields={(fields) => setWork(w => { const mf = { ...(w.rules?.mandatoryFields ?? {}) }; if (same(fields, parent.rules.mandatoryFields[stepInfo.id] ?? [])) delete mf[stepInfo.id]; else mf[stepInfo.id] = fields; const rules: Rules = { ...(w.rules ?? {}), mandatoryFields: mf }; if (!Object.keys(mf).length) delete rules.mandatoryFields; const n: Override = { ...w, rules }; if (!Object.keys(rules).length) delete n.rules; return n })} />}
      {panel?.kind === 'approvers' && <SidePanel title="Approvers" onClose={() => setPanel(null)} testid="ps-approvers-panel"><ApproversBody setup={setup} onSaved={() => load()} /></SidePanel>}
      {panel?.kind === 'versions' && <VersionsPanel tpl={tpl} ro={ro} busy={busy} names={names} cat={cat} orders={{ sale: setup.catalog.saleOrders, buy: setup.catalog.buyOrders }} onClose={() => setPanel(null)}
        onRestore={v => void run(() => restoreVersionOnServer(tpl.id, v), 'That version is now the draft. Check it, then publish.').then(r => { if (r) { setPanel(null); void load() } })} />}
      {panel?.kind === 'test' && <TestPanel setup={setup} flow={flow} tpl={tpl} work={work} hasDraft={hasDraft} dirty={dirty} saveDraft={() => saveDraft(true)} onClose={() => setPanel(null)} />}

      {pop === 'publish' && <PublishPop scope={scopeName(tpl)} flowLabel={cat.label} busy={busy} onClose={() => setPop(null)} onPublish={async note => {
        if (dirty && !(await saveDraft(true))) return
        const r = await run(() => publishOnServer(tpl.id, note), `Published. ${cat.label} documents started from now on follow version ${(tpl.draft?.versionNo ?? (tpl.versions[0]?.versionNo ?? 0) + 1)}; documents in progress keep theirs.`)
        if (r) { setPop(null); await load() }
      }} />}
      {pop === 'scope' && <ScopePop setup={setup} flow={flow} taken={tpls} busy={busy} onClose={() => setPop(null)} onSave={async b => {
        const r = await run(() => newTemplateOnServer({ flow, ...b }), 'Setup created as a draft. It follows the company until you change and publish it.')
        if (r) { setPop(null); await load(); setTplId(r.id) }
      }} />}
    </div>
  )
}

/** Workflow Studio 2A: which document comes first. The standard is what the screens lead with; the others are offered too. */
function OrderOfDocs<T extends string>({ sale, choices, value, ro, testid, onChange }: { sale: boolean; choices: OrderChoice<T>[]; value: T[]; ro: boolean; testid: string; onChange: (v: T[]) => void }) {
  const std = value[0]!, alone = std === 'pay_first'
  const also = choices.filter(c => c.id !== std && c.id !== 'pay_first')
  return <div className="ps-order" data-testid={testid}>
    <Field label={sale ? tx('Order of sales documents') : tx('Order of purchase documents')} hint={tx(choices.find(c => c.id === std)?.help ?? '')}>
      <select value={std} disabled={ro} onChange={e => onChange(chooseStandard(value, e.target.value as T))} data-testid={`${testid}-std`}>{choices.map(c => <option key={c.id} value={c.id}>{tx(c.label)}</option>)}</select></Field>
    {alone ? null : <fieldset className="ps-also"><legend className="small muted">{tx('Also allow')}</legend>
      {also.map(c => <label key={c.id} className="ps-check" title={tx(c.help)}><input type="checkbox" checked={value.includes(c.id)} disabled={ro} onChange={e => onChange(toggleAlso(value, c.id, e.target.checked))} data-testid={`${testid}-also-${c.id}`} /> {tx(c.label)}</label>)}</fieldset>}
    <p className="small muted">{tx('Orders already started keep the order of documents they started with.')}</p>
  </div>
}
const orderWords = (list: readonly string[], choices: readonly OrderChoice[]) => list.map((x, i) => { const l = tx(choices.find(c => c.id === x)?.label ?? x); return i ? tf('also {name}', { name: l }) : l }).join('; ')

/* ---------------- the side panel of one step: approval rules, allowed skips, mandatory fields ---------------- */
export function SidePanel({ title, onClose, children, testid }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; testid: string }) {
  return <div className="ps-panel-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
    <div className="drawer-backdrop" onClick={onClose} />
    <aside className="ps-panel" role="dialog" aria-modal="true" data-testid={testid}>
      <header><h2>{title}</h2><button className="btn btn-ghost" onClick={onClose} aria-label="Close" data-testid="ps-panel-close"><X size={18} /></button></header>
      <div className="ps-panel-body">{children}</div>
    </aside>
  </div>
}

/** Move up and Move down, for the order of approval rules and levels. Only the moves that are possible are shown. */
function MoveBtns({ at, count, what, testid, onMove }: { at: number; count: number; what: string; testid: string; onMove: (by: -1 | 1) => void }) {
  return <>
    {at > 0 && <button type="button" className="btn btn-ghost" aria-label={`Move ${what} up`} title={tx('Move up')} onClick={() => onMove(-1)} data-testid={`${testid}-up`}><ArrowUp size={15} aria-hidden /></button>}
    {at < count - 1 && <button type="button" className="btn btn-ghost" aria-label={`Move ${what} down`} title={tx('Move down')} onClick={() => onMove(1)} data-testid={`${testid}-down`}><ArrowDown size={15} aria-hidden /></button>}
  </>
}

function StepPanel({ step, shown, work, isCompany, ro, setup, names, above, reload, onClose, set, unset, setFields }: { reload: () => Promise<unknown>; step: StepInfo; shown: Def; work: Override; parent: Def; isCompany: boolean; ro: boolean; setup: Setup; names: Names; above: string
  onClose: () => void; set: (p: Override) => void; unset: (k: keyof Override) => void; setFields: (f: string[]) => void }) {
  const [edit, setEdit] = useState<{ rule: ApprovalRule; isNew: boolean } | null>(null)
  const [skip, setSkip] = useState<{ skip: Skip; index: number } | null>(null)
  const gate = step.gate?.gate
  const rules = gate ? shown.approvals.filter(r => r.gate === gate) : []
  const ownRules = work.approvals !== undefined, ownSkips = work.skips !== undefined
  const skips = shown.skips.map((k, i) => ({ k, i })).filter(x => x.k.step === step.id)
  const mode = shown.steps[step.id]
  const fields = shown.rules.mandatoryFields[step.id] ?? []
  const saveRule = (r: ApprovalRule, isNew: boolean) => { set({ approvals: isNew ? [...shown.approvals, r] : shown.approvals.map(x => x.id === r.id ? r : x) }); setEdit(null) }
  // the first rule that fits is used, so the order matters: a rule changes places with its neighbour of the same step
  const moveRule = (i: number, by: -1 | 1) => { const a = rules[i]!, b = rules[i + by]!; set({ approvals: shown.approvals.map(x => x.id === a.id ? b : x.id === b.id ? a : x) }) }
  const inherited = (own: boolean, key: 'approvals' | 'skips', what: string) => !isCompany && <p className="small muted" data-testid={`ps-inherit-${key}`}>{own ? <>This scope has its own {what}. <button className="link small" disabled={ro} onClick={() => unset(key)}>Use the company's instead</button></> : <>These come from the company setup. Changing them here gives this scope its own {what} for the whole flow.</>}</p>
  return (
    <SidePanel title={step.label} onClose={onClose} testid="ps-step-panel">
      {step.gate && <Section title={<><ShieldCheck size={15} aria-hidden /> Approval before: {step.gate.label.toLowerCase()}</>} actions={!ro && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ isNew: true, rule: { id: newId(), name: '', gate: gate!, active: true, conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: [], users: [] }] } })} data-testid="ps-rule-new">Add rule</Btn>}>
        {inherited(ownRules, 'approvals', 'approval rules')}
        {!rules.length ? <p className="small muted" data-testid="ps-rules-empty">No approval: the user takes this step directly.</p> : <ul className="ps-list" data-testid="ps-rule-list">{rules.map((r, i) => <li key={r.id} className={r.active ? '' : 'off'} data-testid={`ps-rule-${r.name}`}>
          <div><b>{r.name}</b> {!r.active && <Badge tone="neutral">Off</Badge>}<div className="small">When: {ruleWords(r, names)}</div>
            <ol className="small ps-levels">{r.levels.map((l, i) => <li key={i}>{levelWords(l, names)}</li>)}</ol></div>
          {!ro && <span className="ps-row-acts"><MoveBtns at={i} count={rules.length} what={r.name} testid={`ps-rule-${r.name}`} onMove={by => moveRule(i, by)} />
            <button className="btn btn-ghost" aria-label={`Edit ${r.name}`} onClick={() => setEdit({ rule: r, isNew: false })} data-testid={`ps-rule-edit-${r.name}`}><Pencil size={15} /></button>
            <button className="btn btn-ghost" aria-label={`Remove ${r.name}`} onClick={() => set({ approvals: shown.approvals.filter(x => x.id !== r.id) })} data-testid={`ps-rule-del-${r.name}`}><Trash2 size={15} /></button></span>}
        </li>)}</ul>}
        {rules.length > 1 && <p className="small muted">The first rule that fits a document is the one used, from the top.</p>}
        {rules.some(r => r.active) && <p className="small muted" data-testid="ps-otherwise">{tx('Otherwise: no approval is needed.')}</p>}
      </Section>}
      {step.skippable && <Section title={<><SkipForward size={15} aria-hidden /> Allowed skips</>} actions={!ro && mode === 'mandatory' && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setSkip({ index: -1, skip: { step: step.id, name: '', conditions: {} } })} data-testid="ps-skip-new">Add skip</Btn>}>
        {mode !== 'mandatory' ? <p className="small muted">{step.label} is {mode === 'disabled' ? 'switched off' : 'optional'}, so there is nothing to skip. Set it to Mandatory to say when it may be left out.</p> : <>
          {inherited(ownSkips, 'skips', 'allowed skips')}
          {!skips.length ? <p className="small muted" data-testid="ps-skips-empty">No skips: every document must go through {step.label.toLowerCase()}.</p> : <ul className="ps-list" data-testid="ps-skip-list">{skips.map(({ k, i }) => <li key={i}>
            <div><b>{k.name || 'Allowed skip'}</b><div className="small">May be skipped when: {condWords(k.conditions, names)}</div></div>
            {!ro && <span className="ps-row-acts"><button className="btn btn-ghost" aria-label="Edit skip" onClick={() => setSkip({ skip: k, index: i })}><Pencil size={15} /></button><button className="btn btn-ghost" aria-label="Remove skip" onClick={() => set({ skips: shown.skips.filter((_, j) => j !== i) })} data-testid={`ps-skip-del-${i}`}><Trash2 size={15} /></button></span>}
          </li>)}</ul>}</>}
      </Section>}
      {!!step.fields?.length && <Section title={<><ListChecks size={15} aria-hidden /> Mandatory fields</>}>
        <p className="small muted">Fields that must be filled before a {step.label.toLowerCase()} can be saved, on top of the ones the system always needs.</p>
        <div className="ps-checks" data-testid="ps-fields">{step.fields.map(f => <label key={f.id} className="ps-check"><input type="checkbox" checked={fields.includes(f.id)} disabled={ro} onChange={e => setFields(e.target.checked ? [...fields, f.id] : fields.filter(x => x !== f.id))} data-testid={`ps-field-${f.id}`} /> {f.label}</label>)}</div>
      </Section>}
      <p className="small muted">Changes here are part of the draft. Close this panel and use Save draft or Publish at the top. Anything you do not set follows {above}.</p>
      <div className="inline-form"><Btn variant="primary" onClick={onClose} data-testid="ps-panel-done">Done</Btn></div>
      {edit && <RulePop rule={edit.rule} isNew={edit.isNew} docType={step.gate!.docType} setup={setup} reload={reload} onClose={() => setEdit(null)} onSave={r => saveRule(r, edit.isNew)} taken={shown.approvals.filter(x => x.id !== edit.rule.id).map(x => x.name.toLowerCase())} />}
      {skip && <SkipPop skip={skip.skip} stepId={step.id} setup={setup} onClose={() => setSkip(null)} onSave={k => { set({ skips: skip.index < 0 ? [...shown.skips, k] : shown.skips.map((x, j) => j === skip.index ? k : x) }); setSkip(null) }} />}
    </SidePanel>
  )
}

/* ---------------- condition fields shared by rules and skips ---------------- */
function CondFields({ c, onChange, setup, sales, forSkip, cash, ret, money, at = 'incl. VAT' }: { /** a document without items */ money?: boolean; /** what the total is */ at?: string; c: Cond; onChange: (c: Cond) => void; setup: Setup; sales: boolean; forSkip?: boolean; cash?: boolean; ret?: boolean }) {
  const totalIs = (edge: string) => at ? `Total ${edge} (AED, ${at})` : `Total ${edge} (AED)`
  const put = (patch: Cond) => { const n = { ...c, ...patch }; for (const k of Object.keys(n) as (keyof Cond)[]) { const v = n[k]; if (v === undefined || v === false || (Array.isArray(v) && !v.length)) delete n[k] } onChange(n) }
  const toggle = (list: string[] | undefined, v: string) => (list ?? []).includes(v) ? (list ?? []).filter(x => x !== v) : [...(list ?? []), v]
  return <>
    <div className="form-grid">
      {!forSkip && <Field label={at === 'incl. VAT' ? 'Total above (AED, incl. VAT)' : totalIs('above')} helpId="total-above" hint="Leave empty for any amount"><input inputMode="decimal" value={c.amountFrom ?? ''} onChange={e => put({ amountFrom: num(e.target.value) })} data-testid="ps-c-amountFrom" /></Field>}
      <Field label={at === 'incl. VAT' ? 'Total up to (AED, incl. VAT)' : totalIs('up to')} helpId="total-up-to" hint="Leave empty for no upper limit"><input inputMode="decimal" value={c.amountTo ?? ''} onChange={e => put({ amountTo: num(e.target.value) })} data-testid="ps-c-amountTo" /></Field>
      {sales && !forSkip && <Field label="Line discount above (%)"><input inputMode="decimal" value={c.discountPctAbove ?? ''} onChange={e => put({ discountPctAbove: num(e.target.value) })} data-testid="ps-c-discount" /></Field>}
      {sales && !forSkip && <Field label="Margin below (%)" hint="On any stock line, against its cost"><input inputMode="decimal" value={c.marginPctBelow ?? ''} onChange={e => put({ marginPctBelow: num(e.target.value) })} data-testid="ps-c-margin" /></Field>}
    </div>
    <div className="ps-checks">
      {sales && !forSkip && <label className="ps-check"><input type="checkbox" checked={!!c.overCreditLimit} onChange={e => put({ overCreditLimit: e.target.checked })} data-testid="ps-c-credit" /> Customer is over their credit limit</label>}
      {sales && forSkip && <label className="ps-check"><input type="checkbox" checked={!!c.serviceOnly} onChange={e => put({ serviceOnly: e.target.checked })} data-testid="ps-c-service" /> Services only (no stock items)</label>}
      {sales && forSkip && cash && <label className="ps-check"><input type="checkbox" checked={!!c.cashSale} onChange={e => put({ cashSale: e.target.checked })} data-testid="ps-c-cash" /> Cash sale</label>}
      {ret && <label className="ps-check"><input type="checkbox" checked={!!c.warrantyCase} onChange={e => put({ warrantyCase: e.target.checked })} data-testid="ps-c-warranty" /> Warranty case (ticked on the return)</label>}
    </div>
    {!money && setup.categories.length > 0 && <Field label="Only when it includes items of category" wide hint="None ticked means any item">
      <div className="ps-checks">{setup.categories.map(x => <label key={x} className="ps-check"><input type="checkbox" checked={(c.itemCategories ?? []).includes(x)} onChange={() => put({ itemCategories: toggle(c.itemCategories, x) })} data-testid={`ps-c-cat-${x}`} /> {x}</label>)}</div></Field>}
    {setup.branches.length > 1 && <Field label="Only in branch" wide hint="None ticked means every branch">
      <div className="ps-checks">{setup.branches.map(b => <label key={b.id} className="ps-check"><input type="checkbox" checked={(c.branchIds ?? []).includes(b.id)} onChange={() => put({ branchIds: toggle(c.branchIds, b.id) })} data-testid={`ps-c-branch-${b.code}`} /> {b.name}</label>)}</div></Field>}
  </>
}

function RulePop({ rule, isNew, docType, setup, reload, onClose, onSave, taken }: { reload: () => Promise<unknown>; rule: ApprovalRule; isNew: boolean; docType: string; setup: Setup; onClose: () => void; onSave: (r: ApprovalRule) => void; taken: string[] }) {
  const [r, setR] = useState<ApprovalRule>(rule)
  const sales = docType === 'quotation' || docType === 'sales_order' || docType === 'invoice'
  // money documents hold no items; goods received and stock entries are valued at cost
  const money = ['receipt', 'supplier_payment', 'journal', 'pdc', 'landed_cost'].includes(docType)
  const at = docType === 'grn' ? 'before VAT' : docType === 'stock_entry' ? 'at cost' : money && docType !== 'landed_cost' ? '' : undefined
  const ret = docType === 'sales_return' || docType === 'purchase_return'
  const setLevel = (i: number, patch: Partial<Level>) => setR(x => ({ ...x, levels: x.levels.map((l, j) => j === i ? { ...l, ...patch } : l) }))
  const tog = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v]
  const fields = setup.catalog.fields.filter(f => f.docs.includes(docType))
  const [groupFor, setGroupFor] = useState<number | null>(null)
  const problems: string[] = []
  if (!r.name.trim()) problems.push('Give the rule a name.')
  else if (taken.includes(r.name.trim().toLowerCase())) problems.push('Another rule already has this name.')
  if (r.conditions.amountFrom !== undefined && r.conditions.amountTo !== undefined && r.conditions.amountTo < r.conditions.amountFrom) problems.push('The amount range ends before it starts.')
  r.levels.forEach((l, i) => { if (!l.roles.length && !l.users.length && !l.positions?.length && !l.groups?.length) problems.push(`Level ${i + 1}: choose at least one approver.`); if (l.need === 'min' && !(Number.isInteger(l.min) && l.min! >= 2 && l.min! <= 10)) problems.push(`Level ${i + 1}: say how many people must approve (2 to 10).`); if (l.escalateAfterHours && !l.escalateToRole && !l.escalateToUser) problems.push(`Level ${i + 1}: choose who it escalates to.`) })
  if (whenProblem(r.when)) problems.push(whenProblem(r.when))
  const clean = (): ApprovalRule => ({ ...r, name: r.name.trim(), levels: r.levels.map(l => { const n: Level = { name: l.name.trim(), need: l.need, roles: l.roles, users: l.users }; if (l.need === 'min') n.min = l.min; if (l.positions?.length) n.positions = l.positions; if (l.groups?.length) n.groups = l.groups; if (l.escalateAfterHours) { n.escalateAfterHours = l.escalateAfterHours; if (l.escalateToRole) n.escalateToRole = l.escalateToRole; else if (l.escalateToUser) n.escalateToUser = l.escalateToUser } return n }) })
  return (
    <Modal title={isNew ? 'New approval rule' : `Approval rule: ${rule.name}`} onClose={onClose} actions={<>
      <Btn variant="primary" disabled={problems.length > 0} onClick={() => onSave(clean())} data-testid="ps-rule-save">{isNew ? 'Add rule' : 'Save rule'}</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <div className="ps-pop" data-testid="ps-rule-pop">
        <div className="form-grid">
          <Field label="Rule name" required wide><input value={r.name} onChange={e => setR({ ...r, name: e.target.value })} placeholder="e.g. Orders above AED 50,000" maxLength={80} data-testid="ps-rule-name" /></Field>
          <Field label="Rule is"><select value={r.active ? 'on' : 'off'} onChange={e => setR({ ...r, active: e.target.value === 'on' })} data-testid="ps-rule-active"><option value="on">On</option><option value="off">Off (kept, not used)</option></select></Field>
        </div>
        <h4>When does it apply?</h4>
        <p className="small muted">Every condition you fill in must hold. Leave all empty to send every document for approval.</p>
        <CondFields c={r.conditions} onChange={c => setR({ ...r, conditions: c })} setup={setup} sales={sales} ret={ret} money={money} at={at} />
        {r.when ? <><p className="small muted">{Object.keys(r.conditions).length ? 'And also:' : 'It applies when:'}</p>
          <WhenEditor w={r.when} onChange={w => setR({ ...r, when: w })} onRemove={() => setR(x => { const n = { ...x }; delete n.when; return n })} fields={fields} setup={setup} docType={docType} /></>
          : <Btn size="sm" icon={<Plus size={14} />} onClick={() => setR({ ...r, when: newGroup(fields) })} data-testid="ps-when-start">Add “any of” or grouped conditions</Btn>}
        <h4>Who approves?</h4>
        <p className="small muted">Levels run one after the other. Inside a level, choose whether one approver is enough, a number of them, or all.</p>
        {r.levels.map((l, i) => <div key={i} className="ps-level" data-testid={`ps-level-${i + 1}`}>
          <div className="ps-level-head"><b>Level {i + 1}</b>{r.levels.length > 1 && <span className="ps-row-acts"><MoveBtns at={i} count={r.levels.length} what={`Level ${i + 1}`} testid={`ps-level-${i + 1}`} onMove={by => setR(x => ({ ...x, levels: x.levels.map((l, j) => j === i ? x.levels[i + by]! : j === i + by ? x.levels[i]! : l) }))} />
            <button className="link small" onClick={() => setR({ ...r, levels: r.levels.filter((_, j) => j !== i) })} data-testid={`ps-level-del-${i + 1}`}>Remove level</button></span>}</div>
          <div className="form-grid">
            <Field label="Shown as" hint="Optional, e.g. Finance Manager"><input value={l.name} onChange={e => setLevel(i, { name: e.target.value })} maxLength={60} data-testid={`ps-level-name-${i + 1}`} /></Field>
            <Field label="Needed"><select value={l.need} onChange={e => setLevel(i, { need: e.target.value as Level['need'] })} data-testid={`ps-level-need-${i + 1}`}><option value="any">Any one of them</option><option value="min">At least a number of them</option><option value="all">All of them</option></select></Field>
            {l.need === 'min' && <Field label="How many people" required hint="Different people; if there are fewer, the Owner fills the gap"><input type="number" min={2} max={10} value={l.min ?? ''} onChange={e => setLevel(i, { min: num(e.target.value) })} data-testid={`ps-level-min-${i + 1}`} /></Field>}
          </div>
          <Field label="By position" wide hint="Found for each document from Approvers; one that is not set goes to the Owner"><div className="ps-checks">{setup.catalog.positions.map(x => <label key={x.id} className="ps-check"><input type="checkbox" checked={!!l.positions?.includes(x.id)} onChange={() => setLevel(i, { positions: tog(l.positions ?? [], x.id) as Level['positions'] })} data-testid={`ps-level-pos-${i + 1}-${x.id}`} /> {x.label} <span className="muted small">({x.help})</span></label>)}</div></Field>
          <Field label="Or by role" wide><div className="ps-checks">{setup.roles.map(x => <label key={x.id} className="ps-check"><input type="checkbox" checked={l.roles.includes(x.id)} onChange={() => setLevel(i, { roles: tog(l.roles, x.id) })} data-testid={`ps-level-role-${i + 1}-${x.id}`} /> {x.name}</label>)}</div></Field>
          <Field label="Or by group" wide><div className="ps-checks">{setup.groups.filter(g => g.active || l.groups?.includes(g.id)).map(g => <label key={g.id} className="ps-check"><input type="checkbox" checked={!!l.groups?.includes(g.id)} onChange={() => setLevel(i, { groups: tog(l.groups ?? [], g.id) })} data-testid={`ps-level-group-${i + 1}-${g.name}`} /> {g.name} <span className="muted small">({g.members.length})</span></label>)}
            <button type="button" className="link small" onClick={e => { e.preventDefault(); setGroupFor(i) }} data-testid={`ps-level-group-new-${i + 1}`}>+ New group</button></div></Field>
          <Field label="Or by named user" wide><div className="ps-checks">{setup.users.map(x => <label key={x.id} className="ps-check"><input type="checkbox" checked={l.users.includes(x.id)} onChange={() => setLevel(i, { users: tog(l.users, x.id) })} data-testid={`ps-level-user-${i + 1}-${x.name}`} /> {x.name} <span className="muted small">({setup.roles.find(q => q.id === x.roleId)?.name})</span></label>)}</div></Field>
          <div className="form-grid">
            <Field label="Escalate if not decided within (hours)" hint="Leave empty for no escalation"><input inputMode="decimal" value={l.escalateAfterHours ?? ''} onChange={e => setLevel(i, { escalateAfterHours: num(e.target.value) })} data-testid={`ps-level-esc-${i + 1}`} /></Field>
            {!!l.escalateAfterHours && <Field label="Escalate to" required><select value={l.escalateToRole ? `r:${l.escalateToRole}` : l.escalateToUser ? `u:${l.escalateToUser}` : ''} onChange={e => { const v = e.target.value; setLevel(i, { escalateToRole: v.startsWith('r:') ? v.slice(2) : undefined, escalateToUser: v.startsWith('u:') ? v.slice(2) : undefined }) }} data-testid={`ps-level-escto-${i + 1}`}>
              <option value="">Choose</option><optgroup label="Role">{setup.roles.map(x => <option key={x.id} value={`r:${x.id}`}>{x.name}</option>)}</optgroup><optgroup label="User">{setup.users.map(x => <option key={x.id} value={`u:${x.id}`}>{x.name}</option>)}</optgroup></select></Field>}
          </div>
        </div>)}
        {r.levels.length < 5 && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setR({ ...r, levels: [...r.levels, { name: '', need: 'any', roles: [], users: [] }] })} data-testid="ps-level-add">Add another level</Btn>}
        <div className="ps-checks">
          <label className="ps-check"><input type="checkbox" checked={!!r.separate} onChange={e => setR(x => { const n = { ...x, separate: true }; if (!e.target.checked) delete (n as ApprovalRule).separate; return n })} data-testid="ps-rule-separate" /> A different person at each level</label>
          <label className="ps-check"><input type="checkbox" checked={r.ownerSelf === false} onChange={e => setR(x => { const n: ApprovalRule = { ...x, ownerSelf: false }; if (!e.target.checked) delete n.ownerSelf; return n })} data-testid="ps-rule-ownerself" /> An Owner may not approve their own document (unless there is no other Owner)</label>
        </div>
        {problems.length > 0 && <p className="small ps-problems" data-testid="ps-rule-problems">{problems.join(' ')}</p>}
        {groupFor !== null && <GroupPop setup={setup} onClose={() => setGroupFor(null)} onSaved={async id => { await reload(); setLevel(groupFor, { groups: [...(r.levels[groupFor]?.groups ?? []), id] }); setGroupFor(null) }} />}
      </div>
    </Modal>
  )
}

function SkipPop({ skip, stepId, setup, onClose, onSave }: { skip: Skip; stepId: string; setup: Setup; onClose: () => void; onSave: (k: Skip) => void }) {
  const [k, setK] = useState<Skip>(skip)
  const empty = !Object.keys(k.conditions).length
  return (
    <Modal title="Allowed skip" onClose={onClose} actions={<><Btn variant="primary" disabled={empty} onClick={() => onSave({ ...k, name: k.name.trim() })} data-testid="ps-skip-save">Save skip</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <div className="ps-pop" data-testid="ps-skip-pop">
        <Field label="Name" wide hint="Shown to users when the step is refused, so they know what is allowed"><input value={k.name} onChange={e => setK({ ...k, name: e.target.value })} placeholder="e.g. Service-only orders" maxLength={80} data-testid="ps-skip-name" /></Field>
        <h4>The step may be skipped when</h4>
        <CondFields c={k.conditions} onChange={c => setK({ ...k, conditions: c })} setup={setup} sales={stepId === 'quotation' || stepId === 'sales_order'} forSkip cash={stepId === 'sales_order'} />
        {empty && <p className="small ps-problems">Choose at least one condition.</p>}
      </div>
    </Modal>
  )
}

/* ---------------- notifications ---------------- */
function NotifySection({ shown, own, isCompany, ro, setup, flow, names, onChange }: { shown: Def; parent: Def; own: boolean; isCompany: boolean; ro: boolean; setup: Setup; flow: Flow; names: Names; onChange: (l: Notify[] | null) => void }) {
  const { toast } = useApp()
  const [edit, setEdit] = useState<{ n: Notify; index: number } | null>(null)
  const [outbox, setOutbox] = useState<Awaited<ReturnType<typeof outboxOnServer>> | null>(null)
  const events = setup.catalog.events.filter(e => !e.flow || e.flow === flow)
  const label = (id: string) => events.find(e => e.id === id)?.label ?? id
  const who = (n: Notify) => [n.maker ? 'the maker' : '', n.approvers ? 'the approvers' : '', ...n.roles.map(names.role), ...n.users.map(names.user)].filter(Boolean).join(', ')
  const emails = shown.notifications.some(n => n.channels.includes('email'))
  return (
    <Section title={<><Bell size={15} aria-hidden /> Notifications</>} actions={!ro && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ index: -1, n: { event: events[0]!.id, maker: false, approvers: false, roles: [], users: [], channels: ['inapp'] } })} data-testid="ps-notify-new">Add</Btn>}>
      {!isCompany && <p className="small muted">{own ? <>This scope has its own notifications. <button className="link small" disabled={ro} onClick={() => onChange(null)}>Use the company's instead</button></> : 'These come from the company setup.'}</p>}
      <ul className="ps-list" data-testid="ps-notify-list">{shown.notifications.map((n, i) => <li key={i}>
        <div><b>{label(n.event)}</b><div className="small">Tell {who(n)} · {n.channels.map(c => c === 'inapp' ? 'in the app' : 'by email').join(' and ')}</div></div>
        {!ro && <span className="ps-row-acts"><button className="btn btn-ghost" aria-label={`Edit ${label(n.event)}`} onClick={() => setEdit({ n, index: i })} data-testid={`ps-notify-edit-${n.event}`}><Pencil size={15} /></button><button className="btn btn-ghost" aria-label={`Remove ${label(n.event)}`} onClick={() => onChange(shown.notifications.filter((_, j) => j !== i))} data-testid={`ps-notify-del-${n.event}`}><Trash2 size={15} /></button></span>}
      </li>)}</ul>
      {!shown.notifications.length && <p className="small muted">No notifications are sent.</p>}
      {emails && <p className="small muted" data-testid="ps-email-note">{setup.mailReady ? 'Email: sent from your company’s mail account within a minute or so.' : 'Email: sending is off, so emails wait and are not sent. Turn it on in Settings › Email Sending. In-app notifications work now.'} {!ro && <button className="link small" onClick={() => void outboxOnServer().then(setOutbox, () => undefined)} data-testid="ps-outbox">Show the emails</button>}</p>}
      {outbox && <Modal wide title="Approval emails" onClose={() => setOutbox(null)} actions={<Btn onClick={() => setOutbox(null)}>Close</Btn>}>
        {!outbox.rows.length ? <p className="muted">No emails yet.</p> : <table className="dt" data-testid="ps-outbox-table"><thead><tr><th>To</th><th>Subject</th><th>Status</th><th>When</th><th /></tr></thead><tbody>{outbox.rows.map(m => <tr key={m.id}><td>{m.to}</td><td>{m.subject}</td><td>{m.status === 'queued' ? (outbox.mailService ? 'Waiting to be sent' : 'Waiting (not sent)') : m.status === 'sent' ? 'Sent' : 'Not sent'}{m.error && <div className="small muted">{m.error}</div>}</td><td>{when(m.sentAt ?? m.at)}</td><td>{m.status === 'failed' && outbox.mailService && <Btn size="sm" onClick={() => void retryEmailOnServer(m.id).then(outboxOnServer).then(setOutbox, e => toast('err', (e as Error).message))} data-testid={`ps-outbox-retry-${m.id}`}>Send again</Btn>}</td></tr>)}</tbody></table>}
      </Modal>}
      {edit && <NotifyPop n={edit.n} events={events} setup={setup} onClose={() => setEdit(null)} onSave={n => { onChange(edit.index < 0 ? [...shown.notifications, n] : shown.notifications.map((x, j) => j === edit.index ? n : x)); setEdit(null) }} />}
    </Section>
  )
}
function NotifyPop({ n, events, setup, onClose, onSave }: { n: Notify; events: Setup['catalog']['events']; setup: Setup; onClose: () => void; onSave: (n: Notify) => void }) {
  const [v, setV] = useState<Notify>(n)
  const tog = <T,>(list: T[], x: T) => list.includes(x) ? list.filter(y => y !== x) : [...list, x]
  const approval = v.event.startsWith('approval.')
  const nobody = !v.maker && !v.approvers && !v.roles.length && !v.users.length
  return (
    <Modal title="Notification" onClose={onClose} actions={<><Btn variant="primary" disabled={nobody || !v.channels.length} onClick={() => onSave(v)} data-testid="ps-notify-save">Save</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <div className="ps-pop" data-testid="ps-notify-pop">
        <Field label="When" required wide><select value={v.event} onChange={e => setV({ ...v, event: e.target.value, approvers: e.target.value.startsWith('approval.') ? v.approvers : false })} data-testid="ps-notify-event">{['Approvals', 'Steps'].map(g => <optgroup key={g} label={g}>{events.filter(e => e.group === g).map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</optgroup>)}</select></Field>
        <Field label="Tell" required wide><div className="ps-checks">
          <label className="ps-check"><input type="checkbox" checked={v.maker} onChange={e => setV({ ...v, maker: e.target.checked })} data-testid="ps-notify-maker" /> The person who raised the document</label>
          {approval && <label className="ps-check"><input type="checkbox" checked={v.approvers} onChange={e => setV({ ...v, approvers: e.target.checked })} data-testid="ps-notify-approvers" /> Whoever must approve it now</label>}
          {setup.roles.map(r => <label key={r.id} className="ps-check"><input type="checkbox" checked={v.roles.includes(r.id)} onChange={() => setV({ ...v, roles: tog(v.roles, r.id) })} data-testid={`ps-notify-role-${r.id}`} /> {r.name}</label>)}
        </div></Field>
        <p className="small muted">A role is told only for documents of the branches its users may see.</p>
        <Field label="How" required wide><div className="ps-checks">
          <label className="ps-check"><input type="checkbox" checked={v.channels.includes('inapp')} onChange={() => setV({ ...v, channels: tog(v.channels, 'inapp' as const) })} data-testid="ps-notify-inapp" /> In the app (the bell)</label>
          <label className="ps-check"><input type="checkbox" checked={v.channels.includes('email')} onChange={() => setV({ ...v, channels: tog(v.channels, 'email' as const) })} data-testid="ps-notify-email" /> Email{setup.mailReady ? '' : ' (waits until email sending is on in Settings)'}</label>
        </div></Field>
        {nobody && <p className="small ps-problems">Choose who is told.</p>}
      </div>
    </Modal>
  )
}

/* ---------------- versions ---------------- */
function summary(o: Override, cat: Setup['catalog']['flows'][number], n: Names, orders: { sale: OrderChoice[]; buy: OrderChoice[] }): string[] {
  const out: string[] = []
  for (const [id, m] of Object.entries(o.steps ?? {})) out.push(`${cat.steps.find(s => s.id === id)?.label ?? id}: ${MODE_LABEL[m]}`)
  for (const r of o.approvals ?? []) out.push(`Approval “${r.name}”${r.active ? '' : ' (off)'}: ${ruleWords(r, n)} → ${r.levels.map(l => levelWords(l, n)).join(', then ')}`)
  for (const k of o.skips ?? []) out.push(`${cat.steps.find(s => s.id === k.step)?.label ?? k.step} may be skipped: ${condWords(k.conditions, n)}`)
  const R = o.rules ?? {}
  if (R.creditLimit) out.push(`Credit limit: ${{ block: 'stop the order', approval: 'send for approval', off: 'no check' }[R.creditLimit]}`)
  if (R.partialDelivery !== undefined) out.push(`Part delivery ${R.partialDelivery ? 'allowed' : 'not allowed'}`)
  if (R.partialInvoice !== undefined) out.push(`Part invoicing ${R.partialInvoice ? 'allowed' : 'not allowed'}`)
  if (R.partialReceipt !== undefined) out.push(`Part receipt ${R.partialReceipt ? 'allowed' : 'not allowed'}`)
  if (R.saleOrder) out.push(tf('Order of sales documents: {list}', { list: orderWords(R.saleOrder, orders.sale) }))
  if (R.buyOrder) out.push(tf('Order of purchase documents: {list}', { list: orderWords(R.buyOrder, orders.buy) }))
  if (R.numbering) out.push(`Numbers: ${R.numbering === 'branch' ? 'a series per branch' : 'one series for the company'}`)
  for (const [step, f] of Object.entries(R.mandatoryFields ?? {})) if (f.length) out.push(`${cat.steps.find(s => s.id === step)?.label ?? step}: mandatory ${f.map(x => cat.steps.find(s => s.id === step)?.fields?.find(y => y.id === x)?.label ?? x).join(', ')}`)
  for (const [step, v] of Object.entries(R.draft ?? {})) out.push(`${cat.steps.find(s => s.id === step)?.label ?? step}: ${v ? 'saved as a draft first, then Submit' : 'Save submits at once (no draft)'}`)
  if (o.notifications) out.push(`${o.notifications.length} notification${o.notifications.length === 1 ? '' : 's'} set`)
  return out
}
function VersionsPanel({ tpl, ro, busy, names, cat, orders, onClose, onRestore }: { orders: { sale: OrderChoice[]; buy: OrderChoice[] }; tpl: Template; ro: boolean; busy: boolean; names: Names; cat: Setup['catalog']['flows'][number]; onClose: () => void; onRestore: (versionId: string) => void }) {
  // the definitions of older versions are read when the panel opens (the list itself carries only who and when)
  const defs = useMemo(() => { const d: Record<string, Override> = {}; if (tpl.live) d[tpl.live.id] = tpl.live.definition; if (tpl.draft) d[tpl.draft.id] = tpl.draft.definition; return d }, [tpl])
  return (
    <SidePanel title="Versions" onClose={onClose} testid="ps-versions-panel">
      <p className="small muted">Every published version is kept. Documents in progress stay on the version they started with. Restoring copies an old version into the draft, for you to check and publish again.</p>
      <ul className="ps-list ps-versions" data-testid="ps-version-list">{tpl.versions.map(v => { const lines = defs[v.id] ? summary(defs[v.id]!, cat, names, orders) : null; return <li key={v.id} data-testid={`ps-version-${v.versionNo}`}>
        <div><b>Version {v.versionNo}</b> <Badge tone={v.status === 'published' ? 'green' : v.status === 'draft' ? 'amber' : 'neutral'}>{v.status === 'published' ? 'Live' : v.status === 'draft' ? 'Draft' : 'Earlier'}</Badge>
          <div className="small">{v.status === 'draft' ? `Being edited by ${v.createdBy ?? 'someone'} since ${when(v.createdAt)}` : `Published by ${v.publishedBy ?? 'the system'} on ${when(v.publishedAt)}`}</div>
          {v.note && <div className="small muted">“{v.note}”</div>}
          {lines && (lines.length ? <ul className="small ps-sum">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <div className="small muted">The standard flow, nothing changed.</div>)}</div>
        {!ro && v.status === 'retired' && <Btn size="sm" disabled={busy} onClick={() => onRestore(v.id)} data-testid={`ps-restore-${v.versionNo}`}>Restore into draft</Btn>}
      </li> })}</ul>
    </SidePanel>
  )
}

/* ---------------- test a sample document ---------------- */
function TestPanel({ setup, flow, tpl, work, hasDraft, dirty, saveDraft, onClose }: { setup: Setup; flow: Flow; tpl: Template; work: Override; hasDraft: boolean; dirty: boolean; saveDraft: () => Promise<boolean>; onClose: () => void }) {
  const { toast, idx } = useApp()
  const [f, setF] = useState({ branchId: tpl.branchId ?? setup.branches[0]?.id ?? '', department: tpl.department ?? '', amount: '60000', discountPct: '', marginPct: '', category: '', overCreditLimit: false, serviceOnly: false, cashSale: false, useDraft: hasDraft,
    makerId: '', warehouse: '', currency: 'AED', partyId: '', partyGroup: '', creditDays: '', newParty: false, warrantyCase: false })
  const [res, setRes] = useState<SimResult | null>(null)
  // the extra questions appear only where a rule of this flow (live or being edited) asks about them
  const uses = (id: string) => JSON.stringify(setup.templates.filter(t => t.flow === flow).map(t => [t.live?.definition, t.draft?.definition])).includes(`"field":"${id}"`) || JSON.stringify(work).includes(`"field":"${id}"`)
  const sales = flow === 'sales'
  const go = async () => {
    try {
      if (f.useDraft && dirty && !(await saveDraft())) return
      setRes(await simulateOnServer({ flow, branchId: f.branchId, ...(f.department ? { department: f.department } : {}), ...(f.useDraft ? { draftTemplateId: tpl.id } : {}), amount: Number(f.amount) || 0, discountPct: Number(f.discountPct) || 0, marginPct: f.marginPct.trim() === '' ? null : Number(f.marginPct),
        overCreditLimit: f.overCreditLimit, category: f.category, serviceOnly: f.serviceOnly, cashSale: f.cashSale, newParty: f.newParty, warrantyCase: f.warrantyCase, currency: f.currency, creditDays: f.creditDays.trim() === '' ? null : Number(f.creditDays),
        ...(f.makerId ? { makerId: f.makerId } : {}), ...(f.warehouse ? { warehouse: f.warehouse } : {}), ...(f.partyId ? { partyId: f.partyId } : {}), ...(f.partyGroup ? { partyGroup: f.partyGroup } : {}) }))
    } catch (e) { toast('err', (e as Error).message) }
  }
  return (
    <SidePanel title="Test a document" onClose={onClose} testid="ps-test-panel">
      <p className="small muted">Describe a document and see which steps it goes through and who would have to approve it. Nothing is saved.</p>
      <div className="form-grid">
        <Field label="Branch" required><MasterSelect kind="branch" noOpen value={f.branchId} onChange={v => { setF({ ...f, branchId: v }); setRes(null) }} testid="ps-t-branch">{setup.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
        <Field label="Sent by" hint="Names the managers who would approve"><select value={f.makerId} onChange={e => setF({ ...f, makerId: e.target.value })} data-testid="ps-t-maker"><option value="">Anyone</option>{setup.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        {setup.departments.length > 0 && <Field label="Maker's department"><select value={f.department} onChange={e => setF({ ...f, department: e.target.value })} data-testid="ps-t-dept"><option value="">Any</option>{setup.departments.map(d => <option key={d} value={d}>{d}</option>)}</select></Field>}
        <Field label="Total (AED, incl. VAT)"><input inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="ps-t-amount" /></Field>
        {sales && <Field label="Highest line discount (%)"><input inputMode="decimal" value={f.discountPct} onChange={e => setF({ ...f, discountPct: e.target.value })} data-testid="ps-t-discount" /></Field>}
        {sales && <Field label="Lowest margin (%)"><input inputMode="decimal" value={f.marginPct} onChange={e => setF({ ...f, marginPct: e.target.value })} data-testid="ps-t-margin" /></Field>}
        <Field label="Item category"><select value={f.category} onChange={e => setF({ ...f, category: e.target.value })} data-testid="ps-t-category"><option value="">Any</option>{setup.categories.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
        {uses('warehouse') && <Field label="Warehouse"><MasterSelect kind="warehouse" noOpen value={f.warehouse} onChange={v => setF({ ...f, warehouse: v })} testid="ps-t-warehouse"><option value="">Any</option>{setup.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>}
        {uses('party') && <Field label={flow === 'purchase' ? 'Supplier' : 'Customer'}><MasterSelect kind={flow === 'purchase' ? 'supplier' : 'customer'} noOpen value={f.partyId} onChange={v => setF({ ...f, partyId: v })} testid="ps-t-party"><option value="">Any</option>{(flow === 'purchase' ? idx.data.suppliers : idx.data.customers).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</MasterSelect></Field>}
        {uses('partyGroup') && <Field label="Customer group"><select value={f.partyGroup} onChange={e => setF({ ...f, partyGroup: e.target.value })} data-testid="ps-t-group"><option value="">Any</option>{setup.partyGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
        {uses('currency') && <Field label="Currency"><select value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })} data-testid="ps-t-currency">{setup.currencies.map(c => <option key={c}>{c}</option>)}</select></Field>}
        {uses('creditDays') && <Field label="Payment terms (days)"><input inputMode="numeric" value={f.creditDays} onChange={e => setF({ ...f, creditDays: e.target.value })} data-testid="ps-t-days" /></Field>}
      </div>
      <div className="ps-checks">
        {uses('newParty') && <label className="ps-check"><input type="checkbox" checked={f.newParty} onChange={e => setF({ ...f, newParty: e.target.checked })} data-testid="ps-t-new" /> New customer or supplier</label>}
        {uses('warrantyCase') && <label className="ps-check"><input type="checkbox" checked={f.warrantyCase} onChange={e => setF({ ...f, warrantyCase: e.target.checked })} data-testid="ps-t-warranty" /> Warranty case</label>}
        {sales && <label className="ps-check"><input type="checkbox" checked={f.overCreditLimit} onChange={e => setF({ ...f, overCreditLimit: e.target.checked })} data-testid="ps-t-credit" /> Customer over credit limit</label>}
        {sales && <label className="ps-check"><input type="checkbox" checked={f.serviceOnly} onChange={e => setF({ ...f, serviceOnly: e.target.checked })} data-testid="ps-t-service" /> Services only</label>}
        {sales && <label className="ps-check"><input type="checkbox" checked={f.cashSale} onChange={e => setF({ ...f, cashSale: e.target.checked })} data-testid="ps-t-cash" /> Cash sale</label>}
        {hasDraft && <label className="ps-check"><input type="checkbox" checked={f.useDraft} onChange={e => setF({ ...f, useDraft: e.target.checked })} data-testid="ps-t-draft" /> Try my unpublished changes</label>}
      </div>
      <div className="inline-form"><Btn variant="primary" icon={<FlaskConical size={15} />} onClick={() => void go()} data-testid="ps-t-run">Show what happens</Btn></div>
      {res && <div data-testid="ps-t-result">
        <p className="small muted">Setup used: {res.sources.length ? res.sources.map(s => `${s.label} v${s.versionNo}`).join(' + ') : 'the standard flow'}{f.useDraft ? ' (with your draft)' : ''}</p>
        <ol className="ps-sim">{res.steps.map(s => { const g = res.gates.find(x => x.step === s.id); return <li key={s.id} className={s.mode === 'disabled' ? 'off' : ''} data-testid={`ps-t-step-${s.id}`}>
          <b>{s.label}</b> <Badge tone={s.mode === 'disabled' ? 'neutral' : s.skipped ? 'blue' : s.mode === 'mandatory' ? 'teal' : 'neutral'}>{s.mode === 'disabled' ? 'Off' : s.skipped ? 'May be skipped' : MODE_LABEL[s.mode]}</Badge>
          {s.skipped && <div className="small muted">{s.skipReason}</div>}
          {g && (g.needsApproval ? <div className="small ps-need" data-testid={`ps-t-gate-${s.id}`}><ShieldCheck size={13} aria-hidden /> Needs approval ({g.rule}): {g.reasons.join('; ')}<ol>{g.levels.map(l => <li key={l.level}>{l.need === 'min' ? `at least ${l.min} of ${l.approvers.join(', ')}` : l.approvers.join(l.need === 'all' ? ' and ' : ' or ')}{l.need === 'all' && l.approvers.length > 1 ? ' (all)' : ''}{l.escalation ? ` · escalates ${l.escalation}` : ''}</li>)}</ol></div>
            : <div className="small muted" data-testid={`ps-t-gate-${s.id}`}>No approval needed.</div>)}
        </li> })}</ol>
      </div>}
    </SidePanel>
  )
}

/* ---------------- popups: publish, new scope ---------------- */
function PublishPop({ scope, flowLabel, busy, onClose, onPublish }: { scope: string; flowLabel: string; busy: boolean; onClose: () => void; onPublish: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('')
  return (
    <Modal title={`Publish ${flowLabel.toLowerCase()} setup`} onClose={onClose} actions={<><Btn variant="primary" disabled={busy || note.trim().length < 3} onClick={() => void onPublish(note.trim())} data-testid="ps-publish-save">Publish</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <p>This applies to <b>{scope}</b> for documents started from now on. Documents already in progress keep the setup they started with. The change is recorded in the audit log.</p>
      <Field label="What changed?" required wide hint="A few words for the version history"><input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="e.g. Orders above AED 50,000 need Finance approval" data-testid="ps-publish-note" /></Field>
    </Modal>
  )
}
function ScopePop({ setup, flow, taken, busy, onClose, onSave }: { setup: Setup; flow: Flow; taken: Template[]; busy: boolean; onClose: () => void; onSave: (b: { scopeKind: 'branch' | 'department'; branchId?: string; department?: string }) => Promise<void> }) {
  const free = setup.branches.filter(b => !taken.some(t => t.scopeKind === 'branch' && t.branchId === b.id))
  const [kind, setKind] = useState<'branch' | 'department'>('branch')
  const [branchId, setBranchId] = useState(free[0]?.id ?? '')
  const [department, setDepartment] = useState('')
  const dup = kind === 'department' && taken.some(t => t.scopeKind === 'department' && (t.department ?? '').toLowerCase() === department.trim().toLowerCase())
  const ok = kind === 'branch' ? !!branchId && free.some(b => b.id === branchId) : department.trim().length > 0 && !dup
  void flow
  return (
    <Modal title="New setup for a branch or department" onClose={onClose} actions={<><Btn variant="primary" disabled={busy || !ok} onClick={() => void onSave(kind === 'branch' ? { scopeKind: 'branch', branchId } : { scopeKind: 'department', department: department.trim() })} data-testid="ps-scope-save">Create</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <div className="ps-pop" data-testid="ps-scope-pop">
        <p className="small muted">The most specific setup wins: a department's over its branch's, a branch's over the company's. Anything it does not set follows the company.</p>
        <Field label="For" required><select value={kind} onChange={e => setKind(e.target.value as 'branch' | 'department')} data-testid="ps-scope-kind"><option value="branch">A branch</option><option value="department">A department</option></select></Field>
        {kind === 'branch' ? <Field label="Branch" required hint={free.length ? undefined : 'Every branch already has its own setup for this flow.'}><MasterSelect kind="branch" noOpen value={branchId} onChange={setBranchId} testid="ps-scope-branch">{setup.branches.map(b => <option key={b.id} value={b.id} disabled={!free.some(x => x.id === b.id)}>{b.name}{free.some(x => x.id === b.id) ? '' : ' (has its own setup)'}</option>)}</MasterSelect></Field>
          : <Field label="Department" required hint={dup ? 'This department already has its own setup for this flow.' : 'Choose one or type a new name. A user\'s department is set in Approvers.'}><input list="ps-depts" value={department} onChange={e => setDepartment(e.target.value)} maxLength={80} data-testid="ps-scope-dept" /><datalist id="ps-depts">{setup.departments.map(d => <option key={d} value={d} />)}</datalist></Field>}
      </div>
    </Modal>
  )
}
