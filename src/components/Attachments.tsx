import { useCallback, useEffect, useRef, useState } from 'react'
import { Paperclip, Upload, FileText, Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { api, ApiError } from '../lib/server'
import { Section } from './ui'
import { fmtDate } from '../lib/util'

export type AttachDocType = 'quotation' | 'sales_order' | 'sales_invoice' | 'credit_note' | 'customer_receipt' | 'purchase_order' | 'purchase_bill' | 'goods_receipt'
  | 'supplier_payment' | 'transfer' | 'adjustment' | 'journal' | 'contra' | 'item' | 'customer' | 'supplier'
interface Att { id: string; fileName: string; mime: string; size: number; note: string; uploadedAt: string; uploadedBy: string | null; canRemove: boolean }

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.xlsx,.xls,.docx,.doc,.csv,.txt'
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
const readAsDataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f) })

/**
 * Supporting documents on a document or master (server mode): a supplier's invoice scan, a signed delivery note,
 * a customer's LPO. Add from the same screen; open, or remove (kept for the audit trail). `canAdd` follows the role.
 */
export function Attachments({ docType, docId, canAdd }: { docType: AttachDocType; docId: string; canAdd: boolean }) {
  const { server, toast } = useApp()
  const [list, setList] = useState<Att[] | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const load = useCallback(() => {
    api<Att[]>('GET', `/attachments?docType=${docType}&docId=${encodeURIComponent(docId)}`).then(setList).catch(() => setList([]))
  }, [docType, docId])
  useEffect(() => { if (server) load() }, [server, load])
  if (!server) return null
  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      for (const f of Array.from(files)) {
        if (f.size > 5 * 1024 * 1024) { toast('err', `${f.name} is larger than 5 MB.`); continue }
        await api('POST', '/attachments', { docType, docId, fileName: f.name, content: await readAsDataUrl(f) })
        toast('ok', `${f.name} attached.`)
      }
    } catch (e) { toast('err', e instanceof ApiError ? e.message : `Could not upload: ${(e as Error).message}`) }
    finally { setBusy(false); if (input.current) input.current.value = ''; load() }
  }
  const remove = async (a: Att) => {
    setBusy(true)
    try { await api('POST', `/attachments/${a.id}/remove`, {}); toast('ok', `${a.fileName} removed.`) }
    catch (e) { toast('err', e instanceof ApiError ? e.message : (e as Error).message) }
    finally { setBusy(false); load() }
  }
  return (
    <Section title={`Supporting documents${list?.length ? ` (${list.length})` : ''}`}
      actions={canAdd ? <label className={`btn btn-sm${busy ? ' disabled' : ''}`} data-testid="att-add"><Upload size={14} aria-hidden /> Upload
        <input ref={input} type="file" multiple accept={ACCEPT} hidden disabled={busy} onChange={e => void upload(e.target.files)} data-testid="att-file" /></label> : undefined}>
      <div data-testid="att-list">
        {list === null ? <p className="muted small">Loading…</p> : list.length === 0
          ? <p className="muted small" data-testid="att-empty"><Paperclip size={13} aria-hidden /> No supporting documents yet.{canAdd ? ' Upload a PDF, image, Excel or Word file (up to 5 MB).' : ''}</p>
          : list.map(a => <div key={a.id} className="wh-row" data-testid="att-row">
            <span><FileText size={14} aria-hidden /> <a href={`/api/attachments/${a.id}/file`} target="_blank" rel="noopener noreferrer" className="link" data-testid="att-open">{a.fileName}</a>
              <span className="muted small"> · {kb(a.size)} · {a.uploadedBy ?? ''} · {fmtDate(String(a.uploadedAt).slice(0, 10))}</span></span>
            {a.canRemove && <button className="icon-btn" disabled={busy} onClick={() => void remove(a)} aria-label={`Remove ${a.fileName}`} data-testid="att-remove"><Trash2 size={15} /></button>}
          </div>)}
      </div>
    </Section>
  )
}
