import { Fragment, useState } from 'react'
import { CalendarClock, FileUp } from 'lucide-react'
import { Btn, Field, Modal } from '../../components/ui'
import { MasterSelect } from '../../components/MasterSelect'
import { ApiError } from '../../lib/server'
import { companyDay, companyTime, companyWhen } from '../../lib/when'
import { t as tx, tf, tfParts } from '../../lib/i18n'
import { readFileOnServer, type FileKind, type FileRead, type Override, type Setup, type Template, type Version } from '../../lib/process'

/* Workflow Studio: publishing a draft now or at a set date and time (23 Dec), and reading a workflow from a file. */

/** Orders keep their setup, but what is made from them later is a document of its own (QA report 23 Dec, fault 2). */
const LATER_PAPERS: Partial<Record<Template['flow'], string>> = {
  sales: 'A new delivery note or invoice follows the approval rules live when it is submitted, even when its order is older.',
  purchase: 'A new goods receipt or supplier bill follows the approval rules live when it is submitted, even when its order is older.',
}

/** A date and time picked on the screen are UAE time, wherever the browser is. */
const uae = (day: string, time: string) => new Date(`${day}T${time}:00+04:00`)
const YEAR = 366 * 86_400_000

export function PublishPop({ scope, flow, flowLabel, busy, set, onClose, onPublish, onSchedule }: { scope: string; flow: Template['flow']; flowLabel: string; busy: boolean; /** the time and note already set, to change them */ set?: { at: string; note: string }
  onClose: () => void; onPublish: (note: string) => Promise<void>; onSchedule: (note: string, at: string) => Promise<void> }) {
  const [note, setNote] = useState(set?.note ?? '')
  const [later, setLater] = useState(!!set)
  const [now] = useState(() => Date.now())
  const [day, setDay] = useState(() => companyDay(set?.at ?? now + 86_400_000)), [time, setTime] = useState(() => set ? companyTime(set.at) : '08:00')
  const at = day && time ? uae(day, time) : null, bad = !at || Number.isNaN(at.getTime()) ? tx('Choose the date and the time.') : at.getTime() < now + 60_000 ? tx('Choose a time that is still to come.') : at.getTime() > now + YEAR ? tx('Choose a time within the next year.') : ''
  const wait = busy || note.trim().length < 3 || (later && !!bad)
  return (
    <Modal title={set ? tx('Change the time') : tf('Publish {flow} setup', { flow: flowLabel.toLowerCase() })} onClose={onClose} actions={<><Btn variant="primary" disabled={wait} onClick={() => void (later ? onSchedule(note.trim(), at!.toISOString()) : onPublish(note.trim()))} data-testid="ps-publish-save">{later ? tx('Set the time') : tx('Publish')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <p>{tfParts<React.ReactNode>(later ? 'This applies to {scope} for documents started from that time on.' : 'This applies to {scope} for documents started from now on.', { scope: <b key="scope">{scope}</b> }).map((x, i) => <Fragment key={i}>{x}</Fragment>)} {tx('Documents already in progress keep the setup they started with. The change is recorded in the audit log.')}</p>
      {LATER_PAPERS[flow] && <p data-testid="ps-publish-older">{tx(LATER_PAPERS[flow])}</p>}
      <Field label="What changed?" required wide hint={tx('A few words for the version history')}><input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder={tx('e.g. Orders above AED 50,000 need Finance approval')} data-testid="ps-publish-note" /></Field>
      {!set && <p className="ps-when"><span className="seg" role="group" aria-label={tx('When to publish')}>
        <button type="button" className={later ? '' : 'on'} aria-pressed={!later} onClick={() => setLater(false)} data-testid="ps-publish-now">{tx('Now')}</button>
        <button type="button" className={later ? 'on' : ''} aria-pressed={later} onClick={() => setLater(true)} data-testid="ps-publish-later">{tx('At a set time')}</button></span></p>}
      {later && <div className="form-grid" data-testid="ps-publish-at">
        <Field label="Publish on" required><input type="date" value={day} min={companyDay(now)} onChange={e => setDay(e.target.value)} data-testid="ps-publish-day" /></Field>
        <Field label="Publish at (UAE time)" required><input type="time" value={time} onChange={e => setTime(e.target.value)} data-testid="ps-publish-time" /></Field>
        <p className="small muted ps-when-note" data-testid="ps-publish-when">{bad ? <span className="ps-problems" role="alert">{bad}</span> : tx('Until then the live version stays, and the draft cannot be changed. You can cancel the time whenever you need to.')}</p>
      </div>}
    </Modal>
  )
}

/** The draft waits for its time, or its time passed without publishing. */
export function ScheduleNote({ draft, ro, busy, onChange, onCancel, onNow }: { draft: Version; ro: boolean; busy: boolean; onChange: () => void; onCancel: () => void; onNow: () => void }) {
  if (draft.publishAt) return <div className="ps-sched" role="status" data-testid="ps-sched"><CalendarClock size={18} aria-hidden />
    <span className="grow">{tf('Version {n} will be published on {when} (UAE time), set by {who}. Until then nothing changes, and the draft is held as it is.', { n: draft.versionNo, when: companyWhen(draft.publishAt), who: draft.publishFor ?? '' })}</span>
    {!ro && <span className="ps-acts"><Btn size="sm" disabled={busy} onClick={onChange} data-testid="ps-sched-change">{tx('Change the time')}</Btn><Btn size="sm" disabled={busy} onClick={onNow} data-testid="ps-sched-now">{tx('Publish now')}</Btn><Btn size="sm" variant="ghost" disabled={busy} onClick={onCancel} data-testid="ps-sched-cancel">{tx('Cancel the time')}</Btn></span>}</div>
  return draft.problem ? <div className="ps-sched bad" role="alert" data-testid="ps-sched-problem"><CalendarClock size={18} aria-hidden /><span className="grow"><b>{tx('The draft was not published at its set time.')}</b> {tx(draft.problem)}</span></div> : null
}

const KIND: Record<FileKind, string> = { role: 'Role', user: 'Person', group: 'Approver group', branch: 'Branch', warehouse: 'Warehouse', party: 'Customer or supplier', partyGroup: 'Customer group', link: 'Outside system' }

/** Read a workflow file: what it points at is matched here, the rest is chosen, and the result goes on the screen, not saved. */
export function ImportPop({ setup, tpl, parties, onClose, onUse }: { setup: Setup; tpl: Template; parties: { id: string; name: string }[]; onClose: () => void; onUse: (def: Override, notes: string[]) => void }) {
  const [file, setFile] = useState<{ name: string; body: unknown } | null>(null), [read, setRead] = useState<FileRead | null>(null)
  const [pick, setPick] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const OUT = '-', keyOf = (m: { kind: FileKind; id: string }) => `${m.kind}:${m.id}`
  const ask = async (body: unknown, choose: Record<string, string>) => {
    setBusy(true); setErr('')
    try { return await readFileOnServer(tpl.id, body, choose) } catch (e) { setErr(tx(e instanceof ApiError ? e.message : (e as Error).message)); return null } finally { setBusy(false) }
  }
  const open = async (f?: File) => {
    if (!f) return
    setRead(null); setFile(null); setPick({}); setErr('')
    let body: unknown
    try { if (f.size > 900_000) throw new Error(); body = JSON.parse(await f.text()) } catch { setErr(tx('This is not a workflow file from PROfixs, or it was changed after it was exported.')); return }
    const r = await ask(body, {})
    if (r) { setFile({ name: f.name, body }); setRead(r); setPick(Object.fromEntries(r.missing.filter(m => m.suggest).map(m => [keyOf(m), m.suggest!]))) }
  }
  const lists: Record<FileKind, { id: string; name: string }[]> = { role: setup.roles, user: setup.users, group: setup.groups.filter(g => g.active), branch: setup.branches, warehouse: setup.warehouses, party: parties, partyGroup: setup.partyGroups, link: setup.links }
  const left = read?.missing.filter(m => !pick[keyOf(m)]).length ?? 0
  const use = async () => {
    const r = read!.definition ? read! : await ask(file!.body, Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, v === OUT ? '' : v])))
    if (r?.definition) onUse(r.definition, r.notes)
  }
  return (
    <Modal title={tx('Import a workflow')} onClose={onClose} actions={<>{read && <Btn variant="primary" disabled={busy || left > 0} onClick={() => void use()} data-testid="ps-import-use">{tx('Show it on the screen')}</Btn>}<Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop ps-import" data-testid="ps-import">
        <p className="small muted">{tx('Choose a file made with Export in Versions, from this company or another. It replaces what is on the screen. Nothing is saved or published until you do it.')}</p>
        <label className="btn ps-file"><FileUp size={15} aria-hidden /> {file ? tx('Choose another file') : tx('Choose file')}<input type="file" accept=".json,application/json" className="sr-only" onChange={e => { void open(e.target.files?.[0]); e.target.value = '' }} data-testid="ps-import-file" /></label>
        {err && <p className="small ps-problems" role="alert" data-testid="ps-import-err">{err}</p>}
        {read && file && <>
          <p data-testid="ps-import-from"><b>{file.name}</b><br /><span className="small muted">{tf('Version {n}, exported on {when}', { n: read.from.versionNo, when: companyWhen(read.from.exportedAt) })}</span></p>
          {read.notes.map(n => <p key={n} className="small" data-testid="ps-import-note">{tx(n)}</p>)}
          {read.missing.length > 0 && <><p className="small"><b>{tx('These are not in this company. Choose what to use instead.')}</b></p>
            <div className="form-grid" data-testid="ps-import-missing">{read.missing.map(m => { const k = keyOf(m), opts = <><option value="">{tx('Choose…')}</option>{lists[m.kind].map(x => <option key={x.id} value={x.id}>{x.name}</option>)}<option value={OUT}>{tx('Leave it out')}</option></>, put = (v: string) => { setErr(''); setPick({ ...pick, [k]: v }) }
              return <Field key={k} label={`${tx(KIND[m.kind])}: ${m.name}`} help={tx('What to use here in its place. Leave it out takes it out of the rule.')} required hint={tf('Used in {where}', { where: m.where.map(w => tx(w)).join(', ') })}>
                {m.kind === 'branch' || m.kind === 'warehouse' || m.kind === 'party' ? <MasterSelect kind={m.kind === 'party' ? tpl.flow === 'purchase' ? 'supplier' : 'customer' : m.kind} noOpen value={pick[k] ?? ''} onChange={put} testid={`ps-import-${k}`}>{opts}</MasterSelect>
                  : <select value={pick[k] ?? ''} onChange={e => put(e.target.value)} data-testid={`ps-import-${k}`}>{opts}</select>}</Field> })}</div></>}
          {read.matched.length > 0 && <p className="small muted" data-testid="ps-import-matched">{tf('Matched by name: {list}. Check that they are the right ones.', { list: read.matched.map(m => m.name).join(', ') })}</p>}
        </>}
      </div>
    </Modal>
  )
}
