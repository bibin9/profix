import { DepartmentSelect } from '../components/DepartmentSelect'
import { useEffect, useState } from 'react'
import { Award, Briefcase, CalendarCheck, ClipboardCheck, Pencil, TrendingUp, UserPlus, Users } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  SOURCES, STAGES, addApplicant, addOpening, applicants, appraisals, applyIncrement, closeCycle, createCycle, cycles, goalsFor, hire, hiredFor, makeOffer, matchScore, openings,
  ratingFor, reject, scheduleInterview, scoreInterview, selfScore, setGoals, setOpeningStatus, shortlist, submitManager, submitSelf, type Applicant, type ApplicantStage, type Goal, type JobOpening,
} from '../lib/talent'
import { DEPARTMENTS } from '../lib/hr'
import { EmployeeSelect } from '../components/EmployeeSelect'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { AiBadge } from '../components/AiBadge'
import { addDays, fmtAED, fmtDate, showForm, today } from '../lib/util'
import { MasterSelect } from '../components/MasterSelect'
import { t as tr, tf, tAttr } from '../lib/i18n'
import { jobOnServer, jobEditOnServer, jobStatusOnServer, applicantOnServer, applicantEditOnServer, applicantStepOnServer, appraisalsOnServer, appraisalCycleOnServer, closeAppraisalCycleOnServer, appraisalGoalsOnServer, appraisalSelfOnServer, appraisalManagerOnServer, appraisalRiseOnServer, employeesOnServer, type SApprCycle, type SAppraisal, type SEmployeeRow } from '../lib/server'

const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean)
const stageTone = (s: ApplicantStage) => (s === 'Hired' ? 'green' : s === 'Rejected' ? 'red' : s === 'Offer' ? 'teal' : s === 'Interview' ? 'blue' : 'neutral') as 'green' | 'red' | 'teal' | 'blue' | 'neutral'
const matchTone = (n: number) => (n >= 75 ? 'green' : n >= 50 ? 'amber' : 'red') as 'green' | 'amber' | 'red'

/** HR › Recruitment: job openings and the applicants for each, from application to a new employee. */
export function RecruitmentPage() {
  const { idx, act, user, busy, can, navigate, server, serverAct, branchesAllowed } = useApp()
  const d = idx.data
  const t = today()
  const jobs = openings(d)
  const myBranches = server ? d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id)) : d.branches
  /** The same step in the demo (on the local data) or on the server; true once it is done. */
  const run = async (local: (dd: typeof d) => unknown, srv: () => Promise<unknown>, ok: string) => server ? (await serverAct(async () => { await srv(); return true }, ok)) === true : act(dd => { local(dd) }, ok)
  const [jobId, setJobId] = useState(jobs.find(o => o.status === 'Open')?.id ?? jobs[0]?.id ?? '')
  const job = jobs.find(o => o.id === jobId)
  const [sel, setSel] = useState<string | null>(null)
  const [newJob, setNewJob] = useState(false)
  const [jf, setJf] = useState({ title: '', department: 'Sales', branchId: myBranches[0]?.id ?? '', positions: '1', payMin: '', payMax: '', minYears: '2', skills: '', description: '' })
  const [newApp, setNewApp] = useState(false)
  // Edit: the opening or applicant its form was opened on (a save over someone else's change is refused by the server)
  const [edJob, setEdJob] = useState<JobOpening | null>(null)
  const [edApp, setEdApp] = useState<Applicant | null>(null)
  const blankJob = { title: '', department: 'Sales', branchId: myBranches[0]?.id ?? '', positions: '1', payMin: '', payMax: '', minYears: '2', skills: '', description: '' }
  const blankApp = { name: '', nationality: '', email: '', phone: '', source: 'LinkedIn' as Applicant['source'], years: '', skills: '', expected: '' }
  const closeJob = () => { setNewJob(false); if (edJob) { setEdJob(null); setJf(blankJob) } }
  const closeApp = () => { setNewApp(false); if (edApp) { setEdApp(null); setAf(blankApp) } }
  const editJob = (o: JobOpening) => { setEdJob(o); setJf({ title: o.title, department: o.department, branchId: o.branchId, positions: String(o.positions), payMin: String(o.payMin), payMax: String(o.payMax), minYears: String(o.minYears), skills: o.skills.join(', '), description: o.description }); setNewJob(true); showForm('rec-job-form') }
  const editApp = (o: Applicant) => { setEdApp(o); setAf({ name: o.name, nationality: o.nationality, email: o.email, phone: o.phone, source: o.source, years: String(o.years), skills: o.skills.join(', '), expected: o.expected ? String(o.expected) : '' }); setNewApp(true); showForm('rec-app-form') }
  const [af, setAf] = useState({ name: '', nationality: '', email: '', phone: '', source: 'LinkedIn' as Applicant['source'], years: '', skills: '', expected: '' })
  const [iv, setIv] = useState({ date: addDays(t, 3), with: user.name })
  const [sc, setSc] = useState({ score: '4', note: '' })
  const [of, setOf] = useState({ basic: '', housing: '', transport: '', joinDate: addDays(t, 30) })
  const [why, setWhy] = useState('')
  const canEdit = can('hr', 'create')
  const all = applicants(d)
  const mine = all.filter(a => a.jobId === jobId)
  const a = mine.find(x => x.id === sel)
  const live = all.filter(x => x.stage !== 'Hired' && x.stage !== 'Rejected')

  return (
    <div>
      <PageHeader title="Recruitment" subtitle={<span className="muted">Post a job, collect applicants and move each one from applied to interview, offer and hired. Hiring adds them to Employees with the pay you offered.</span>}
        actions={canEdit ? <Btn variant="primary" onClick={() => { if (edJob) { setEdJob(null); setJf(blankJob) } else setNewJob(!newJob) }} data-testid="rec-new-job">New job opening</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Briefcase size={18} />} label="Open positions" value={String(jobs.filter(o => o.status === 'Open').reduce((s, o) => s + o.positions - hiredFor(d, o.id), 0))} sub={`${jobs.filter(o => o.status === 'Open').length} job openings`} />
        <Kpi icon={<Users size={18} />} label="Applicants in progress" value={String(live.length)} sub={`${all.length} applied in total`} />
        <Kpi icon={<CalendarCheck size={18} />} label="Interviews coming up" value={String(live.filter(x => x.stage === 'Interview' && x.interview && x.interview.date >= t).length)} sub="booked from today" />
        <Kpi icon={<UserPlus size={18} />} label="Hired" value={String(all.filter(x => x.stage === 'Hired').length)} sub="now in Employees" tone="green" />
      </div>

      {newJob && <Section title={edJob ? tf('Edit {name}', { name: edJob.no }) : 'New job opening'}>
        <div className="form-grid" data-testid="rec-job-form">
          <Field label="Job title"><input value={jf.title} onChange={e => setJf({ ...jf, title: e.target.value })} placeholder={tAttr('e.g. Accountant')} data-testid="rec-job-title" /></Field>
          <Field label="Department">{server ? <DepartmentSelect value={jf.department} onChange={department => setJf(x => ({ ...x, department }))} testid="rec-job-dept" /> : <select value={jf.department} onChange={e => setJf({ ...jf, department: e.target.value })}>{[...new Set([...DEPARTMENTS, jf.department])].map(x => <option key={x}>{x}</option>)}</select>}</Field>
          <Field label="Branch"><MasterSelect kind="branch" newOnServer value={jf.branchId} onChange={v => setJf({ ...jf, branchId: v })} testid="rec-job-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
          <Field label="People to hire"><input value={jf.positions} onChange={e => setJf({ ...jf, positions: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Monthly package from (AED)" hint="Basic plus allowances"><input value={jf.payMin} onChange={e => setJf({ ...jf, payMin: e.target.value })} inputMode="decimal" data-testid="rec-job-min" /></Field>
          <Field label="Up to (AED)"><input value={jf.payMax} onChange={e => setJf({ ...jf, payMax: e.target.value })} inputMode="decimal" data-testid="rec-job-max" /></Field>
          <Field label="Years of experience needed"><input value={jf.minYears} onChange={e => setJf({ ...jf, minYears: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Skills (comma separated)" wide><input value={jf.skills} onChange={e => setJf({ ...jf, skills: e.target.value })} placeholder={tAttr('e.g. VAT, Reconciliations, Excel')} data-testid="rec-job-skills" /></Field>
          <Field label="About the job" wide><textarea rows={2} value={jf.description} onChange={e => setJf({ ...jf, description: e.target.value })} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => { const p = { title: jf.title, department: jf.department, branchId: jf.branchId, positions: Number(jf.positions), payMin: Number(jf.payMin) || 0, payMax: Number(jf.payMax) || 0, minYears: Number(jf.minYears) || 0, skills: list(jf.skills), description: jf.description }; let id = ''
          if (edJob) { void serverAct(() => jobEditOnServer(edJob.id, edJob.rev ?? '', p), r => tf('{name} saved.', { name: r.no })).then(r => { if (r) closeJob() }); return }
          void run(dd => { id = addOpening(dd, p, user.id).id }, async () => { id = (await jobOnServer(p)).id }, 'Job opening created.').then(done => { if (done) { setNewJob(false); setJobId(id); setSel(null) } }) }} data-testid="rec-job-save">{edJob ? 'Save changes' : 'Create opening'}</Btn><Btn onClick={closeJob}>Cancel</Btn></div>
      </Section>}

      {jobs.length > 0 && <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={tAttr('Job openings')}>{jobs.map(o => <button key={o.id} role="tab" aria-selected={o.id === jobId} className={o.id === jobId ? 'on' : ''} onClick={() => { closeJob(); closeApp(); setJobId(o.id); setSel(null) }} data-testid={`rec-job-${o.no}`}>{o.title} <span className="muted">· {o.status}</span></button>)}</div>
      </div>}

      {job && <Section del={{ type: 'job_opening', id: job.id, onDeleted: () => setJobId('') }} edit={canEdit && server && !edJob && (job.status === 'Open' || job.status === 'On hold') && <Btn icon={<Pencil size={15} />} onClick={() => editJob(job)} data-testid="rec-job-edit">Edit</Btn>} title={<>{job.no} · {job.title} <Badge tone={job.status === 'Open' ? 'green' : job.status === 'Filled' ? 'teal' : 'neutral'}>{job.status}</Badge></>}
        actions={canEdit ? <>
          {job.status === 'Open' && <Btn onClick={() => { if (edApp) { setEdApp(null); setAf(blankApp) } else setNewApp(!newApp) }} data-testid="rec-new-app">Add applicant</Btn>}
          {job.status === 'Open' && <Btn onClick={() => void run(dd => setOpeningStatus(dd, job.id, 'On hold', user.id), () => jobStatusOnServer(job.id, 'On hold'), 'Opening on hold.')} data-testid="rec-job-hold">Put on hold</Btn>}
          {(job.status === 'On hold' || job.status === 'Closed') && <Btn onClick={() => void run(dd => setOpeningStatus(dd, job.id, 'Open', user.id), () => jobStatusOnServer(job.id, 'Open'), 'Opening reopened.')} data-testid="rec-job-reopen">Reopen</Btn>}
          {job.status !== 'Closed' && job.status !== 'Filled' && <Btn onClick={() => void run(dd => setOpeningStatus(dd, job.id, 'Closed', user.id), () => jobStatusOnServer(job.id, 'Closed'), 'Opening closed.')} data-testid="rec-job-close">Close</Btn>}
        </> : undefined}>
        <p className="small muted" data-testid="rec-job-info">{job.department} · {d.branches.find(b => b.id === job.branchId)?.name} · {hiredFor(d, job.id)} of {job.positions} hired · {fmtAED(job.payMin)} to {fmtAED(job.payMax)} a month · {job.minYears}+ years · skills: {job.skills.join(', ') || 'none listed'}{job.description ? ` · ${job.description}` : ''}</p>

        {newApp && <div className="form-grid" data-testid="rec-app-form">
          {edApp && <h4 className="wide">{tf('Edit {name}', { name: edApp.name })}</h4>}
          <Field label="Name"><input value={af.name} onChange={e => setAf({ ...af, name: e.target.value })} data-testid="rec-app-name" /></Field>
          <Field label="Nationality"><input value={af.nationality} onChange={e => setAf({ ...af, nationality: e.target.value })} /></Field>
          <Field label="Email"><input value={af.email} onChange={e => setAf({ ...af, email: e.target.value })} data-testid="rec-app-email" /></Field>
          <Field label="Phone"><input value={af.phone} onChange={e => setAf({ ...af, phone: e.target.value })} /></Field>
          <Field label="Came from"><select value={af.source} onChange={e => setAf({ ...af, source: e.target.value as Applicant['source'] })}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Years of experience"><input value={af.years} onChange={e => setAf({ ...af, years: e.target.value })} inputMode="numeric" data-testid="rec-app-years" /></Field>
          <Field label="Expected monthly package (AED)"><input value={af.expected} onChange={e => setAf({ ...af, expected: e.target.value })} inputMode="decimal" data-testid="rec-app-expected" /></Field>
          <Field label="Skills (comma separated)" wide><input value={af.skills} onChange={e => setAf({ ...af, skills: e.target.value })} placeholder={job.skills.join(', ')} data-testid="rec-app-skills" /></Field>
          <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => { const p = { name: af.name, nationality: af.nationality, email: af.email, phone: af.phone, source: af.source, years: Number(af.years) || 0, skills: list(af.skills), expected: Number(af.expected) || 0 }; let id = ''
            if (edApp) { void serverAct(() => applicantEditOnServer(edApp.id, edApp.rev ?? '', p), r => tf('{name} saved.', { name: r.name })).then(r => { if (r) closeApp() }); return }
            void run(dd => { id = addApplicant(dd, { jobId: job.id, ...p }, user.id).id }, async () => { id = (await applicantOnServer(job.id, p)).id }, 'Applicant added.').then(done => { if (done) { setNewApp(false); setSel(id); setAf({ ...af, name: '', email: '', phone: '', skills: '', years: '', expected: '' }) } }) }} data-testid="rec-app-save">{edApp ? 'Save changes' : 'Save applicant'}</Btn><Btn onClick={closeApp}>Cancel</Btn></div>
        </div>}

        <p className="small muted"><AiBadge label="AI match" /> compares each applicant's skills, experience and expected pay with the job. It helps you sort; you still decide.</p>
        <div className="board rec-board" role="list" aria-label={tAttr('Applicant stages')} data-testid="rec-board">
          {STAGES.map(st => {
            const col = mine.filter(x => x.stage === st).sort((x, y) => matchScore(job, y).score - matchScore(job, x).score)
            return <div key={st} className={`col col-${st === 'Hired' ? 'won' : st === 'Rejected' ? 'lost' : st === 'Offer' ? 'negotiation' : st === 'Interview' ? 'proposal' : st === 'Screening' ? 'qualified' : 'lead'}`} role="listitem">
              <header className="col-head"><div className="col-title"><b>{st}</b><span className="col-count">{col.length}</span></div></header>
              <div className="col-body">
                {col.length === 0 && <div className="col-empty">Nobody here</div>}
                {col.map(x => { const m = matchScore(job, x); return (
                  <button key={x.id} className={`deal closed${x.id === sel ? ' on' : ''}`} onClick={() => { if (edApp) closeApp(); setSel(x.id) }} data-testid={`rec-card-${x.name.split(' ')[0]}`}>
                    <div className="deal-top"><span className="deal-no">{x.source}</span><Badge tone={matchTone(m.score)}>{m.score}%</Badge></div>
                    <div className="deal-title">{x.name}</div>
                    <div className="small muted">{x.years} yrs · expects {x.expected ? fmtAED(x.expected) : '—'}</div>
                  </button>) })}
              </div>
            </div>
          })}
        </div>
      </Section>}

      {job && a && (() => { const m = matchScore(job, a); return (
        <Section del={{ type: 'job_applicant', id: a.id, onDeleted: () => { if (edApp) closeApp(); setSel(null) } }} edit={server && canEdit && !edApp && a.stage !== 'Hired' && a.stage !== 'Rejected' && <Btn icon={<Pencil size={15} />} onClick={() => editApp(a)} data-testid="rec-app-edit">Edit</Btn>} title={<>{a.name} <Badge tone={stageTone(a.stage)}>{a.stage}</Badge></>} actions={<><Btn onClick={() => { if (edApp) closeApp(); setSel(null) }}>Close</Btn></>}>
          <div data-testid="rec-detail">
            <p className="small muted">{a.nationality || 'Nationality not given'} · {a.email} · {a.phone} · applied {fmtDate(a.applied)} via {a.source} · skills: {a.skills.join(', ') || 'none listed'}</p>
            <p data-testid="rec-match"><AiBadge label="AI match" /> <b>{m.score}%</b> <span className="small muted">{m.reasons.join(' · ')}</span></p>
            {a.interview && <p className="small">Interview {fmtDate(a.interview.date)} with {a.interview.with}{a.interview.score ? `: scored ${a.interview.score} of 5${a.interview.note ? `, "${a.interview.note}"` : ''}` : ', not scored yet'}</p>}
            {a.offer && <p className="small">Offered {fmtAED(a.offer.basic + a.offer.housing + a.offer.transport)} a month (basic {fmtAED(a.offer.basic)}), joining {fmtDate(a.offer.joinDate)}, sent {fmtDate(a.offer.sentOn)}</p>}
            {a.stage === 'Rejected' && <p className="small">Not taken forward: {a.rejectReason}</p>}
            {a.stage === 'Hired' && a.empId && <p className="small">Now an employee. <button className="link" onClick={() => navigate({ module: 'hr', page: 'employees' })}>Open Employees</button></p>}
            {canEdit && a.stage !== 'Hired' && a.stage !== 'Rejected' && <div className="inline-form">
              {a.stage === 'Applied' && <Btn variant="primary" disabled={busy} onClick={() => void run(dd => shortlist(dd, a.id, user.id), () => applicantStepOnServer(a.id, 'shortlist'), 'Shortlisted.')} data-testid="rec-shortlist">Shortlist</Btn>}
              {(a.stage === 'Screening' || (a.stage === 'Interview' && !a.interview?.score)) && <>
                <label className="tf"><span>Interview on</span><input type="date" value={iv.date} onChange={e => setIv({ ...iv, date: e.target.value })} data-testid="rec-iv-date" /></label>
                <label className="tf"><span>With</span><input value={iv.with} onChange={e => setIv({ ...iv, with: e.target.value })} data-testid="rec-iv-with" /></label>
                <Btn variant={a.stage === 'Screening' ? 'primary' : 'default'} disabled={busy} onClick={() => void run(dd => scheduleInterview(dd, a.id, iv.date, iv.with, user.id), () => applicantStepOnServer(a.id, 'interview', { date: iv.date, with: iv.with }), 'Interview booked.')} data-testid="rec-iv-book">{a.stage === 'Interview' ? 'Move interview' : 'Book interview'}</Btn>
              </>}
              {a.stage === 'Interview' && !a.interview?.score && <>
                <label className="tf"><span>Score</span><select value={sc.score} onChange={e => setSc({ ...sc, score: e.target.value })} data-testid="rec-score">{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} of 5</option>)}</select></label>
                <label className="tf"><span>Notes</span><input value={sc.note} onChange={e => setSc({ ...sc, note: e.target.value })} /></label>
                <Btn variant="primary" disabled={busy} onClick={() => void run(dd => scoreInterview(dd, a.id, Number(sc.score), sc.note, user.id), () => applicantStepOnServer(a.id, 'score', { score: Number(sc.score), note: sc.note }), 'Interview scored.')} data-testid="rec-score-save">Save score</Btn>
              </>}
              {a.stage === 'Interview' && !!a.interview?.score && <>
                <label className="tf"><span>Basic</span><input value={of.basic} onChange={e => setOf({ ...of, basic: e.target.value })} inputMode="decimal" data-testid="rec-offer-basic" /></label>
                <label className="tf"><span>Housing</span><input value={of.housing} onChange={e => setOf({ ...of, housing: e.target.value })} inputMode="decimal" data-testid="rec-offer-housing" /></label>
                <label className="tf"><span>Transport</span><input value={of.transport} onChange={e => setOf({ ...of, transport: e.target.value })} inputMode="decimal" /></label>
                <label className="tf"><span>Joins on</span><input type="date" value={of.joinDate} onChange={e => setOf({ ...of, joinDate: e.target.value })} /></label>
                <Btn variant="primary" disabled={busy} onClick={() => void run(dd => makeOffer(dd, a.id, { basic: Number(of.basic), housing: Number(of.housing) || 0, transport: Number(of.transport) || 0, joinDate: of.joinDate }, user.id), () => applicantStepOnServer(a.id, 'offer', { basic: of.basic, housing: of.housing || '0', transport: of.transport || '0', joinDate: of.joinDate }), 'Offer recorded.')} data-testid="rec-offer">Make offer</Btn>
              </>}
              {a.stage === 'Offer' && <Btn variant="primary" disabled={busy} onClick={() => void run(dd => { hire(dd, a.id, user.id) }, () => applicantStepOnServer(a.id, 'hire'), `${a.name} hired and added to Employees.`)} data-testid="rec-hire">Offer accepted: hire</Btn>}
              <label className="tf"><span>Reason</span><input value={why} onChange={e => setWhy(e.target.value)} placeholder={tAttr('Why not')} data-testid="rec-reject-why" /></label>
              <Btn variant="danger" disabled={busy} onClick={() => void run(dd => reject(dd, a.id, why, user.id), () => applicantStepOnServer(a.id, 'reject', { reason: why }), 'Applicant rejected.').then(done => { if (done) setWhy('') })} data-testid="rec-reject">Reject</Btn>
            </div>}
          </div>
        </Section>) })()}
    </div>
  )
}

/** HR › Appraisals: yearly reviews with weighted goals, a self review, a manager review, a rating and a pay rise. */
export function AppraisalsPage() {
  return useApp().server ? <ServerAppraisalsPage /> : <DemoAppraisalsPage />
}

function DemoAppraisalsPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const t = today()
  const cyc = [...cycles(d)].sort((x, y) => y.from.localeCompare(x.from))
  const [cycleId, setCycleId] = useState(cyc.find(c => c.status === 'Open')?.id ?? cyc[0]?.id ?? '')
  const cycle = cyc.find(c => c.id === cycleId)
  const rows = appraisals(d).filter(a => a.cycleId === cycleId)
  const [sel, setSel] = useState<string | null>(null)
  const ap = rows.find(a => a.id === sel)
  const emp = (id: string) => d.employees.find(e => e.id === id)
  const [newCyc, setNewCyc] = useState(false)
  const [cf, setCf] = useState({ name: `${Number(t.slice(0, 4)) + 1} annual review`, from: `${Number(t.slice(0, 4)) + 1}-01-01`, to: `${Number(t.slice(0, 4)) + 1}-12-31` })
  const without = d.employees.filter(e => e.status !== 'Left' && !rows.some(a => a.empId === e.id))
  const [gEmp, setGEmp] = useState('')
  const [goals, setGoalsF] = useState<Goal[]>([])
  const [reviewer, setReviewer] = useState(user.name)
  const [scores, setScores] = useState<number[]>([])
  const [note, setNote] = useState('')
  const [rise, setRise] = useState('')
  const canEdit = can('hr', 'create')
  const done = rows.filter(a => a.status === 'Completed')
  const avg = done.length ? done.reduce((s, a) => s + (a.score ?? 0), 0) / done.length : 0
  const pick = (id: string) => { const x = rows.find(a => a.id === id); setSel(id); setScores(x ? x.goals.map(g => (x.status === 'Manager review' ? g.self : undefined) ?? 3) : []); setNote(''); setRise(x?.increment !== undefined ? String(x.increment) : '') }
  const startGoals = (empId: string) => { setGEmp(empId); setGoalsF(goalsFor(emp(empId)?.department ?? '')) }
  const pickScore = (i: number, who: string, tid: string) => <select value={scores[i] ?? 3} onChange={ev => setScores(scores.map((x, k) => k === i ? Number(ev.target.value) : x))} aria-label={`${who} score ${i + 1}`} data-testid={`${tid}-${i}`}>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n}</option>)}</select>
  const sum = goals.reduce((s, g) => s + (Number(g.weight) || 0), 0)
  const tone = (s: string) => (s === 'Completed' ? 'green' : s === 'Manager review' ? 'blue' : 'amber') as 'green' | 'blue' | 'amber'

  return (
    <div>
      <PageHeader title="Appraisals" subtitle={<span className="muted">Once a year, agree a few goals with each person, let them score themselves, then the manager scores them. The weighted score gives a rating and a suggested pay rise, which you can apply to next month's payroll.</span>}
        actions={canEdit ? <Btn onClick={() => setNewCyc(!newCyc)} data-testid="apr-new-cycle">New review cycle</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<ClipboardCheck size={18} />} label="Reviews" value={String(rows.length)} sub={cycle ? cycle.name : 'No cycle yet'} />
        <Kpi icon={<CalendarCheck size={18} />} label="Waiting for the manager" value={String(rows.filter(a => a.status === 'Manager review').length)} sub={`${rows.filter(a => a.status === 'Goals set').length} waiting for a self review`} tone="amber" />
        <Kpi icon={<Award size={18} />} label="Completed" value={String(done.length)} sub={done.length ? `average ${avg.toFixed(2)} of 5, ${ratingFor(avg).rating.toLowerCase()}` : 'none yet'} tone="green" testid="apr-done" />
        <Kpi icon={<TrendingUp size={18} />} label="Pay rises applied" value={String(rows.filter(a => a.appliedOn).length)} sub={`${done.filter(a => !a.appliedOn && (a.increment ?? 0) > 0).length} suggested, not applied`} />
      </div>

      {newCyc && <Section title="New review cycle">
        <div className="inline-form">
          <label className="tf"><span>Name</span><input value={cf.name} onChange={e => setCf({ ...cf, name: e.target.value })} data-testid="apr-cycle-name" /></label>
          <label className="tf"><span>From</span><input type="date" value={cf.from} onChange={e => setCf({ ...cf, from: e.target.value })} /></label>
          <label className="tf"><span>To</span><input type="date" value={cf.to} onChange={e => setCf({ ...cf, to: e.target.value })} /></label>
          <Btn variant="primary" disabled={busy} onClick={() => { let id = ''; if (act(dd => { id = createCycle(dd, cf, user.id).id }, 'Review cycle started.')) { setNewCyc(false); setCycleId(id); setSel(null) } }} data-testid="apr-cycle-save">Start cycle</Btn>
          <Btn onClick={() => setNewCyc(false)}>Cancel</Btn>
        </div>
      </Section>}

      <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={tAttr('Review cycles')}>{cyc.map(c => <button key={c.id} role="tab" aria-selected={c.id === cycleId} className={c.id === cycleId ? 'on' : ''} onClick={() => { setCycleId(c.id); setSel(null) }}>{c.name} <span className="muted">· {c.status}</span></button>)}</div>
        {canEdit && cycle?.status === 'Open' && <Btn onClick={() => act(dd => closeCycle(dd, cycle.id, user.id), 'Review cycle closed.')} data-testid="apr-close">Close cycle</Btn>}
      </div>

      {canEdit && cycle?.status === 'Open' && without.length > 0 && <Section title="Set goals">
        <div className="inline-form">
          <label className="tf"><span>Employee</span><select value={gEmp} onChange={e => startGoals(e.target.value)} data-testid="apr-goal-emp"><option value="">{tr('Choose…')}</option>{without.map(e => <option key={e.id} value={e.id}>{e.name}, {e.designation}</option>)}</select></label>
          <label className="tf"><span>Reviewed by</span><input value={reviewer} onChange={e => setReviewer(e.target.value)} /></label>
        </div>
        {gEmp && <div data-testid="apr-goal-form">
          {goals.map((g, i) => <div key={i} className="inline-form">
            <input value={g.title} onChange={e => setGoalsF(goals.map((x, k) => k === i ? { ...x, title: e.target.value } : x))} aria-label={`Goal ${i + 1}`} style={{ flex: 1 }} />
            <label className="tf"><span>Weight %</span><input value={String(g.weight)} onChange={e => setGoalsF(goals.map((x, k) => k === i ? { ...x, weight: Number(e.target.value) || 0 } : x))} inputMode="numeric" aria-label={`Weight ${i + 1}`} /></label>
            <button className="link small" onClick={() => setGoalsF(goals.filter((_, k) => k !== i))}>Remove</button>
          </div>)}
          <div className="inline-form">
            <button className="link small" onClick={() => setGoalsF([...goals, { title: '', weight: 0 }])}>Add a goal</button>
            <span className={`small ${sum === 100 ? 'muted' : 'text-red'}`}>Weights add up to {sum}%{sum === 100 ? '' : ' (must be 100%)'}</span>
            <Btn variant="primary" disabled={busy} onClick={() => { let id = ''; if (act(dd => { id = setGoals(dd, cycleId, gEmp, goals, reviewer, user.id).id }, 'Goals set.')) { setGEmp(''); pick(id) } }} data-testid="apr-goal-save">Save goals</Btn>
          </div>
        </div>}
      </Section>}

      {ap && (() => { const e = emp(ap.empId); const self = selfScore(ap); const sug = ap.score !== undefined ? ratingFor(ap.score) : null; return (
        <Section title={<>{e?.name} · {e?.designation} <Badge tone={tone(ap.status)}>{ap.status}</Badge></>} actions={<Btn onClick={() => setSel(null)}>Close</Btn>}>
          <div data-testid="apr-detail">
            <p className="small muted">Reviewed by {ap.reviewer} · {cycle?.name}</p>
            <DataTable compact cols={[
              { key: 'title', label: 'Goal' }, { key: 'weight', label: 'Weight %', type: 'num' },
              { key: 'self', label: 'Self (1 to 5)', render: r => ap.status === 'Goals set' && canEdit ? pickScore(Number(r._id), 'Self', 'apr-self') : (r.self ? String(r.self) : '—') },
              { key: 'mgr', label: 'Manager (1 to 5)', render: r => ap.status === 'Manager review' && canEdit ? pickScore(Number(r._id), 'Manager', 'apr-mgr') : (r.mgr ? String(r.mgr) : '—') },
            ]} rows={ap.goals.map((g, i) => ({ _id: String(i), title: g.title, weight: g.weight, self: g.self, mgr: g.manager }))} />
            {ap.selfNote && <p className="small"><b>Employee:</b> {ap.selfNote}</p>}
            {ap.managerNote && <p className="small"><b>Manager:</b> {ap.managerNote}</p>}
            {self !== null && <p className="small muted">Self score {self.toFixed(2)} of 5.</p>}
            {ap.status === 'Completed' && sug && <p data-testid="apr-result"><b>{ap.score?.toFixed(2)} of 5: {ap.rating}.</b> Suggested pay rise {sug.rise}%{ap.appliedOn ? `; ${ap.increment}% applied on ${fmtDate(ap.appliedOn)}, basic is now ${fmtAED(e?.basic ?? 0)}.` : '.'}</p>}
            {canEdit && ap.status === 'Goals set' && <div className="inline-form">
              <span className="small muted">The employee scores each goal in the Self column above.</span>
              <input value={note} onChange={ev => setNote(ev.target.value)} placeholder={tAttr('Their comments (optional)')} aria-label={tAttr('Employee comments')} />
              <Btn variant="primary" disabled={busy} onClick={() => act(dd => submitSelf(dd, ap.id, scores, note, user.id), 'Self review saved.')} data-testid="apr-self-save">Save self review</Btn>
            </div>}
            {canEdit && ap.status === 'Manager review' && <div className="inline-form">
              <input value={note} onChange={ev => setNote(ev.target.value)} placeholder={tAttr('What went well, and what to work on')} aria-label={tAttr('Manager comments')} style={{ flex: 1 }} data-testid="apr-mgr-note" />
              <Btn variant="primary" disabled={busy} onClick={() => act(dd => submitManager(dd, ap.id, scores, note, user.id), 'Review completed.')} data-testid="apr-mgr-save">Complete review</Btn>
            </div>}
            {canEdit && ap.status === 'Completed' && !ap.appliedOn && <div className="inline-form">
              <label className="tf"><span>Pay rise %</span><input value={rise} onChange={ev => setRise(ev.target.value)} inputMode="decimal" data-testid="apr-rise" /></label>
              <span className="small muted">On basic {fmtAED(e?.basic ?? 0)}: {fmtAED((e?.basic ?? 0) * (Number(rise) || 0) / 100)} more a month</span>
              <Btn variant="primary" disabled={busy} onClick={() => act(dd => applyIncrement(dd, ap.id, Number(rise), user.id), 'Pay rise applied. It shows in the next payroll.')} data-testid="apr-apply">Apply pay rise</Btn>
            </div>}
          </div>
        </Section>) })()}

      <Section title="Reviews in this cycle">
        <div data-testid="apr-list"><DataTable compact cols={[
          { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'reviewer', label: 'Reviewer' },
          { key: 'self', label: 'Self score', type: 'num' }, { key: 'score', label: 'Final score', type: 'num' }, { key: 'rating', label: 'Rating' },
          { key: 'rise', label: 'Pay rise', render: r => r.rise === '' ? '—' : <span>{String(r.rise)}%{r.applied ? ' applied' : ' suggested'}</span> },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={rows.map(a => ({ _id: a.id, name: emp(a.empId)?.name ?? '', dept: emp(a.empId)?.department ?? '', reviewer: a.reviewer, self: selfScore(a) ?? '', score: a.score ?? '', rating: a.rating ?? '', rise: a.increment ?? '', applied: !!a.appliedOn, status: a.status }))}
          onRowClick={r => pick(String(r._id))} empty="No reviews in this cycle yet. Set goals for each person above." /></div>
      </Section>
    </div>
  )
}

/** HR › Appraisals on the server (full test, 9 Dec): the same steps as above, saved by the server. */
function ServerAppraisalsPage() {
  const { idx, busy, serverAct, user, can } = useApp()
  const t = today()
  const [d, setD] = useState<{ cycles: SApprCycle[]; appraisals: SAppraisal[]; canEdit: boolean } | null>(null)
  const [emps, setEmps] = useState<SEmployeeRow[]>([])
  const [cycleId, setCycleId] = useState('')
  const reload = () => appraisalsOnServer().then(r => { setD(r); setCycleId(c => c && r.cycles.some(x => x.id === c) ? c : (r.cycles.find(x => x.status === 'Open')?.id ?? r.cycles[0]?.id ?? '')) }, () => setD({ cycles: [], appraisals: [], canEdit: false }))
  useEffect(() => { void reload(); employeesOnServer('Active').then(r => setEmps(r.rows), () => setEmps([])) }, [idx.data])
  const cyc = [...(d?.cycles ?? [])].sort((x, y) => y.from.localeCompare(x.from))
  const cycle = cyc.find(c => c.id === cycleId)
  const rows = (d?.appraisals ?? []).filter(a => a.cycleId === cycleId)
  const [sel, setSel] = useState<string | null>(null)
  const ap = rows.find(a => a.id === sel)
  const emp = (id: string) => emps.find(e => e.id === id)
  const [newCyc, setNewCyc] = useState(false)
  const [cf, setCf] = useState({ name: `${Number(t.slice(0, 4)) + 1} annual review`, from: `${Number(t.slice(0, 4)) + 1}-01-01`, to: `${Number(t.slice(0, 4)) + 1}-12-31` })
  const without = emps.filter(e => e.status !== 'Left' && !rows.some(a => a.empId === e.id))
  const [gEmp, setGEmp] = useState('')
  /** Edit: the review whose goals are open in the form. */
  const [edGoals, setEdGoals] = useState<SAppraisal | null>(null)
  const closeGoals = () => { setGEmp(''); setEdGoals(null); setReviewer(user.name) }
  const editGoals = (a: SAppraisal) => { setEdGoals(a); setGEmp(a.empId); setReviewer(a.reviewer); setGoalsF(a.goals.map(g => ({ title: g.title, weight: g.weight }))); showForm('apr-goal-form') }
  const [goals, setGoalsF] = useState<Goal[]>([])
  const [reviewer, setReviewer] = useState(user.name)
  const [scores, setScores] = useState<number[]>([])
  const [note, setNote] = useState('')
  const [rise, setRise] = useState('')
  const canEdit = !!d?.canEdit
  const num = (s: string | null | undefined) => (s === null || s === undefined || s === '' ? undefined : Number(s))
  const selfOf = (a: SAppraisal) => a.goals.every(g => g.self) ? a.goals.reduce((s, g) => s + (g.self ?? 0) * g.weight, 0) / 100 : null
  const done = rows.filter(a => a.status === 'Completed')
  const avg = done.length ? done.reduce((s, a) => s + (num(a.score) ?? 0), 0) / done.length : 0
  const pick = (id: string, list = rows) => { const x = list.find(a => a.id === id); setSel(id); setScores(x ? x.goals.map(g => (x.status === 'Manager review' ? g.self : undefined) ?? 3) : []); setNote(''); setRise(x?.increment !== null && x?.increment !== undefined ? String(Number(x.increment)) : '') }
  const after = (r: SAppraisal | undefined) => { if (r) void appraisalsOnServer().then(x => { setD(x); pick(r.id, x.appraisals) }) }
  const startGoals = (empId: string) => { setGEmp(empId); setGoalsF(goalsFor(emp(empId)?.department ?? '')) }
  const pickScore = (i: number, who: string, tid: string) => <select value={scores[i] ?? 3} onChange={ev => setScores(scores.map((x, k) => k === i ? Number(ev.target.value) : x))} aria-label={`${who} score ${i + 1}`} data-testid={`${tid}-${i}`}>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n}</option>)}</select>
  const sum = goals.reduce((s, g) => s + (Number(g.weight) || 0), 0)
  const tone = (s: string) => (s === 'Completed' ? 'green' : s === 'Manager review' ? 'blue' : 'amber') as 'green' | 'blue' | 'amber'
  if (!d) return <div><PageHeader title="Appraisals" /><p className="muted">Loading…</p></div>

  return (
    <div>
      <PageHeader title="Appraisals" subtitle={<span className="muted">Once a year, agree a few goals with each person, let them score themselves, then the manager scores them. The weighted score gives a rating and a suggested pay rise, which you can apply to next month's payroll.</span>}
        actions={canEdit && !newCyc && !cyc.some(c => c.status === 'Open') ? <Btn onClick={() => setNewCyc(true)} data-testid="apr-new-cycle">New review cycle</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<ClipboardCheck size={18} />} label="Reviews" value={String(rows.length)} sub={cycle ? cycle.name : 'No cycle yet'} />
        <Kpi icon={<CalendarCheck size={18} />} label="Waiting for the manager" value={String(rows.filter(a => a.status === 'Manager review').length)} sub={`${rows.filter(a => a.status === 'Goals set').length} waiting for a self review`} tone="amber" />
        <Kpi icon={<Award size={18} />} label="Completed" value={String(done.length)} sub={done.length ? `average ${avg.toFixed(2)} of 5, ${ratingFor(avg).rating.toLowerCase()}` : 'none yet'} tone="green" testid="apr-done" />
        <Kpi icon={<TrendingUp size={18} />} label="Pay rises applied" value={String(rows.filter(a => a.appliedOn).length)} sub={`${done.filter(a => !a.appliedOn && (num(a.increment) ?? 0) > 0).length} suggested, not applied`} />
      </div>

      {newCyc && <Section title="New review cycle">
        <div className="inline-form">
          <label className="tf"><span>Name *</span><input value={cf.name} onChange={e => setCf({ ...cf, name: e.target.value })} data-testid="apr-cycle-name" /></label>
          <label className="tf"><span>From *</span><input type="date" value={cf.from} onChange={e => setCf({ ...cf, from: e.target.value })} /></label>
          <label className="tf"><span>To *</span><input type="date" value={cf.to} onChange={e => setCf({ ...cf, to: e.target.value })} /></label>
          <Btn variant="primary" disabled={busy || !cf.name.trim() || !cf.from || cf.to < cf.from} onClick={() => void serverAct(() => appraisalCycleOnServer(cf), 'Review cycle started.').then(r => { if (r) { setNewCyc(false); setCycleId(r.id); setSel(null); void reload() } })} data-testid="apr-cycle-save">Start cycle</Btn>
          <Btn onClick={() => setNewCyc(false)}>Cancel</Btn>
        </div>
      </Section>}

      <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={tAttr('Review cycles')}>{cyc.map(c => <button key={c.id} role="tab" aria-selected={c.id === cycleId} className={c.id === cycleId ? 'on' : ''} onClick={() => { if (edGoals) closeGoals(); setCycleId(c.id); setSel(null) }}>{c.name} <span className="muted">· {c.status}</span></button>)}</div>
        {canEdit && cycle?.status === 'Open' && <Btn onClick={() => void serverAct(() => closeAppraisalCycleOnServer(cycle.id), 'Review cycle closed.').then(r => { if (r) void reload() })} data-testid="apr-close">Close cycle</Btn>}
      </div>
      {!cyc.length && <p className="muted" data-testid="apr-empty">No review cycle yet.{canEdit ? ' Start one with New review cycle.' : ''}</p>}

      {canEdit && cycle?.status === 'Open' && (without.length > 0 || can('hr', 'create')) && <Section title={edGoals ? tf('Edit goals of {name}', { name: edGoals.empName }) : 'Set goals'}>
        <div className="inline-form">
          <label className="tf"><span>Employee *</span>{edGoals ? <input value={edGoals.empName} disabled data-testid="apr-goal-emp" /> : <EmployeeSelect value={gEmp} onChange={startGoals} none="Choose…" employees={without.map(e => ({ id: e.id, name: e.name, detail: e.designation || undefined }))} testid="apr-goal-emp" />}</label>
          <label className="tf"><span>Reviewed by *</span><input value={reviewer} onChange={e => setReviewer(e.target.value)} /></label>
        </div>
        {gEmp && <div data-testid="apr-goal-form">
          {goals.map((g, i) => <div key={i} className="inline-form">
            <input value={g.title} onChange={e => setGoalsF(goals.map((x, k) => k === i ? { ...x, title: e.target.value } : x))} aria-label={`Goal ${i + 1}`} style={{ flex: 1 }} />
            <label className="tf"><span>Weight %</span><input value={String(g.weight)} onChange={e => setGoalsF(goals.map((x, k) => k === i ? { ...x, weight: Number(e.target.value) || 0 } : x))} inputMode="numeric" aria-label={`Weight ${i + 1}`} /></label>
            <button className="link small" onClick={() => setGoalsF(goals.filter((_, k) => k !== i))}>Remove</button>
          </div>)}
          <div className="inline-form">
            <button className="link small" onClick={() => setGoalsF([...goals, { title: '', weight: 0 }])}>Add a goal</button>
            <span className={`small ${sum === 100 ? 'muted' : 'text-red'}`}>Weights add up to {sum}%{sum === 100 ? '' : ' (must be 100%)'}</span>
            <Btn variant="primary" disabled={busy || sum !== 100 || !reviewer.trim() || goals.some(g => !g.title.trim())} onClick={() => void serverAct(() => appraisalGoalsOnServer({ cycleId, empId: gEmp, reviewer, goals: goals.map(g => ({ title: g.title, weight: Number(g.weight) })) }), edGoals ? 'Goals saved.' : 'Goals set.').then(r => { if (r) { closeGoals(); after(r) } })} data-testid="apr-goal-save">{edGoals ? 'Save changes' : 'Save goals'}</Btn>
            {edGoals && <Btn onClick={closeGoals}>Cancel</Btn>}
          </div>
        </div>}
      </Section>}

      {ap && (() => { const e = emp(ap.empId); const self = selfOf(ap); const score = num(ap.score); const sug = score !== undefined ? ratingFor(score) : null; const basic = Number(ap.basic) || (e ? Number(e.basic) : 0); return (
        <Section edit={canEdit && cycle?.status === 'Open' && ap.status === 'Goals set' && !edGoals && <Btn icon={<Pencil size={15} />} onClick={() => editGoals(ap)} data-testid="apr-goal-edit">Edit goals</Btn>} title={<>{ap.empName} · {ap.designation} <Badge tone={tone(ap.status)}>{ap.status}</Badge></>} actions={<><Btn onClick={() => { if (edGoals) closeGoals(); setSel(null) }}>Close</Btn></>}>
          <div data-testid="apr-detail">
            <p className="small muted">Reviewed by {ap.reviewer} · {cycle?.name}</p>
            <DataTable compact cols={[
              { key: 'title', label: 'Goal' }, { key: 'weight', label: 'Weight %', type: 'num' },
              { key: 'self', label: 'Self (1 to 5)', render: r => ap.status === 'Goals set' && canEdit ? pickScore(Number(r._id), 'Self', 'apr-self') : (r.self ? String(r.self) : '—') },
              { key: 'mgr', label: 'Manager (1 to 5)', render: r => ap.status === 'Manager review' && canEdit ? pickScore(Number(r._id), 'Manager', 'apr-mgr') : (r.mgr ? String(r.mgr) : '—') },
            ]} rows={ap.goals.map((g, i) => ({ _id: String(i), title: g.title, weight: g.weight, self: g.self, mgr: g.manager }))} />
            {ap.selfNote && <p className="small"><b>Employee:</b> {ap.selfNote}</p>}
            {ap.managerNote && <p className="small"><b>Manager:</b> {ap.managerNote}</p>}
            {self !== null && <p className="small muted">Self score {self.toFixed(2)} of 5.</p>}
            {ap.status === 'Completed' && sug && <p data-testid="apr-result"><b>{score?.toFixed(2)} of 5: {ap.rating}.</b> Suggested pay rise {sug.rise}%{ap.appliedOn ? `; ${Number(ap.increment)}% applied on ${fmtDate(ap.appliedOn)}, basic is now ${fmtAED(basic)}.` : '.'}</p>}
            {canEdit && cycle?.status === 'Open' && ap.status === 'Goals set' && <div className="inline-form">
              <span className="small muted" data-testid="apr-self-how">{tr(ap.hasLogin ? 'They score themselves in My Tasks on their own sign-in. You can also enter their scores for them in the Self column above.' : 'They have no sign-in, so enter their scores for them in the Self column above.')}</span>
              <input value={note} onChange={ev => setNote(ev.target.value)} placeholder={tAttr('Their comments (optional)')} aria-label={tAttr('Employee comments')} />
              <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => appraisalSelfOnServer(ap.id, scores, note), 'Self review saved.').then(after)} data-testid="apr-self-save">Save self review</Btn>
            </div>}
            {canEdit && cycle?.status === 'Open' && ap.status === 'Manager review' && <div className="inline-form">
              <input value={note} onChange={ev => setNote(ev.target.value)} placeholder={tAttr('What went well, and what to work on *')} aria-label={tAttr('Manager comments')} style={{ flex: 1 }} data-testid="apr-mgr-note" />
              <Btn variant="primary" disabled={busy || !note.trim()} onClick={() => void serverAct(() => appraisalManagerOnServer(ap.id, scores, note), 'Review completed.').then(after)} data-testid="apr-mgr-save">Complete review</Btn>
            </div>}
            {canEdit && ap.status === 'Completed' && !ap.appliedOn && <div className="inline-form">
              <label className="tf"><span>Pay rise %</span><input value={rise} onChange={ev => setRise(ev.target.value)} inputMode="decimal" data-testid="apr-rise" /></label>
              <span className="small muted">On basic {fmtAED(basic)}: {fmtAED(basic * (Number(rise) || 0) / 100)} more a month</span>
              <Btn variant="primary" disabled={busy || !(Number(rise) >= 0 && Number(rise) <= 20) || rise.trim() === ''} onClick={() => void serverAct(() => appraisalRiseOnServer(ap.id, Number(rise)), 'Pay rise applied. It shows in the next payroll.').then(r => { after(r); if (r) void employeesOnServer('Active').then(x => setEmps(x.rows), () => undefined) })} data-testid="apr-apply">Apply pay rise</Btn>
            </div>}
          </div>
        </Section>) })()}

      <Section title="Reviews in this cycle">
        <div data-testid="apr-list"><DataTable compact cols={[
          { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'reviewer', label: 'Reviewer' },
          { key: 'self', label: 'Self score', type: 'num' }, { key: 'score', label: 'Final score', type: 'num' }, { key: 'rating', label: 'Rating' },
          { key: 'rise', label: 'Pay rise', render: r => r.rise === '' ? '—' : <span>{String(r.rise)}%{r.applied ? ' applied' : ' suggested'}</span> },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={rows.map(a => ({ _id: a.id, name: a.empName, dept: emp(a.empId)?.department ?? '', reviewer: a.reviewer, self: selfOf(a) ?? '', score: num(a.score) ?? '', rating: a.rating ?? '', rise: num(a.increment) ?? '', applied: !!a.appliedOn, status: a.status }))}
          onRowClick={r => { if (edGoals) closeGoals(); pick(String(r._id)) }} empty="No reviews in this cycle yet. Set goals for each person above." /></div>
      </Section>
    </div>
  )
}
