/* Settings › Data Import › From Tally: a whole Tally company in three steps, one on screen at a time (2 Jan, the owner asked for
   very simple steps). 1 Export from Tally, 2 Check, 3 Done. The server plans the file and what its plan says is what the import
   does; the demo checks it with the same row checks as the Excel imports. Nothing is saved before the Import button. */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle2, Download, FileUp } from 'lucide-react'
import { useApp, type Route } from '../lib/store'
import { api, SERVER } from '../lib/server'
import { defaultOptions, importDef, previewBundle, runBundle, type CheckedRow, type ImportKind, type ImportOptions, type ImportResult } from '../lib/dataimport'
import { guessWarehouse, readTally, sampleTallyXml, tallyParts, type TallyFile } from '../lib/tally'
import { tallyNote } from '../lib/tallyNotes'
import { t as tx, tf, tfParts, tAttr } from '../lib/i18n'
import { downloadText, fmtAED, fmtDate, fmtNum, today } from '../lib/util'
import { Badge, Btn, DocStepper, Section } from './ui'
import { FieldHelp } from './FieldHelp'
import { FIELD_HELP } from '../lib/help/fields'
import { MasterSelect } from './MasterSelect'
import { RowsTable } from './ImportRows'
import { TallySalesImport } from './TallySalesImport'

const PART_LABEL: Record<ImportKind, string> = { accounts: 'Ledgers → chart of accounts', customers: 'Sundry Debtors → customers', suppliers: 'Sundry Creditors → suppliers', items: 'Stock items → items', 'opening-stock': 'Opening stock by godown and batch', 'ledger-balances': 'Ledger opening balances', employees: 'Employees', units: 'Units → units of measure' }
type Bring = 'all' | 'masters'
/** What the server says a Tally file would bring in (server/src/routes/imports.ts). */
interface TallyPlan {
  tallyCompany: string; errors: string[]; warnings: string[]; branchId: string | null; balancesIn: string | null
  newGroups: { name: string }[]; newAccounts: { name: string; type: string; group: string }[]; balances: { name: string; debit: string; credit: string }[]
  customers: { name: string; existing: string | null; bills: { ref: string; date: string; amount: string }[]; advance: string }[]; suppliers: TallyPlan['customers']
  items: { name: string; existing: string | null; uom: string; packs: { uom: string; factor: number }[]; category: string; cost: string; price: string; lots: { godown: string; batch: string; qty: number; value: number }[] }[]
  units: { tally: string; uom: string; create: boolean }[]
  totals: { stockValue: string; receivables: string; payables: string; customerAdvances: string; supplierAdvances: string; ledgerDebits: string; ledgerCredits: string; difference: string }
}
type Part = { kind: ImportKind; rows: CheckedRow[] }
const num = (s: string) => Number(s)
/** The one note that belongs under the balance table, not in the list of notes. */
const isDifference = (w: string) => w.startsWith("Tally's own debits and credits differ")

/** The server's plan as the rows of each part: new ones are added, ones already here are kept as they are. */
function planParts(p: TallyPlan): Part[] {
  const row = (line: number, label: string, isNew: boolean, notes: string[]): CheckedRow => ({ line, values: {}, status: isNew ? 'new' : 'skip', label, errors: [], notes: isNew ? notes : [tx('Already here: kept as it is.'), ...notes] })
  const party = (list: TallyPlan['customers']) => list.map((c, i) => row(i + 1, c.name, !c.existing, [...c.bills.map(b => `${b.ref} · ${fmtDate(b.date)} · ${fmtAED(num(b.amount))}`), ...(num(c.advance) ? [`${tx('Advance')} ${fmtAED(num(c.advance))}`] : [])]))
  const lots = p.items.flatMap(it => it.lots.map(l => ({ it, l })))
  const parts: Part[] = [
    { kind: 'accounts', rows: p.newAccounts.map((a, i) => row(i + 1, a.name, true, [`${tx(a.type)} · ${tx(a.group)}`])) },
    { kind: 'customers', rows: party(p.customers) }, { kind: 'suppliers', rows: party(p.suppliers) },
    { kind: 'units', rows: p.units.map((u, i) => row(i + 1, u.tally === u.uom ? u.uom : `${u.tally} → ${u.uom}`, u.create, [])) },
    { kind: 'items', rows: p.items.map((x, i) => row(i + 1, x.name, !x.existing, [[x.category, x.uom, ...x.packs.map(k => `1 ${k.uom} = ${k.factor} ${x.uom}`), `${tx('Cost')} ${x.cost}`, `${tx('Price')} ${x.price}`].filter(Boolean).join(' · ')])) },
    { kind: 'opening-stock', rows: lots.map(({ it, l }, i) => row(i + 1, it.name, true, [`${l.qty} ${it.uom} · ${l.godown}${l.batch ? ` · ${l.batch}` : ''} · ${fmtAED(l.value)}`])) },
    { kind: 'ledger-balances', rows: p.balances.map((b, i) => row(i + 1, b.name, true, [num(b.debit) ? `${tx('Debit')} ${fmtAED(num(b.debit))}` : `${tx('Credit')} ${fmtAED(num(b.credit))}`])) },
  ]
  return parts.filter(x => x.rows.length)
}

/** What will be posted, as a small trial balance to hold against Tally's. */
function BalanceCheck({ plan }: { plan: TallyPlan }) {
  const k = plan.totals
  const rows: [string, number, number][] = [
    ['Stock', num(k.stockValue), 0], ['Customers owe you', num(k.receivables), 0], ['Advances paid to suppliers', num(k.supplierAdvances), 0],
    ['Bank, cash and other ledgers', num(k.ledgerDebits), num(k.ledgerCredits)], ['You owe suppliers', 0, num(k.payables)], ['Advances from customers', 0, num(k.customerAdvances)],
  ]
  const shown = rows.filter(r => r[1] || r[2]), dr = shown.reduce((s, r) => s + r[1], 0), cr = shown.reduce((s, r) => s + r[2], 0), diff = num(k.difference)
  const cell = (n: number) => <td className="num">{n ? fmtNum(n) : ''}</td>
  const why = plan.warnings.find(isDifference)
  return <div className="tally-tb" data-testid="tally-totals"><table className="dt compact-table"><thead><tr><th>{tx('Opening balances (AED)')}</th><th className="num">{tx('Debit')}</th><th className="num">{tx('Credit')}</th></tr></thead>
    <tbody>{shown.map(r => <tr key={r[0]}><td>{tx(r[0])}</td>{cell(r[1])}{cell(r[2])}</tr>)}</tbody>
    <tfoot><tr><td><b>{tx('Total')}</b> {diff ? <Badge tone="amber">{tf('Differs by {amt}', { amt: fmtAED(Math.abs(diff)) })}</Badge> : <Badge tone="green">{tx('Agrees')}</Badge>}</td><td className="num"><b>{fmtNum(dr)}</b></td><td className="num"><b>{fmtNum(cr)}</b></td></tr></tfoot></table>
    {why && <p className="small muted" data-testid="tally-why">{tallyNote(why)}</p>}</div>
}

/** How to get the file out of Tally: the settings that matter, in the order they are clicked. */
function ExportSteps() {
  return <>
    <ol className="imp-steps" data-testid="tally-how">
      <li>{tfParts('Open your company in TallyPrime. Press {key}, then choose {masters}.', { key: <kbd key="k">Alt+E</kbd>, masters: <b key="m">{tx('Masters')}</b> })}</li>
      <li>{tfParts('Press {key} (Configure) and set these four:', { key: <kbd key="k">C</kbd> })}
        <dl className="tally-set">
          {([['Type of Master', 'All Masters'], ['Export closing balance as opening balance', 'Yes'], ['Closing balance as on', tx('the day before you start in PROfixs')], ['File Format', 'XML (Data Interchange)']] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl></li>
      <li>{tfParts('Press {esc}, then {key} to export. Tally saves a file called {file} and shows its folder.', { esc: <kbd key="e">Esc</kbd>, key: <kbd key="k">E</kbd>, file: <b key="f">Master.xml</b> })}</li>
    </ol>
    <details className="imp-paste" data-testid="tally-erp9"><summary className="small">{tx('Using the older Tally.ERP 9?')}</summary>
      <p className="small">{tx('Open Gateway of Tally › Display › List of Accounts and press Alt+E. Choose XML and All Masters. If Tally offers Export Closing Balances as Opening Balances, set it to Yes. Then export.')}</p></details>
  </>
}

interface Finished { bring: Bring; parts: ImportResult[]; plan: TallyPlan | null; company: string }

export function TallyImport() {
  const { data, act, user, toast, can, serverAct, busy, prefs, branchesAllowed, navigate } = useApp(), server = SERVER
  const allowed = server ? can('settings', 'create') : can('finance', 'post') && can('inventory', 'post') && can('crm', 'create')
  const [file, setFile] = useState<{ name: string; xml: string; t: TallyFile } | null>(null)
  const [bring, setBring] = useState<Bring>('all')
  const branches = data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branch, setBranch] = useState(prefs.branch !== 'all' ? prefs.branch : branches[0]?.id ?? '')
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [opt, setOpt] = useState<ImportOptions>(() => ({ ...defaultOptions(data), date: today() }))
  const [plan, setPlan] = useState<TallyPlan | null>(null)
  const [checking, setChecking] = useState(false)
  const [open, setOpen] = useState('')
  const [done, setDone] = useState<Finished | null>(null)

  // a godown nobody mapped goes to the warehouse of the same name, else to the first one of the branch
  const o = useMemo(() => ({ ...opt, wh: (data.warehouses.find(w => w.branchId === branch && !w.subcontractor) ?? data.warehouses[0])?.id ?? '' }), [opt, data.warehouses, branch])
  const t = file?.t ?? null
  const map = useMemo(() => Object.fromEntries((t?.godowns ?? []).map(g => [g, chosen[g] ?? guessWarehouse(data, g, o.wh)])), [t, chosen, data, o.wh])
  const body = useMemo(() => (file ? { xml: file.xml, bring, date: o.date, godownMap: map, ...(o.wh ? { defaultWh: o.wh } : {}), ...(branch ? { branchId: branch } : {}) } : null), [file, bring, o.date, o.wh, map, branch])

  const read = (xml: string, name: string) => {
    try { setFile({ name, xml, t: readTally(xml, data) }); setDone(null); setPlan(null); setChosen({}); setOpen(''); window.scrollTo({ top: 0 }) } catch (e) { toast('err', tx((e as Error).message)) }
  }
  // Tally writes its XML in UTF-16 (Unicode) by default, sometimes in UTF-8
  const onFile = async (f?: File) => {
    if (!f) return
    const b = new Uint8Array(await f.arrayBuffer())
    const enc = b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : (b[0] === 0xff && b[1] === 0xfe) || b[1] === 0 ? 'utf-16le' : 'utf-8'
    read(new TextDecoder(enc).decode(b), f.name)
  }
  const restart = () => { setFile(null); setPlan(null); setDone(null) }

  const built = useMemo(() => (t && !server ? tallyParts(t, data, map) : null), [t, server, data, map])
  const demo = useMemo(() => (built ? previewBundle(data, built.parts, o, user.id) : null), [built, data, o, user.id])
  useEffect(() => {
    if (!server || !body) return
    let live = true
    setChecking(true)
    api<TallyPlan>('POST', '/import/tally/preview', body).then(x => { if (live) setPlan(x) }, e => { if (live) { setPlan(null); toast('err', (e as Error).message) } }).finally(() => { if (live) setChecking(false) })
    return () => { live = false }
  }, [server, body, data, toast])

  const parts: Part[] | null = useMemo(() => (server ? plan && planParts(plan) : demo?.checks.filter(c => c.rows.length) ?? null), [server, plan, demo])
  const errs = server ? plan?.errors ?? [] : demo?.error ? [demo.error] : []
  const warns = server ? plan?.warnings.filter(w => !isDifference(w)) ?? [] : built?.summary.skipped.length ? [`${tx('Left out')}: ${built.summary.skipped.join('; ')}.`] : []
  const count = (...s: CheckedRow['status'][]) => parts?.reduce((n, c) => n + c.rows.filter(r => s.includes(r.status)).length, 0) ?? 0
  const ready = count('new', 'update'), bad = count('error')
  // a second import with balances has rows of its own even when every master is here already
  const nothing = !ready && !(plan && [...plan.customers, ...plan.suppliers].some(c => c.bills.length || num(c.advance)))
  const noStock = !t?.items.some(i => i.lots.length)

  const run = async () => {
    if (!file || !parts) return
    if (server) {
      const r = await serverAct(() => api<{ importId: string }>('POST', '/import/tally', body!), () => tx('Tally data imported.'))
      if (r) { setDone({ bring, plan, company: file.t.company, parts: parts.map(c => ({ kind: c.kind, created: c.rows.filter(x => x.status === 'new').length, updated: 0, skipped: 0, failed: 0, posted: [], refs: [] })) }); setFile(null); setPlan(null); window.scrollTo({ top: 0 }) }
      return
    }
    let res: ImportResult[] = []
    if (built && act(dd => { res = runBundle(dd, built.parts, o, user.id).results }, () => tx('Tally data imported.'))) { setDone({ bring: 'all', plan: null, company: file.t.company, parts: res }); setFile(null); window.scrollTo({ top: 0 }) }
  }

  const step = done ? 2 : file ? 1 : 0
  const go = (r: Route, text: string, testid: string, main = false) => <Btn key={testid} variant={main ? 'primary' : undefined} onClick={() => navigate(r)} data-testid={testid}>{tx(text)}</Btn>
  return <>
    <div className="card pad tally-steps" data-testid="tally-steps"><DocStepper steps={['Export from Tally', 'Check', 'Done'].map((label, i) => ({ label, state: i < step || done ? 'done' : i === step ? 'current' : 'todo' }))} /></div>

    {step === 0 && <Section title={tx('1. Export from Tally')}>
      <ExportSteps />
      {allowed ? <div className="imp-actions">
        <label className="btn btn-primary"><FileUp size={15} aria-hidden /> {tx('Choose the Tally XML file')}<input type="file" accept=".xml,.txt" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} data-testid="tally-file" /></label>
        <Btn variant="ghost" onClick={() => read(sampleTallyXml(), 'Sample Tally export (Desert Rose Electricals LLC)')} data-testid="tally-sample">{tx('Try the sample Tally file')}</Btn>
        <Btn variant="ghost" icon={<Download size={15} />} onClick={() => downloadText('sample-tally-masters.xml', sampleTallyXml(), 'application/xml')}>{tx('Download the sample')}</Btn>
      </div> : <p className="small" data-testid="tally-not-allowed">{tx(server ? 'Only an administrator can import' : 'Needs a role that can post in Finance and Inventory and add customers')}.</p>}
      <p className="small muted">{tx('Nothing is saved yet: you check everything first. Past vouchers stay in Tally; post new ones here from your start date.')}</p>
    </Section>}

    {step === 1 && file && t && <Section title={<span data-testid="tally-summary">{tf('2. Check: {name}', { name: t.company || file.name })}</span>} actions={<Btn size="sm" variant="ghost" icon={<ArrowLeft size={14} />} onClick={restart} data-testid="tally-back">{tx('Choose another file')}</Btn>}>
      <div className="toolbar slim imp-opts tally-opts">
        {server && <div className="tf"><span>{tx('Bring in')}</span><div className="seg" role="group" aria-label={tAttr('Bring in')}>{(['all', 'masters'] as const).map(b => <button key={b} type="button" className={bring === b ? 'on' : ''} aria-pressed={bring === b} onClick={() => setBring(b)} data-testid={`tally-bring-${b}`}>{tx(b === 'all' ? 'Masters and balances' : 'Masters only')}</button>)}</div></div>}
        {bring === 'all' && <label className="tf"><span>{tx('Start date in PROfixs')}<FieldHelp label="Start date in PROfixs" hkey="start-date-in-profixs" text={FIELD_HELP['start-date-in-profixs']} /></span><input type="date" value={o.date} max={today()} onChange={e => setOpt({ ...opt, date: e.target.value })} data-testid="tally-date" /></label>}
        {bring === 'all' && server && <label className="tf"><span>{tx('Branch for the balances')}</span><MasterSelect kind="branch" newOnServer noOpen value={branch} onChange={setBranch} testid="tally-branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></label>}
        {!server && <label className="tf"><span>{tx('Records already here')}</span><select value={opt.mode} onChange={e => setOpt({ ...opt, mode: e.target.value as ImportOptions['mode'] })}><option value="upsert">{tx('Update them from Tally')}</option><option value="new-only">{tx('Leave them as they are')}</option></select></label>}
      </div>
      {bring === 'masters' && <p className="small muted" data-testid="tally-masters-note">{tx('Customers, suppliers, ledgers, units and items come in now, with no amounts. On your start date export again and bring in Masters and balances.')}</p>}
      {bring === 'all' && !noStock && <div className="tally-godowns" data-testid="tally-godowns"><b className="small">{tx('Where does the stock of each Tally godown go?')}</b>
        {t.godowns.map(g => <label key={g}><span>{g}</span><MasterSelect kind="warehouse" newOnServer noOpen value={map[g] ?? ''} onChange={v => setChosen(m => ({ ...m, [g]: v }))} aria-label={tf('Warehouse for {name}', { name: g })} testid={`tally-godown-${g}`}>{data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></label>)}</div>}
      {checking && !plan && <p className="small muted" data-testid="tally-checking">{tx('Checking the file…')}</p>}
      {errs.length > 0 && <div className="callout warn tally-err" data-testid="tally-error"><b>{tx('Fix this first')}</b><ul>{errs.map(e => <li key={e}>{tallyNote(e)}</li>)}</ul></div>}
      {plan && bring === 'all' && !plan.balancesIn && <BalanceCheck plan={plan} />}
      {warns.length > 0 && <details className="callout tally-notes" open={warns.length <= 4} data-testid="tally-notes"><summary><b>{tf('Good to know ({n})', { n: warns.length })}</b></summary><ul>{warns.map(w => <li key={w} data-testid="tally-warning">{tallyNote(w)}</li>)}</ul></details>}
      {parts && <>
        <p className="small muted tally-tap">{tx('Click a line to see what is in it.')}</p>
        <div className="imp-parts" data-testid="tally-parts">{parts.map(c => {
          const bills = plan && (c.kind === 'customers' ? plan.customers : c.kind === 'suppliers' ? plan.suppliers : []).reduce((s, x) => s + x.bills.length, 0)
          const n = (s: CheckedRow['status']) => c.rows.filter(r => r.status === s).length, id = c.kind
          return <div key={id} className="imp-part card">
            <button className="imp-part-head" onClick={() => setOpen(x => (x === id ? '' : id))} aria-expanded={open === id} data-testid={`tally-part-${id}`}>
              <b>{tx(PART_LABEL[id])}</b><span>{n('new') > 0 && <Badge tone="green">{tf('{n} new', { n: n('new') })}</Badge>} {!!bills && <Badge tone="green">{bills === 1 ? tx('1 open bill') : tf('{n} open bills', { n: bills })}</Badge>} {n('update') > 0 && <Badge tone="blue">{tf('{n} to update', { n: n('update') })}</Badge>} {n('skip') > 0 && <Badge>{tf('{n} already here', { n: n('skip') })}</Badge>} {n('error') > 0 && <Badge tone="red">{tf('{n} with errors', { n: n('error') })}</Badge>}</span>
            </button>
            {(open === id || n('error') > 0) && <RowsTable rows={open === id ? c.rows : c.rows.filter(r => r.status === 'error')} testid={`tally-rows-${id}`} />}
          </div>
        })}</div></>}
      <div className="imp-actions">
        <Btn variant="primary" disabled={!parts || nothing || !allowed || errs.length > 0 || busy || checking} onClick={() => void run()} data-testid="tally-run">{bad ? tf('Import, leave out {n} with errors', { n: bad }) : tx(bring === 'all' ? 'Import masters and balances' : 'Import masters')}</Btn>
        {busy && parts && <span className="small muted" role="status" data-testid="tally-busy">{tx('Importing… A large company takes a few minutes. Keep this page open.')}</span>}
        {parts && nothing && !errs.length && <span className="small muted">{tx('Everything in this file is already here.')}</span>}
      </div>
    </Section>}

    {step === 2 && done && <Section title={tx('3. Done')}>
      <div className="tally-done" data-testid="tally-done">
        <p className="imp-done"><CheckCircle2 size={18} aria-hidden /> <b>{done.company ? tf('{name} is in PROfixs.', { name: done.company }) : tx('Tally data imported.')}</b></p>
        <ul className="plain tally-added">{done.parts.filter(r => r.created || r.updated).map(r => <li key={r.kind}>{tx(importDef(r.kind).label)}: {tf('{n} added', { n: r.created })}{r.updated ? `, ${tf('{n} updated', { n: r.updated })}` : ''}</li>)}</ul>
        {done.plan && done.bring === 'all' && <BalanceCheck plan={done.plan} />}
        <p className="small">{tx(done.bring === 'all' ? 'Open the Trial Balance and compare it with Tally’s on the same day. The stock, customers and suppliers should agree too.' : 'On your start date, export from Tally again and bring in Masters and balances. What is here already is not added twice.')}</p>
      </div>
      <div className="imp-actions">
        {done.bring === 'all' ? [go({ module: 'finance', page: 'trial-balance' }, 'Open Trial Balance', 'tally-open-tb', true), go({ module: 'finance', page: 'balances' }, 'Customer Balances', 'tally-open-balances'), go({ module: 'inventory', page: 'stock' }, 'Stock by Location', 'tally-open-stock')]
          : [go({ module: 'crm', page: 'customers' }, 'Customers', 'tally-open-customers', true), go({ module: 'inventory', page: 'items' }, 'Items', 'tally-open-items')]}
        <Btn variant="ghost" onClick={restart} data-testid="tally-again">{tx('Import another file')}</Btn>
      </div>
    </Section>}

    {SERVER && step !== 1 && <TallySalesImport />}
  </>
}
