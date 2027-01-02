/* Settings, Print Templates (client, 31 Dec): the company designs its own documents. Each template is a whole page: where the logo
   goes, which details are on it and in what order, the font, the colours, the columns and the words. A document type uses the
   template chosen for it here, or the standard design. The page itself is changed in the designer (TemplateDesigner). */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Copy, Eye, Pencil, Plus, Trash2 } from 'lucide-react'
import { PaperSheet } from '../components/PaperSheet'
import { Btn, Field, Modal, PageHeader, Section } from '../components/ui'
import { useApp } from '../lib/store'
import { t as tx, tf, joinList } from '../lib/i18n'
import { ALL_KINDS, DOC_KINDS, PRESETS, TEMPLATES_MAX, kindName, nameProblem, newTemplate, templateFor, usedFor, withTemplate, type PaperTemplate } from '../lib/paperTemplate'
import { companyPaper, kindPaper } from '../lib/paperView'
import { samplePaper } from '../lib/samplePaper'
import { loadTemplateFonts } from '../lib/fonts'
import { askedTemplate, forgetAsked } from '../lib/templateAsk'
import { printTemplateGoneOnServer, printTemplateOnServer, printTemplateUseOnServer } from '../lib/server'
import { FileNames } from './FileNames'
import './printTemplates.css'

const TemplateDesigner = lazy(() => import('./TemplateDesigner').then(m => ({ default: m.TemplateDesigner })))
const newId = () => `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Save, delete and choose, on the server or in the demo's own data. */
export function useTemplates() {
  const { idx, server, serverAct, act } = useApp()
  const c = idx.data.company
  return {
    save: async (t: PaperTemplate, use: string[], said: string): Promise<PaperTemplate | undefined> => {
      const next: PaperTemplate = { ...t, name: t.name.trim(), rev: (t.rev ?? 0) + 1 }
      if (server) return (await serverAct(() => printTemplateOnServer({ ...t, name: t.name.trim() }, use), said))?.paperTemplates.find(x => x.id === t.id)
      act(d => { const all = d.company.paperTemplates ?? []; d.company.paperTemplates = all.some(x => x.id === t.id) ? all.map(x => x.id === t.id ? next : x) : [...all, next]; d.company.paperUse = { ...d.company.paperUse, ...Object.fromEntries(use.map(k => [k, t.id])) } }, said)
      return next
    },
    remove: async (t: PaperTemplate) => {
      const said = tf('{name} deleted.', { name: t.name })
      if (server) return !!(await serverAct(() => printTemplateGoneOnServer(t.id), said))
      act(d => { d.company.paperTemplates = (d.company.paperTemplates ?? []).filter(x => x.id !== t.id); d.company.paperUse = Object.fromEntries(Object.entries(d.company.paperUse ?? {}).filter(([, v]) => v !== t.id)) }, said)
      return true
    },
    assign: (kinds: string[], id: string, said: string) => {
      const want = Object.fromEntries(kinds.map(k => [k, id]))
      if (server) return void serverAct(() => printTemplateUseOnServer(want), said)
      act(d => { d.company.paperUse = Object.fromEntries(Object.entries({ ...d.company.paperUse, ...want }).filter(([, v]) => v)) }, said)
    },
    list: c.paperTemplates ?? [],
  }
}

export function PrintTemplatesPage() {
  const { idx, can, busy } = useApp()
  const c = idx.data.company, admin = can('settings', 'create'), T = useTemplates()
  const [open, setOpen] = useState<string>(() => { const id = askedTemplate(); return admin && T.list.some(t => t.id === id) ? id : '' })
  useEffect(forgetAsked, [])
  const [make, setMake] = useState<{ from?: PaperTemplate; kinds: string[] } | null>(null)
  const [drop, setDrop] = useState<PaperTemplate | null>(null)
  const [look, setLook] = useState<string | null>(null)
  const standard = useMemo(() => companyPaper(c), [c])
  const quote = useMemo(() => samplePaper(idx.data, 'quotation'), [idx.data])
  // each card shows the first document its template is used for
  const cards = useMemo(() => T.list.map(t => { const used = usedFor(c, t.id); return { t, used, paper: used[0] ? samplePaper(idx.data, used[0]) : quote, s: withTemplate(standard, t) } }), [T.list, c, idx.data, quote, standard])
  useEffect(() => { void loadTemplateFonts(T.list.map(t => t.layout?.font)) }, [T.list])
  const editing = T.list.find(t => t.id === open)
  const usedWords = (used: string[]) => !used.length ? tx('Not used yet') : used.length === ALL_KINDS.length ? tx('All documents') : used.length > 3 ? tf('{list} and {n} more', { list: used.slice(0, 2).map(k => tx(kindName(k))).join(', '), n: used.length - 2 }) : joinList(used.map(k => tx(kindName(k))))
  const values = new Set(ALL_KINDS.map(k => templateFor(c, k)?.id ?? '')), one = values.size === 1 ? [...values][0] : '*'
  const standardUse = ALL_KINDS.filter(k => !templateFor(c, k))
  const said = (id: string, kinds: string[]) => { const name = T.list.find(t => t.id === id)?.name ?? tx('Standard design'); return kinds.length > 1 ? tf('Every document now uses {name}.', { name }) : tf('{doc} now uses {name}.', { doc: tx(kindName(kinds[0])), name }) }
  const options = <><option value="">{tx('Standard design')}</option>{T.list.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</>
  const shown = useMemo(() => look ? { paper: samplePaper(idx.data, look), s: kindPaper(c, look) } : null, [look, idx.data, c])
  return <div className="tp">
    <PageHeader title="Print Templates" subtitle={<span>{'Design your own documents: where the logo goes, which details are shown, the font and the colours.'}</span>}
      actions={admin && <Btn variant="primary" icon={<Plus size={16} />} disabled={busy || T.list.length >= TEMPLATES_MAX} onClick={() => setMake({ kinds: [] })} data-testid="tp-new">New template</Btn>} />
    {!admin && <p className="small muted" data-testid="tp-readonly">{tx('Only an administrator can change the templates.')}</p>}
    <div className="tp-cards" data-testid="tp-cards">
      {cards.map(({ t, used, paper, s }) => <article key={t.id} className="card tp-card" data-testid={`tp-card-${t.id}`}>
        <button type="button" className="tp-mini" disabled={!admin} onClick={() => setOpen(t.id)} aria-label={tf('Change {name}', { name: t.name })}><PaperSheet small paper={paper} s={s} /></button>
        <div className="tp-card-text"><h3 title={t.name}>{t.name}</h3><p className="small muted">{usedWords(used)}</p></div>
        {admin && <div className="tp-card-acts"><Btn size="sm" icon={<Pencil size={14} />} onClick={() => setOpen(t.id)} data-testid={`tp-edit-${t.id}`}>Edit</Btn>
          <Btn size="sm" icon={<Copy size={14} />} disabled={busy || T.list.length >= TEMPLATES_MAX} onClick={() => setMake({ from: t, kinds: [] })} data-testid={`tp-copy-${t.id}`}>Copy</Btn>
          <button type="button" className="icon-btn" title={tx('Delete')} aria-label={tf('Delete {name}', { name: t.name })} disabled={busy} onClick={() => setDrop(t)} data-testid={`tp-delete-${t.id}`}><Trash2 size={16} /></button></div>}
      </article>)}
      <article className="card tp-card" data-testid="tp-card-standard"><div className="tp-mini"><PaperSheet small paper={quote} s={standard} /></div>
        <div className="tp-card-text"><h3>{tx('Standard design')}</h3><p className="small muted">{usedWords(standardUse)}</p></div>
        <p className="tp-card-note small muted">{tx('Its look, your contact details and the QR code are changed under Customise when a document is open.')}</p></article>
    </div>
    <Section title="Template for each document">
      <div className="tp-all"><Field label="All documents"><select value={one} disabled={!admin || busy} onChange={e => T.assign(ALL_KINDS, e.target.value, said(e.target.value, ALL_KINDS))} data-testid="tp-use-all">{one === '*' && <option value="*" disabled>{tx('Different templates')}</option>}{options}</select></Field></div>
      <div className="tp-groups">{DOC_KINDS.map(g => <div key={g.group} className="tp-group"><h4>{tx(g.group)}</h4>
        {g.kinds.map(([k, name]) => <div key={k} className="tp-use"><span id={`tp-l-${k}`}>{tx(name)}</span>
          <select value={templateFor(c, k)?.id ?? ''} disabled={!admin || busy} aria-labelledby={`tp-l-${k}`} onChange={e => T.assign([k], e.target.value, said(e.target.value, [k]))} data-testid={`tp-use-${k}`}>{options}</select>
          <button type="button" className="icon-btn" title={tx('Preview')} aria-label={tf('Preview {name}', { name: tx(name) })} onClick={() => setLook(k)} data-testid={`tp-look-${k}`}><Eye size={16} /></button></div>)}</div>)}</div>
    </Section>
    <FileNames />
    {look && shown && <Modal title={tx(kindName(look))} onClose={() => setLook(null)} testid="tp-look" actions={<Btn onClick={() => setLook(null)}>Close</Btn>}><p className="small muted">{tx('A sample with made-up amounts. Your own name, logo and details are real.')}</p><div className="tp-look"><PaperSheet paper={shown.paper} s={shown.s} /></div></Modal>}
    {make && <NewTemplate from={make.from} onClose={() => setMake(null)} onMade={id => { setMake(null); setOpen(id) }} />}
    {drop && <Modal ask title={tf('Delete {name}?', { name: drop.name })} onClose={() => setDrop(null)} testid="tp-delete" actions={<>
      <Btn variant="primary" onClick={() => setDrop(null)} data-testid="tp-delete-keep" autoFocus>Keep it</Btn>
      <Btn variant="danger" disabled={busy} onClick={() => void T.remove(drop).then(done => { if (done) setDrop(null) })} data-testid="tp-delete-yes">Delete</Btn></>}>
      <p>{usedFor(c, drop.id).length ? tf('{list} will print on the standard design again.', { list: joinList(usedFor(c, drop.id).map(k => tx(kindName(k)))) }) : tx('No document uses it.')} {tx('This cannot be undone.')}</p></Modal>}
    {editing && <Suspense fallback={null}><TemplateDesigner key={editing.id} saved={editing} onClose={() => setOpen('')} /></Suspense>}
  </div>
}

function NewTemplate({ from, onClose, onMade }: { from?: PaperTemplate; onClose: () => void; onMade: (id: string) => void }) {
  const { idx, busy } = useApp()
  const T = useTemplates(), c = idx.data.company
  const [name, setName] = useState(() => { if (!from) return ''; let n = 1, x = ''; do x = `${from.name.slice(0, 50)} ${++n}`; while (nameProblem(x, T.list)); return x })
  const [preset, setPreset] = useState(PRESETS[0].id)
  const [kinds, setKinds] = useState<string[]>([])
  const [tried, setTried] = useState(false)
  const base = useMemo(() => companyPaper(c), [c]), sample = useMemo(() => samplePaper(idx.data, 'tax-invoice'), [idx.data])
  const pages = useMemo(() => PRESETS.map(p => ({ p, s: withTemplate(base, { id: p.id, ...newTemplate('', p.id, base) }) })), [base])
  const wrong = nameProblem(name, T.list)
  const save = async () => {
    setTried(true)
    if (wrong) return
    const t: PaperTemplate = { ...(from ? { ...from, name, rev: 0 } : newTemplate(name, preset, base)), id: newId() }
    const made = await T.save(t, kinds, tf('{name} saved.', { name: name.trim() }))
    if (made) onMade(t.id)
  }
  const flip = (list: string[], on: boolean) => setKinds(k => on ? [...new Set([...k, ...list])] : k.filter(x => !list.includes(x)))
  return <Modal help="settings:print-templates#Make a template" title="New template" onClose={onClose} testid="tp-new-popup" actions={<>
    <Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy} onClick={() => void save()} data-testid="tp-new-save">Save and design</Btn></>}>
    <div className="form-grid"><Field label="Template name" required hint={tried && wrong ? <span className="bad-text" role="alert">{tx(wrong)}</span> : 'For example: Invoice with logo on the right'}><input autoFocus maxLength={60} value={name} onChange={e => setName(e.target.value)} data-testid="tp-new-name" /></Field></div>
    {from ? <p className="small muted">{tf('It starts as a copy of {name}.', { name: from.name })}</p> : <fieldset className="tp-pick"><legend>{tx('Start from')}</legend><div className="tp-presets">{pages.map(({ p, s }) =>
      <label key={p.id} className={preset === p.id ? 'tp-preset on' : 'tp-preset'}>
        <span className="tp-mini"><PaperSheet small paper={sample} s={s} /></span><span className="tp-preset-name"><input type="radio" name="tp-preset" checked={preset === p.id} onChange={() => setPreset(p.id)} data-testid={`tp-preset-${p.id}`} /><b>{tx(p.name)}</b></span><small>{tx(p.about)}</small></label>)}</div></fieldset>}
    <fieldset className="tp-pick"><legend>{tx('Use it for')}</legend>
      <label className="check"><input type="checkbox" checked={kinds.length === ALL_KINDS.length} onChange={e => flip(ALL_KINDS, e.target.checked)} data-testid="tp-kind-all" /> <b>{tx('All documents')}</b></label>
      <div className="tp-groups">{DOC_KINDS.map(g => <div key={g.group} className="tp-group"><h4>{tx(g.group)}</h4>{g.kinds.map(([k, label]) => <label key={k} className="check"><input type="checkbox" checked={kinds.includes(k)} onChange={e => flip([k], e.target.checked)} data-testid={`tp-kind-${k}`} /> {tx(label)}</label>)}</div>)}</div>
      <p className="small muted">{tx('You can change this at any time.')}</p></fieldset>
  </Modal>
}
