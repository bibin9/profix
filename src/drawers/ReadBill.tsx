/* Phase 5, step 1 (23 Dec): "Read from file" on the New purchase bill form. The form fills itself from the supplier's PDF or
   photo, the file stays in view beside it and goes on the draft, and what needs a look is listed once at the top. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, FileScan } from 'lucide-react'
import { useApp } from '../lib/store'
import { ApiError } from '../lib/server'
import { aiStatusOnServer } from '../lib/assistServer'
import { t, tf } from '../lib/i18n'
import { uid } from '../lib/util'
import { fitFile, flagWords, readBillOnServer, type BillFill, type BillFlag } from '../lib/readBill'

const dataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f) })

/** The button, while it reads, and what came of a file that filled nothing in. */
export function ReadBillButton({ again, onRead }: { again: boolean; onRead: (fill: BillFill, file: File) => void }) {
  const { openDrawer } = useApp()
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<{ text: string; bill?: { id: string; no: string } } | null>(null)
  // closed while it reads: the answer is for a form that is gone
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => { aiStatusOnServer().then(s => { if (live.current) setOn(s.readBills) }, () => undefined) }, [])
  if (!on) return null
  const read = async (picked: File | undefined) => {
    if (!picked) return
    setBusy(true); setStop(null)
    try {
      const file = await fitFile(picked), r = await readBillOnServer(file.name, await dataUrl(file))
      if (!live.current) return
      if (!r.isBill) setStop({ text: r.what ? tf('This is not a supplier bill. It looks like: {what}. Nothing was filled in.', { what: r.what }) : t('This is not a supplier bill. Nothing was filled in.') })
      else if (r.fill.duplicate) setStop({ text: tf('This bill is already entered as {no}. Nothing was filled in.', { no: r.fill.duplicate.docNo }), bill: { id: r.fill.duplicate.billId, no: r.fill.duplicate.docNo } })
      else onRead(r.fill, file)
    } catch (e) { if (live.current) setStop({ text: e instanceof ApiError || e instanceof Error ? e.message : String(e) }) } finally { if (live.current) setBusy(false) }
  }
  return <div className="bfile-start">
    <label className={`btn${busy ? ' is-busy' : ''}`} aria-disabled={busy} data-testid="bill-read"><FileScan size={16} aria-hidden /> {busy ? t('Reading the bill…') : again ? t('Read another file') : t('Read from file')}
      <input type="file" accept="image/*,application/pdf" hidden disabled={busy} onChange={e => { void read(e.target.files?.[0]); e.target.value = '' }} data-testid="bill-read-file" /></label>
    {!again && !stop && <span className="small muted">{busy ? t('This can take up to a minute.') : t('Choose a PDF or take a photo of the bill. The form fills itself for you to check.')}</span>}
    {stop && <div className="callout warn" role="alert" data-testid="bill-read-stop">{stop.text} {stop.bill && <button type="button" className="link" onClick={() => openDrawer({ kind: 'bill', id: stop.bill!.id, keep: true })} data-testid="bill-read-open">{tf('Open {no}', { no: stop.bill.no })}</button>}</div>}
  </div>
}

export interface PointRow { flag: BillFlag; done: boolean; fixed: boolean; /** a value is needed before it can be ticked */ blocked: boolean }
/** Everything to look at before this bill can be submitted, each with a tick; a value corrected in the form ticks itself. */
export function BillPoints({ rows, newSupplier, onTick, onSupplier }: { rows: PointRow[]; newSupplier: BillFill['newSupplier']; onTick: (key: string, on: boolean) => void; onSupplier: (id: string) => void }) {
  const { can, data, openDrawer, picked } = useApp()
  const token = useRef<string | null>(null)
  useEffect(() => { const got = token.current ? picked[token.current] : undefined; if (got) { token.current = null; onSupplier(got) } }, [picked, onSupplier])
  const left = rows.filter(r => !r.done).length
  if (!rows.length) return <div className="callout bfile-ok" role="status" data-testid="bill-points-none"><Check size={16} aria-hidden /> {t('Everything was read and matched. Compare it with the bill, then save.')}</div>
  return <div className={`bfile-points${left ? '' : ' bfile-done'}`} data-testid="bill-points" data-left={left}>
    <div className="bfile-head" role="status">{left ? <><AlertTriangle size={16} aria-hidden /> <b>{left === 1 ? t('1 point to check before this bill can be submitted') : tf('{n} points to check before this bill can be submitted', { n: left })}</b></> : <><Check size={16} aria-hidden /> <b>{t('Every point is checked')}</b></>}</div>
    <ul>{rows.map(r => <li key={r.flag.key} className={r.done ? 'done' : ''} data-testid={`bill-point-${r.flag.code}`} data-done={r.done}>
      <label className="check"><input type="checkbox" checked={r.done} disabled={r.fixed || (r.blocked && !r.done)} onChange={e => onTick(r.flag.key, e.target.checked)} aria-label={`${t('Checked')}: ${flagWords(r.flag)}`} /> <span>{flagWords(r.flag)}</span></label>
      {r.flag.code === 'supplier_new' && !r.done && newSupplier && can('crm', 'create') && !data.company.partyPickOnly &&
        <button type="button" className="btn btn-sm" onClick={() => { const k = uid('pick'); token.current = k; openDrawer({ kind: 'party-new', type: 'suppliers', pick: k, keep: true, typed: newSupplier.name, trn: newSupplier.trn }) }} data-testid="bill-new-supplier">+ {t('New supplier')}</button>}
    </li>)}</ul>
  </div>
}

/** The supplier's own paper: each page of a PDF drawn, or the photo. */
export function BillPaper({ file }: { file: File }) {
  const box = useRef<HTMLDivElement>(null)
  const [bad, setBad] = useState(false)
  const draw = useCallback(async (on: () => boolean) => {
    const el = box.current!
    el.replaceChildren()
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) {
      const img = new Image(), url = URL.createObjectURL(file)
      img.alt = file.name; img.onload = () => URL.revokeObjectURL(url); img.onerror = () => setBad(true); img.src = url
      el.append(img); return
    }
    const pdfjs = await import('pdfjs-dist')
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
    for (let i = 1; i <= Math.min(doc.numPages, 20) && on(); i++) {
      const page = await doc.getPage(i), size = page.getViewport({ scale: 1 }), c = document.createElement('canvas')
      const viewport = page.getViewport({ scale: 1400 / size.width })
      c.width = viewport.width; c.height = viewport.height; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `${file.name}, ${i}`)
      await page.render({ canvas: c, viewport }).promise
      if (on()) el.append(c)
    }
  }, [file])
  useEffect(() => { let on = true; setBad(false); draw(() => on).catch(() => { if (on) setBad(true) }); return () => { on = false } }, [draw])
  return <figure className="bfile-paper" data-testid="bill-paper"><figcaption className="small muted">{file.name}</figcaption>
    {bad && <p className="small muted">{t('This file cannot be shown here. It is still attached.')}</p>}
    <div ref={box} className="bfile-pages" tabIndex={0} role="group" aria-label={t('The bill')} /></figure>
}
