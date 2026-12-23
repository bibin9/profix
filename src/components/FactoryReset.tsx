import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, Download } from 'lucide-react'
import { api, ApiError } from '../lib/server'
import { useApp } from '../lib/store'
import { Btn, Modal, Section, Field } from './ui'
import { fmtDate } from '../lib/util'

interface Preview {
  enabled: boolean; company?: string; total?: number
  areas?: { area: string; rows: number }[]; keeps?: string[]
  backups?: { id: string; takenAt: string; by: string; rows: number }[]
}

/** Factory reset (server only): an Owner clears every transaction and the masters that go with them, for testing.
 *  Shown only where the server offers it and only to an Owner; the server checks both again. */
export function FactoryReset() {
  const { reload, toast, navigate } = useApp()
  const [p, setP] = useState<Preview | null>(null)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [running, setRunning] = useState(false)
  const load = useCallback(() => api<Preview>('GET', '/company/factory-reset').then(setP, () => setP({ enabled: false })), [])
  useEffect(() => { void load() }, [load])
  if (!p?.enabled) return null
  // spaces are compared loosely: a double or non-breaking space in the saved name looks like one space on the screen
  const plain = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
  const matches = plain(name) === plain(p.company ?? '')
  const missing = !name.trim() ? 'Type the company name to turn on Clear everything.'
    : !matches ? 'The company name does not match yet. Type it in full, as shown above.'
    : !password ? 'Enter your password to turn on Clear everything.' : ''
  const close = () => { if (running) return; setOpen(false); setName(''); setPassword(''); setErr('') }
  const run = async () => {
    setRunning(true); setErr('')
    try {
      const r = await api<{ backupId: string; rows: number }>('POST', '/company/factory-reset', { password, confirmName: p.company ?? name })
      setOpen(false); setName(''); setPassword('')
      await reload()
      await load()
      toast('ok', `Factory reset done: ${r.rows.toLocaleString()} records cleared. Backup ${r.backupId} kept.`)
      navigate({ module: 'settings', page: 'danger' })
    } catch (e) {
      setErr(e instanceof ApiError || e instanceof Error ? e.message : String(e))
    } finally { setRunning(false) }
  }
  return (<>
    <Section title="Factory reset" className="span-2 danger-zone">
      <div data-testid="factory-reset">
        <p className="small">For testing: clears <b>every transaction</b> of {p.company} and the masters that go with them
          (customers, suppliers, items, item categories, brands, units, lists, employees, price lists, projects and so on), so you can start again from empty. Only this company is cleared.</p>
        <p className="small">Kept: {(p.keeps ?? []).join(', ')}. A full backup is taken first and can be downloaded below.</p>
        {p.total ? <table className="dt compact-table" data-testid="factory-reset-areas"><thead><tr><th>Will be cleared</th><th className="num">Records</th></tr></thead>
          <tbody>{(p.areas ?? []).map(a => <tr key={a.area}><td>{a.area}</td><td className="num">{a.rows.toLocaleString()}</td></tr>)}</tbody></table>
          : <p className="muted small" data-testid="factory-reset-empty">There is nothing to clear: the company has no transactions or masters.</p>}
        {!!p.total && <Btn variant="danger" icon={<RotateCcw size={16} />} data-testid="factory-reset-open" onClick={() => setOpen(true)}>Factory reset</Btn>}
        {!!p.backups?.length && <>
          <h4 className="small" style={{ marginTop: 16 }}>Backups taken before a reset</h4>
          <div className="table-scroll"><table className="dt compact-table" data-testid="factory-reset-backups"><thead><tr><th>Backup</th><th>Taken</th><th>By</th><th className="num">Records</th><th /></tr></thead>
            <tbody>{p.backups.map(b => <tr key={b.id}><td>{b.id}</td><td>{fmtDate(String(b.takenAt).slice(0, 10))} {new Date(b.takenAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td><td>{b.by}</td>
              <td className="num">{b.rows.toLocaleString()}</td>
              <td><a className="btn btn-ghost btn-sm" href={`/api/company/backups/${encodeURIComponent(b.id)}`} download data-testid="factory-reset-download"><Download size={14} /> Download</a></td></tr>)}</tbody></table></div>
        </>}
      </div>
    </Section>
      {/* on the body, so it opens in view from the bottom of a long page (an animated page holds fixed boxes to its own top) */}
      {open && createPortal(<Modal title="Factory reset?" onClose={close}
        actions={<><Btn onClick={close} disabled={running}>Cancel</Btn>
          <Btn variant="danger" data-testid="factory-reset-confirm" disabled={!matches || !password || running} onClick={() => void run()}>{running ? 'Resetting…' : 'Clear everything'}</Btn></>}>
        <p>This clears <b>{(p.total ?? 0).toLocaleString()} records</b>: every transaction and the masters that go with them. Users, roles, branches, warehouses and the chart of accounts stay.
          A backup is kept first, but the screens cannot restore it.</p>
        <Field label={`Type the company name to confirm: ${p.company}`}><input value={name} onChange={e => setName(e.target.value)} autoComplete="off" data-testid="factory-reset-name" /></Field>
        <Field label="Your password"><input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" data-testid="factory-reset-password"
          onKeyDown={e => { if (e.key === 'Enter' && matches && password && !running) void run() }} /></Field>
        {missing && <p className="small muted" role="status" data-testid="factory-reset-missing">{missing}</p>}
        {err && <p className="small neg" role="alert" data-testid="factory-reset-error">{err}</p>}
      </Modal>, document.body)}
  </>)
}
