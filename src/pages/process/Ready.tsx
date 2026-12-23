import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Btn, Field, Modal } from '../../components/ui'
import { t as tx, tf } from '../../lib/i18n'
import type { ApprovalRule, Flow, ProcDocType, Setup, StepInfo } from '../../lib/process'
import { positionsFor } from '../../lib/process'
import { noManager } from '../../lib/flowChart'
import { answerProblem, makeReady, readyFor, startAnswers, type Answers, type Ready } from '../../lib/flowReady'
import { newId } from './Rules'

/** Workflow Studio 2B: pick a ready-made approval, fill in its amounts and approvers, and its rules join the draft. */
export function ReadyPop({ step, flow, steps, rules, setup, branchId, onClose, onAdd }: { branchId: string | null; step: StepInfo; flow: Flow; steps: StepInfo[]; rules: ApprovalRule[]; setup: Setup; onClose: () => void
  /** replace: the rules these documents have now are taken away first */ onAdd: (rules: ApprovalRule[], replace: boolean, creditApproval: boolean) => void }) {
  const docType = step.gate!.docType, gateOf = (d: ProcDocType) => steps.find(s => s.gate?.docType === d)!.gate!.gate
  const [pick, setPick] = useState<Ready | null>(null)
  const [a, setA] = useState<Answers>({})
  const [replace, setReplace] = useState(false)
  const list = readyFor(docType, flow), groups = [...new Set(list.map(r => r.group))]
  if (!pick) return <Modal wide title={tx('Ready-made approvals')} onClose={onClose} actions={<Btn onClick={onClose}>{tx('Cancel')}</Btn>} testid="ready-pop">
    <p className="small muted">{tf('For {doc}. Pick one, then set the amounts and who approves. You can change everything afterwards.', { doc: tx(step.gate!.doc).toLowerCase() })}</p>
    {groups.map(g => <section key={g}><h4>{tx(g)}</h4><div className="ready-grid">{list.filter(r => r.group === g).map(r => <button key={r.id} type="button" className="ready-card" onClick={() => { setPick(r); setA(startAnswers(r, setup, docType)); setReplace(false) }} data-testid={`ready-${r.id}`}><b>{tx(r.name)}</b><span className="small muted">{tx(r.help)}</span></button>)}</div></section>)}
  </Modal>
  const problem = answerProblem(pick, a, (text, q) => tf(text, { q: tx(q ?? '') }))
  const ask: Answers = { ...a, branchName: setup.branches.find(b => b.id === a.branch)?.name ?? '' }
  const draft = problem ? [] : makeReady(pick, ask, docType, gateOf, [], newId)
  const gates = [...new Set((problem ? [] : draft).map(r => r.gate))], there = rules.filter(r => gates.includes(r.gate))
  const noOne = [...new Set(draft.flatMap(r => r.levels.flatMap(l => noManager(l, r, setup, branchId))))]
  const add = () => { const kept = replace ? rules.filter(r => !gates.includes(r.gate)) : rules; onAdd(makeReady(pick, ask, docType, gateOf, kept.map(r => r.name), newId), replace, !!pick.creditApproval) }
  const set = (id: string, v: string) => setA(x => ({ ...x, [id]: v }))
  return <Modal title={tx(pick.name)} onClose={onClose} onEscape={() => setPick(null)} actions={<><Btn variant="primary" disabled={!!problem} onClick={add} data-testid="ready-add">{tx('Add to the draft')}</Btn><Btn icon={<ArrowLeft size={14} />} onClick={() => setPick(null)} data-testid="ready-back">{tx('Back')}</Btn></>} testid="ready-form">
    <div className="ps-pop">
      <p className="small muted">{tx(pick.help)}</p>
      <div className="form-grid">{pick.asks.map(q => { const label = q.unit ? `${tx(q.label)} (${tx(q.unit)})` : tx(q.label)
        return <Field key={q.id} label={label} required={!q.optional} {...(q.optional ? { hint: tx('Leave empty for no escalation') } : {})}>
          {q.kind === 'number' ? <input inputMode="decimal" value={a[q.id] ?? ''} onChange={e => set(q.id, e.target.value)} data-testid={`ready-${q.id}`} />
            : q.kind === 'branch' ? <select value={a[q.id] ?? ''} onChange={e => set(q.id, e.target.value)} data-testid={`ready-${q.id}`}>{setup.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            : <select value={a[q.id] ?? ''} onChange={e => set(q.id, e.target.value)} data-testid={`ready-${q.id}`}><option value="">{tx('Choose')}</option>
              <optgroup label={tx('Position')}>{positionsFor(setup, docType).map(x => <option key={x.id} value={`p:${x.id}`}>{x.label}</option>)}</optgroup>
              <optgroup label={tx('Role')}>{setup.roles.map(x => <option key={x.id} value={`r:${x.id}`}>{x.name}</option>)}</optgroup>
              {setup.groups.some(g => g.active) && <optgroup label={tx('Group')}>{setup.groups.filter(g => g.active).map(x => <option key={x.id} value={`g:${x.id}`}>{x.name}</option>)}</optgroup>}
              <optgroup label={tx('User')}>{setup.users.map(x => <option key={x.id} value={`u:${x.id}`}>{x.name}</option>)}</optgroup></select>}
        </Field> })}</div>
      {there.length > 0 && <Field label="Existing rules" wide hint={tf(there.length === 1 ? 'There is {n} rule already.' : 'There are {n} rules already.', { n: there.length }) + ' ' + (replace ? tx('They are taken out of the draft. What is live stays until you publish.') : tx('The new rules come after them. The first rule that fits is the one used.'))}>
        <select value={replace ? 'replace' : 'keep'} onChange={e => setReplace(e.target.value === 'replace')} data-testid="ready-replace"><option value="keep">{tx('Keep them')}</option><option value="replace">{tx('Replace them')}</option></select></Field>}
      {pick.creditApproval && <p className="small muted">{tx('This also sets “Customer over credit limit” to “Send for approval” for sales orders.')}</p>}
      {noOne.length > 0 && <p className="small muted" data-testid="ready-no-manager">{tf('No branch manager is set for {list}, so there it goes to the Owner. Set it under Approvers.', { list: noOne.join(', ') })}</p>}
      {problem && <p className="small ps-problems" data-testid="ready-problem">{problem}</p>}
    </div>
  </Modal>
}
