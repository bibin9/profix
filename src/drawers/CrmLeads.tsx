import { ItemCols, ItemHeads } from '../components/ItemFacts'
/* Leads, the working tools (CRM stage 1): the products a lead asked about, the warning while a double is typed, bringing
   leads in from a sheet, changing the ticked leads together, and merging two that are the same. */
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Download, FileSpreadsheet, Plus, Trash2, Upload } from 'lucide-react'
import { useApp } from '../lib/store'
import { useRun } from '../lib/useRun'
import { t, tCount, tAttr } from '../lib/i18n'
import { leadBulkOnServer, leadCheckOnServer, leadImportOnServer, leadMergeOnServer } from '../lib/server'
import { campaigns, leads, saveLead, type Lead, type LeadItem, type LeadStatus } from '../lib/crm'
import { LEAD_IMPORT, MERGE_FIELDS, bulkLeads, importLeads, leadOf, mergeLeads, similarTo, type Alike, type LeadRow, type MergeField } from '../lib/leadTools'
import { mapColumns, parseDelimited, toRecords } from '../lib/dataimport'
import { xlsxRows } from '../lib/bankformats'
import { downloadBytes, writeSheet } from '../lib/xlsx'
import { outcomeLine } from '../lib/selection'
import { csvEscape, cx, downloadText, fmtAED } from '../lib/util'
import { MasterSelect } from '../components/MasterSelect'
import { ItemOptions } from '../components/LazyOptions'
import { OwnerField, type OwnerPick } from '../components/CrmFields'
import { SelectBar, type Selection } from '../components/Selection'
import type { Row } from '../components/DataTable'
import { Badge, Btn, Drawer, Field, Section } from '../components/ui'
import { toPlain } from '../lib/richText'
import { Actions } from './common'

/* ---------------- products of interest ---------------- */
export function LeadItems({ items, onChange }: { items: LeadItem[]; onChange: (f: (x: LeadItem[]) => LeadItem[]) => void }) {
  const { idx } = useApp()
  const list = idx.data.items.filter(i => !i.inactive)
  const set = (n: number, x: Partial<LeadItem>) => onChange(a => a.map((l, i) => (i === n ? { ...l, ...x } : l)))
  return <Section title="Products of interest" className="lead-items">
    {items.length > 0 && <div className="table-card"><table className="dt compact-table" data-testid="lead-items"><thead><tr><th>{t('Item')}</th><ItemHeads /><th className="num">{t('Quantity')}</th><th>{t('Note')}</th><th aria-label={t('Remove')} /></tr></thead>
      <tbody>{items.map((l, n) => <tr key={n}>
        <td><MasterSelect kind="item" newOnServer noOpen value={l.sku} onChange={sku => set(n, { sku })} testid={`lead-item-${n}`} aria-label={t('Item')}><option value="">{t('Choose…')}</option><ItemOptions items={list} value={l.sku} /></MasterSelect></td>{l.sku ? <ItemCols sku={l.sku} /> : <><td className="lc-brand" /><td className="lc-desc" /></>}
        <td className="num"><input type="number" min={0} step="any" value={l.qty || ''} onChange={e => set(n, { qty: Number(e.target.value) })} aria-label={t('Quantity')} style={{ width: 90 }} data-testid={`lead-item-qty-${n}`} /></td>
        <td><input value={l.note} maxLength={200} onChange={e => set(n, { note: e.target.value })} aria-label={t('Note')} placeholder={t('e.g. for the lobby')} data-testid={`lead-item-note-${n}`} /></td>
        <td><button type="button" className="icon-btn" aria-label={t('Remove')} onClick={() => onChange(a => a.filter((_, i) => i !== n))} data-testid={`lead-item-del-${n}`}><Trash2 size={15} aria-hidden /></button></td></tr>)}</tbody></table></div>}
    <Btn size="sm" icon={<Plus size={14} />} onClick={() => onChange(a => [...a, { sku: '', qty: 1, note: '' }])} data-testid="lead-item-add">Add product</Btn>
  </Section>
}

/* ---------------- a double, while it is typed ---------------- */
/** Looks for the same person (which will not be saved) and for similar companies (for the person to judge). */
export function LeadTwin({ f, id }: { f: { name: string; company: string; email: string; phone: string; trn?: string }; id?: string }) {
  const { idx, server, openDrawer } = useApp()
  const [r, setR] = useState<{ stop: string | null; similar: Alike[] }>({ stop: null, similar: [] })
  const { company, email, phone, trn = '' } = f, d = idx.data
  useEffect(() => {
    if (!company.trim() && !email.trim() && !phone.trim() && !trn.trim()) { setR({ stop: null, similar: [] }); return }
    let live = true
    const timer = setTimeout(() => {
      if (server) { leadCheckOnServer({ id, company, email, phone, trn }).then(x => { if (live) setR(x) }, () => { /* the save says what is wrong */ }); return }
      let stop: string | null = null
      try { saveLead({ ...d, counters: { ...d.counters }, leads: structuredClone(leads(d)), audit: [], activities: [] }, { id, name: '-', company, email, phone: phone || '0000', trn, city: '', source: 'Website', rating: 'Warm', owner: '-', estValue: 0 }, '-') } catch (e) { const m = (e as Error).message; if (/ is already /.test(m)) stop = m }
      setR({ stop, similar: similarTo(d, f, id) })
    }, 500)
    return () => { live = false; clearTimeout(timer) }
  }, [server, id, company, email, phone, trn]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!r.stop && !r.similar.length) return null
  return <div className={cx('banner', r.stop ? 'warn' : 'info')} data-testid={r.stop ? 'lead-twin-stop' : 'lead-twin-similar'} role="status">
    {r.stop ? <div>{r.stop}</div> : null}
    {r.similar.length > 0 && <div>{t('Looks like')}: {r.similar.map((s, i) => <span key={s.kind + s.id}>{i > 0 && ', '}<button type="button" className="link" onClick={() => openDrawer(s.kind === 'lead' ? { kind: 'lead', id: s.id, keep: true } : { kind: 'party', type: 'customers', id: s.id, keep: true })}>{s.label}</button></span>)}. {t('Check it is not the same before you save.')}</div>}
  </div>
}

/* ---------------- a sheet of leads ---------------- */
const CHUNK = 500
export function LeadImport() {
  const { data, server, act, user, toast, reload, closeDrawer } = useApp()
  const [rows, setRows] = useState<string[][] | null>(null), [name, setName] = useState(''), [paste, setPaste] = useState('')
  const [res, setRes] = useState<LeadRow[] | null>(null), [busy, setBusy] = useState(false), [show, setShow] = useState<'all' | 'error' | 'ok'>('all'), [done, setDone] = useState(0)
  const cm = useMemo(() => (rows ? mapColumns(LEAD_IMPORT, rows) : null), [rows])
  const recs = useMemo(() => (rows && cm ? toRecords(rows, cm) : []), [rows, cm])
  const send = async (save: boolean, list: typeof recs) => {
    if (!server) { let out: LeadRow[] = []; if (!save) return importLeads(structuredClone(data), list, user.id); act(d => { out = importLeads(d, list, user.id) }); return out }
    const out: LeadRow[] = []
    for (let i = 0; i < list.length; i += CHUNK) out.push(...(await leadImportOnServer(list.slice(i, i + CHUNK), save)).rows)
    return out
  }
  const load = async (r: string[][], from: string) => {
    setRows(r); setName(from); setRes(null); setDone(0); setShow('all')
    const m = mapColumns(LEAD_IMPORT, r), list = toRecords(r, m)
    if (!list.length) return
    setBusy(true)
    try { const x = await send(false, list); setRes(x); if (x.some(y => !y.ok)) setShow('error') } catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  const onFile = async (f?: File) => {
    if (!f) return
    try {
      if (/\.xls$/i.test(f.name)) throw new Error('Old .xls files cannot be read. In Excel use Save As › Excel Workbook (.xlsx) or CSV.')
      const b = new Uint8Array(await f.arrayBuffer())
      await load(b[0] === 0x50 && b[1] === 0x4b ? xlsxRows(b) : parseDelimited(new TextDecoder().decode(b)), f.name)
    } catch (e) { toast('err', (e as Error).message) }
  }
  const good = res?.filter(r => r.ok) ?? [], bad = res?.filter(r => !r.ok) ?? []
  const save = async () => {
    setBusy(true)
    try {
      const ok = new Set(good.map(r => r.line)), out = await send(true, recs.filter(r => ok.has(r.line)))
      if (server) await reload()
      const added = out.filter(r => r.ok).length, refused = out.filter(r => !r.ok)
      setDone(added); toast(refused.length ? 'err' : 'ok', `${tCount(added, 'lead', 'leads')} added.${refused.length ? ` ${refused.length} not saved: ${refused[0]!.errors[0]}` : ''}`)
      setRes([...bad, ...refused]); setShow('error')
    } catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  const head = templateHeads()
  const errCsv = () => { const by = new Map(recs.map(r => [r.line, r.values])); downloadText('profixs-leads-errors.csv', [[...head, 'Error'], ...bad.map(r => [...LEAD_IMPORT.cols.map(c => by.get(r.line)?.[c.key] ?? ''), r.errors.join(' ')])].map(r => r.map(csvEscape).join(',')).join('\n') + '\n') }
  const shown = (res ?? []).filter(r => show === 'all' || (show === 'ok') === r.ok)
  return <Drawer wide title="Import leads" subtitle="From Excel or CSV. Every row is checked first, and nothing is saved until you press Import."
    footer={<Actions>{good.length > 0 && !done && <Btn perm={['crm', 'create']} variant="primary" disabled={busy} onClick={() => void save()} data-testid="li-run">{`Import ${tCount(good.length, 'lead', 'leads')}`}{bad.length ? `, leave out ${bad.length}` : ''}</Btn>}
      {bad.length > 0 && <Btn icon={<Download size={15} />} onClick={errCsv} data-testid="li-errors">Download rows with errors</Btn>}
      {done > 0 && <Btn variant="primary" onClick={() => closeDrawer()} data-testid="li-done">Done</Btn>}</Actions>}>
    <div className="imp-actions">
      <label className="btn btn-primary"><Upload size={15} aria-hidden /> {t('Choose Excel or CSV file')}<input type="file" accept=".xlsx,.csv,.txt,.tsv,.xls" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} data-testid="li-file" /></label>
      <Btn icon={<FileSpreadsheet size={15} />} onClick={() => downloadBytes('profixs-import-leads.xlsx', writeSheet('Leads', ['PROfixs import template: Leads', 'Keep the header row. Each lead needs a name or company, and a mobile or an email. Lines above the header are ignored.'], head, [{ cells: LEAD_IMPORT.cols.map(c => c.example) }]))} data-testid="li-template">Download template (.xlsx)</Btn>
      {name && <span className="small muted">{t('Loaded')}: <b>{name}</b></span>}
    </div>
    <details className="imp-paste"><summary className="small">{t('Or paste rows copied from Excel, with the header row')}</summary>
      <textarea rows={4} value={paste} onChange={e => setPaste(e.target.value)} aria-label={t('Pasted rows')} data-testid="li-paste" />
      <Btn size="sm" disabled={!paste.trim() || busy} onClick={() => void load(parseDelimited(paste), 'Pasted rows')} data-testid="li-paste-read">Read pasted rows</Btn></details>
    <details className="imp-paste"><summary className="small">{t('What goes in each column')}</summary>
      <table className="dt compact-table imp-cols"><thead><tr><th>Column</th><th>What to enter</th><th>Example</th></tr></thead><tbody>{LEAD_IMPORT.cols.map(c => <tr key={c.key}><td><b>{c.label}</b></td><td className="small">{c.hint}</td><td className="small muted">{c.example}</td></tr>)}</tbody></table></details>
    {done > 0 && <div className="card pad imp-done" data-testid="li-saved"><CheckCircle2 size={18} aria-hidden /> <b>{tCount(done, 'lead', 'leads')} added.</b>{bad.length ? ` ${bad.length} left out: correct them in the downloaded file and import that.` : ''}</div>}
    {rows && cm && (cm.headerRow < 0 || !recs.length ? <p className="imp-err" data-testid="li-noheader">{t('No header row with leads under it was found. The first row should hold headings such as Name, Company, Mobile.')}</p>
      : busy && !res ? <p className="small muted">{t('Checking every row…')}</p> : null)}
    {res && cm && !(done && !res.length) && <Section title={`Rows${name ? `: ${name}` : ''}`}>
      {cm.unknown.length > 0 && <p className="small muted" data-testid="li-unknown">{t('Columns not used')}: {cm.unknown.join(', ')}.</p>}
      <div className="imp-counts" data-testid="li-counts"><Badge tone="green">{done || good.length} {done ? 'added' : 'ready'}</Badge> <Badge tone={bad.length ? 'red' : 'neutral'}>{bad.length} with errors</Badge>
        <div className="seg" role="tablist" aria-label={tAttr('Show rows')}>{(['all', 'error', 'ok'] as const).map(s => <button key={s} role="tab" aria-selected={show === s} className={show === s ? 'on' : ''} onClick={() => setShow(s)} data-testid={`li-show-${s}`}>{s === 'all' ? 'All rows' : s === 'error' ? 'Errors' : 'Ready'}</button>)}</div></div>
      {!shown.length ? <p className="small muted">{t('No rows to show.')}</p> : <div className="card table-card imp-table"><table className="dt compact-table" data-testid="li-rows"><thead><tr><th className="num">Row</th><th>Lead</th><th>Status</th><th>Checks</th></tr></thead>
        <tbody>{shown.slice(0, 300).map(r => <tr key={r.line} className={cx(!r.ok && 'imp-row-err')}><td className="num muted">{r.line}</td><td>{r.label}</td><td><Badge tone={r.ok ? 'green' : 'red'}>{r.ok ? 'Ready' : 'Error'}</Badge></td>
          <td className="small">{r.errors.map(e => <div key={e} className="imp-err">{e}</div>)}{r.notes.map(e => <div key={e} className="muted">{e}</div>)}</td></tr>)}
          {shown.length > 300 && <tr><td colSpan={4} className="muted small">…and {shown.length - 300} more rows.</td></tr>}</tbody></table></div>}
    </Section>}
  </Drawer>
}
const templateHeads = () => LEAD_IMPORT.cols.map(c => c.label)

/* ---------------- the ticked leads together ---------------- */
export function LeadBulkBar({ sel, rows }: { sel: Selection; rows: Row[] }) {
  const { idx, server, serverAct, act, user, busy, toast } = useApp()
  const [form, setForm] = useState<'owner' | 'status' | 'campaign' | null>(null)
  const [who, setWho] = useState<OwnerPick>({ owner: '' }), [status, setStatus] = useState<LeadStatus>('Contacted'), [reason, setReason] = useState(''), [camp, setCamp] = useState('')
  const picked = rows.filter(r => sel.has(r._id)), ids = picked.map(r => r._id)
  const change = form === 'owner' ? { owner: who.owner, ownerId: who.ownerId } : form === 'status' ? { status, reason } : { campaignId: camp || null }
  const ready = form === 'owner' ? !!who.owner && who.owner !== 'Unassigned' : form === 'status' ? status !== 'Unqualified' || !!reason.trim() : true
  const save = async () => {
    let out = server ? await serverAct(() => leadBulkOnServer(ids, form === 'owner' ? { ownerId: who.ownerId } : change)) : undefined
    if (!server) act(d => { out = bulkLeads(d, ids, change, user.id) })
    if (!out) return
    const bad = out.filter(x => !x.ok)
    toast(bad.length ? 'err' : 'ok', `${outcomeLine(out, 'changed')}${bad.length ? ` ${bad.slice(0, 3).map(x => `${x.name ?? ''}: ${x.error}`).join(' ')}` : ''}`)
    setForm(null); sel.setMany(out.filter(x => x.ok).map(x => x.id), false)
  }
  const btn = (k: 'owner' | 'status' | 'campaign', label: string) => <Btn size="sm" aria-pressed={form === k} onClick={() => setForm(form === k ? null : k)} data-testid={`lead-bulk-${k}`}>{label}</Btn>
  return <><SelectBar sel={sel} shown={rows} matching={rows} noun={['lead', 'leads']}>{ids.length > 0 && <>{btn('owner', 'Change owner')}{btn('status', 'Change status')}{btn('campaign', 'Set campaign')}</>}</SelectBar>
    {form && ids.length > 0 && <div className="card pad" data-testid="lead-bulk-form"><div className="form-grid">
      {form === 'owner' && <OwnerField value={who} onChange={setWho} testid="lead-bulk-owner-pick" label="New owner" />}
      {form === 'status' && <><Field label="New status"><select value={status} onChange={e => setStatus(e.target.value as LeadStatus)} data-testid="lead-bulk-status-pick"><option>New</option><option>Contacted</option><option>Qualified</option><option value="Unqualified">Not qualified</option></select></Field>
        {status === 'Unqualified' && <Field label="Reason" required wide><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('e.g. No budget this year')} data-testid="lead-bulk-reason" /></Field>}</>}
      {form === 'campaign' && <CampaignPick value={camp} onChange={setCamp} testid="lead-bulk-campaign-pick" list={campaigns(idx.data)} />}
    </div><div className="inline-form"><Btn perm={['crm', 'create']} variant="primary" disabled={busy || !ready} onClick={() => void save()} data-testid="lead-bulk-save">{`Change ${tCount(ids.length, 'lead', 'leads')}`}</Btn><Btn variant="ghost" onClick={() => setForm(null)}>Cancel</Btn></div></div>}</>
}
export function CampaignPick({ value, onChange, testid, hint, list }: { value: string; onChange: (v: string) => void; testid: string; hint?: string; list: { id: string; name: string }[] }) {
  return <Field label="Campaign" hint={hint}><MasterSelect kind="campaign" noOpen value={value} onChange={onChange} testid={testid}><option value="">{t('None')}</option>{list.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
}

/* ---------------- merging ---------------- */
export function LeadMerge({ id, from }: { id: string; from?: string }) {
  const { idx, user, busy, closeDrawer } = useApp(), run = useRun(), d = idx.data
  const keep = leadOf(d, id), [other, setOther] = useState(from ?? ''), [take, setTake] = useState<MergeField[]>([])
  if (!keep) return <Drawer title="Lead not found"><p>This lead no longer exists.</p></Drawer>
  const gone = leads(d).find(l => l.id === other)
  const show = (l: Lead, f: MergeField) => f === 'estValue' ? (l.estValue ? fmtAED(l.estValue) : '') : f === 'campaignId' ? campaigns(d).find(c => c.id === l.campaignId)?.name ?? '' : f === 'notes' ? toPlain(l.notes ?? '') : String((l as unknown as Record<string, unknown>)[f] ?? '')
  const merge = () => void run(x => mergeLeads(x, keep.id, other, take, user.id), () => leadMergeOnServer(keep.id, other, take), `${gone?.no} merged into ${keep.no}.`).then(ok => { if (ok) closeDrawer() })
  const list = leads(d).filter(l => l.id !== keep.id && l.status !== 'Converted')
  return <Drawer wide title={<>Merge a double into {keep.no}</>} subtitle={`${keep.no} stays. The other lead goes into it with its calls, tasks and products, and its number then opens ${keep.no}.`}
    footer={<Actions>{gone && <Btn perm={['crm', 'post']} variant="primary" disabled={busy} onClick={merge} data-testid="merge-save">{`Merge ${gone.no} into ${keep.no}`}</Btn>}</Actions>}>
    <div className="form-grid"><Field label="The other lead" wide><select value={other} onChange={e => { setOther(e.target.value); setTake([]) }} data-testid="merge-other"><option value="">{t('Choose…')}</option>{list.map(l => <option key={l.id} value={l.id}>{l.no} · {l.name}{l.company ? `, ${l.company}` : ''}{l.phone ? ` · ${l.phone}` : ''}</option>)}</select></Field></div>
    {gone && <Section title="What to keep"><p className="small muted">{t('An empty detail is filled from the other lead. Where both have one, choose which stays. This cannot be undone.')}</p>
      <div className="table-card"><table className="dt compact-table" data-testid="merge-table"><thead><tr><th aria-label={t('Details')} /><th>{keep.no}</th><th>{gone.no}</th></tr></thead><tbody>
        {MERGE_FIELDS.filter(([f]) => show(keep, f) || show(gone, f)).map(([f, label]) => { const a = show(keep, f), b = show(gone, f), choice = !!a && !!b && a !== b
          const cell = (v: string, theirs: boolean) => { const on = choice ? take.includes(f) === theirs : theirs ? !a && !!b : !!a
            if (!v) return <span className="muted">—</span>
            return choice ? <label className="check"><input type="radio" name={`mf-${f}`} checked={on} onChange={() => setTake(x => (theirs ? [...x, f] : x.filter(y => y !== f)))} data-testid={`merge-${f}-${theirs ? 'other' : 'keep'}`} /> {v}</label> : <span className={on ? '' : 'muted'}>{v}</span> }
          return <tr key={f}><td>{t(label)}{f === 'notes' && choice && !take.includes(f) ? <div className="muted small">{t('Both notes are kept')}</div> : null}</td><td>{cell(a, false)}</td><td>{cell(b, true)}</td></tr> })}
      </tbody></table></div></Section>}
  </Drawer>
}
