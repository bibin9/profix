import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Sparkles } from 'lucide-react'
import { Badge, Btn, Field, Modal } from '../../components/ui'
import { useApp } from '../../lib/store'
import { aiStatusOnServer, type AiStatus } from '../../lib/assistServer'
import { hiddenBy, noManager } from '../../lib/flowChart'
import { t as tx, tf } from '../../lib/i18n'
import { suggestOnServer, type Def, type Flow, type Override, type StepInfo, type StepMode, type Setup, type Suggestion, type WaitTip } from '../../lib/process'
import { prepareTip } from '../../lib/tipChange'
import { actionWords } from './Actions'
import { ruleWords, stageWords, type Names } from './Rules'

/* Workflow Studio, Phase 4: say in plain words how it should run, see what would change, and add it to the draft. The answer
   is made of ordinary rules, tasks and steps, so everything can still be changed by hand. Nothing is saved from here. */

const EXAMPLES: Record<Flow, string[]> = {
  sales: ['Sales orders above AED 20,000 need the Branch manager, then Finance', 'Quotations with a discount above 10% need the Owner', 'When an invoice is not paid after 30 days, ask Finance to call the customer'],
  purchase: ['Purchase orders above AED 10,000 need the Owner', 'Supplier bills with a price above the purchase order need Finance', 'When goods are not received after 7 days, ask the person who made the order to follow up'],
  transfer: ['Every stock transfer needs the Branch manager', 'When a transfer is sent, ask the Warehouse to count and receive it'],
  books: ['Expense claims above AED 500 need the Reporting manager first', 'Leave of more than 5 days needs the Department head'],
  crm: ['When a new lead is not contacted after 1 day, ask the sales manager to look at it', 'When an invoice is overdue by 5 days, ask Finance to call the customer'],
  masters: ['A new supplier needs Finance before it can be used', 'A change of bank details needs the Owner'],
}
const MODE: Record<StepMode, string> = { mandatory: 'Mandatory', optional: 'Optional', disabled: 'Switched off' }
const MOST = 2000

interface Around { setup: Setup; flow: Flow; steps: StepInfo[]; shown: Def; branchId: string | null; names: Names; onClose: () => void; onAdd: (next: Suggestion['next'], changes: number) => void }
const partyOf = (data: { customers: { id: string; name: string }[]; suppliers: { id: string; name: string }[] }, setup: Setup) => (id: string) => [...data.customers, ...data.suppliers, ...setup.parties].find(p => p.id === id)?.name ?? id

export function SuggestPop({ setup, flow, steps, shown, work, tplId, branchId, department, names, onClose, onReady, onAdd }: Around & { work: Override; tplId: string; department: boolean; /** the ready-made approvals, for a company without AI */ onReady?: () => void }) {
  const { idx, navigate } = useApp()
  const [ai, setAi] = useState<AiStatus | null>(null), [text, setText] = useState(''), [more, setMore] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [got, setGot] = useState<Suggestion | null>(null)
  useEffect(() => { aiStatusOnServer().then(setAi, e => setErr((e as Error).message)) }, [])
  // the button that was pressed is gone once the answer is there: the keyboard goes on from the answer
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (got && got.status !== 'question') box.current?.focus() }, [got])
  const party = partyOf(idx.data, setup)

  const ask = async (words: string) => {
    setBusy(true); setErr('')
    try { setGot(await suggestOnServer(tplId, words, work)); setText(words); setMore('') } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const off = ai && !ai.enabled
  if (off) return <Modal title={tx('Describe it in your own words')} onClose={onClose} testid="sg-pop" actions={<>
    {ai.canManage && <Btn variant="primary" onClick={() => navigate({ module: 'settings', page: 'assist' })} data-testid="sg-turn-on">{tx('Turn on AI in Settings')}</Btn>}
    {onReady && <Btn onClick={onReady} data-testid="sg-ready">{tx('Use a ready-made approval')}</Btn>}<Btn onClick={onClose}>{tx('Close')}</Btn></>}>
    <p data-testid="sg-off">{tx('AI is not turned on for this company. It is a paid add-on and uses the company’s own key. Everything here can also be set by hand or from a ready-made approval.')}</p>
  </Modal>

  const ok = got?.status === 'ok' && got.changes.length > 0, question = got?.status === 'question'
  const full = question ? `${text}\n\n${got.question}\n${more.trim()}` : text.trim()
  const go = question ? more.trim().length > 0 && full.length <= MOST : full.length >= 5 && full.length <= MOST
  return <Modal title={tx('Describe it in your own words')} onClose={onClose} onEscape={got && !busy ? () => setGot(null) : undefined} testid="sg-pop" actions={<>
    {ok ? <Btn variant="primary" onClick={() => onAdd(got.next, got.changes.length)} data-testid="sg-add">{tx('Add to the draft')}</Btn>
      : (!got || question) && <Btn variant="primary" icon={<Sparkles size={15} />} disabled={!ai || busy || !go} onClick={() => void ask(full)} data-testid="sg-go">{busy ? tx('Preparing…') : question ? tx('Answer') : tx('Prepare it')}</Btn>}
    {got ? <Btn icon={<ArrowLeft size={14} />} disabled={busy} onClick={() => setGot(null)} data-testid="sg-back">{tx('Change the words')}</Btn> : <Btn onClick={onClose}>{tx('Cancel')}</Btn>}</>}>
    <div className="ps-pop sg-box" ref={box} tabIndex={-1}>
      {!got ? <>
        <Field label="What should happen?" required wide hint={tx('One or more sentences, in English or Arabic. Name the document, the amount and who approves.')}>
          <textarea rows={4} autoFocus maxLength={MOST} value={text} disabled={busy} onChange={e => setText(e.target.value)} data-testid="sg-text" /></Field>
        <div className="sg-examples"><span className="small muted">{tx('For example:')}</span>{EXAMPLES[flow].filter((_, i) => !department || i < 2).map((x, i) => <button key={x} type="button" className="chip-lite" disabled={busy} onClick={() => setText(tx(x))} data-testid={`sg-ex-${i}`}>{tx(x)}</button>)}</div>
        <p className="small muted">{tx('AI prepares the changes and you check them. It cannot save, publish or approve. Your words, this setup and the names of your roles, people and branches are sent to the AI service. Documents and customer lists are not.')}</p>
      </> : <div data-testid="sg-answer" data-status={got.status}>
        <Changes {...{ got, setup, flow, steps, shown, branchId, names, party }} />
        {question && <><p dir="auto"><b data-testid="sg-question">{got.question}</b></p><Field label="Your answer" required wide><input autoFocus value={more} disabled={busy} maxLength={600} onChange={e => setMore(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && go && !busy) void ask(full) }} data-testid="sg-more" /></Field></>}
      </div>}
      {busy && <p className="small muted" role="status" data-testid="sg-busy">{tx('Preparing your changes. This can take up to a minute.')}</p>}
      {err && <p className="small ps-problems" role="alert" data-testid="sg-err">{err}</p>}
    </div>
  </Modal>
}

/** A suggestion from "Where work waits" as a change to look at. No AI is used: it follows from the figures. */
export function TipPop({ tip, scope, onClose, onAdd, ...on }: Around & { tip: WaitTip; /** whose setup it changes */ scope: string }) {
  const { idx } = useApp(), [got] = useState(() => prepareTip(tip, on.shown.approvals))
  return <Modal title={tx('A suggested change')} onClose={onClose} testid="tip-pop" actions={<>
    {got && <Btn variant="primary" onClick={() => onAdd(got.next, got.changes.length)} data-testid="tip-add">{tx('Add to the draft')}</Btn>}<Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
    <div className="ps-pop"><p className="small muted" data-testid="tip-scope">{tx('Applies to')}: <span dir="auto">{tx(scope)}</span></p>{!got ? <p className="muted">{tx('There is nothing to change.')}</p> : <Changes {...on} got={got} party={partyOf(idx.data, on.setup)} />}
      {got && tip.kind === 'limit' && <p className="small" data-testid="tip-care">{tf('Documents up to AED {to} would no longer be asked about by this rule. Only you can decide if that is right.', { to: tip.limit!.to.toLocaleString('en-US') })}</p>}</div>
  </Modal>
}

/** What would change: each rule, task and step in words, with what it is now. */
function Changes({ got, setup, flow, steps, shown, branchId, names, party }: Pick<Around, 'setup' | 'flow' | 'steps' | 'shown' | 'branchId' | 'names'> & { got: Suggestion; party: (id: string) => string }) {
  const rules = got.next.approvals ?? shown.approvals, docOf = (gate: string) => steps.find(s => s.gate?.gate === gate)?.label ?? ''
  const triggers = setup.catalog.triggers, task = (id: string, list: Def['automations']) => { const a = list?.find(x => x.id === id); return a ? { name: a.title, words: [actionWords(a, triggers, flow, names, party)] } : null }
  const rule = (id: string, list: Def['approvals']) => { const r = list.find(x => x.id === id); return r ? { name: r.name, words: [`${tx('When')}: ${ruleWords(r, names)}`, ...stageWords(r.levels, names).map((w, i) => `${i + 1}. ${w}`)], r } : null }
  return <>
    {got.understood && <p dir="auto" data-testid="sg-understood">{got.understood}</p>}
    {got.status === 'failed' && <p className="ps-problems">{tx('This could not be prepared. Say it in another way, one rule at a time, or set it by hand.')}</p>}
    {got.status === 'ok' && !got.changes.length && <p className="muted" data-testid="sg-none">{tx('There is nothing to change.')}</p>}
    {got.changes.length > 0 && <ul className="ps-list" data-testid="sg-changes">{got.changes.map(c => {
      if (c.kind === 'step') { const s = steps.find(x => x.id === c.id)!; return <li key={`s${c.id}`} data-testid={`sg-step-${c.id}`}><div><b>{s.label}</b> <Badge tone="amber">{tx('Changed')}</Badge><div className="small">{tx(MODE[got.next.steps![c.id]!])}: {s.help[got.next.steps![c.id]!]}</div><div className="small muted">{tx('Now')}: {tx(MODE[shown.steps[c.id] ?? 'optional'])}</div></div></li> }
      const now = c.kind === 'approval' ? rule(c.id, rules) : task(c.id, got.next.automations), was = c.how === 'new' ? null : c.kind === 'approval' ? rule(c.id, shown.approvals) : task(c.id, shown.automations)
      if (!now) return null
      const r = 'r' in now ? now.r as Def['approvals'][number] : null, same = r ? rules.filter(x => x.gate === r.gate) : [], hid = r ? hiddenBy(same, same.indexOf(r)) : undefined
      const below = r && c.how === 'new' ? same[same.indexOf(r) + 1] : undefined
      const none = r ? [...new Set(r.levels.flatMap(l => noManager(l, r, setup, branchId)))] : []
      return <li key={c.id} data-testid={`sg-${c.kind}-${now.name}`}><div>
        <b dir="auto">{now.name}</b> <Badge tone={c.how === 'new' ? 'green' : 'amber'}>{tx(c.how === 'new' ? 'New' : 'Changed')}</Badge>
        <div className="small muted">{r ? tf('Approval on {doc}', { doc: tx(docOf(r.gate)) }) : tx('Automatic task')}</div>
        {now.words.map(w => <div key={w} className="small" dir="auto">{w}</div>)}
        {was && <div className="small muted sg-was" data-testid="sg-was">{tx('Now')}: <span dir="auto">{was.name}. {was.words.join('; ')}</span></div>}
        {below && !got.changes.some(x => x.id === below.id) && <div className="small muted">{tf('It stands above “{name}”, because the first rule that fits is the one used.', { name: below.name })}</div>}
        {hid && <div className="small ps-problems" data-testid="sg-hidden">{tf('Never used: “{name}” above it already takes these documents.', { name: hid.name })}</div>}
        {none.length > 0 && <div className="small muted" data-testid="sg-no-manager">{tf('No branch manager is set for {list}, so there it goes to the Owner. Set it under Approvers.', { list: none.join(', ') })}</div>}
      </div></li> })}</ul>}
    {got.next.rules && <p className="small muted" data-testid="sg-credit">{tx('This also sets “Customer over credit limit” to “Send for approval” for sales orders.')}</p>}
    {got.cannot.length > 0 && <div data-testid="sg-cannot"><b className="small">{got.status === 'failed' ? tx('What stood in the way') : tx('Not prepared')}</b><ul className="small">{got.cannot.map(x => <li key={x} dir="auto">{x}</li>)}</ul></div>}
    {got.changes.length > 0 && <p className="small muted">{tx('Check it, then add it to the draft. You can still change everything, and nothing changes for users until you publish.')}</p>}
  </>
}
