import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { Paperclip, Upload, FileText, Trash2, Download, ExternalLink } from 'lucide-react'
import { useApp } from '../lib/store'
import { api, ApiError } from '../lib/server'
import { Section } from './ui'
import { fmtDate } from '../lib/util'
import { t, tf } from '../lib/i18n'
import { pendingHint } from '../lib/docFacts'
import { ATTACH_KINDS, kindName, fileTypeName, type AttachKind } from '../lib/attachKinds'

export type AttachDocType = 'quotation' | 'sales_order' | 'sales_invoice' | 'credit_note' | 'customer_receipt' | 'purchase_order' | 'purchase_bill' | 'goods_receipt'
  | 'supplier_payment' | 'transfer' | 'adjustment' | 'journal' | 'contra' | 'item' | 'customer' | 'supplier'
  // BRD v1.3, BR-79: the documents dropbox on the screens that had none
  | 'enquiry' | 'delivery_note' | 'purchase_return' | 'return_request'
  // BR-104 stage 3: files on a posting draft, moved to the posted document on Submit
  | 'posting_draft'
  | 'ticket'
interface Att { id: string; fileName: string; mime: string; size: number; note: string; kind?: AttachKind | null; uploadedAt: string; uploadedBy: string | null; canRemove: boolean }

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.xlsx,.xls,.docx,.doc,.csv,.txt'
const ACCEPT_EXT = ACCEPT.split(',').map(x => x.slice(1))
const MAX = 5 * 1024 * 1024
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
const readAsDataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f) })
/** Files a person may add: the types the server takes, up to 5 MB each. The rest are named in a message and left out. */
function acceptable(list: FileList | File[] | null, toast: (k: 'ok' | 'err', m: string) => void): File[] {
  return Array.from(list ?? []).filter(f => {
    if (!ACCEPT_EXT.includes(f.name.toLowerCase().split('.').pop() ?? '')) { toast('err', tf('{name} cannot be attached. Upload a PDF, a picture, Excel, Word, CSV or text file.', { name: f.name })); return false }
    if (f.size > MAX) { toast('err', `${f.name} is larger than 5 MB.`); return false }
    return true
  })
}

/** BR-79: drop files on the box, or pick them. The box lights up while files are dragged over it. */
function useDrop(onFiles: (files: FileList) => void, enabled: boolean) {
  const [over, setOver] = useState(false)
  const props = !enabled ? {} : {
    onDragOver: (e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!over) setOver(true) },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) },
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files) },
  }
  return { over, props }
}

function KindSelect({ value, onChange, testid, label }: { value: AttachKind | ''; onChange: (v: AttachKind | '') => void; testid: string; label?: string }) {
  return <select className="att-kind" value={value} onChange={e => onChange(e.target.value as AttachKind | '')} aria-label={label ?? t('Document type')} title={t('Document type (optional)')} data-testid={testid}>
    <option value="">{t('Document type (optional)')}</option>
    {ATTACH_KINDS.map(([k, n]) => <option key={k} value={k}>{t(n)}</option>)}
  </select>
}

/**
 * Supporting documents on a document or master (server mode): a supplier's invoice scan, a signed delivery note,
 * a customer's LPO. BR-79: one Documents control everywhere. Drop files on it or pick them, with an optional document
 * type; the list shows each file's name, document type, file type, size, who added it and when, with Open, Download
 * and Remove. Removing hides the file and keeps it for the audit trail. `canAdd` follows the role: without it the
 * list is view only.
 */
export function Attachments({ docType, docId, canAdd, title, testid }: { docType: AttachDocType; docId: string; canAdd: boolean; title?: string; testid?: string }) {
  const { server, toast } = useApp()
  const [list, setList] = useState<Att[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState<AttachKind | ''>('')
  const input = useRef<HTMLInputElement>(null)
  const load = useCallback(() => {
    api<Att[]>('GET', `/attachments?docType=${docType}&docId=${encodeURIComponent(docId)}`).then(setList).catch(() => setList([]))
  }, [docType, docId])
  useEffect(() => { if (server) load() }, [server, load])
  useOnRefresh(() => { if (server) load() })
  const upload = async (files: FileList | null) => {
    const ok = acceptable(files, toast)
    if (!ok.length) { if (input.current) input.current.value = ''; return }
    setBusy(true)
    try {
      for (const f of ok) {
        await api('POST', '/attachments', { docType, docId, fileName: f.name, content: await readAsDataUrl(f), ...(kind ? { kind } : {}) })
        toast('ok', `${f.name} attached.`)
      }
    } catch (e) { toast('err', e instanceof ApiError ? e.message : `Could not upload: ${(e as Error).message}`) }
    finally { setBusy(false); if (input.current) input.current.value = ''; load() }
  }
  const drop = useDrop(f => void upload(f), canAdd && !busy)
  if (!server) return null
  const remove = async (a: Att) => {
    setBusy(true)
    try { await api('POST', `/attachments/${a.id}/remove`, {}); toast('ok', `${a.fileName} removed.`) }
    catch (e) { toast('err', e instanceof ApiError ? e.message : (e as Error).message) }
    finally { setBusy(false); load() }
  }
  return (
    <Section className="att-box" title={<span data-testid={testid}>{title ? `${title}: ` : ''}{list?.length ? tf('Supporting documents ({n})', { n: list.length }) : t('Supporting documents')}</span>}
      actions={canAdd ? <><KindSelect value={kind} onChange={setKind} testid="att-kind" />
        <label className={`btn btn-sm${busy ? ' disabled' : ''}`} data-testid="att-add"><Upload size={14} aria-hidden /> {t('Upload')}
        <input ref={input} type="file" multiple accept={ACCEPT} hidden disabled={busy} onChange={e => void upload(e.target.files)} data-testid="att-file" /></label></> : undefined}>
      {canAdd && <div className={`att-drop${drop.over ? ' over' : ''}`} {...drop.props} data-testid="att-drop">
        <Paperclip size={14} aria-hidden /> {t('Drop files here, or use Upload.')} <span className="muted small">{t('PDF, picture, Excel, Word, CSV or text, up to 5 MB each.')}</span></div>}
      <div data-testid="att-list">
        {list === null ? <p className="muted small">{t('Loading…')}</p> : list.length === 0
          ? <p className="muted small" data-testid="att-empty"><Paperclip size={13} aria-hidden /> {t('No supporting documents yet.')}{canAdd ? ` ${t('Upload a PDF, image, Excel or Word file (up to 5 MB).')}` : ''}</p>
          : <table className="dt dt-stack compact-table att-table" data-testid="att-table"><thead><tr><th>{t('File')}</th><th>{t('Document type')}</th><th>{t('Type')}</th><th className="num">{t('Size')}</th><th>{t('Added by')}</th><th>{t('Added on')}</th><th /></tr></thead>
            <tbody>{list.map(a => <tr key={a.id} data-testid="att-row">
              <td className="wrap"><FileText size={14} aria-hidden /> <a href={`/api/attachments/${a.id}/file`} target="_blank" rel="noopener noreferrer" className="link" data-testid="att-open">{a.fileName}</a></td>
              <td data-testid="att-row-kind">{a.kind ? t(kindName(a.kind)) : <span className="muted">-</span>}</td>
              <td>{t(fileTypeName(a.mime))}</td>
              <td className="num">{kb(a.size)}</td>
              <td>{a.uploadedBy ?? ''}</td>
              <td>{fmtDate(String(a.uploadedAt).slice(0, 10))}</td>
              <td className="att-row-actions">
                <a className="icon-btn" href={`/api/attachments/${a.id}/file`} target="_blank" rel="noopener noreferrer" title={t('Open')} aria-label={`${t('Open')} ${a.fileName}`} data-testid="att-view"><ExternalLink size={15} /></a>
                <a className="icon-btn" href={`/api/attachments/${a.id}/file?download=1`} download={a.fileName} title={t('Download')} aria-label={`${t('Download')} ${a.fileName}`} data-testid="att-download"><Download size={15} /></a>
                {a.canRemove && <button className="icon-btn" disabled={busy} onClick={() => void remove(a)} title={t('Remove')} aria-label={`Remove ${a.fileName}`} data-testid="att-remove"><Trash2 size={15} /></button>}
              </td></tr>)}</tbody></table>}
      </div>
    </Section>
  )
}

/**
 * Supporting documents chosen while the document is still being entered (server mode): kept in the form and uploaded
 * to the document as soon as it is saved, so the customer's LPO or the supplier's invoice goes in from the same screen.
 * BR-79: drop files on it too, and give each an optional document type. The files go up once, after the save that
 * created the document, and the list is then cleared, so a second save never sends them again.
 */
export function usePendingFiles(side: 'sell' | 'buy' | 'bill' | 'party' | 'stock' | 'books' = 'sell') {
  const { server, toast } = useApp()
  const [files, setFiles] = useState<{ file: File; kind: AttachKind | '' }[]>([])
  const sent = useRef(false)
  const add = (list: FileList | null) => {
    const ok = acceptable(list, toast)
    setFiles(x => [...x, ...ok.map(file => ({ file, kind: '' as const }))])
  }
  const drop = useDrop(add, !!server)
  const picker = !server ? null : (
    <div className={`att-pending att-drop${drop.over ? ' over' : ''}`} {...drop.props} data-testid="att-pending">
      <label className="btn btn-sm" data-testid="att-pick"><Paperclip size={14} aria-hidden /> {t('Attach files')}
        <input type="file" multiple accept={ACCEPT} hidden onChange={e => { add(e.target.files); e.target.value = '' }} data-testid="att-pick-file" /></label>
      {files.length === 0 ? <span className="muted small" data-testid="att-pending-hint">{t(pendingHint(side))} {t('You can also drop files here.')}</span>
        : files.map((f, i) => <span key={i} className="att-chip" data-testid="att-pending-row"><FileText size={13} aria-hidden /> {f.file.name} <span className="muted">{kb(f.file.size)}</span>
          <KindSelect value={f.kind} onChange={v => setFiles(x => x.map((y, j) => j === i ? { ...y, kind: v } : y))} testid="att-pending-kind" label={`${t('Document type')}: ${f.file.name}`} />
          <button className="icon-btn" onClick={() => setFiles(x => x.filter((_, j) => j !== i))} aria-label={`Remove ${f.file.name}`}><Trash2 size={13} /></button></span>)}
    </div>
  )
  /** Upload what was chosen to the saved document; failures are reported and the document stays saved. */
  const uploadTo = async (docType: AttachDocType, docId: string) => {
    if (!server || !files.length || sent.current) return
    sent.current = true
    const todo = files
    setFiles([])
    let n = 0
    for (const f of todo) {
      try { await api('POST', '/attachments', { docType, docId, fileName: f.file.name, content: await readAsDataUrl(f.file), ...(f.kind ? { kind: f.kind } : {}) }); n++ }
      catch (e) { toast('err', `${f.file.name} was not attached: ${e instanceof ApiError ? e.message : (e as Error).message} Open the document and upload it again.`) }
    }
    if (n) toast('ok', `${n} supporting document${n === 1 ? '' : 's'} attached.`)
    sent.current = false
  }
  /** A file the form already has (a bill read from it), in place of the one before it. */
  const put = (file: File, instead?: File | null) => setFiles(x => [...x.filter(y => y.file !== instead), { file, kind: '' }])
  return { files: files.map(f => f.file), picker, uploadTo, put }
}

/**
 * BR-79: the documents of the delivery notes sent for an order or invoice (a delivery note has no screen of its own: it
 * is a row on its order and invoice). One note shows its list straight away; with several, pick the note.
 */
export function DeliveryNoteDocs({ notes }: { notes: { id: string; no: string }[] }) {
  const { server, can } = useApp()
  const [pick, setPick] = useState('')
  if (!server || !notes.length) return null
  const on = notes.find(n => n.id === pick) ?? notes[notes.length - 1]!
  const canAdd = can('sales', 'create') || can('sales', 'post') || can('inventory', 'create')
  return <div data-testid="dn-docs">
    {notes.length > 1 && <div className="att-dn-pick" role="group" aria-label={t('Delivery note')}>{t('Delivery note')}: {notes.map(n =>
      <button key={n.id} className={`btn btn-sm${n.id === on.id ? ' btn-primary' : ''}`} aria-pressed={n.id === on.id} onClick={() => setPick(n.id)} data-testid={`dn-docs-${n.no}`}>{n.no}</button>)}</div>}
    <Attachments key={on.id} docType="delivery_note" docId={on.id} canAdd={canAdd} title={tf('Delivery note {no}', { no: on.no })} testid="dn-docs-title" />
  </div>
}
