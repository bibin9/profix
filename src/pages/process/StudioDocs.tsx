import { t as tx, tf } from '../../lib/i18n'
import type { Flow, StepInfo } from '../../lib/process'

/** Workflow Studio: every document that can wait for approval, under its area, with how many rules it has. Picking one opens
 *  its rules. It is drawn from the catalogue, so a document added there appears here by itself; an area with none is left out. */
export function StudioDocs({ flows, flow, step, locked, rulesOf, onPick }: { flows: { id: Flow; label: string; steps: StepInfo[] }[]; flow: Flow; step: string | null
  /** Changes are not saved yet: only the flow being edited can be opened. */
  locked: boolean; rulesOf: (flow: Flow, gate: string) => number; onPick: (flow: Flow, step: string) => void }) {
  return <nav className="ps-docs card" aria-label={tx('Documents')} data-testid="ps-docs">
    <h3>{tx('Documents')}</h3>
    <p className="small muted">{tx('Pick a document to set its approval.')}</p>
    {flows.filter(f => f.steps.some(s => s.gate)).map(f => <div key={f.id} className="ps-docs-group">
      <b className="small muted">{tx(f.label)}</b>
      {f.steps.filter(s => s.gate).map(s => { const n = rulesOf(f.id, s.gate!.gate), off = locked && f.id !== flow, on = f.id === flow && step === s.id
        return <button key={s.id} className={on ? 'on' : ''} aria-current={on || undefined} disabled={off} title={off ? tx('Save or discard your changes first') : undefined} onClick={() => onPick(f.id, s.id)} data-testid={`ps-doc-${s.gate!.docType}`}>
          <span>{tx(s.gate!.doc)}</span><span className={`ps-docs-n${n ? ' has' : ''}`} title={n ? tf(n === 1 ? '{n} approval rule' : '{n} approval rules', { n }) : tx('No approval')}>{n || '–'}</span></button> })}
    </div>)}
  </nav>
}
