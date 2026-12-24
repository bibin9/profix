/* What came of an activity (picked from the company's list, which fills in the next follow-up), and giving open activities
   to someone else (CRM stage 2e: CRM-04.04, CRM-04.05). */
import { useState } from 'react'
import { OwnerField, type OwnerPick } from '../components/CrmFields'
import { Btn, Field, Modal } from '../components/ui'
import { ACTIVITY_TYPES, handOver, type Activity, type ActivityType } from '../lib/crm'
import { t, tCount, tf } from '../lib/i18n'
import { outcomeLine } from '../lib/selection'
import { followOf, outcomesOf, outcomeText, type FollowUp, type Outcome } from '../lib/outcomes'
import { handOverOnServer } from '../lib/server'
import { useApp } from '../lib/store'
import { addDays, cx, today } from '../lib/util'

export interface Came { pick: string; note: string; next: FollowUp & { on: boolean } }
export const noCame = (): Came => ({ pick: '', note: '', next: { on: false, type: 'Call', subject: '', due: addDays(today(), 3) } })
export const pickedOutcome = (list: Outcome[], c: Came) => list.find(o => o.id === c.pick)
/** What is saved: the outcome in words, its id, and the next follow-up when it is ticked. */
export const cameOf = (list: Outcome[], c: Came) => ({ text: outcomeText(pickedOutcome(list, c), c.note), id: c.pick || undefined, note: c.note.trim(), next: c.next.on ? { type: c.next.type, subject: c.next.subject, due: c.next.due } : undefined })

/** The outcomes as buttons, a note, and the next follow-up: filled in by the outcome, and still free to change or untick. */
export function WhatCame({ value: c, onChange, type, repeats, prefix, autoFocus }: { value: Came; onChange: (c: Came) => void; type: ActivityType; /** it comes back by itself */ repeats?: boolean; prefix: string; autoFocus?: boolean }) {
  const { idx } = useApp(), list = outcomesOf(idx.data)
  const choose = (o: Outcome) => {
    if (c.pick === o.id) { onChange({ ...c, pick: '', next: { ...c.next, on: false } }); return }
    const f = repeats ? null : followOf(o, today())
    onChange({ ...c, pick: o.id, next: f ? { ...f, on: true } : { ...c.next, on: false } })
  }
  const next = (p: Partial<Came['next']>) => onChange({ ...c, next: { ...c.next, ...p } })
  const o = pickedOutcome(list, c)
  return <>
    {list.length > 0 && <div className="field field-wide" role="group" aria-label={t('What came of it')}><span className="field-label">{t('What came of it')}</span>
      <div className="chips" data-testid={`${prefix}-picks`}>{list.map(x => <button key={x.id} type="button" className={cx('chip-btn', c.pick === x.id && 'on')} aria-pressed={c.pick === x.id} onClick={() => choose(x)} data-testid={`${prefix}-pick-${x.id}`}>{t(x.label)}</button>)}</div></div>}
    <Field label="Outcome" wide><input value={c.note} onChange={e => onChange({ ...c, note: e.target.value })} placeholder={o || type === 'Task' ? t('Optional note') : tf('What came of the {what}', { what: t(type).toLowerCase() })} data-testid={`${prefix}-outcome`} autoFocus={autoFocus} /></Field>
    <Field label="Follow-up" wide><label className="check"><input type="checkbox" checked={c.next.on} onChange={e => next({ on: e.target.checked })} data-testid={`${prefix}-next`} /> {t('Schedule the next step')}</label></Field>
    {c.next.on && <>
      <Field label="Type"><select value={c.next.type} onChange={e => next({ type: e.target.value as ActivityType })} data-testid={`${prefix}-next-type`}>{ACTIVITY_TYPES.map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Due"><input type="date" value={c.next.due} onChange={e => next({ due: e.target.value })} data-testid={`${prefix}-next-due`} /></Field>
      <Field label="Subject" wide><input value={c.next.subject} onChange={e => next({ subject: e.target.value })} data-testid={`${prefix}-next-subject`} /></Field>
    </>}
  </>
}
/** A ticked follow-up needs its subject and its date. */
export const cameReady = (c: Came) => !c.next.on || (!!c.next.subject.trim() && !!c.next.due)

/** Whether this person may give activities to someone else: not a role that keeps its own records only. */
export const useMayHandOver = () => { const { idx, server, can } = useApp(); return can('crm', 'create') && !(server && idx.data.crmSetup?.scope === 'own') }
export function HandOver({ list, onClose }: { list: Activity[]; onClose: (done?: string[]) => void }) {
  const { act, server, serverAct, user, busy, toast } = useApp()
  const [who, setWho] = useState<OwnerPick>({ owner: '' }), [reason, setReason] = useState('')
  const one = list.length === 1 ? list[0] : undefined, ids = list.map(a => a.id)
  const ready = !!who.owner && who.owner !== 'Unassigned' && (!server || !!who.ownerId)
  const save = async () => {
    let out = server ? await serverAct(() => handOverOnServer(ids, who.ownerId!, reason.trim())) : undefined
    if (!server) act(d => { out = handOver(d, ids, who.owner, reason, user.id) })
    if (!out) return
    const bad = out.filter(x => !x.ok)
    toast(bad.length ? 'err' : 'ok', `${outcomeLine(out, 'handed over')}${bad.length ? ` ${bad.slice(0, 3).map(x => x.error).join(' ')}` : ''}`)
    if (bad.length < out.length) onClose(out.filter(x => x.ok).map(x => x.id))
  }
  return <Modal title={one ? tf('Give {no} to someone else', { no: one.no }) : tf('Give {what} to someone else', { what: tCount(ids.length, 'activity', 'activities') })} onClose={() => onClose()} testid="hand-over" actions={<>
    <Btn onClick={() => onClose()}>Cancel</Btn><Btn perm={['crm', 'create']} variant="primary" disabled={busy || !ready} onClick={() => void save()} data-testid="hand-over-save">Hand over</Btn></>}>
    <p className="small muted">{one ? <><b>{one.subject}</b>. {tf('Now with {name}.', { name: one.owner })} </> : null}{t('The new owner sees it in My Work and gets its reminder. Its history keeps who had it before.')}</p>
    <div className="form-grid"><OwnerField value={who} onChange={setWho} testid="hand-over-who" label="New owner" />
      <Field label="Reason" wide><input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder={t('e.g. On leave until Sunday')} data-testid="hand-over-reason" /></Field></div>
  </Modal>
}
