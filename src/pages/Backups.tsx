import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DatabaseBackup, Download, RotateCcw } from 'lucide-react'
import { api, ApiError } from '../lib/server'
import { useApp } from '../lib/store'
import { useOnRefresh } from '../lib/useOnRefresh'
import { DataTable } from '../components/DataTable'
import { Badge, Btn, Field, Modal, PageHeader, Section } from '../components/ui'
import { t, tf } from '../lib/i18n'
import { companyWhen } from '../lib/when'

/*
 * Settings › Backups (1 Jan 2027). Two parts on one screen, each only for the person it is for (the server checks again):
 *  - an Owner downloads a copy of their own company's masters and transactions, and sees who did so before;
 *  - a platform admin, who runs the server, sees the backups of the whole database, takes one now and restores one.
 */
interface Taken { id: string; at: string; by: string | null; records: number; files: number; bytes: number }
type Kind = 'automatic' | 'manual' | 'before_restore'
interface Backup { id: string; kind: Kind; by: string; takenAt: string; seconds: number; companies: number; rows: number; bytes: number }
interface SystemState { ready: boolean; running: 'backup' | 'restore' | null; next: string | null; keep: Record<Kind, number>; free: number | null; backups: Backup[]
  log: { at: string; what: 'backup' | 'restore'; ok: boolean; kind?: Kind; id?: string; by: string; message?: string }[] }

const KIND: Record<Kind, string> = { automatic: 'Daily', manual: 'Back up now', before_restore: 'Before a restore' }
const size = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`
const words = (e: unknown) => e instanceof Error ? e.message : String(e)

export function BackupsPage() {
  const { role, platformAdmin } = useApp()
  return <div className="page backups" data-testid="backups">
    <PageHeader title="Backups" subtitle={<span className="muted">{role.id === 'owner' ? t('A copy of your company data, for your own records.') : t('Backups of the whole system.')}</span>} />
    {role.id === 'owner' && <CompanyData />}
    {platformAdmin && <SystemBackups />}
  </div>
}

function CompanyData() {
  const { data, toast } = useApp()
  const [rows, setRows] = useState<Taken[]>([])
  const [making, setMaking] = useState(false)
  const [err, setErr] = useState('')
  const load = useCallback(() => api<{ downloads: Taken[] }>('GET', '/company/export').then(r => { setRows(r.downloads); setErr('') }, e => setErr(words(e))), [])
  useEffect(() => { void load() }, [load])
  useOnRefresh(() => void load())
  const run = async () => {
    setMaking(true); setErr('')
    try {
      const r = await api<{ id: string; records: number }>('POST', '/company/export', {})
      const a = document.createElement('a')
      a.href = `/api/company/export/${encodeURIComponent(r.id)}`; a.download = ''
      document.body.appendChild(a); a.click(); a.remove()
      toast('ok', tf('{n} records are in the download.', { n: r.records.toLocaleString('en') }))
      await load()
    } catch (e) { setErr(words(e)) } finally { setMaking(false) }
  }
  return <Section title="My company data">
    <div data-testid="company-data">
      <p className="small">{tf('Everything {company} has recorded, in one zip file: customers, suppliers, items, stock, sales, purchases, accounts and people. Each list is a file that opens in Excel.', { company: data.company.name })}</p>
      <p className="small muted">{t('Passwords and connection keys are never in it. Attached files and pictures are listed by name, without the files. Keep the zip in a safe place: it holds prices, salaries and bank details.')}</p>
      <Btn variant="primary" icon={<Download size={16} />} disabled={making} onClick={() => void run()} data-testid="company-data-download">{making ? t('Preparing the file…') : t('Download my company data')}</Btn>
      {err && <p className="small neg" role="alert" data-testid="company-data-error">{t(err)}</p>}
      {rows.length > 0 && <div className="backups-list" data-testid="company-data-log"><h4>{t('Earlier downloads')}</h4>
        <DataTable phoneStack caption="Earlier downloads" rows={rows.map(r => ({ ...r, _id: r.id }))} cols={[
          { key: 'at', label: 'When', render: r => companyWhen(String(r.at)), value: r => String(r.at) },
          { key: 'by', label: 'By' },
          { key: 'records', label: 'Records', type: 'num' },
          { key: 'bytes', label: 'Size', type: 'num', render: r => size(Number(r.bytes)), value: r => Number(r.bytes) },
        ]} /></div>}
    </div>
  </Section>
}

function SystemBackups() {
  const { toast } = useApp()
  const [s, setS] = useState<SystemState | null>(null)
  const [err, setErr] = useState('')
  const [pick, setPick] = useState<Backup | null>(null)
  const [restoring, setRestoring] = useState(false)
  const was = useRef<SystemState['running']>(null)
  const load = useCallback(async () => {
    try {
      const r = await api<SystemState>('GET', '/platform/backups')
      // something finished since the last look: say how it ended
      if (was.current && !r.running) {
        const last = r.log[0]
        if (last?.ok) toast('ok', last.what === 'backup' ? t('Backup finished.') : t('Restore finished.'))
        else if (last) toast('err', `${last.what === 'backup' ? t('The backup failed.') : t('The restore failed. Nothing was changed.')} ${last.message ?? ''}`)
        setRestoring(false)
      }
      was.current = r.running
      setS(r); setErr('')
    } catch (e) {
      // while a restore runs the server answers nobody; once it is done every sign-in has ended, this one too
      if (e instanceof ApiError && e.status === 503) return
      if (e instanceof ApiError && e.status === 401 && was.current === 'restore') { window.location.reload(); return }
      setErr(words(e))
    }
  }, [toast])
  useEffect(() => { void load() }, [load])
  useOnRefresh(() => void load())
  const busy = restoring || !!s?.running
  useEffect(() => { if (!busy) return; const i = setInterval(() => void load(), 1500); return () => clearInterval(i) }, [busy, load])
  const now = async () => {
    setErr('')
    try { await api('POST', '/platform/backups', {}); was.current = 'backup'; setS(x => x && { ...x, running: 'backup' }) }
    // the daily one may have started meanwhile: show that it runs, not only that this one was refused
    catch (e) { await load(); setErr(words(e)) }
  }
  const failed = s?.log.find(l => l.what === 'backup')
  return <Section title="System backups" actions={s?.ready && !busy ? <Btn variant="primary" icon={<DatabaseBackup size={16} />} onClick={() => void now()} data-testid="backup-now">{t('Back up now')}</Btn> : undefined}>
    <div data-testid="system-backups">
      <p className="small muted">{t('The whole database with every company, for the platform admin only. It cannot be downloaded here.')}</p>
      {err && <p className="small neg" role="alert" data-testid="system-backups-error">{t(err)}</p>}
      {s && !s.ready && <div className="banner warn" role="status" data-testid="backups-not-ready"><div><b>{t('Automatic backups are off: there is no place to keep them yet.')}</b>
        <div className="small">{t('Attach a volume to the PROfixs service on the host (on Railway: right-click the service, Attach volume), or set BACKUP_DIR to a folder that outlives a deploy. Backups start by themselves after that.')}</div></div></div>}
      {s?.ready && failed && !failed.ok && <div className="banner warn" role="status" data-testid="backups-failed"><div><b>{tf('The last backup failed, {when}.', { when: companyWhen(failed.at) })}</b><div className="small">{failed.message}</div></div></div>}
      {busy && <div className="banner info" role="status" data-testid="backups-running">{restoring || s?.running === 'restore' ? t('Restoring. Nobody can use PROfixs until it is done; then everybody signs in again.') : t('Backup running. You can go on working.')}</div>}
      {s?.ready && <dl className="backups-facts" data-testid="backups-facts">
        <div><dt>{t('Last backup')}</dt><dd>{s.backups[0] ? companyWhen(s.backups[0].takenAt) : t('None yet')}</dd></div>
        <div><dt>{t('Next daily backup')}</dt><dd>{s.next ? companyWhen(s.next) : ''}</dd></div>
        <div><dt>{t('Free space')}</dt><dd>{s.free == null ? '' : size(s.free)}</dd></div>
      </dl>}
      {s && s.backups.length > 0 && <DataTable phoneStack caption="System backups" rows={s.backups.map(b => ({ ...b, _id: b.id }))} cols={[
        { key: 'takenAt', label: 'Taken', render: r => companyWhen(String(r.takenAt)), value: r => String(r.takenAt) },
        { key: 'kind', label: 'Kind', render: r => <Badge tone={r.kind === 'automatic' ? 'green' : r.kind === 'manual' ? 'blue' : 'neutral'}>{t(KIND[r.kind as Kind])}</Badge>, value: r => t(KIND[r.kind as Kind]) },
        { key: 'by', label: 'By' },
        { key: 'companies', label: 'Companies', type: 'num' },
        { key: 'rows', label: 'Records', type: 'num' },
        { key: 'bytes', label: 'Size', type: 'num', render: r => size(Number(r.bytes)), value: r => Number(r.bytes) },
        ...(s.ready && !busy ? [{ key: 'do', label: 'Action', noSort: true, noCsv: true, render: (r: Record<string, unknown>) => <Btn size="sm" icon={<RotateCcw size={14} />} onClick={() => setPick(s.backups.find(b => b.id === r.id) ?? null)} data-testid={`restore-${String(r.id)}`}>{t('Restore')}</Btn> }] : []),
      ]} />}
      {s?.ready && <p className="small muted">{tf('Kept: the last {a} daily backups, {b} taken with Back up now and {c} taken before a restore. Older ones are removed.', { a: s.keep.automatic, b: s.keep.manual, c: s.keep.before_restore })}</p>}
    </div>
    {pick && createPortal(<RestorePopup b={pick} onClose={() => setPick(null)} onStarted={() => { setPick(null); was.current = 'restore'; setRestoring(true) }} />, document.body)}
  </Section>
}

function RestorePopup({ b, onClose, onStarted }: { b: Backup; onClose: () => void; onStarted: () => void }) {
  const [word, setWord] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [going, setGoing] = useState(false)
  const ready = word.trim() === 'RESTORE' && !!password
  const run = async () => {
    setGoing(true); setErr('')
    try { await api('POST', `/platform/backups/${encodeURIComponent(b.id)}/restore`, { password, confirm: word.trim() }); onStarted() } catch (e) { setErr(words(e)); setGoing(false) }
  }
  return <Modal title="Restore this backup?" testid="restore-popup" onClose={() => { if (!going) onClose() }}
    actions={<><Btn onClick={onClose} disabled={going}>{t('Cancel')}</Btn><Btn variant="danger" disabled={!ready || going} onClick={() => void run()} data-testid="restore-confirm">{going ? t('Checking the backup…') : t('Restore')}</Btn></>}>
    <p><b>{tf('Every company goes back to {when}.', { when: companyWhen(b.takenAt) })}</b> {t('Everything saved after that moment, by anyone, is taken out of the books.')}</p>
    <ul className="small"><li>{t('A backup of what is there now is kept first, so you can go back.')}</li><li>{t('Nobody can use PROfixs while it runs, and everybody signs in again afterwards, with the password they had then.')}</li></ul>
    <Field label="Type RESTORE to confirm"><input value={word} onChange={e => setWord(e.target.value)} autoComplete="off" data-testid="restore-word" /></Field>
    <Field label="Your password"><input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" data-testid="restore-password"
      onKeyDown={e => { if (e.key === 'Enter' && ready && !going) void run() }} /></Field>
    {err && <p className="small neg" role="alert" data-testid="restore-error">{t(err)}</p>}
  </Modal>
}
