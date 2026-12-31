import { NameInput } from '../components/NameInput'
import { cx } from '../lib/util'
import { SlideSide, useSlide } from '../components/Slide'
import { useOnRefresh } from '../lib/useOnRefresh'
import { Fragment, Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { companyWhen } from '../lib/when'
import { AlertTriangle, ArrowDown, Bell, CalendarClock, FlaskConical, History, Hourglass, Lock, Pencil, Plus, ShieldCheck, SkipForward, Sparkles, Trash2, Users, ListChecks, Scale, X, FilePen, FileUp, LayoutTemplate, List, Workflow } from 'lucide-react'
import { useApp } from '../lib/store'
import { ApiError } from '../lib/server'
import { Btn, PageHeader, Section, Badge, Field, Modal, EmptyState } from '../components/ui'
import { MasterSelect } from '../components/MasterSelect'
import {
  applyOverride, processSetupOnServer, newTemplateOnServer, saveDraftOnServer, discardDraftOnServer, publishOnServer, scheduleOnServer, unscheduleOnServer, versionFileOnServer, restoreVersionOnServer, versionOnServer, retireTemplateOnServer, simulateOnServer, outboxOnServer, retryEmailOnServer,
  type OrderChoice, type Setup, type Template, type Flow, type Override, type Def, type StepInfo, type StepMode, type ApprovalRule, type Skip, type Notify, type Rules, type SimResult, type Suggestion, type WaitTip, takeFlowNext,
} from '../lib/process'
import { whenWords } from './process/Conditions'
import { ApproversBody } from './process/Approvers'
import { CalendarBody } from './process/Calendar'
import { CondFields, MoveBtns, RulePop, cleanRule, condWords, newId, ruleProblems, ruleWords, stageWords, type Names } from './process/Rules'
import { ReadyPop } from './process/Ready'
import { SuggestPop, TipPop } from './process/Suggest'
import { ImportPop, PublishPop, ScheduleNote } from './process/Publish'
import type { Tested } from './process/Canvas'
import { did, redo, stagesOf, startPast, undo, withGate, type Past } from '../lib/flowChart'
import { ActionsSection, actionWords } from './process/Actions'
import { WaitTimes } from './process/WaitTimes'
import { StudioDocs } from './process/StudioDocs'
import { listComma, t as tx, tCount, tf } from '../lib/i18n'
import { lateText, reasonText, resultInWords, setupInWords, sourceName, warnText, whoName } from '../lib/setupWords'
import { downloadText, fmtAED } from '../lib/util'
import { compareSetups, sameSetup, type Change, type Words } from '../lib/setupDiff'
import { mergeDrafts } from '../lib/setupMerge'
import { BUY_USUAL, SALE_USUAL, chooseStandard, toggleAlso } from '../lib/docOrder'

/* Settings › Workflow Studio (server build; Process Setup until 22 Dec): one screen where an administrator sets how sales, purchase and stock
   transfers run in this company, a branch or a department. Changes are a draft until published; documents already
   in progress keep the version they started with. */

// the chart and its library are read only when the Canvas view is opened
const Canvas = lazy(() => import('./process/Canvas'))
/** Below this width the chart is shown but not drawn on. */
const NARROW = '(max-width: 760px)'

const MODE_LABEL: Record<StepMode, string> = { mandatory: 'Mandatory', optional: 'Optional', disabled: 'Off' }
const when = (iso: string | null) => iso ? companyWhen(iso) : ''
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function ProcessSetupPage() {
  const docs = useSlide('profix.studio.docs')
  const { toast, branchesAllowed, idx, prefs } = useApp()
  void branchesAllowed
  const [read, setSetup] = useState<Setup | null>(null)
  // the names that come with the setup (flows, steps, events, conditions, starting roles) in the language of the screen
  const setup = useMemo(() => read && setupInWords(read, prefs.lang ?? 'en'), [read, prefs.lang])
  const [err, setErr] = useState('')
  const [flow, setFlow] = useState<Flow>(() => takeFlowNext() ?? 'sales')
  const [tplId, setTplId] = useState('')
  // every change can be undone until the setup is read again with something else in it
  const [past, setPast] = useState<Past<Override>>(() => startPast<Override>({}))
  const work = past.now
  const setWork = (next: Override | ((w: Override) => Override), key = '') => setPast(p => { const n = typeof next === 'function' ? next(p.now) : next; return same(n, p.now) ? p : did(p, n, key) })
  const [saved, setSaved] = useState<Override>({})
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<{ kind: 'step'; step: string } | { kind: 'versions'; /** open with what is on the screen compared with the live version */ compare?: true } | { kind: 'test' } | { kind: 'approvers' } | { kind: 'calendar' } | { kind: 'waits' } | null>(null)
  const [pop, setPop] = useState<'publish' | 'time' | 'scope' | 'import' | 'suggest' | WaitTip | null>(null)
  const [view, setView] = useState<'simple' | 'canvas'>('simple')
  const [chartStep, setChartStep] = useState('')
  const [ready, setReady] = useState<StepInfo | null>(null)
  // the last Test a document: the chart shows its way until something changes
  const [test, setTest] = useState<{ res: SimResult; work: Override } | null>(null)
  const latest = useRef(work)
  useEffect(() => { latest.current = work }, [work])
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => { const m = window.matchMedia(NARROW), h = () => setNarrow(m.matches); m.addEventListener('change', h); return () => m.removeEventListener('change', h) }, [])

  const load = useCallback(async (keep?: string) => {
    try {
      const s = await processSetupOnServer()
      setSetup(s); setErr('')
      return { s, keep }
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'The process setup could not be loaded.'); return null }
  }, [])
  // first read: the answer arrives later, so nothing is set while the effect itself runs
  useEffect(() => { processSetupOnServer().then(s => { setSetup(s); setErr('') }, e => setErr(e instanceof ApiError ? e.message : 'The process setup could not be loaded.')) }, [])

  // a draft whose time comes while the screen is open: reading the setup again shows it live
  const nextAt = setup?.templates.map(t => t.draft?.publishAt).filter((x): x is string => !!x).sort()[0]
  useEffect(() => {
    if (!nextAt) return
    const ms = Date.parse(nextAt) - Date.now() + 1500
    if (ms > 86_400_000) return
    const t = setTimeout(() => void load(), Math.max(ms, 5000))
    return () => clearTimeout(t)
  }, [nextAt, setup, load])

  // changes not saved yet stay as they are; otherwise the setup is read again
  useOnRefresh(() => { if (same(work, saved)) void load() })
  const tpls = useMemo(() => (setup?.templates ?? []).filter(t => t.flow === flow), [setup, flow])
  const tpl: Template | undefined = tpls.find(t => t.id === tplId) ?? tpls.find(t => t.scopeKind === 'company')
  // the settings being edited start from the draft when there is one, else from what is live
  const base = tpl?.draft?.definition ?? tpl?.live?.definition ?? {}
  const baseKey = `${tpl?.id}:${tpl?.draft?.id ?? ''}:${tpl?.live?.id ?? ''}:${JSON.stringify(base)}`
  // what the changes on the screen started from; its mark goes with every save, so that nobody's changes are lost
  const [seen, setSeen] = useState({ key: '', tpl: '', rev: '' })
  // someone else saved this setup while there are changes on the screen: the person decides before anything is saved
  const [later, setLater] = useState(false)
  const mineToo = !!seen.key && seen.tpl === tpl?.id && !same(work, saved) && !same(work, base)
  const clash = seen.key !== baseKey && mineToo && !sameSetup(base, saved)
  const startFrom = () => { setSeen({ key: baseKey, tpl: tpl?.id ?? '', rev: tpl?.rev ?? '' }); setSaved(base); setLater(false) }
  if (seen.key !== baseKey && !clash) { startFrom(); if (!mineToo && !same(base, work)) setPast(startPast(base)) }

  if (err) return <div><PageHeader title={tx('Workflow Studio')} /><EmptyState art="lock" title={tx('Not available')}>{err}</EmptyState></div>
  if (!setup || !tpl) return <div><PageHeader title={tx('Workflow Studio')} /><p className="muted" style={{ padding: 20 }}>{tx('Loading…')}</p></div>

  const cat = setup.catalog.flows.find(f => f.id === flow)!
  const names: Names = { role: id => setup.roles.find(r => r.id === id)?.name ?? id, user: id => setup.users.find(u => u.id === id)?.name ?? tx('a former user'), branch: id => setup.branches.find(b => b.id === id)?.name ?? id,
    group: id => setup.groups.find(g => g.id === id)?.name ?? tx('a former group'), link: id => setup.links.find(l => l.id === id)?.name ?? tx('a former outside system'), position: id => [...setup.catalog.positions, ...(setup.catalog.crmPositions ?? [])].find(p => p.id === id)?.label ?? id,
    when: r => r.when ? whenWords(r.when, setup, id => setup.parties.find(p => p.id === id)?.name ?? [...idx.data.customers, ...idx.data.suppliers].find(p => p.id === id)?.name ?? id) : '' }
  const company = tpls.find(t => t.scopeKind === 'company')
  const isCompany = tpl.scopeKind === 'company'
  // what this scope inherits: the shipped default for the company; the company's live setup for a branch or department
  const parent: Def = isCompany ? cat.defaults : applyOverride(cat.defaults, company?.live?.definition)
  const shown: Def = applyOverride(parent, work)
  const dirty = !same(work, saved)
  const hasDraft = !!tpl.draft || dirty
  // a draft that waits for its time is held as it is: the time is cancelled first
  const viewOnly = !setup.canEdit, timed = !!tpl.draft?.publishAt, ro = viewOnly || timed
  const scopeName = (t: Template) => t.scopeKind === 'company' ? tx('Company (all branches)') : t.scopeKind === 'branch' ? tf('Branch: {name}', { name: names.branch(t.branchId ?? '') }) : tf('Department: {name}', { name: t.department ?? '' })
  const above = tx(isCompany ? 'the standard flow' : 'the company setup')

  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true)
    try { const r = await fn(); if (ok) toast('ok', ok); return r }
    catch (e) {
      const stale = e instanceof ApiError && e.code === 'setup_changed'
      if (!stale || !dirty) toast('err', stale ? `${tx((e as ApiError).message)} ${tx('The latest is on the screen now. Look at it first.')}` : (e as Error).message)
      if (stale) { setPop(null); setLater(false); await load() }
      return undefined
    }
    finally { setBusy(false) }
  }
  // what still has to be finished on the chart: the server would refuse it, so Save draft waits for it
  const unfinished = dirty ? (work.approvals ?? []).flatMap(r => ruleProblems(r, work.approvals!.filter(x => x.id !== r.id).map(x => x.name.toLowerCase())).map(m => `${r.name || 'A rule without a name'}: ${m}`)) : []
  /** Save what is on the screen; the answer is its new mark, or nothing when it was not saved. */
  const saveDraft = async (quiet = false) => {
    const work = past.now.approvals ? { ...past.now, approvals: past.now.approvals.map(cleanRule) } : past.now
    setWork(work)
    const r = await run(() => saveDraftOnServer(tpl.id, work, seen.rev), quiet ? undefined : tx('Draft saved. Nothing changes for users until you publish it.'))
    if (r) { setSaved(work); await load() }
    return r?.rev ?? ''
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
  // the Canvas view shows one document of the flow: the one picked, otherwise the first that can wait for approval
  const gated = cat.steps.filter(s => s.gate), chart = view === 'canvas' ? gated.find(s => s.id === chartStep) ?? gated[0] : undefined
  const setGate = (gate: string, rules: ApprovalRule[], key = '') => setWork(w => ({ ...w, approvals: withGate(shown.approvals, gate, rules) }), key)
  // the rules a document meets are those of the narrowest setup that has its own: the chart shows the way only when it shows those
  const tplOf = (scope: string) => setup.templates.find(x => x.flow === flow && scope === (x.scopeKind === 'company' ? 'company' : x.scopeKind === 'branch' ? `branch:${x.branchId}` : `department:${x.department}`))
  const tested = (s: StepInfo): Tested | null => {
    const g = test && sameSetup(test.work, work) ? test.res.gates.find(x => x.step === s.id) : undefined
    if (!g) return null
    const from = test!.res.sources.map(x => ({ label: x.label, tpl: tplOf(x.scope) })).filter(x => x.tpl?.scopeKind === 'company' || (x.tpl?.id === tpl.id ? work.approvals : x.tpl?.live?.definition.approvals)).at(-1)
    const mine = isCompany || work.approvals !== undefined ? tpl.id : tplOf('company')?.id
    return { hit: g.needsApproval ? g.rule : null, people: g.levels.map(l => l.approvers), ...(from?.tpl && from.tpl.id !== mine ? { elsewhere: from.label } : {}) }
  }
  /** Prepared changes join the ones on the screen; nothing is saved. */
  const addChanges = (next: Suggestion['next'], n: number) => {
    setWork(w => {
      const out: Override = { ...w, ...(next.approvals ? { approvals: next.approvals } : {}), ...(next.automations ? { automations: next.automations } : {}), ...(next.rules ? { rules: { ...(w.rules ?? {}), ...next.rules } } : {}) }
      if (next.steps) { const steps = { ...(w.steps ?? {}) }; for (const [id, m] of Object.entries(next.steps)) { if (m === parent.steps[id]) delete steps[id]; else steps[id] = m } out.steps = steps; if (!Object.keys(steps).length) delete out.steps }
      return out
    })
    setPop(null); toast('ok', tf(n === 1 ? '{n} change added to the draft. Nothing changes until you publish.' : '{n} changes added to the draft. Nothing changes until you publish.', { n }))
  }
  const saveBtns = !ro && <>
    {dirty && <Btn disabled={busy || unfinished.length > 0} title={unfinished.join('\n') || undefined} onClick={() => void saveDraft()} data-testid="ps-save">{tx('Save draft')}</Btn>}
    {hasDraft && <Btn variant="primary" disabled={busy || unfinished.length > 0} title={unfinished.join('\n') || undefined} onClick={() => setPop('publish')} data-testid="ps-publish">{tx('Publish…')}</Btn>}
  </>
  const stepInfo = panel?.kind === 'step' ? cat.steps.find(s => s.id === panel.step) : undefined

  return (
    <div className="ps" data-testid="process-setup">
      <PageHeader title={tx('Workflow Studio')} subtitle={<span className="muted">{tx('How sales, purchase and stock transfers run in your company: which steps are used, what needs approval and by whom, and the rules on the way. Set it once for the company; a branch or department can have its own. Nothing changes for users until you publish, and documents already in progress keep the setup they started with.')}</span>}
        actions={<>
          {!ro && <Btn icon={<Sparkles size={15} />} disabled={unfinished.length > 0} title={unfinished.join('\n') || undefined} onClick={() => setPop('suggest')} data-testid="ps-suggest">{tx('Describe it')}</Btn>}
          {gated.length > 0 && <Btn icon={<FlaskConical size={15} />} onClick={() => setPanel({ kind: 'test' })} data-testid="ps-test">{tx('Test a document')}</Btn>}
          <Btn icon={<Hourglass size={15} />} onClick={() => setPanel({ kind: 'waits' })} data-testid="ps-waits">{tx('Where work waits')}</Btn>
          <Btn icon={<Users size={15} />} onClick={() => setPanel({ kind: 'approvers' })} data-testid="ps-approvers">{tx('Approvers')}</Btn>
          <Btn icon={<CalendarClock size={15} />} onClick={() => setPanel({ kind: 'calendar' })} data-testid="ps-calendar">{tx('Working hours')}</Btn>
          <Btn icon={<History size={15} />} onClick={() => setPanel({ kind: 'versions' })} data-testid="ps-versions">{tf('Versions ({n})', { n: tpl.versions.filter(v => v.status !== 'draft').length })}</Btn>
        </>} />
      <div className="toolbar slim ps-bar">
        <div className="seg" role="tablist" aria-label={tx('Flow')}>{setup.catalog.flows.map(f => <button key={f.id} role="tab" aria-selected={flow === f.id} className={flow === f.id ? 'on' : ''} disabled={dirty} title={dirty ? tx('Save or discard your changes first') : undefined} onClick={() => { setFlow(f.id); setTplId(''); setPanel(null) }} data-testid={`ps-flow-${f.id}`}>{f.label}</button>)}</div>
        <label className="ps-scope"><span className="small muted">{tx('Applies to')}</span>
          <select value={tpl.id} disabled={dirty} title={dirty ? tx('Save or discard your changes first') : undefined} onChange={e => { if (e.target.value === '+') setPop('scope'); else { setTplId(e.target.value); setPanel(null) } }} data-testid="ps-scope">
            {tpls.map(t => <option key={t.id} value={t.id}>{scopeName(t)}{t.scopeKind !== 'company' && !t.live ? tx(' (not in use)') : ''}</option>)}
            {!viewOnly && <option value="+">{tx('+ New setup for a branch or department…')}</option>}
          </select></label>
        <div className="seg ps-view" role="group" aria-label={tx('View')}>
          <button className={view === 'simple' ? 'on' : ''} aria-pressed={view === 'simple'} onClick={() => setView('simple')} data-testid="ps-view-simple"><List size={14} aria-hidden /> {tx('Simple')}</button>
          <button className={view === 'canvas' ? 'on' : ''} aria-pressed={view === 'canvas'} onClick={() => { if (panel?.kind === 'step') setChartStep(panel.step); setPanel(null); setView('canvas') }} data-testid="ps-view-canvas"><Workflow size={14} aria-hidden /> {tx('Canvas')}</button></div>
        <span className="ps-state" data-testid="ps-state">
          {tpl.live ? <Badge tone="green">{tf('Version {n} is live', { n: tpl.live.versionNo })}</Badge> : <Badge tone="neutral">{tf('Not in use: follows {what}', { what: above })}</Badge>}
          {hasDraft && <Badge tone="amber">{dirty ? tx('Unsaved changes') : timed ? tf('Draft v{n} waits for its time', { n: tpl.draft!.versionNo }) : tf('Draft v{n} not published', { n: tpl.draft!.versionNo })}</Badge>}
        </span>
        {!ro && <span className="ps-acts">
          {saveBtns}
          {hasDraft && <Btn variant="ghost" disabled={busy} onClick={() => { if (dirty) setWork(saved); else void run(() => discardDraftOnServer(tpl.id, seen.rev), tx('Draft discarded.')).then(r => { if (r) void load() }) }} data-testid="ps-discard">{dirty ? tx('Undo changes') : tx('Discard draft')}</Btn>}
          {!isCompany && tpl.live && !hasDraft && <Btn variant="ghost" disabled={busy} onClick={() => void run(() => retireTemplateOnServer(tpl.id), tf('{name} follows the company setup again.', { name: scopeName(tpl) })).then(r => { if (r) void load() })} data-testid="ps-retire">{tx('Stop using this setup')}</Btn>}
        </span>}
        {viewOnly && <Badge tone="blue">{tx('View only: an administrator changes this')}</Badge>}
      </div>
      {tpl.live && <p className="small muted ps-live" data-testid="ps-live-note">{tf('Live: version {n}, published by {who} on {date}', { n: tpl.live.versionNo, who: tpl.live.publishedBy ?? tx('the system'), date: when(tpl.live.publishedAt) })}{tpl.live.note ? ` · “${tx(tpl.live.note)}”` : ''}</p>}

      {tpl.draft && <ScheduleNote draft={tpl.draft} ro={viewOnly} busy={busy} onChange={() => setPop('time')} onNow={() => setPop('publish')}
        onCancel={() => void run(() => unscheduleOnServer(tpl.id), tx('The time is cancelled. The draft is still here, to change or publish.')).then(r => { if (r) void load() })} />}

      <div className={cx('ps-studio', docs.off && 'ps-docs-off')}>
      <SlideSide s={docs} stack={1200} label="Documents" away={tx('Slide the documents away')} back={tx('Slide the documents back')} testid="ps-docs-side"><StudioDocs flows={setup.catalog.flows} flow={flow} step={chart ? chart.id : panel?.kind === 'step' ? panel.step : null} locked={dirty}
        rulesOf={(f, gate) => (f === flow ? shown : companyDef(f)).approvals.filter(r => r.active && r.gate === gate).length}
        onPick={(f, step) => { if (f !== flow) { setFlow(f); setTplId('') } if (view === 'canvas') { setChartStep(step); setPanel(null) } else setPanel({ kind: 'step', step }) }} /></SlideSide>
      {chart ? <Suspense fallback={<p className="muted" style={{ padding: 20 }}>{tx('Opening the chart…')}</p>}>
        <Canvas step={chart} rules={shown.approvals.filter(r => r.gate === chart.gate!.gate)} others={shown.approvals.filter(r => r.gate !== chart.gate!.gate).map(r => r.name)} onRules={(r, key) => setGate(chart.gate!.gate, r, key)}
          setup={setup} branchId={tpl.branchId} names={names} ro={ro} narrow={narrow} creditAsks={chart.gate!.docType === 'sales_order' && shown.rules.creditLimit === 'approval'} reload={() => load()} toast={toast}
          canUndo={past.back.length > 0} canRedo={past.ahead.length > 0} onUndo={() => setPast(undo)} onRedo={() => setPast(redo)}
          tested={tested(chart)} onTest={() => setPanel({ kind: 'test' })} onTestClear={() => setTest(null)} onReady={() => setReady(chart)} actions={saveBtns}
          from={isCompany ? null : <p className="small muted" data-testid="cv-from">{work.approvals !== undefined ? <>{tx('This setup has its own approval rules.')} <button className="link small" disabled={ro} onClick={() => unset('approvals')}>{tx('Use the company’s instead')}</button></> : tx('These rules come from the company setup. Changing them here gives this setup its own rules for the whole flow.')}</p>} />
      </Suspense> : <div className="ps-grid">
        <div className="ps-flow" data-testid="ps-steps">
          {cat.steps.map((s, i) => {
            const mode = shown.steps[s.id] ?? 'optional', own = work.steps?.[s.id] !== undefined
            const gate = s.gate?.gate
            const rules = gate ? shown.approvals.filter(r => r.gate === gate) : []
            const skips = shown.skips.filter(k => k.step === s.id)
            const fields = shown.rules.mandatoryFields[s.id] ?? []
            const canOpen = !!(s.gate || s.skippable || s.fields?.length)
            return <div key={s.id} className="ps-step-wrap">
              {/* customers, suppliers and items do not follow one another */}
              {i > 0 && <div className="ps-arrow" aria-hidden>{flow === 'masters' || flow === 'crm' ? <span style={{ height: 10 }} /> : <ArrowDown size={16} />}</div>}
              <div className={`ps-step ps-${mode}${panel?.kind === 'step' && panel.step === s.id ? ' on' : ''}`} data-testid={`ps-step-${s.id}`} data-mode={mode}>
                <div className="ps-step-head">
                  <span className="ps-no">{i + 1}</span>
                  <b>{s.label}</b>
                  {s.locked ? <span className="ps-lock" title={s.locked}><Lock size={13} aria-hidden /> {tx('Built in')}</span>
                    : <span className="seg ps-mode" role="group" aria-label={tf('{name} is', { name: s.label })}>{s.modes.map(m => <button key={m} className={mode === m ? 'on' : ''} aria-pressed={mode === m} disabled={ro} onClick={() => setStep(s.id, m)} data-testid={`ps-mode-${s.id}-${m}`}>{tx(MODE_LABEL[m])}</button>)}</span>}
                  {!s.locked && !isCompany && <span className="small muted">{own ? <button className="link small" disabled={ro} onClick={() => setStep(s.id, 'inherit')}>{tx('same as company')}</button> : tx('from company')}</span>}
                </div>
                <div className="small muted">{s.locked ?? s.help[mode]}</div>
                <div className="ps-chips">
                  {s.gate && <button className={`chip-lite ps-chip${rules.length ? ' has' : ''}`} onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-chip-approval-${s.id}`}><ShieldCheck size={13} aria-hidden /> {rules.filter(r => r.active).length ? tCount(rules.filter(r => r.active).length, 'approval rule', 'approval rules') : tx('No approval')}</button>}
                  {s.skippable && mode === 'mandatory' && <button className={`chip-lite ps-chip${skips.length ? ' has' : ''}`} onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-chip-skip-${s.id}`}><SkipForward size={13} aria-hidden /> {skips.length ? tCount(skips.length, 'allowed skip', 'allowed skips') : tx('No skips allowed')}</button>}
                  {!!s.fields?.length && mode !== 'disabled' && <button className={`chip-lite ps-chip${fields.length ? ' has' : ''}`} onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-chip-fields-${s.id}`}><ListChecks size={13} aria-hidden /> {fields.length ? tCount(fields.length, 'mandatory field', 'mandatory fields') : tx('No extra mandatory fields')}</button>}
                  {s.draft && mode !== 'disabled' && (() => { const on = shown.rules.draft?.[s.id] !== false
                    return <button className={`chip-lite ps-chip${on ? '' : ' has'}`} aria-pressed={on} disabled={ro} onClick={() => setDraft(s.id, !on)} data-testid={`ps-draft-${s.id}`} data-on={on ? 'true' : 'false'}
                      title={on ? tx('Save keeps a draft; Submit moves it on. Click to make Save submit at once.') : tx('Save submits at once, through the same checks and approvals. Click to keep a draft first.')}>
                      <FilePen size={13} aria-hidden /> {on ? tx('Save as draft, then Submit') : tx('Save submits at once (no draft)')}</button> })()}
                  {s.posted && (() => { const v = shown.rules.posted?.[s.id] ?? 'owner_finance'
                    const next = v === 'owner_finance' ? 'owner' : v === 'owner' ? 'off' : 'owner_finance'
                    return <button className={`chip-lite ps-chip${v === 'owner_finance' ? '' : ' has'}`} disabled={ro} onClick={() => setPosted(s.id, next)} data-testid={`ps-posted-${s.id}`} data-value={v}
                      title={tx('Who may delete or amend it after it is posted (its posting is reversed, with a reason). Click to change.')}>
                      <Pencil size={13} aria-hidden /> {v === 'owner_finance' ? tx('After posting: Owner and Finance may amend or delete') : v === 'owner' ? tx('After posting: only the Owner may amend or delete') : tx('After posting: no amend or delete')}</button> })()}
                  {canOpen && <button className="link small" onClick={() => setPanel({ kind: 'step', step: s.id })} data-testid={`ps-open-${s.id}`}>{ro ? tx('View') : tx('Set up')}</button>}
                </div>
              </div>
            </div>
          })}
        </div>

        <div className="ps-side">
          {flow !== 'crm' && <Section title={<><Scale size={15} aria-hidden /> {tx('Business rules')}</>}>
            <div className="ps-rules" data-testid="ps-rules">
              {cat.rules.includes('creditLimit') && <Field label="Customer over credit limit" hint={{ block: tx('The order stops on credit hold until Finance releases it (as today).'), approval: tx('The order is sent for approval instead of the hold.'), refuse: tx('The order is refused. Finance cannot release it.'), warn: tx('The order goes ahead with a warning.'), off: tx('No credit limit check on orders.') }[shown.rules.creditLimit]}>
                <select value={shown.rules.creditLimit} disabled={ro} onChange={e => setRule('creditLimit', e.target.value as Rules['creditLimit'])} data-testid="ps-rule-creditLimit"><option value="block">{tx('Stop the order (credit hold)')}</option><option value="approval">{tx('Send for approval')}</option><option value="refuse">{tx('Refuse the order')}</option><option value="warn">{tx('Warn only')}</option><option value="off">{tx('Do not check')}</option></select></Field>}
              {([['partialDelivery', 'Part delivery of an order'], ['partialInvoice', 'Part invoicing of an order'], ['partialReceipt', 'Part receipt of a purchase order']] as const).filter(([k]) => cat.rules.includes(k)).map(([k, label]) =>
                <Field key={k} label={label} hint={shown.rules[k] ? tx('Allowed: part now, the rest later.') : tx('Not allowed: everything left goes in one go.')}>
                  <select value={shown.rules[k] ? 'yes' : 'no'} disabled={ro} onChange={e => setRule(k, e.target.value === 'yes')} data-testid={`ps-rule-${k}`}><option value="yes">{tx('Allowed')}</option><option value="no">{tx('Not allowed')}</option></select></Field>)}
              {cat.rules.includes('deliverNoStock') && tpl.scopeKind !== 'department' && <Field label="Delivery without stock" hint={shown.rules.deliverNoStock ? tx('Allowed for the Owner and the roles given the right in Settings > Users & Permissions. Stock goes below zero until the goods are received, at the last cost; the receipt corrects the cost.') : tx('Not allowed: only goods in stock go out.')}>
                <select value={shown.rules.deliverNoStock ? 'yes' : 'no'} disabled={ro} onChange={e => setRule('deliverNoStock', e.target.value === 'yes')} data-testid="ps-rule-deliverNoStock"><option value="no">{tx('Not allowed')}</option><option value="yes">{tx('Allowed')}</option></select></Field>}
              {cat.rules.includes('depositAuto') && tpl.scopeKind !== 'department' && <Field label="Customer deposits on a new invoice" hint={{ off: tx('Finance sets each deposit against an invoice by hand.'), order: tx("When an order is invoiced, the deposits received for that order are set against the invoice."), all: tx("The order's own deposits are used first, then general deposits of the same branch, oldest first. A deposit held for another order is never used.") }[shown.rules.depositAuto]}>
                <select value={shown.rules.depositAuto} disabled={ro} onChange={e => setRule('depositAuto', e.target.value as Rules['depositAuto'])} data-testid="ps-rule-depositAuto"><option value="off">{tx('Set against it by hand')}</option><option value="order">{tx('Use the order\'s own deposits automatically')}</option><option value="all">{tx('Use every open deposit automatically')}</option></select></Field>}
              {cat.rules.includes('numbering') && <Field label="Document numbers" hint={shown.rules.numbering === 'branch' ? tx('Each branch has its own series with its code in the number, such as SO-DXB-2026-0001.') : tx('One series for the whole company (as today).')}>
                <select value={shown.rules.numbering} disabled={ro} onChange={e => setRule('numbering', e.target.value as Rules['numbering'])} data-testid="ps-rule-numbering"><option value="company">{tx('One series for the company')}</option><option value="branch">{tx('A series per branch')}</option></select></Field>}
              {cat.rules.includes('saleOrder') && tpl.scopeKind !== 'department' && <OrderOfDocs sale choices={setup.catalog.saleOrders} value={shown.rules.saleOrder ?? SALE_USUAL} ro={ro} testid="ps-order-sale" onChange={v => setRule('saleOrder', v)} />}
              {cat.rules.includes('buyOrder') && tpl.scopeKind !== 'department' && <OrderOfDocs sale={false} choices={setup.catalog.buyOrders} value={shown.rules.buyOrder ?? BUY_USUAL} ro={ro} testid="ps-order-buy" onChange={v => setRule('buyOrder', v)} />}
            </div>
            {!cat.rules.includes('deliverNoStock') && <p className="small muted">{tx('Selling below zero stock is always refused; it is not a setting.')}</p>}
          </Section>}
          {gated.length > 0 && <NotifySection shown={shown} parent={parent} own={work.notifications !== undefined} isCompany={isCompany} ro={ro} setup={setup} flow={flow} names={names} onChange={list => list === null ? unset('notifications') : set({ notifications: list })} />}
          {tpl.scopeKind !== 'department' && <ActionsSection list={shown.automations ?? []} own={work.automations !== undefined} isCompany={isCompany} ro={ro} setup={setup} flow={flow} names={names} reload={() => load()} onChange={list => list === null || (isCompany && !list.length) ? unset('automations') : set({ automations: list })} />}
        </div>
      </div>}
      </div>

      {stepInfo && <StepPanel step={stepInfo} shown={shown} work={work} parent={parent} isCompany={isCompany} ro={ro} setup={setup} names={names} above={above} reload={() => load()} onReady={() => setReady(stepInfo)}
        onClose={() => setPanel(null)} set={set} unset={unset}
        setFields={(fields) => setWork(w => { const mf = { ...(w.rules?.mandatoryFields ?? {}) }; if (same(fields, parent.rules.mandatoryFields[stepInfo.id] ?? [])) delete mf[stepInfo.id]; else mf[stepInfo.id] = fields; const rules: Rules = { ...(w.rules ?? {}), mandatoryFields: mf }; if (!Object.keys(mf).length) delete rules.mandatoryFields; const n: Override = { ...w, rules }; if (!Object.keys(rules).length) delete n.rules; return n })} />}
      {panel?.kind === 'approvers' && <SidePanel title={tx('Approvers')} onClose={() => setPanel(null)} testid="ps-approvers-panel"><ApproversBody setup={setup} onSaved={() => load()} /></SidePanel>}
      {panel?.kind === 'calendar' && <SidePanel title={tx('Working hours and holidays')} onClose={() => setPanel(null)} testid="ps-calendar-panel"><CalendarBody key={setup.calendar.version} setup={setup} onSaved={() => load()} /></SidePanel>}
      {panel?.kind === 'waits' && <SidePanel title={tx('Where work waits')} onClose={() => setPanel(null)} testid="ps-waits-panel"><WaitTimes setup={setup} first={flow} locked={dirty ? flow : null} onPrepare={(t, tip) => { setFlow(t.flow); setTplId(t.id); setPanel(null); setPop(tip) }}
        onSetting={(f, step) => { if (f !== flow) { setFlow(f); setTplId('') } setView('simple'); if (step === 'order') { setPanel(null); setTimeout(() => document.querySelector('[data-testid=ps-order-sale]')?.scrollIntoView({ block: 'center' }), 60) } else setPanel({ kind: 'step', step }) }} /></SidePanel>}
      {panel?.kind === 'versions' && <VersionsPanel key={`${tpl.id}:${panel.compare ? 'c' : ''}`} compareNow={!!panel.compare} mayFile={setup.canEdit} onImport={() => setPop('import')} onFile={v => void run(() => versionFileOnServer(tpl.id, v)).then(f => { if (f) downloadText(`workflow-${flow}-v${f.versionNo}.json`, JSON.stringify(f, null, 2), 'application/json') })} parent={parent} screen={dirty ? work : null} setup={setup} tpl={tpl} ro={ro} busy={busy} names={names} cat={cat} orders={{ sale: setup.catalog.saleOrders, buy: setup.catalog.buyOrders }} onClose={() => setPanel(null)}
        onRestore={v => void run(() => restoreVersionOnServer(tpl.id, v, seen.rev), tx('That version is now the draft. Check it, then publish.')).then(r => { if (r) { setPast(startPast(saved)); setPanel(null); void load() } })} />}
      {panel?.kind === 'test' && <TestPanel setup={setup} flow={flow} tpl={tpl} work={work} hasDraft={hasDraft} dirty={dirty} saveDraft={async () => !!(await saveDraft(true))} onResult={(res, draft) => setTest(draft || !hasDraft ? { res, work: latest.current } : null)} onClose={() => setPanel(null)} />}

      {pop === 'suggest' && <SuggestPop setup={setup} flow={flow} steps={cat.steps} shown={shown} work={past.now.approvals ? { ...work, approvals: past.now.approvals.map(cleanRule) } : work} tplId={tpl.id} branchId={tpl.branchId} department={tpl.scopeKind === 'department'} names={names} onClose={() => setPop(null)}
        onReady={gated.length ? () => { setPop(null); setReady(chart ?? (stepInfo?.gate ? stepInfo : gated[0]!)) } : undefined}
        onAdd={addChanges} />}
      {pop && typeof pop === 'object' && <TipPop key={tpl.id} tip={pop} scope={scopeName(tpl)} setup={setup} flow={flow} steps={cat.steps} shown={shown} branchId={tpl.branchId} names={names} onClose={() => setPop(null)} onAdd={addChanges} />}
      {ready && <ReadyPop branchId={tpl.branchId} step={ready} flow={flow} steps={cat.steps} rules={shown.approvals} setup={setup} onClose={() => setReady(null)} onAdd={(made, replace, creditApproval) => {
        setWork(w => {
          let all = shown.approvals
          for (const gate of new Set(made.map(r => r.gate))) all = withGate(all, gate, [...(replace ? [] : all.filter(r => r.gate === gate)), ...made.filter(r => r.gate === gate)])
          return { ...w, approvals: all, ...(creditApproval ? { rules: { ...(w.rules ?? {}), creditLimit: 'approval' as const } } : {}) }
        })
        setReady(null); toast('ok', tf(made.length === 1 ? '{n} rule added to the draft. Nothing changes until you publish.' : '{n} rules added to the draft. Nothing changes until you publish.', { n: made.length }))
      }} />}
      {clash && !later && (() => { const m = mergeDrafts(saved, work, base, parent); return <ClashPop who={(tpl.draft ? tpl.draft.createdBy : tpl.live?.publishedBy) ?? tx('Someone')} both={m.both} held={timed} theirs={compareSetups(applyOverride(parent, saved), applyOverride(parent, base), wordsOf(cat, setup, { sale: setup.catalog.saleOrders, buy: setup.catalog.buyOrders }, names))}
        onLater={() => setLater(true)} onTheirs={() => { startFrom(); setPast(startPast(base)); toast('ok', tx('Their version is on the screen. Yours was dropped.')) }}
        onKeep={() => { startFrom(); setPast(did(startPast(base), m.merged, '')); toast('ok', tx('Both are on the screen, not saved yet. Check them, then save the draft or publish.')) }} /> })()}
      {pop === 'import' && <ImportPop setup={setup} tpl={tpl} parties={flow === 'purchase' ? idx.data.suppliers : flow === 'sales' ? idx.data.customers : [...idx.data.customers, ...idx.data.suppliers]} onClose={() => setPop(null)} onUse={(def, notes) => {
        setWork(def); setPop(null); setPanel(same(def, tpl.live?.definition ?? {}) ? null : { kind: 'versions', compare: true })
        toast('ok', [same(def, saved) ? tx('The file holds the same setup as this one: nothing changed.') : tx('The file is on the screen, not saved. Check what is different, then save the draft or publish.'), ...notes.map(n => tx(n))].join(' '))
      }} />}
      {(pop === 'publish' || pop === 'time') && <PublishPop key={pop} scope={scopeName(tpl)} flow={tpl.flow} flowLabel={cat.label} busy={busy} set={pop === 'time' && tpl.draft?.publishAt ? { at: tpl.draft.publishAt, note: tpl.draft.note } : undefined} onSchedule={async (note, at) => {
        const rev = dirty ? await saveDraft(true) : seen.rev
        if (!rev) return
        const r = await run(() => scheduleOnServer(tpl.id, note, at, rev))
        if (r) { toast('ok', tf('Set: version {n} will be published on {when} (UAE time).', { n: r.versionNo, when: when(r.publishAt) })); setPop(null); setPanel(null); await load() }
      }} onClose={() => setPop(null)} onPublish={async note => {
        const rev = dirty ? await saveDraft(true) : seen.rev
        if (!rev) return
        const r = await run(() => publishOnServer(tpl.id, note, rev), tf('Published. {flow} documents started from now on follow version {n}; documents in progress keep theirs.', { flow: cat.label, n: tpl.draft?.versionNo ?? (tpl.versions[0]?.versionNo ?? 0) + 1 }))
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
  // the panel takes the keyboard as it opens (PFQA-003): before, it stayed on the page behind, which is inert, so Esc did
  // nothing. The panel itself and not its first field, so its name is read out and nothing in it changes by accident.
  // lib/dialogLayer keeps Tab inside and puts the cursor back on the button that opened it.
  const box = useRef<HTMLElement>(null), id = useId()
  useEffect(() => { const el = box.current; if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true }) }, [])
  return <div className="ps-panel-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
    <div className="drawer-backdrop" onClick={onClose} />
    <aside className="ps-panel" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={box} data-testid={testid}>
      <header><h2 id={id}>{title}</h2><button className="btn btn-ghost" onClick={onClose} aria-label={tx('Close')} data-testid="ps-panel-close"><X size={18} /></button></header>
      <div className="ps-panel-body">{children}</div>
    </aside>
  </div>
}

function StepPanel({ step, shown, work, isCompany, ro, setup, names, above, reload, onReady, onClose, set, unset, setFields }: { onReady: () => void; reload: () => Promise<unknown>; step: StepInfo; shown: Def; work: Override; parent: Def; isCompany: boolean; ro: boolean; setup: Setup; names: Names; above: string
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
  const inherited = (own: boolean, key: 'approvals' | 'skips') => !isCompany && <p className="small muted" data-testid={`ps-inherit-${key}`}>{own ? <>{tx(key === 'approvals' ? 'This scope has its own approval rules.' : 'This scope has its own allowed skips.')} <button className="link small" disabled={ro} onClick={() => unset(key)}>{tx('Use the company\'s instead')}</button></> : tx(key === 'approvals' ? 'These come from the company setup. Changing them here gives this scope its own approval rules for the whole flow.' : 'These come from the company setup. Changing them here gives this scope its own allowed skips for the whole flow.')}</p>
  return (
    <SidePanel title={step.label} onClose={onClose} testid="ps-step-panel">
      {step.gate && <Section title={<><ShieldCheck size={15} aria-hidden /> {tf('Approval before: {what}', { what: step.gate.label.charAt(0).toLowerCase() + step.gate.label.slice(1) })}</>} actions={!ro && <><Btn size="sm" variant="ghost" icon={<LayoutTemplate size={14} />} onClick={onReady} data-testid="ps-ready">{tx('Ready-made')}</Btn><Btn size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ isNew: true, rule: { id: newId(), name: '', gate: gate!, active: true, conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: [], users: [] }] } })} data-testid="ps-rule-new">{tx('Add rule')}</Btn></>}>
        {inherited(ownRules, 'approvals')}
        {!rules.length ? <p className="small muted" data-testid="ps-rules-empty">{tx('No approval: the user takes this step directly.')}</p> : <ul className="ps-list" data-testid="ps-rule-list">{rules.map((r, i) => <li key={r.id} className={r.active ? '' : 'off'} data-testid={`ps-rule-${r.name}`}>
          <div><b>{r.name}</b> {!r.active && <Badge tone="neutral">{tx('Off')}</Badge>}<div className="small">{tx('When')}: {ruleWords(r, names)}</div>
            <ol className="small ps-levels">{stageWords(r.levels, names).map((w, i) => <li key={i}>{w.replace(/^at the same/, 'At the same')}</li>)}</ol></div>
          {!ro && <span className="ps-row-acts"><MoveBtns at={i} count={rules.length} what={r.name} testid={`ps-rule-${r.name}`} onMove={by => moveRule(i, by)} />
            <button className="btn btn-sm btn-edit" aria-label={tf('Edit {name}', { name: r.name })} onClick={() => setEdit({ rule: r, isNew: false })} data-testid={`ps-rule-edit-${r.name}`}><Pencil size={15} /></button>
            <button className="btn btn-ghost" aria-label={tf('Remove {name}', { name: r.name })} onClick={() => set({ approvals: shown.approvals.filter(x => x.id !== r.id) })} data-testid={`ps-rule-del-${r.name}`}><Trash2 size={15} /></button></span>}
        </li>)}</ul>}
        {rules.length > 1 && <p className="small muted">{tx('The first rule that fits a document is the one used, from the top.')}</p>}
        {rules.some(r => r.active) && <p className="small muted" data-testid="ps-otherwise">{tx('Otherwise: no approval is needed.')}</p>}
      </Section>}
      {step.skippable && <Section title={<><SkipForward size={15} aria-hidden /> {tx('Allowed skips')}</>} actions={!ro && mode === 'mandatory' && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setSkip({ index: -1, skip: { step: step.id, name: '', conditions: {} } })} data-testid="ps-skip-new">{tx('Add skip')}</Btn>}>
        {mode !== 'mandatory' ? <p className="small muted">{tf(mode === 'disabled' ? '{name} is switched off, so there is nothing to skip. Set it to Mandatory to say when it may be left out.' : '{name} is optional, so there is nothing to skip. Set it to Mandatory to say when it may be left out.', { name: step.label })}</p> : <>
          {inherited(ownSkips, 'skips')}
          {!skips.length ? <p className="small muted" data-testid="ps-skips-empty">{tf('No skips: every document must go through {name}.', { name: step.label.toLowerCase() })}</p> : <ul className="ps-list" data-testid="ps-skip-list">{skips.map(({ k, i }) => <li key={i}>
            <div><b>{k.name || tx('Allowed skip')}</b><div className="small">{tx('May be skipped when')}: {condWords(k.conditions, names)}</div></div>
            {!ro && <span className="ps-row-acts"><button className="btn btn-sm btn-edit" aria-label={tx('Edit skip')} onClick={() => setSkip({ skip: k, index: i })}><Pencil size={15} /></button><button className="btn btn-ghost" aria-label={tx('Remove skip')} onClick={() => set({ skips: shown.skips.filter((_, j) => j !== i) })} data-testid={`ps-skip-del-${i}`}><Trash2 size={15} /></button></span>}
          </li>)}</ul>}</>}
      </Section>}
      {!!step.fields?.length && <Section title={<><ListChecks size={15} aria-hidden /> {tx('Mandatory fields')}</>}>
        <p className="small muted">{tf('Fields that must be filled before a {name} can be saved, on top of the ones the system always needs.', { name: step.label.toLowerCase() })}</p>
        <div className="ps-checks" data-testid="ps-fields">{step.fields.map(f => <label key={f.id} className="ps-check"><input type="checkbox" checked={fields.includes(f.id)} disabled={ro} onChange={e => setFields(e.target.checked ? [...fields, f.id] : fields.filter(x => x !== f.id))} data-testid={`ps-field-${f.id}`} /> {f.label}</label>)}</div>
      </Section>}
      <p className="small muted">{tf('Changes here are part of the draft. Close this panel and use Save draft or Publish at the top. Anything you do not set follows {what}.', { what: above })}</p>
      <div className="inline-form"><Btn variant="primary" onClick={onClose} data-testid="ps-panel-done">{tx('Done')}</Btn></div>
      {edit && <RulePop rule={edit.rule} isNew={edit.isNew} docType={step.gate!.docType} setup={setup} reload={reload} onClose={() => setEdit(null)} onSave={r => saveRule(r, edit.isNew)} taken={shown.approvals.filter(x => x.id !== edit.rule.id).map(x => x.name.toLowerCase())} />}
      {skip && <SkipPop skip={skip.skip} stepId={step.id} setup={setup} onClose={() => setSkip(null)} onSave={k => { set({ skips: skip.index < 0 ? [...shown.skips, k] : shown.skips.map((x, j) => j === skip.index ? k : x) }); setSkip(null) }} />}
    </SidePanel>
  )
}

function SkipPop({ skip, stepId, setup, onClose, onSave }: { skip: Skip; stepId: string; setup: Setup; onClose: () => void; onSave: (k: Skip) => void }) {
  const [k, setK] = useState<Skip>(skip)
  const empty = !Object.keys(k.conditions).length
  return (
    <Modal title={tx('Allowed skip')} onClose={onClose} actions={<><Btn variant="primary" disabled={empty} onClick={() => onSave({ ...k, name: k.name.trim() })} data-testid="ps-skip-save">{tx('Save skip')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop" data-testid="ps-skip-pop">
        <Field label="Name" wide hint={tx('Shown to users when the step is refused, so they know what is allowed')}><input value={k.name} onChange={e => setK({ ...k, name: e.target.value })} placeholder={tx('e.g. Service-only orders')} maxLength={80} data-testid="ps-skip-name" /></Field>
        <h4>{tx('The step may be skipped when')}</h4>
        <CondFields c={k.conditions} onChange={c => setK({ ...k, conditions: c })} setup={setup} sales={stepId === 'quotation' || stepId === 'sales_order'} forSkip cash={stepId === 'sales_order'} />
        {empty && <p className="small ps-problems">{tx('Choose at least one condition.')}</p>}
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
  const who = (n: Notify) => [n.maker ? tx('the maker') : '', n.approvers ? tx('the approvers') : '', ...n.roles.map(names.role), ...n.users.map(names.user)].filter(Boolean).join(listComma())
  const emails = shown.notifications.some(n => n.channels.includes('email'))
  return (
    <Section title={<><Bell size={15} aria-hidden /> {tx('Notifications')}</>} actions={!ro && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ index: -1, n: { event: events[0]!.id, maker: false, approvers: false, roles: [], users: [], channels: ['inapp'] } })} data-testid="ps-notify-new">{tx('Add')}</Btn>}>
      {!isCompany && <p className="small muted">{own ? <>{tx('This scope has its own notifications.')} <button className="link small" disabled={ro} onClick={() => onChange(null)}>{tx('Use the company\'s instead')}</button></> : tx('These come from the company setup.')}</p>}
      <ul className="ps-list" data-testid="ps-notify-list">{shown.notifications.map((n, i) => <li key={i}>
        <div><b>{label(n.event)}</b><div className="small">{tf('Tell {who}', { who: who(n) })} · {n.channels.map(c => tx(c === 'inapp' ? 'in the app' : 'by email')).join(tx(' and '))}</div></div>
        {!ro && <span className="ps-row-acts"><button className="btn btn-sm btn-edit" aria-label={tf('Edit {name}', { name: label(n.event) })} onClick={() => setEdit({ n, index: i })} data-testid={`ps-notify-edit-${n.event}`}><Pencil size={15} /></button><button className="btn btn-ghost" aria-label={tf('Remove {name}', { name: label(n.event) })} onClick={() => onChange(shown.notifications.filter((_, j) => j !== i))} data-testid={`ps-notify-del-${n.event}`}><Trash2 size={15} /></button></span>}
      </li>)}</ul>
      {!shown.notifications.length && <p className="small muted">{tx('No notifications are sent.')}</p>}
      {emails && <p className="small muted" data-testid="ps-email-note">{setup.mailReady ? tx('Email: sent from your company’s mail account within a minute or so.') : tx('Email: sending is off, so emails wait and are not sent. Turn it on in Settings › Email Sending. In-app notifications work now.')} {!ro && <button className="link small" onClick={() => void outboxOnServer().then(setOutbox, () => undefined)} data-testid="ps-outbox">{tx('Show the emails')}</button>}</p>}
      {outbox && <Modal wide title={tx('Approval emails')} onClose={() => setOutbox(null)} actions={<Btn onClick={() => setOutbox(null)}>{tx('Close')}</Btn>}>
        {!outbox.rows.length ? <p className="muted">{tx('No emails yet.')}</p> : <table className="dt" data-testid="ps-outbox-table"><thead><tr><th>{tx('To')}</th><th>{tx('Subject')}</th><th>{tx('Status')}</th><th>{tx('When')}</th><th /></tr></thead><tbody>{outbox.rows.map(m => <tr key={m.id}><td>{m.to}</td><td>{m.subject}</td><td>{m.status === 'queued' ? (outbox.mailService ? tx('Waiting to be sent') : tx('Waiting (not sent)')) : m.status === 'sent' ? tx('Sent') : tx('Not sent')}{m.error && <div className="small muted">{m.error}</div>}</td><td>{when(m.sentAt ?? m.at)}</td><td>{m.status === 'failed' && outbox.mailService && <Btn size="sm" onClick={() => void retryEmailOnServer(m.id).then(outboxOnServer).then(setOutbox, e => toast('err', (e as Error).message))} data-testid={`ps-outbox-retry-${m.id}`}>{tx('Send again')}</Btn>}</td></tr>)}</tbody></table>}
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
    <Modal title={tx('Notification')} onClose={onClose} actions={<><Btn variant="primary" disabled={nobody || !v.channels.length} onClick={() => onSave(v)} data-testid="ps-notify-save">{tx('Save')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop" data-testid="ps-notify-pop">
        <Field label="When" required wide><select value={v.event} onChange={e => setV({ ...v, event: e.target.value, approvers: e.target.value.startsWith('approval.') ? v.approvers : false })} data-testid="ps-notify-event">{['Approvals', 'Steps'].map(g => <optgroup key={g} label={tx(g)}>{events.filter(e => e.group === g).map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</optgroup>)}</select></Field>
        <Field label="Tell" required wide><div className="ps-checks">
          <label className="ps-check"><input type="checkbox" checked={v.maker} onChange={e => setV({ ...v, maker: e.target.checked })} data-testid="ps-notify-maker" /> {tx('The person who raised the document')}</label>
          {approval && <label className="ps-check"><input type="checkbox" checked={v.approvers} onChange={e => setV({ ...v, approvers: e.target.checked })} data-testid="ps-notify-approvers" /> {tx('Whoever must approve it now')}</label>}
          {setup.roles.map(r => <label key={r.id} className="ps-check"><input type="checkbox" checked={v.roles.includes(r.id)} onChange={() => setV({ ...v, roles: tog(v.roles, r.id) })} data-testid={`ps-notify-role-${r.id}`} /> {r.name}</label>)}
        </div></Field>
        <p className="small muted">{tx('A role is told only for documents of the branches its users may see.')}</p>
        <Field label="How" required wide><div className="ps-checks">
          <label className="ps-check"><input type="checkbox" checked={v.channels.includes('inapp')} onChange={() => setV({ ...v, channels: tog(v.channels, 'inapp' as const) })} data-testid="ps-notify-inapp" /> {tx('In the app (the bell)')}</label>
          <label className="ps-check"><input type="checkbox" checked={v.channels.includes('email')} onChange={() => setV({ ...v, channels: tog(v.channels, 'email' as const) })} data-testid="ps-notify-email" /> {tx(setup.mailReady ? 'Email' : 'Email (waits until email sending is on in Settings)')}</label>
        </div></Field>
        {nobody && <p className="small ps-problems">{tx('Choose who is told.')}</p>}
      </div>
    </Modal>
  )
}

/* ---------------- versions ---------------- */
function summary(o: Override, cat: Setup['catalog']['flows'][number], n: Names, orders: { sale: OrderChoice[]; buy: OrderChoice[] }): string[] {
  const out: string[] = []
  for (const [id, m] of Object.entries(o.steps ?? {})) out.push(`${cat.steps.find(s => s.id === id)?.label ?? id}: ${tx(MODE_LABEL[m])}`)
  for (const r of o.approvals ?? []) out.push(`${tf('Approval “{name}”', { name: r.name })}${r.active ? '' : ` (${tx('off')})`}: ${ruleWords(r, n)} → ${stageWords(r.levels, n).join(tx(', then '))}`)
  for (const k of o.skips ?? []) out.push(tf('{name} may be skipped: {when}', { name: cat.steps.find(s => s.id === k.step)?.label ?? k.step, when: condWords(k.conditions, n) }))
  const R = o.rules ?? {}
  if (R.creditLimit) out.push(`${tx('Credit limit')}: ${tx({ block: 'stop the order', approval: 'send for approval', refuse: 'refuse the order', warn: 'warn only', off: 'no check' }[R.creditLimit])}`)
  if (R.partialDelivery !== undefined) out.push(tx(R.partialDelivery ? 'Part delivery allowed' : 'Part delivery not allowed'))
  if (R.deliverNoStock !== undefined) out.push(tx(R.deliverNoStock ? 'Delivery without stock allowed' : 'Delivery without stock not allowed'))
  if (R.depositAuto) out.push(`${tx('Customer deposits')}: ${tx({ off: 'set against invoices by hand', order: "the order's own deposits used automatically", all: 'every open deposit used automatically' }[R.depositAuto])}`)
  if (R.partialInvoice !== undefined) out.push(tx(R.partialInvoice ? 'Part invoicing allowed' : 'Part invoicing not allowed'))
  if (R.partialReceipt !== undefined) out.push(tx(R.partialReceipt ? 'Part receipt allowed' : 'Part receipt not allowed'))
  if (R.saleOrder) out.push(tf('Order of sales documents: {list}', { list: orderWords(R.saleOrder, orders.sale) }))
  if (R.buyOrder) out.push(tf('Order of purchase documents: {list}', { list: orderWords(R.buyOrder, orders.buy) }))
  if (R.numbering) out.push(`${tx('Numbers')}: ${tx(R.numbering === 'branch' ? 'a series per branch' : 'one series for the company')}`)
  for (const [step, f] of Object.entries(R.mandatoryFields ?? {})) if (f.length) out.push(tf('{name}: mandatory {fields}', { name: cat.steps.find(s => s.id === step)?.label ?? step, fields: f.map(x => cat.steps.find(s => s.id === step)?.fields?.find(y => y.id === x)?.label ?? x).join(listComma()) }))
  for (const [step, v] of Object.entries(R.draft ?? {})) out.push(`${cat.steps.find(s => s.id === step)?.label ?? step}: ${tx(v ? 'saved as a draft first, then Submit' : 'Save submits at once (no draft)')}`)
  if (o.notifications) out.push(tf('{list} set', { list: tCount(o.notifications.length, 'notification', 'notifications') }))
  for (const a of o.automations ?? []) out.push(tf('Automatic task: {name}', { name: a.title }) + (a.active ? '' : ` (${tx('off')})`))
  return out
}
/** What is different between two versions, by part of the setup, each with what it was and what it is. */
const AREAS: [Change['area'], string][] = [['steps', 'Steps'], ['approvals', 'Approval rules'], ['rules', 'Business rules'], ['notifications', 'Notifications'], ['automations', 'Automatic tasks']]
function Changes({ list }: { list: Change[] }) {
  if (!list.length) return <p className="small" data-testid="ps-cmp-same">{tx('No difference. Both work the same way.')}</p>
  return <div data-testid="ps-cmp-list"><p className="small"><b data-testid="ps-cmp-count">{list.length === 1 ? tx('1 difference') : tf('{n} differences', { n: list.length })}</b></p>
    {AREAS.filter(([a]) => list.some(c => c.area === a)).map(([a, label]) => <div key={a} data-testid={`ps-cmp-${a}`}><h3 className="ps-cmp-area">{tx(label)}</h3>
      <ul className="ps-list">{list.filter(c => c.area === a).map((c, i) => <li key={i} className={`ps-cmp ps-cmp-${c.kind}`}><div>
        <b dir="auto">{c.what}</b> <Badge tone={c.kind === 'added' ? 'green' : c.kind === 'removed' ? 'red' : 'amber'}>{tx(c.kind === 'added' ? 'Added' : c.kind === 'removed' ? 'Taken out' : 'Changed')}</Badge>
        {c.before && <div className="small muted"><span className="ps-cmp-w">{tx('Before')}</span> <span dir="auto">{c.before}</span></div>}
        {c.after && <div className="small"><span className="ps-cmp-w">{tx('After')}</span> <span dir="auto">{c.after}</span></div>}
      </div></li>)}</ul></div>)}
  </div>
}
/** How a comparison says things on this screen. */
const wordsOf = (cat: Setup['catalog']['flows'][number], setup: Setup, orders: { sale: OrderChoice[]; buy: OrderChoice[] }, names: Names): Words => ({ steps: cat.steps, events: setup.catalog.events, saleOrders: orders.sale, buyOrders: orders.buy, rule: r => ruleWords(r, names), cond: c => condWords(c, names), stages: l => stageWords(l, names), role: names.role, user: names.user, action: a => actionWords(a, setup.catalog.triggers, cat.id, names, id => setup.parties.find(p => p.id === id)?.name ?? id) })

/** Someone else saved this setup while there are changes here: what they changed, and what to do with both. */
function ClashPop({ who, theirs, both, held, onKeep, onTheirs, onLater }: { who: string; theirs: Change[]; /** how many things both changed */ both: number; /** theirs waits for a set time, so nothing can be added to it now */ held: boolean; onKeep: () => void; onTheirs: () => void; onLater: () => void }) {
  return <Modal wide title={tf('{who} changed this setup while you were working', { who })} onClose={onLater} testid="ps-clash" actions={<>
    {!held && <Btn variant="primary" onClick={onKeep} data-testid="ps-clash-keep">{tx('Keep both')}</Btn>}
    <Btn variant="danger" onClick={onTheirs} data-testid="ps-clash-theirs">{tx('Use theirs, drop mine')}</Btn><Btn onClick={onLater} data-testid="ps-clash-later">{tx('Not now')}</Btn></>}>
    <p>{tx(held ? 'Your changes are not saved. The other draft waits for its set time, so it cannot be changed now. Cancel that time first to add yours.' : 'Your changes are not saved. Keep both puts them on top of theirs, on the screen, for you to check and save.')}</p>
    {!held && both > 0 && <p className="ps-problems small" role="alert" data-testid="ps-clash-both">{both === 1 ? tx('You both changed the same thing in one place. Keep both uses yours there.') : tf('You both changed the same thing in {n} places. Keep both uses yours there.', { n: both })}</p>}
    <h3 className="ps-cmp-area">{tx('What they changed')}</h3><Changes list={theirs} />
  </Modal>
}
/** The setup as it stands on the screen with changes not saved yet: it can be compared too. */
const SCREEN = 'screen'
function VersionsPanel({ tpl, ro, busy, names, cat, orders, parent, screen, setup, compareNow, mayFile, onImport, onFile, onClose, onRestore }: { /** open on what is on the screen against the live version */ compareNow: boolean; /** may take a version out as a file */ mayFile: boolean; onImport: () => void; onFile: (versionId: string) => void; /** what this scope inherits */ parent: Def; /** changes on the screen that are not saved */ screen: Override | null; setup: Setup; orders: { sale: OrderChoice[]; buy: OrderChoice[] }; tpl: Template; ro: boolean; busy: boolean; names: Names; cat: Setup['catalog']['flows'][number]; onClose: () => void; onRestore: (versionId: string) => void }) {
  // the live version and the draft come with the setup; an earlier one is read when it is compared
  const defs = useMemo(() => { const d: Record<string, Override> = {}; if (tpl.live) d[tpl.live.id] = tpl.live.definition; if (tpl.draft) d[tpl.draft.id] = tpl.draft.definition; return d }, [tpl])
  const [read, setRead] = useState<Record<string, Override>>({}), [cmp, setCmp] = useState<{ from: string; to: string } | null>(compareNow && screen && tpl.live ? { from: tpl.live.id, to: SCREEN } : null), [err, setErr] = useState('')
  const def = (id: string) => id === SCREEN ? screen ?? undefined : defs[id] ?? read[id]
  const missing = cmp ? [cmp.from, cmp.to].filter(id => !def(id)).join() : ''
  useEffect(() => {
    if (!missing) return
    let live = true
    Promise.all(missing.split(',').map(id => versionOnServer(tpl.id, id))).then(rows => { if (live) setRead(r => ({ ...r, ...Object.fromEntries(rows.map(x => [x.id, x.definition])) })) }, (e: Error) => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [missing, tpl.id])
  const choices = [...(screen ? [{ id: SCREEN, label: tx('On the screen now, not saved') }] : []), ...tpl.versions.map(v => ({ id: v.id, label: `${tf('Version {n}', { n: v.versionNo })} · ${tx(v.status === 'published' ? 'Live' : v.status === 'draft' ? 'Draft' : 'Earlier')}` }))]
  // an earlier version is compared with the live one; the live one with what is being changed, or with the one before it
  const start = (id: string) => { setErr(''); const next = screen ? SCREEN : tpl.draft?.id, liveId = tpl.live?.id, before = tpl.versions.find(v => v.status === 'retired')?.id
    setCmp(id === liveId ? next ? { from: id, to: next } : { from: before ?? id, to: id } : id === tpl.draft?.id ? { from: liveId ?? before ?? id, to: id } : { from: id, to: liveId ?? next ?? id }) }
  const a = cmp && def(cmp.from), b = cmp && def(cmp.to)
  const changes = a && b ? compareSetups(applyOverride(parent, a), applyOverride(parent, b), wordsOf(cat, setup, orders, names)) : null
  return (
    <SidePanel title={tx('Versions')} onClose={onClose} testid="ps-versions-panel">
      <p className="small muted">{tx('Every published version is kept. Documents in progress stay on the version they started with. Restoring copies an old version into the draft, for you to check and publish again.')}</p>
      {!ro && <p><Btn size="sm" icon={<FileUp size={14} />} onClick={onImport} data-testid="ps-import-open">{tx('Import from a file…')}</Btn></p>}
      {cmp && <div className="ps-cmp-box" data-testid="ps-cmp">
        <div className="form-grid">
          <Field label="Compare"><select value={cmp.from} onChange={e => { setErr(''); setCmp({ ...cmp, from: e.target.value }) }} data-testid="ps-cmp-from">{choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
          <Field label="With"><select value={cmp.to} onChange={e => { setErr(''); setCmp({ ...cmp, to: e.target.value }) }} data-testid="ps-cmp-to">{choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
        </div>
        {err ? <p className="small ps-problems" role="alert">{err}</p> : changes ? <Changes list={changes} /> : <p className="small muted" role="status">{tx('Loading…')}</p>}
        {tpl.scopeKind !== 'company' && <p className="small muted">{tx('What a version does not set itself follows the company setup that is live now.')}</p>}
        <Btn size="sm" onClick={() => setCmp(null)} data-testid="ps-cmp-close">{tx('Close comparison')}</Btn>
      </div>}
      <ul className="ps-list ps-versions" data-testid="ps-version-list">{tpl.versions.map(v => { const lines = defs[v.id] ? summary(defs[v.id]!, cat, names, orders) : null; return <li key={v.id} data-testid={`ps-version-${v.versionNo}`}>
        <div><b>{tf('Version {n}', { n: v.versionNo })}</b> <Badge tone={v.status === 'published' ? 'green' : v.status === 'draft' ? 'amber' : 'neutral'}>{v.status === 'published' ? tx('Live') : v.status === 'draft' ? tx('Draft') : tx('Earlier')}</Badge>
          <div className="small">{v.status === 'draft' ? tf('Being edited by {who} since {date}', { who: v.createdBy ?? tx('someone'), date: when(v.createdAt) }) : tf('Published by {who} on {date}', { who: v.publishedBy ?? tx('the system'), date: when(v.publishedAt) })}</div>
          {v.note && <div className="small muted">“{tx(v.note)}”</div>}
          {lines && (lines.length ? <ul className="small ps-sum">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <div className="small muted">{tx('The standard flow, nothing changed.')}</div>)}</div>
        <span className="ps-row-acts ps-ver-acts">{choices.length > 1 && <Btn size="sm" onClick={e => { start(v.id); e.currentTarget.closest('.ps-panel-body')?.scrollTo({ top: 0 }) }} data-testid={`ps-compare-${v.versionNo}`}>{tx('Compare')}</Btn>}
        {mayFile && <Btn size="sm" disabled={busy} onClick={() => onFile(v.id)} data-testid={`ps-export-${v.versionNo}`}>{tx('Export')}</Btn>}
        {!ro && v.status === 'retired' && <Btn size="sm" disabled={busy} onClick={() => onRestore(v.id)} data-testid={`ps-restore-${v.versionNo}`}>{tx('Restore into draft')}</Btn>}</span>
      </li> })}</ul>
    </SidePanel>
  )
}

/* ---------------- test a sample document ---------------- */
function TestPanel({ setup, flow, tpl, work, hasDraft, dirty, saveDraft, onResult, onClose }: { /** the answer, and whether it is for the setup as it stands on the screen */ onResult: (r: SimResult, draft: boolean) => void; setup: Setup; flow: Flow; tpl: Template; work: Override; hasDraft: boolean; dirty: boolean; saveDraft: () => Promise<boolean>; onClose: () => void }) {
  const { toast, idx } = useApp()
  const [f, setF] = useState({ branchId: tpl.branchId ?? setup.branches[0]?.id ?? '', department: tpl.department ?? '', amount: '60000', discountPct: '', marginPct: '', category: '', overCreditLimit: false, serviceOnly: false, cashSale: false, useDraft: hasDraft,
    makerId: '', warehouse: '', currency: 'AED', partyId: '', partyGroup: '', creditDays: '', newParty: false, warrantyCase: false, billPriceOver: '', billAhead: false, billOffOrder: false, budgetUsed: '', leaveDays: '', leaveType: '', empDepartment: '', docNo: '', masterWhat: 'new', creditLimit: '', salePrice: '', priceChange: '', recentOthers: '' })
  const [res, setRes] = useState<SimResult | null>(null)
  // the extra questions appear only where a rule of this flow (live or being edited) asks about them
  const uses = (id: string) => JSON.stringify(setup.templates.filter(t => t.flow === flow).map(t => [t.live?.definition, t.draft?.definition])).includes(`"field":"${id}"`) || JSON.stringify(work).includes(`"field":"${id}"`)
  const sales = flow === 'sales', records = flow === 'masters'
  // the latest saved documents, offered while a number is typed; the server looks any other one up
  const d = idx.data
  const savedDocs = (flow === 'sales' ? [...d.quotations, ...d.salesOrders].map(x => ({ no: x.no, name: idx.customers.get(x.customerId)?.name ?? '' }))
    : flow === 'purchase' ? [...d.pos, ...d.purchaseReturns].map(x => ({ no: x.no, name: idx.suppliers.get(x.supplierId)?.name ?? '' }))
      : flow === 'transfer' ? d.transfers.map(x => ({ no: x.no, name: `${idx.whs.get(x.fromWh)?.name ?? ''}, ${idx.whs.get(x.toWh)?.name ?? ''}` })) : []).slice(-150).reverse()
  const go = async (order?: string) => {
    try {
      if (f.useDraft && dirty && !(await saveDraft())) return
      const r = await simulateOnServer({ flow, branchId: f.branchId, ...(f.department ? { department: f.department } : {}), ...(f.useDraft ? { draftTemplateId: tpl.id } : {}), amount: Number(f.amount) || 0, discountPct: Number(f.discountPct) || 0, marginPct: f.marginPct.trim() === '' ? null : Number(f.marginPct),
        overCreditLimit: f.overCreditLimit, category: f.category, serviceOnly: f.serviceOnly, cashSale: f.cashSale, newParty: f.newParty, warrantyCase: f.warrantyCase, currency: f.currency, creditDays: f.creditDays.trim() === '' ? null : Number(f.creditDays),
        billPriceOver: f.billPriceOver.trim() === '' ? null : Number(f.billPriceOver), billAhead: f.billAhead, billOffOrder: f.billOffOrder, budgetUsed: f.budgetUsed.trim() === '' ? null : Number(f.budgetUsed),
        leaveDays: f.leaveDays.trim() === '' ? null : Number(f.leaveDays), ...(f.leaveType ? { leaveType: f.leaveType } : {}), ...(f.empDepartment ? { empDepartment: f.empDepartment } : {}),
        ...(records ? { masterWhat: f.masterWhat, creditLimit: Number(f.creditLimit) || null, noCreditLimit: !(Number(f.creditLimit) > 0), salePrice: f.salePrice.trim() === '' ? null : Number(f.salePrice), priceChange: f.priceChange.trim() === '' ? null : Number(f.priceChange) } : {}),
        ...(f.recentOthers.trim() ? { recentOthers: Number(f.recentOthers) || 0 } : {}),
        ...(f.makerId ? { makerId: f.makerId } : {}), ...(f.warehouse ? { warehouse: f.warehouse } : {}), ...(f.partyId ? { partyId: f.partyId } : {}), ...(f.partyGroup ? { partyGroup: f.partyGroup } : {}), ...(order ? { order } : {}), ...(f.docNo.trim() ? { docNo: f.docNo.trim() } : {}) })
      setRes(resultInWords(r)); onResult(r, f.useDraft)
    } catch (e) { toast('err', (e as Error).message) }
  }
  return (
    <SidePanel title={tx('Test a document')} onClose={onClose} testid="ps-test-panel">
      <p className="small muted">{tx('Describe a document and see which steps it goes through and who would have to approve it. Nothing is saved.')}</p>
      {flow !== 'books' && !records && <Field label="Use a saved document" wide hint={tx('Type its number to test with its own amount, lines, branch and sender. Leave empty to describe one below.')}><NameInput list="ps-t-docs" value={f.docNo} maxLength={60} placeholder={tx(flow === 'sales' ? 'e.g. a quotation or sales order number' : flow === 'purchase' ? 'e.g. a purchase order or purchase request number' : 'e.g. a transfer number')} onChange={e => { setF({ ...f, docNo: e.target.value }); setRes(null) }} data-testid="ps-t-doc" /></Field>}
      {flow !== 'books' && !records && <datalist id="ps-t-docs">{savedDocs.map(x => <option key={x.no} value={x.no}>{x.name}</option>)}</datalist>}
      {!f.docNo.trim() && <><div className="form-grid">
        {records && <Field label="What is new or changed"><select value={f.masterWhat} onChange={e => setF({ ...f, masterWhat: e.target.value })} data-testid="ps-t-what">{setup.catalog.masterWhat.map(x => <option key={x.id} value={x.id}>{tx(x.label)}</option>)}</select></Field>}
        {!records && <Field label="Branch" required><MasterSelect kind="branch" noOpen value={f.branchId} onChange={v => { setF({ ...f, branchId: v }); setRes(null) }} testid="ps-t-branch">{setup.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>}
        <Field label="Sent by" hint={tx('Names the managers who would approve')}><select value={f.makerId} onChange={e => setF({ ...f, makerId: e.target.value })} data-testid="ps-t-maker"><option value="">{tx('Anyone')}</option>{setup.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        {setup.departments.length > 0 && <Field label="Maker's department"><select value={f.department} onChange={e => setF({ ...f, department: e.target.value })} data-testid="ps-t-dept"><option value="">{tx('Any')}</option>{setup.departments.map(d => <option key={d} value={d}>{d}</option>)}</select></Field>}
        {!records && <Field label="Total (AED, incl. VAT)"><input inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="ps-t-amount" /></Field>}
        {sales && <Field label="Highest line discount (%)"><input inputMode="decimal" value={f.discountPct} onChange={e => setF({ ...f, discountPct: e.target.value })} data-testid="ps-t-discount" /></Field>}
        {sales && <Field label="Lowest margin (%)"><input inputMode="decimal" value={f.marginPct} onChange={e => setF({ ...f, marginPct: e.target.value })} data-testid="ps-t-margin" /></Field>}
        {!records && <Field label="Item category"><select value={f.category} onChange={e => setF({ ...f, category: e.target.value })} data-testid="ps-t-category"><option value="">{tx('Any')}</option>{setup.categories.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>}
        {uses('recentTotal') && <Field label="Others in the same days (AED)" hint={tx('What already went ahead for the same customer, supplier or employee')}><input inputMode="decimal" value={f.recentOthers} onChange={e => setF({ ...f, recentOthers: e.target.value })} data-testid="ps-t-recent" /></Field>}
        {uses('creditLimit') && <Field label="Credit limit (AED)"><input inputMode="decimal" value={f.creditLimit} onChange={e => setF({ ...f, creditLimit: e.target.value })} data-testid="ps-t-limit" /></Field>}
        {uses('salePrice') && <Field label="Selling price (AED)"><input inputMode="decimal" value={f.salePrice} onChange={e => setF({ ...f, salePrice: e.target.value })} data-testid="ps-t-price" /></Field>}
        {uses('priceChange') && <Field label="Price changed by (%)"><input inputMode="decimal" value={f.priceChange} onChange={e => setF({ ...f, priceChange: e.target.value })} data-testid="ps-t-price-change" /></Field>}
        {uses('warehouse') && <Field label="Warehouse"><MasterSelect kind="warehouse" noOpen value={f.warehouse} onChange={v => setF({ ...f, warehouse: v })} testid="ps-t-warehouse"><option value="">{tx('Any')}</option>{setup.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>}
        {uses('party') && <Field label={flow === 'purchase' ? 'Supplier' : 'Customer'}><MasterSelect kind={flow === 'purchase' ? 'supplier' : 'customer'} noOpen value={f.partyId} onChange={v => setF({ ...f, partyId: v })} testid="ps-t-party"><option value="">{tx('Any')}</option>{(flow === 'purchase' ? idx.data.suppliers : idx.data.customers).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</MasterSelect></Field>}
        {uses('partyGroup') && <Field label="Customer group"><select value={f.partyGroup} onChange={e => setF({ ...f, partyGroup: e.target.value })} data-testid="ps-t-group"><option value="">{tx('Any')}</option>{setup.partyGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
        {uses('currency') && <Field label="Currency"><select value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })} data-testid="ps-t-currency">{setup.currencies.map(c => <option key={c}>{c}</option>)}</select></Field>}
        {uses('creditDays') && <Field label="Payment terms (days)"><input inputMode="numeric" value={f.creditDays} onChange={e => setF({ ...f, creditDays: e.target.value })} data-testid="ps-t-days" /></Field>}
        {uses('billPriceOver') && <Field label="Price above the order (%)"><input inputMode="decimal" value={f.billPriceOver} onChange={e => setF({ ...f, billPriceOver: e.target.value })} data-testid="ps-t-price-over" /></Field>}
        {uses('budgetUsed') && <Field label="Budget used (%)"><input inputMode="decimal" value={f.budgetUsed} onChange={e => setF({ ...f, budgetUsed: e.target.value })} data-testid="ps-t-budget" /></Field>}
        {uses('leaveDays') && <Field label="Working days of leave"><input inputMode="decimal" value={f.leaveDays} onChange={e => setF({ ...f, leaveDays: e.target.value })} data-testid="ps-t-leave-days" /></Field>}
        {uses('leaveType') && <Field label="Type of leave"><select value={f.leaveType} onChange={e => setF({ ...f, leaveType: e.target.value })} data-testid="ps-t-leave-type"><option value="">{tx('Any')}</option><option value="Annual">{tx('Annual leave')}</option><option value="Sick">{tx('Sick leave')}</option><option value="Unpaid">{tx('Unpaid leave')}</option></select></Field>}
        {(uses('empDepartment') || flow === 'books' && JSON.stringify(work).includes('department_head')) && setup.departments.length > 0 && <Field label="Employee's department"><select value={f.empDepartment} onChange={e => setF({ ...f, empDepartment: e.target.value })} data-testid="ps-t-emp-dept"><option value="">{tx('Any')}</option>{setup.departments.map(d => <option key={d} value={d}>{d}</option>)}</select></Field>}
      </div>
      <div className="ps-checks">
        {uses('newParty') && <label className="ps-check"><input type="checkbox" checked={f.newParty} onChange={e => setF({ ...f, newParty: e.target.checked })} data-testid="ps-t-new" /> {tx('New customer or supplier')}</label>}
        {uses('billAhead') && <label className="ps-check"><input type="checkbox" checked={f.billAhead} onChange={e => setF({ ...f, billAhead: e.target.checked })} data-testid="ps-t-ahead" /> {tx('Billed before the goods are received')}</label>}
        {uses('billOffOrder') && <label className="ps-check"><input type="checkbox" checked={f.billOffOrder} onChange={e => setF({ ...f, billOffOrder: e.target.checked })} data-testid="ps-t-off-order" /> {tx('Has a line that is not on a purchase order')}</label>}
        {uses('warrantyCase') && <label className="ps-check"><input type="checkbox" checked={f.warrantyCase} onChange={e => setF({ ...f, warrantyCase: e.target.checked })} data-testid="ps-t-warranty" /> {tx('Warranty case')}</label>}
        {sales && <label className="ps-check"><input type="checkbox" checked={f.overCreditLimit} onChange={e => setF({ ...f, overCreditLimit: e.target.checked })} data-testid="ps-t-credit" /> {tx('Customer over credit limit')}</label>}
        {sales && <label className="ps-check"><input type="checkbox" checked={f.serviceOnly} onChange={e => setF({ ...f, serviceOnly: e.target.checked })} data-testid="ps-t-service" /> {tx('Services only')}</label>}
        {sales && <label className="ps-check"><input type="checkbox" checked={f.cashSale} onChange={e => setF({ ...f, cashSale: e.target.checked })} data-testid="ps-t-cash" /> {tx('Cash sale')}</label>}
      </div></>}
      <div className="ps-checks">
        {hasDraft && <label className="ps-check"><input type="checkbox" checked={f.useDraft} onChange={e => setF({ ...f, useDraft: e.target.checked })} data-testid="ps-t-draft" /> {tx('Try my unpublished changes')}</label>}
      </div>
      <div className="inline-form"><Btn variant="primary" icon={<FlaskConical size={15} />} onClick={() => void go()} data-testid="ps-t-run">{tx('Show what happens')}</Btn></div>
      {res && <div data-testid="ps-t-result">
        <p className="small muted">{tx('Setup used')}: {res.sources.length ? res.sources.map(s => `${sourceName(s.label)} v${s.versionNo}`).join(' + ') : tx('the standard flow')}{f.useDraft ? ` ${tx('(with your draft)')}` : ''}</p>
        {res.doc && <p className="small" data-testid="ps-t-saved"><b>{tx(res.doc.doc)} {res.doc.docNo}</b> · {res.doc.party}{res.doc.amount === null ? '' : ` · ${fmtAED(Number(res.doc.amount))}`} · {res.doc.branch}{res.doc.maker ? ` · ${tf('sent by {who}', { who: res.doc.maker })}` : ''}</p>}
        <p className={`small ps-walk-sum${res.walk.problems ? ' warn' : ''}`} data-testid="ps-t-sum">{res.walk.approvals === 0 ? tx('No approval on the way.') : res.walk.approvals === 1 ? tx('One document waits for approval.') : tf('{n} documents wait for approval.', { n: res.walk.approvals })} {res.walk.problems > 0 && <b>{res.walk.problems === 1 ? tx('One thing to look at.') : tf('{n} things to look at.', { n: res.walk.problems })}</b>}</p>
        {res.walk.orders.length > 1 && <Field label="Order of documents"><select value={res.walk.order ?? ''} onChange={e => void go(e.target.value)} data-testid="ps-t-order">{res.walk.orders.map(o => <option key={o} value={o}>{tx([...setup.catalog.saleOrders, ...setup.catalog.buyOrders].find(x => x.id === o)?.label ?? o)}</option>)}</select></Field>}
        <ol className="ps-sim">{res.walk.steps.map(w => { const s = res.steps.find(x => x.id === w.id)!, g = res.gates.find(x => x.step === s.id); return <li key={s.id} className={s.mode === 'disabled' ? 'off' : ''} data-testid={`ps-t-step-${s.id}`}>
          <b>{s.label}</b> {w.joined && <Badge tone="blue">{tx('Together with the step before')}</Badge>} {w.state === 'not_needed' ? <Badge tone="neutral">{tx('Not needed for services')}</Badge> : w.state === 'aside' ? <Badge tone="neutral">{tx('Only if something comes back')}</Badge> : <Badge tone={s.mode === 'disabled' ? 'neutral' : s.skipped ? 'blue' : s.mode === 'mandatory' ? 'teal' : 'neutral'}>{s.mode === 'disabled' ? tx('Off') : s.skipped ? tx('May be skipped') : tx(MODE_LABEL[s.mode])}</Badge>}
          {w.who.length > 0 && <div className="small" data-testid={`ps-t-who-${s.id}`}>{tf('Can be done by {who}', { who: w.who.join(', ') })}{w.more > 0 ? ` ${tf('and {n} more', { n: w.more })}` : ''}{w.draft ? ` · ${tx('saved as a draft first')}` : ''}</div>}
          {w.fields.length > 0 && <div className="small">{tf('Must be filled: {list}', { list: w.fields.map(x => tx(x)).join(listComma()) })}</div>}
          {s.skipped && <div className="small muted">{reasonText(s.skipReason ?? '')}</div>}
          {g && (g.needsApproval ? <div className="small ps-need" data-testid={`ps-t-gate-${s.id}`}><ShieldCheck size={13} aria-hidden /> {tf('Needs approval ({rule})', { rule: g.rule ?? '' })}: {g.reasons.map(reasonText).join('; ')}<ol>{stagesOf(g.levels).map(s => <li key={s[0]}>{s.length > 1 ? `${tx('At the same time')}: ` : ''}{s.map(i => g.levels[i]!).map((l, k) => <Fragment key={l.level}>{k ? ' + ' : ''}{l.need === 'min' ? tf('at least {n} of {who}', { n: l.min ?? 0, who: l.approvers.map(whoName).join(listComma()) }) : l.approvers.map(whoName).join(tx(l.need === 'all' ? ' and ' : ' or '))}{l.need === 'all' && l.approvers.length > 1 ? ` ${tx('(all)')}` : ''}{l.reminder ? ` · ${tf('reminder {when}', { when: lateText(l.reminder) })}` : ''}{l.escalation ? ` · ${tf('escalates {when}', { when: lateText(l.escalation) })}` : ''}</Fragment>)}</li>)}</ol></div>
            : w.state !== 'off' && w.state !== 'not_needed' && <div className="small muted" data-testid={`ps-t-gate-${s.id}`}>{tx('No approval needed.')}</div>)}
          {w.levels.some(l => l.lateAt || l.remindAt) && <div className="small muted" data-testid={`ps-t-when-${s.id}`}>{tx('If it is sent now:')} {w.levels.filter(l => l.lateAt || l.remindAt).map(l => [l.remindAt ? tf('reminder on {date}', { date: companyWhen(l.remindAt, { year: false }) }) : '', l.lateAt ? tf('late on {date}', { date: companyWhen(l.lateAt, { year: false }) }) : ''].filter(Boolean).join(', ')).join(' + ')}</div>}
          {f.makerId || res.doc?.maker ? w.levels.length > 0 && <div className="small" data-testid={`ps-t-people-${s.id}`}>{tf('Can approve: {list}', { list: w.levels.map(l => l.people.map(whoName).join(listComma())).join(' → ') })}</div> : null}
          {w.moves && <div className="small muted">{tx(w.moves)}</div>}
          {w.told.length > 0 && <div className="small muted">{tf('Told: {list}', { list: w.told.map(whoName).join(listComma()) })}</div>}
          {w.problems.map(x => <div key={x} className="small ps-walk-warn" data-testid={`ps-t-warn-${s.id}`}><AlertTriangle size={13} aria-hidden /> {warnText(x)}</div>)}
        </li> })}</ol>
      </div>}
    </SidePanel>
  )
}

/* ---------------- popup: new scope ---------------- */
function ScopePop({ setup, flow, taken, busy, onClose, onSave }: { setup: Setup; flow: Flow; taken: Template[]; busy: boolean; onClose: () => void; onSave: (b: { scopeKind: 'branch' | 'department'; branchId?: string; department?: string }) => Promise<void> }) {
  const free = setup.branches.filter(b => !taken.some(t => t.scopeKind === 'branch' && t.branchId === b.id))
  const [kind, setKind] = useState<'branch' | 'department'>(flow === 'masters' ? 'department' : 'branch')
  const [branchId, setBranchId] = useState(free[0]?.id ?? '')
  const [department, setDepartment] = useState('')
  const dup = kind === 'department' && taken.some(t => t.scopeKind === 'department' && (t.department ?? '').toLowerCase() === department.trim().toLowerCase())
  const ok = kind === 'branch' ? !!branchId && free.some(b => b.id === branchId) : department.trim().length > 0 && !dup
  return (
    <Modal help="settings:process#Choose the flow and who it applies to" title={tx('New setup for a branch or department')} onClose={onClose} actions={<><Btn variant="primary" disabled={busy || !ok} onClick={() => void onSave(kind === 'branch' ? { scopeKind: 'branch', branchId } : { scopeKind: 'department', department: department.trim() })} data-testid="ps-scope-save">{tx('Create')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop" data-testid="ps-scope-pop">
        <p className="small muted">{tx('The most specific setup wins: a department\'s over its branch\'s, a branch\'s over the company\'s. Anything it does not set follows the company.')}</p>
        <Field label="For" required><select value={kind} onChange={e => setKind(e.target.value as 'branch' | 'department')} data-testid="ps-scope-kind">{flow !== 'masters' && <option value="branch">{tx('A branch')}</option>}<option value="department">{tx('A department')}</option></select></Field>
        {kind === 'branch' ? <Field label="Branch" required hint={free.length ? undefined : tx('Every branch already has its own setup for this flow.')}><MasterSelect kind="branch" noOpen value={branchId} onChange={setBranchId} testid="ps-scope-branch">{setup.branches.map(b => <option key={b.id} value={b.id} disabled={!free.some(x => x.id === b.id)}>{b.name}{free.some(x => x.id === b.id) ? '' : tx(' (has its own setup)')}</option>)}</MasterSelect></Field>
          : <Field label="Department" required hint={dup ? tx('This department already has its own setup for this flow.') : tx('Choose one or type a new name. A user\'s department is set in Approvers.')}><NameInput list="ps-depts" value={department} onChange={e => setDepartment(e.target.value)} maxLength={80} data-testid="ps-scope-dept" /><datalist id="ps-depts">{setup.departments.map(d => <option key={d} value={d} />)}</datalist></Field>}
      </div>
    </Modal>
  )
}
