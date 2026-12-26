import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Circle, Clock, ListChecks } from 'lucide-react'
import { useApp } from '../lib/store'
import { SETUP_TEXT, type SetupStepId } from '../lib/setupChecklist'
import { api } from '../lib/server'
import { t as tr, tf } from '../lib/i18n'
import { Btn, Badge, Modal } from './ui'

/* Report step 4 (21 Dec): the setup checklist on a new company's Home, for its Owner, beside the one-minute tour (not in
   place of it). The server says whether to show it: only for a company made after it was built, only to the Owner, and
   until the Owner hides it. Each step ticks itself once its records exist; Do later puts one off, and back. */
interface Step { id: SetupStepId; done: boolean; later: boolean }
interface Checklist { show: boolean; steps?: Step[]; done?: number; total?: number }

export function SetupChecklist() {
  const { navigate, openDrawer, toast } = useApp()
  const [c, setC] = useState<Checklist | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const load = useCallback(() => api<Checklist>('GET', '/setup-checklist').then(setC, () => setC({ show: false })), [])
  useEffect(() => { void load() }, [load])
  if (!c?.show || !c.steps) return null
  const steps = c.steps
  const next = steps.find(s => !s.done && !s.later)?.id
  const allDone = steps.every(s => s.done)
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    try { await fn(); if (ok) toast('ok', tr(ok)); await load() } catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  const go = (s: Step) => { const g = SETUP_TEXT[s.id].go; if (g === 'quote-new') openDrawer({ kind: 'quote-new' }); else navigate(g) }
  return (
    <section className="setup-list" aria-labelledby="setup-title" data-testid="setup-checklist">
      <div className="setup-head">
        <div className="setup-head-text">
          <h2 id="setup-title"><ListChecks size={18} aria-hidden /> {tr(allDone ? 'Your company is set up' : 'Set up your company')}</h2>
          <p className="small muted">{tr(allDone ? 'Every step is done. You can close this checklist now.' : 'Each step ticks itself once it is done. Put off what can wait with Do later.')}</p>
        </div>
        <div className="setup-progress" data-testid="setup-progress">
          <span>{tf('{done} of {total} done', { done: c.done ?? 0, total: c.total ?? 0 })}</span>
          <span className="setup-bar" role="progressbar" aria-valuemin={0} aria-valuemax={c.total} aria-valuenow={c.done} aria-label={tr('Setup progress')}><span style={{ width: `${Math.round(100 * (c.done ?? 0) / (c.total || 1))}%` }} /></span>
        </div>
        <Btn variant={allDone ? 'primary' : 'ghost'} size="sm" onClick={() => setAsking(true)} disabled={busy} data-testid="setup-hide">{tr(allDone ? 'Close the checklist' : 'Hide checklist')}</Btn>
      </div>
      <ol className="setup-steps">
        {steps.map(s => {
          const x = SETUP_TEXT[s.id]
          return (
            <li key={s.id} className={s.done ? 'setup-done' : s.later ? 'setup-later' : s.id === next ? 'setup-next' : undefined} data-testid={`setup-step-${s.id}`} data-state={s.done ? 'done' : s.later ? 'later' : 'todo'}>
              <span className="setup-icon" aria-hidden>{s.done ? <CheckCircle2 size={18} /> : s.later ? <Clock size={18} /> : <Circle size={18} />}</span>
              <div className="setup-text">
                <b>{tr(x.title)}</b>{s.id === next && <> <Badge tone="teal">{tr('Next')}</Badge></>}{s.later && <> <Badge tone="amber">{tr('Later')}</Badge></>}{s.done && <> <Badge tone="green">{tr('Done')}</Badge></>}
                {!s.done && <p className="small muted">{tr(x.why)}</p>}
              </div>
              {/* a done step has nothing left to press; Do later shows only on a step still to do */}
              {!s.done && <div className="setup-actions">
                <Btn size="sm" variant={s.id === next ? 'primary' : 'default'} onClick={() => go(s)} data-testid={`setup-go-${s.id}`}>{tr(x.button)}</Btn>
                {s.later
                  ? <Btn size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api('PUT', `/setup-checklist/steps/${s.id}`, { later: false }))} data-testid={`setup-back-${s.id}`}>{tr('Put back on the list')}</Btn>
                  : <Btn size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api('PUT', `/setup-checklist/steps/${s.id}`, { later: true }))} data-testid={`setup-later-${s.id}`}>{tr('Do later')}</Btn>}
              </div>}
            </li>
          )
        })}
      </ol>
      {asking && <Modal title={allDone ? 'Close the setup checklist?' : 'Hide the setup checklist?'} onClose={() => setAsking(false)} testid="setup-hide-confirm"
        actions={<>
          <Btn variant="primary" disabled={busy} onClick={() => { setAsking(false); void act(() => api('POST', '/setup-checklist/hide'), 'The setup checklist is hidden.') }} data-testid="setup-hide-yes">{tr(allDone ? 'Close it' : 'Hide it for good')}</Btn>
          <Btn onClick={() => setAsking(false)} data-testid="setup-hide-no">{tr('Keep it')}</Btn>
        </>}>
        <p>{tr(allDone ? 'It will not come back. Everything it pointed to stays in the menus.' : 'It will not come back on Home. Every step stays where it is in the menus, so you can still do it later.')}</p>
      </Modal>}
    </section>
  )
}
