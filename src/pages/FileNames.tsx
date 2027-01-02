/* Settings, Print Templates (2 Jan): what the file of a saved, printed or sent document is called. The company ticks the parts,
   puts them in order and picks what stands between them; the example shows the name as it will be. */
import { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Btn, Field, Section } from '../components/ui'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { today } from '../lib/util'
import { fileNamingOnServer } from '../lib/server'
import { NAME_PARTS, PART_LABEL, STANDARD_NAMING, docFile, namingOf, type FileNaming, type NamePart, type NameSep } from '../lib/fileName'

const SEP_LABEL: [NameSep, string][] = [[' - ', 'Dash with spaces'], ['-', 'Dash'], ['_', 'Underscore'], [' ', 'Space']]
const same = (a: FileNaming, b: FileNaming) => a.sep === b.sep && a.parts.join() === b.parts.join()

export function FileNames() {
  const { idx, can, busy, server, serverAct, act } = useApp()
  const c = idx.data.company, admin = can('settings', 'create'), saved = namingOf(c)
  const [own, setOwn] = useState<FileNaming | null>(null)
  const n = own ?? saved
  // the ticked parts in their order, then the rest
  const [rest, setRest] = useState<NamePart[]>(() => NAME_PARTS.filter(p => !saved.parts.includes(p)))
  const list = [...n.parts, ...rest.filter(p => !n.parts.includes(p)), ...NAME_PARTS.filter(p => !n.parts.includes(p) && !rest.includes(p))]
  const tick = (p: NamePart, on: boolean) => { if (!on) setRest(r => [p, ...r.filter(x => x !== p)]); setOwn({ ...n, parts: on ? [...n.parts, p] : n.parts.filter(x => x !== p) }) }
  const move = (p: NamePart, by: -1 | 1) => { const parts = [...n.parts], i = parts.indexOf(p); [parts[i], parts[i + by]] = [parts[i + by]!, parts[i]!]; setOwn({ ...n, parts }) }
  const save = () => {
    const said = tx('Saved. New files are named this way.')
    if (server) void serverAct(() => fileNamingOnServer(n), said).then(r => { if (r) setOwn(null) })
    else if (act(d => { d.company.fileNaming = n }, said)) setOwn(null)
  }
  const party = idx.data.customers.find(x => !x.inactive)?.name ?? 'Al Noor Fit-Out LLC'
  const example = `${docFile({ name: c.name, fileNaming: n }, { no: 'INV-0042', party, type: 'Tax Invoice', date: today() })}.pdf`
  return <Section title="File names" className="fn-card">
    <p className="small muted">{tx('The name a document gets when it is saved as PDF or HTML, printed to PDF, emailed or sent on WhatsApp.')}</p>
    <div className="fn">
      <ul className="fn-parts" aria-label={tx('Parts of the file name')}>{list.map(p => { const i = n.parts.indexOf(p), on = i >= 0, name = tx(PART_LABEL[p])
        return <li key={p} data-testid={`fn-${p}`}>
          <label className="check"><input type="checkbox" checked={on} disabled={!admin || busy || p === 'no'} onChange={e => tick(p, e.target.checked)} data-testid={`fn-on-${p}`} /> <span>{name}{p === 'no' && <small className="muted"> {tx('(always in the name)')}</small>}</span></label>
          {admin && on && n.parts.length > 1 && <span className="fn-move">
            <button type="button" className="icon-btn" disabled={busy || i === 0} title={tx('Move up')} aria-label={tf('Move {name} up', { name })} onClick={() => move(p, -1)} data-testid={`fn-up-${p}`}><ArrowUp size={16} /></button>
            <button type="button" className="icon-btn" disabled={busy || i === n.parts.length - 1} title={tx('Move down')} aria-label={tf('Move {name} down', { name })} onClick={() => move(p, 1)} data-testid={`fn-down-${p}`}><ArrowDown size={16} /></button></span>}
        </li> })}</ul>
      <div className="fn-side">
        <Field label="Between the parts"><select value={n.sep} disabled={!admin || busy} onChange={e => setOwn({ ...n, sep: e.target.value as NameSep })} data-testid="fn-sep">{SEP_LABEL.map(([v, l]) => <option key={v} value={v}>{tx(l)}</option>)}</select></Field>
        <div className="fn-example"><small className="muted">{tx('Example')}</small><b dir="ltr" data-testid="fn-example">{example}</b></div>
        {admin && <div className="fn-acts">
          {!same(n, saved) && <Btn variant="primary" disabled={busy} onClick={save} data-testid="fn-save">Save</Btn>}
          {!same(n, saved) && <Btn disabled={busy} onClick={() => setOwn(null)} data-testid="fn-undo">Undo changes</Btn>}
          {!same(n, STANDARD_NAMING) && <Btn disabled={busy} onClick={() => setOwn(STANDARD_NAMING)} data-testid="fn-standard">Use the standard name</Btn>}</div>}
      </div>
    </div>
    <p className="small muted">{tx('A document with no customer or supplier, such as a journal, leaves the name out. Statements, reminders and payslips keep their own words and date.')}</p>
  </Section>
}
