import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { smallS } from '../lib/brand'
import { Download, FileCode2, Plus, Printer, SlidersHorizontal, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { markQuoteSentOnServer, paperOnServer, savePartyOnServer } from '../lib/server'
import { AGEING_LAST, AGEING_MAX, PAPER_LOOKS, PAPER_PARTS, ageingProblem, paperHtml, picturesOn, type Paper, type PaperSettings, type PartKey } from '../lib/customerPaper'
import { ContactChoices } from './ContactChoices'
import { AgeBucketPicker } from './AgeBucketPicker'
import { PaperSheet } from './PaperSheet'
import { PAPER_COLOURS } from './paperColours'
import { boundsKey, boundsOf } from '../lib/ageBuckets'
import { companyPaper, kindPaper, paperFor, embeddedFonts, onShowPaper, paperFonts, viewFile, type PaperView } from '../lib/paperView'
import { blocksOf, withTemplate } from '../lib/paperTemplate'
import { loadTemplateFonts } from '../lib/fonts'
import { askTemplate } from '../lib/templateAsk'
import { printHtml } from '../lib/printDoc'
import { paperWhatsApp } from '../lib/paperWhatsApp'
import { WhatsAppButton } from './WhatsApp'
import { htmlToPdf } from '../lib/docPdf'
import { embeddedPictures } from '../lib/itemPic'
import { downloadBytes } from '../lib/xlsx'
import { updateParty } from '../lib/engine'
import { EMIRATES } from '../lib/accounting'
import { VAT_STATUSES, documentMissing, emailProblem, partyMissing, partyProblems, partyShownName, trnProblem, vatStatusOf, vatTreatmentFor } from '../lib/partyRules'
import { t as tx, tf } from '../lib/i18n'
import type { Party, VatStatus } from '../lib/types'
import { ListSelect } from './ListSelect'
import { Btn, Field, useFocusInside } from './ui'
import { RichText } from './RichText'

/* 25 Dec: every document a customer receives opens here first, full screen: preview, PDF, HTML and print from the one
   page. The Customise panel changes how it looks; an administrator may save that for the whole company. Details
   missing on the customer are listed above the page as a reminder, and can be filled in there; no button waits for them. */

/** The viewer for the whole app: the Preview buttons open documents in it. */
export function DocumentViewerHost() {
  const [view, setView] = useState<PaperView | null>(null)
  const { idx } = useApp(), { paperTemplates, paperUse } = idx.data.company
  useEffect(() => { onShowPaper(setView); return () => onShowPaper(null) }, [])
  // the typefaces of the print templates in use, ready before the first document is printed or sent
  useEffect(() => { const used = new Set(Object.values(paperUse ?? {})); loadTemplateFonts((paperTemplates ?? []).filter(t => used.has(t.id)).map(t => t.layout?.font)) }, [paperTemplates, paperUse])
  return view && <PaperScreen key={view.file} view={view} onClose={() => setView(null)} />
}

export function PaperScreen({ view, onClose, title, toolbar, actions, waiting, testid = 'doc-view' }: { view: PaperView | null; onClose: () => void; title?: string; /** the statement's own choices, above the page */ toolbar?: ReactNode
  /** Email and WhatsApp, given the page as it is shown */ actions?: (html: () => string) => ReactNode; /** shown in place of the page while there is none */ waiting?: ReactNode; testid?: string }) {
  const { idx, can, server, serverAct, act, toast, busy, navigate } = useApp()
  const box = useRef<HTMLDivElement>(null)
  useFocusInside(box)
  useBackLayer(onClose)
  const co = idx.data.company, standard = companyPaper(co)
  // 31 Dec: each document type has the print template chosen for it in Settings, or the company's standard design. What is changed
  // here is kept for the type it was changed on, as one screen can show more than one (a statement, then a reminder)
  const [own, setOwn] = useState<{ kind: string; s: PaperSettings } | null>(null)
  const first = useMemo(() => paperFor(co, view), [co, view])
  const kind = useMemo(() => view?.make(idx.data, own?.s ?? first).kind ?? '', [view, idx.data, own, first])
  const company = kindPaper(co, kind)
  const s = useMemo<PaperSettings>(() => { const base = kindPaper(co, kind)
    if (!own) return { ...base, ageing: first.ageing }
    return own.kind === kind || !own.s.layout && !base.layout ? own.s : { ...base, ageing: own.s.ageing } }, [co, kind, own, first])
  const setS = (v: PaperSettings | ((s: PaperSettings) => PaperSettings)) => setOwn({ kind, s: typeof v === 'function' ? v(s) : v })
  const [customise, setCustomise] = useState(false)
  const [making, setMaking] = useState<'' | 'pdf' | 'html'>('')
  const paper = useMemo(() => view?.make(idx.data, s) ?? null, [view, idx.data, s])
  const customer = view?.customerId ? idx.customers.get(view.customerId) : undefined
  const missing = documentMissing(customer)
  const changed = JSON.stringify(s) !== JSON.stringify(company)
  const wa = paper && view && !actions ? paperWhatsApp(idx.data, paper, view, server) : null
  const html = () => paperHtml(paper!, s, paperFonts(s.layout?.font))
  const file = view && paper ? viewFile(idx.data, view, paper) : ''
  const save = async (as: 'pdf' | 'html') => {
    if (!paper) return
    setMaking(as)
    try {
      if (as === 'pdf') downloadBytes(`${file}.pdf`, await htmlToPdf(html(), `${paper.title[0]} ${paper.no}`), 'application/pdf')
      else downloadBytes(`${file}.html`, new TextEncoder().encode(smallS(await embeddedPictures(paperHtml(paper, s, await embeddedFonts(s.layout?.font))))), 'text/html')
      toast('ok', tf('{file} is in your downloads.', { file: `${file}.${as}` }))
    } catch { toast('err', tx('The file could not be made on this device. Use Print, then Save as PDF.')) }
    finally { setMaking('') }
  }
  // a document on a print template is designed in Settings: only the ageing periods, which every statement shares, are saved from here
  const forAll: PaperSettings = s.layout ? { ...standard, ageing: s.ageing } : s
  const canSave = can('settings', 'create') && (s.layout ? s.ageing.join() !== standard.ageing.join() : changed)
  const saveForAll = () => server ? void serverAct(() => paperOnServer(forAll), tx('Saved. Every customer document now uses this design.')) : void act(d => { d.company.paper = forAll }, tx('Saved. Every customer document now uses this design.'))
  const templates = co.paperTemplates ?? [], template = templates.find(t => t.id === s.template)
  const applyTemplate = (id: string) => { const t = templates.find(x => x.id === id), base = { ...standard, ageing: s.ageing }
    if (t) void loadTemplateFonts([t.layout?.font]); setS(t ? withTemplate(base, t) : base) }
  return createPortal(
    <div className="modal-wrap doc-view" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="doc-screen" role="dialog" aria-modal="true" aria-label={title ?? (paper ? `${paper.title[0]} ${paper.no}` : tx('Document'))} ref={box} tabIndex={-1} data-testid={testid}>
        <header className="doc-bar">
          <h2>{title ?? (paper ? `${paper.title[0]} ${paper.no}` : tx('Document'))}</h2>
          <div className="doc-acts">
            <Btn icon={<SlidersHorizontal size={16} />} aria-pressed={customise} disabled={!paper} onClick={() => setCustomise(v => !v)} data-testid="doc-customise">Customise</Btn>
            {paper && actions?.(html)}
            {/* 28 Dec: every document opened here goes to WhatsApp as the page shown; a statement brings its own button in actions */}
            {wa && <WhatsAppButton key={paper!.no} perm={wa.perm} testid="doc-wa" draft={wa.draft} pdf={html} onSent={wa.quote?.status === 'Ready to send' && server ? m => void serverAct(() => markQuoteSentOnServer(wa.quote!.id, 'whatsapp', m.to), tf('{no} marked as sent to the customer.', { no: wa.quote!.no })) : undefined} />}
            <Btn icon={<FileCode2 size={16} />} disabled={!paper || !!making} onClick={() => void save('html')} data-testid="doc-html">HTML</Btn>
            <Btn icon={<Printer size={16} />} disabled={!paper} onClick={() => printHtml(html(), paper!.kind, file)} data-testid="doc-print">Print</Btn>
            <Btn variant="primary" icon={<Download size={16} />} disabled={!paper || !!making} onClick={() => void save('pdf')} data-testid="doc-pdf">{making === 'pdf' ? 'Preparing PDF…' : 'Save PDF'}</Btn>
            <button type="button" className="icon-btn" aria-label={tx('Close')} onClick={onClose} data-testid="doc-close"><X size={18} /></button>
          </div>
        </header>
        {(toolbar || paper?.aging) && <div className="doc-tools">{toolbar}
          {/* 26 Dec: the ageing reports' own choice, on the statement itself; the same periods as under Customise */}
          {paper?.aging && !s.hide.includes('aging') && <AgeBucketPicker key={s.ageing.join()} value={boundsKey(s.ageing)} onChange={k => setS(x => ({ ...x, ageing: boundsOf(k) }))} testid="doc-age-buckets" />}</div>}
        <div className="doc-work">
          <div className="doc-desk">
            {paper && missing.length > 0 && customer && <MissingDetails key={customer.id} party={customer} close={onClose} />}
            {paper ? <PaperSheet paper={paper} s={s} testid="doc-preview" /> : waiting}
          </div>
          {customise && paper && <Customise paper={paper} s={s} set={setS} onHide={() => setCustomise(false)}
            top={(templates.length > 0 || can('settings', 'create')) && <fieldset><legend>{tx('Template')}</legend>
              {templates.length > 0 && <select value={s.template ?? ''} aria-label={tx('Template')} onChange={e => applyTemplate(e.target.value)} data-testid="doc-template"><option value="">{tx('Standard design')}</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
              {can('settings', 'create') && <button type="button" className="link small" onClick={() => { askTemplate(template?.id ?? ''); onClose(); navigate({ module: 'settings', page: 'print-templates' }) }} data-testid="doc-template-edit">{tx(template ? 'Change this template in Settings' : 'Design your own template in Settings')}</button>}</fieldset>}
            foot={<>{canSave && <Btn variant="primary" disabled={busy || !!ageingProblem(s.ageing)} onClick={saveForAll} data-testid="doc-save-all">Save for everyone</Btn>}
              {changed && <Btn onClick={() => setS(company)} data-testid="doc-reset">Undo changes</Btn>}
              <p className="small muted">{template && !canSave ? (changed ? tx('The change is on this document only.') : tx('This is the print template chosen for this document type.')) : changed ? (can('settings', 'create') ? tx('The change is on this document only until you save it for everyone.') : tx('The change is on this document only. An administrator can save a design for everyone.')) : tx('This is the design every customer document uses.')}</p></>} />}
        </div>
      </div>
    </div>, document.body)
}

function Customise({ paper, s, set, onHide, top, foot }: { paper: Paper; s: PaperSettings; set: (s: PaperSettings) => void; onHide: () => void; /** the choice of print template */ top: ReactNode; foot: ReactNode }) {
  const flip = (list: string[], k: string, on: boolean) => on ? list.filter(x => x !== k) : [...list, k]
  // only what this document has
  const has: Record<PartKey, boolean> = { logo: !!paper.seller.logo, summary: !!paper.summary, figures: !!paper.figures, words: !!paper.words, bank: !!paper.seller.bank?.trim(), qr: !!paper.qr, aging: !!paper.aging, message: !!(paper.message || !paper.office && s.message.trim()), terms: !!paper.seller.terms?.trim(), signature: !!paper.signatures?.length }
  // on a print template, only what the template has on its page
  const onPage = s.layout ? blocksOf(s.layout.rows) : null
  const cols = [...paper.cols.filter(c => c.optional).map(c => ({ key: c.key, label: c.key === 'no' ? 'Line number' : c.label })), ...(paper.details ?? [])].filter(c => !s.layout?.offCols.includes(c.key))
  const hasPics = paper.rows.some(r => r.pic)
  // the periods as typed; the page follows once they make sense
  const [days, setDays] = useState(s.ageing.map(String))
  useEffect(() => { setDays(d => d.map(Number).join() === s.ageing.join() ? d : s.ageing.map(String)) }, [s.ageing])
  const typed = (v: string[]) => { setDays(v); if (!ageingProblem(v.map(x => x.trim() ? Number(x) : NaN))) set({ ...s, ageing: v.map(Number) }) }
  const wrong = ageingProblem(days.map(x => x.trim() ? Number(x) : NaN))
  const Tick = ({ on, label, id, onChange }: { on: boolean; label: string; id: string; onChange: (on: boolean) => void }) => <label className="check"><input type="checkbox" checked={on} onChange={e => onChange(e.target.checked)} data-testid={id} /> {tx(label)}</label>
  return <aside className="doc-custom" aria-label={tx('Customise')} data-testid="doc-custom">
    <div className="doc-custom-head"><h3>{tx('Customise')}</h3><button type="button" className="icon-btn" aria-label={tx('Hide')} onClick={onHide}><X size={16} /></button></div>
    {top}
    {!s.layout && <fieldset><legend>{tx('Look')}</legend>{PAPER_LOOKS.map(([k, label]) => <label key={k} className="check"><input type="radio" name="doc-look" checked={s.look === k} onChange={() => set({ ...s, look: k })} data-testid={`doc-look-${k}`} /> {tx(label)}</label>)}</fieldset>}
    {(s.layout || s.look !== 'plain') && <fieldset><legend>{tx('Colour')}</legend><div className="doc-colours">{PAPER_COLOURS.map(c => <button key={c} type="button" style={{ background: c }} aria-label={c} aria-pressed={s.accent === c} onClick={() => set({ ...s, accent: c })} data-testid={`doc-colour-${c.slice(1)}`} />)}
      <input type="color" aria-label={tx('Your own colour')} value={s.accent} onChange={e => set({ ...s, accent: e.target.value })} data-testid="doc-colour" /></div></fieldset>}
    <fieldset><legend>{tx('Show')}</legend>
      <Tick on={s.arabic} label="Arabic beside English" id="doc-arabic" onChange={on => set({ ...s, arabic: on })} />
      {PAPER_PARTS.filter(([k]) => has[k] && (!onPage || onPage.includes(k))).map(([k, label]) => <Tick key={k} on={!s.hide.includes(k)} label={label} id={`doc-part-${k}`} onChange={on => set({ ...s, hide: flip(s.hide, k, on) })} />)}
      {hasPics && <Tick on={picturesOn(s, paper.kind)} label="Item pictures" id="doc-pictures" onChange={on => set(s.layout ? { ...s, layout: { ...s.layout, pictures: on } } : { ...s, pictures: flip(s.pictures, paper.kind, !on) })} />}</fieldset>
    {/* 2 Jan: on a print template these are parts of the page, moved in its designer */}
    {!s.layout && <ContactChoices value={s.contact} seller={paper.seller} kind={paper.kind} onChange={contact => set({ ...s, contact })} />}
    {cols.length > 0 && <fieldset><legend>{tx('Columns and details')}</legend>{cols.map(c => { const k = `${paper.kind}:${c.key}`; return <Tick key={k} on={!s.hideCols.includes(k)} label={c.label} id={`doc-col-${c.key}`} onChange={on => set({ ...s, hideCols: flip(s.hideCols, k, on) })} /> })}</fieldset>}
    {paper.aging && <fieldset data-testid="doc-ageing"><legend>{tx('Ageing periods')}</legend>
      <p className="small muted">{tx('The last day of each period, counted from the due date.')}</p>
      {wrong && <p className="small bad-text" role="alert" data-testid="doc-age-error">{tx(wrong)}</p>}
      <div className="doc-days">{days.map((v, i) => <span key={i}><input type="number" min={1} max={AGEING_LAST} aria-label={tf('Period {n} ends on day', { n: i + 1 })} value={v} onChange={e => typed(days.map((x, j) => j === i ? e.target.value : x))} data-testid={`doc-age-${i}`} />
        {days.length > 1 && <button type="button" className="icon-btn" aria-label={tf('Remove period {n}', { n: i + 1 })} onClick={() => typed(days.filter((_, j) => j !== i))} data-testid={`doc-age-remove-${i}`}><X size={14} /></button>}</span>)}
        {days.length < AGEING_MAX && <Btn size="sm" icon={<Plus size={14} />} onClick={() => typed([...days, String((Number(days[days.length - 1]) || 0) + 30)])} data-testid="doc-age-add">Add period</Btn>}</div>
      {!wrong && <p className="small" data-testid="doc-age-shows">{[...s.ageing.map((n, i) => `${(s.ageing[i - 1] ?? 0) + 1}–${n}`), tf('over {n} days', { n: s.ageing[s.ageing.length - 1] })].join(', ')}</p>}</fieldset>}
    <fieldset><legend>{tx('Closing message')}</legend><RichText rows={3} maxLength={1000} aria-label={tx('Closing message')} value={s.message} placeholder={paper.message ?? ''} onChange={message => set({ ...s, message })} data-testid="doc-message" />
      <p className="small muted">{tx('Leave it blank to keep each document’s own message.')}</p></fieldset>
    <div className="doc-custom-foot">{foot}</div>
  </aside>
}

type Details = Partial<Pick<Party, 'title' | 'firstName' | 'name' | 'contact' | 'phone' | 'email' | 'address' | 'city' | 'state' | 'country' | 'trn' | 'tradeLicenceNo' | 'freeZoneNo'>>
/** The details still missing on the customer, filled in here and saved to the customer. */
function MissingDetails({ party, close }: { party: Party; close: () => void }) {
  const { can, server, serverAct, act, openDrawer, busy } = useApp()
  const may = can('crm', 'create') || can('sales', 'create')
  const [status, setStatus] = useState<VatStatus>(vatStatusOf(party))
  const [f, setF] = useState<Details>({})
  const [tried, setTried] = useState(false)
  const next: Party = { ...party, ...f, vatStatus: status, vatTreatment: vatTreatmentFor(status, 'customers'), ...(status === 'unregistered' ? { trn: '' } : {}) }
  // a box stays while it is being filled in: what the saved record lacks, and what the VAT status chosen here needs
  // the trade licence expiry is not printed, so it does not hold a document back: the customer form and the alerts ask for it
  const asked = (p: Party) => partyMissing(p, 'customers').filter(m => m.key !== 'tradeLicenceExpiry')
  const boxes = asked({ ...party, vatStatus: status })
  const still = asked(next), wrong = partyProblems(next)[0]
  const name = partyShownName(party), who = documentMissing(party).map(m => tx(m.label)).join(', ')
  const save = () => {
    setTried(true)
    if (still.length || wrong) return
    if (server) void serverAct(() => savePartyOnServer('customers', party.id, next), r => (r as { waiting?: unknown }).waiting ? tx('The details wait for approval. The document shows them once they are approved.') : tf('Details saved on {name}. The document now shows them.', { name }))
    else act(d => updateParty(d, 'customers', party.id, next), tf('Details saved on {name}. The document now shows them.', { name }))
  }
  const box = (key: string, label: string) => {
    const k = key as keyof Details, v = String(f[k] ?? party[k as keyof Party] ?? ''), put = (x: string) => setF(o => ({ ...o, [k]: x }))
    const problem = tried && !v.trim() ? tf('Enter the {field}.', { field: k === 'trn' ? 'TRN' : tx(label).toLowerCase() }) : tried && k === 'email' ? emailProblem(v) : tried && k === 'trn' ? trnProblem(v) : ''
    const input = k === 'city' && server ? <ListSelect list="city" parent={party.country ?? 'AE'} value={v} onChange={put} testid="doc-fill-city" />
      : k === 'country' && server ? <ListSelect list="country" value={v} onChange={put} testid="doc-fill-country" />
      : k === 'title' && server ? <ListSelect list="title" value={v} onChange={put} testid="doc-fill-title" />
      : k === 'state' ? <select value={v} onChange={e => put(e.target.value)} data-testid="doc-fill-state"><option value="">{tx('Choose')}</option>{EMIRATES.map(e => <option key={e}>{e}</option>)}</select>
      : <input type={k === 'email' ? 'email' : 'text'} inputMode={k === 'phone' ? 'tel' : k === 'trn' ? 'numeric' : undefined} maxLength={k === 'trn' ? 15 : 200} value={v} onChange={e => put(e.target.value)} data-testid={`doc-fill-${k}`} />
    return <Field key={key} label={label} required wide={k === 'address'} hint={problem ? <span className="bad-text">{tx(problem)}</span> : k === 'trn' ? '15 digits, starting with 1' : undefined}>{input}</Field>
  }
  return <section className="doc-missing" role="status" data-testid="doc-missing">
    <h3>{tf('Some of {name}’s details are missing', { name })}</h3>
    <p>{tf('Missing: {list}.', { list: who })} {may ? tx('This document prints without them. Fill them in here once and they are saved on the customer.') : tx('Your role cannot change customers. Ask someone in sales to fill these in.')}</p>
    {may && <><div className="form-grid">
      {boxes.map(m => box(m.key, m.label))}
      {party.partyType !== 'individual' && (party.country ?? 'AE') === 'AE' && <Field label="VAT status" hint={status === 'unregistered' ? 'No TRN is printed for them' : undefined}><select value={status} onChange={e => setStatus(e.target.value as VatStatus)} data-testid="doc-fill-vat">{VAT_STATUSES.filter(([k]) => k !== 'outside').map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}</select></Field>}
    </div>
    {tried && !still.length && wrong && <p className="bad-text" role="alert">{tx(wrong)}</p>}
    <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="doc-fill-save">Save details</Btn>
      <button type="button" className="link small" onClick={() => { close(); openDrawer({ kind: 'party-edit', type: 'customers', id: party.id }) }} data-testid="doc-fill-full">{tx('Open the full customer form')}</button></div></>}
  </section>
}
