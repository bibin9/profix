import { useRef, useState } from 'react'
import './ItemPicture.css'
import { ImagePlus, RefreshCw, Trash2, Undo2 } from 'lucide-react'
import { useApp } from '../lib/store'
import type { Index } from '../lib/engine'
import type { Item } from '../lib/types'
import type { ReactNode } from 'react'
import type { Col, Row } from './DataTable'
import { AsideBlock, Modal } from './ui'
import { t } from '../lib/i18n'

/*
 * Item pictures (BRD v1.2, BR-59 to BR-61), server mode only. The user picks their own photo (JPG, PNG or WebP, up to
 * 10 MB); the browser makes a preview of at most 1600 px and a thumbnail of at most 160 px from it, which also leaves
 * the camera's hidden data behind, and the server checks both again. A variant with no picture of its own shows its
 * product family's. Lists and reports show thumbnails only when an administrator has switched that on.
 */
export const PICTURE_ACCEPT = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
export const PICTURE_MAX_FILE = 10 * 1024 * 1024
const MAX_PX = 1600, THUMB_PX = 160, MAX_BYTES = 2 * 1024 * 1024

/** The picture an item shows: its own, else its family's. */
export const pictureOf = (it: Pick<Item, 'pictureId' | 'familyPictureId'> | undefined) => it?.pictureId ?? it?.familyPictureId
export const pictureUrl = (id: string, thumb = false) => `/api/item-pictures/${encodeURIComponent(id)}${thumb ? '?size=thumb' : ''}`
/** Whether item lists and reports show pictures (the administrator's company setting, BR-61). */
export function usePicturesShown() {
  const { server, idx } = useApp()
  return !!server && !!idx.data.company.itemPicturesInReports
}

export interface NewPicture { fileName: string; picture: string; thumb: string; width: number; height: number }
const dataBytes = (u: string) => Math.floor((u.length - u.indexOf(',') - 1) * 3 / 4)
async function decodeImage(f: File): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try { const b = await createImageBitmap(f); return { img: b, w: b.width, h: b.height, done: () => b.close() } } catch { /* fall back to an <img> below */ }
  }
  const url = URL.createObjectURL(f)
  try {
    const el = new Image()
    await new Promise<void>((res, rej) => { el.onload = () => res(); el.onerror = () => rej(new Error('decode')); el.src = url })
    return { img: el, w: el.naturalWidth, h: el.naturalHeight, done: () => URL.revokeObjectURL(url) }
  } catch (e) { URL.revokeObjectURL(url); throw e }
}
function draw(src: CanvasImageSource, w: number, h: number, max: number, quality: number) {
  const k = Math.min(1, max / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
  const g = c.getContext('2d')!
  // a transparent PNG goes on white, as it prints
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, 0, 0, c.width, c.height)
  return { url: c.toDataURL('image/jpeg', quality), width: c.width, height: c.height }
}
/** The preview and thumbnail made from the user's photo; a readable message when it is not one we take. */
export async function makePicture(f: File): Promise<NewPicture> {
  if (!/\.(jpe?g|png|webp)$/i.test(f.name) || (f.type && !/^image\/(jpeg|png|webp)$/.test(f.type))) throw new Error(t('Choose a JPG, PNG or WebP picture.'))
  if (f.size > PICTURE_MAX_FILE) throw new Error(t('The picture is larger than 10 MB. Choose a smaller photo.'))
  let d
  try { d = await decodeImage(f) } catch { throw new Error(`${f.name}: ${t('this file could not be read as a picture.')}`) }
  try {
    if (!d.w || !d.h) throw new Error(`${f.name}: ${t('this file could not be read as a picture.')}`)
    let big = draw(d.img, d.w, d.h, MAX_PX, 0.85)
    for (const [px, q] of [[MAX_PX, 0.7], [1200, 0.7], [900, 0.65]] as const) { if (dataBytes(big.url) <= MAX_BYTES) break; big = draw(d.img, d.w, d.h, px, q) }
    const th = draw(d.img, d.w, d.h, THUMB_PX, 0.8)
    return { fileName: f.name, picture: big.url, thumb: th.url, width: big.width, height: big.height }
  } finally { d.done() }
}

/** A larger preview of a picture, in a popup over the screen the user is on. */
export function PicturePreview({ id, src, title, onClose }: { id?: string; src?: string; title: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} actions={<button className="btn" onClick={onClose} data-testid="pic-preview-close">{t('Close')}</button>}>
      <div className="pic-preview" data-testid="pic-preview"><img src={src ?? pictureUrl(id!)} alt={title} /></div>
    </Modal>
  )
}

/**
 * A small thumbnail of the item's picture for a list or report cell: lazy-loaded, always the same size, and a blank
 * placeholder when the item has none, so rows never change height. A click opens the larger preview.
 */
export function ItemThumb({ sku, size = 32 }: { sku: string; size?: number }) {
  const { idx } = useApp()
  const it = idx.items.get(sku)
  const id = pictureOf(it)
  const [open, setOpen] = useState(false)
  if (!id) return <span className="item-thumb none" style={{ width: size, height: size }} aria-hidden data-testid="item-thumb-none" />
  return <>
    <button type="button" className="item-thumb" style={{ width: size, height: size }} title={t('Show picture')} aria-label={`${t('Show picture')} ${sku}`} data-testid="item-thumb"
      onClick={e => { e.stopPropagation(); setOpen(true) }} onKeyDown={e => e.stopPropagation()}>
      <img src={pictureUrl(id, true)} alt="" loading="lazy" decoding="async" width={size} height={size} />
    </button>
    {open && <span onClick={e => e.stopPropagation()}><PicturePreview id={id} title={`${sku}${it ? ` · ${it.name}` : ''}`} onClose={() => setOpen(false)} /></span>}
  </>
}

/** The thumbnail column for a list or report whose rows are single items (rows carry `sku`). A group or subtotal row
 *  (`_kind` head or sub) gets none, never one item's picture standing for many. Not exported to Excel or CSV, and left
 *  off a printout. */
export const pictureCol = (): Col => ({ key: '_pic', label: 'Picture', noSort: true, noCsv: true, cls: 'pic-col', render: (r: Row) => r.sku && (!r._kind || r._kind === 'row') ? <ItemThumb sku={String(r.sku)} /> : null })
/** The columns with the picture column after the SKU (or first) when pictures are shown and the rows are items. */
export function withPictureCol(cols: Col[], rows: Row[], shown: boolean): Col[] {
  if (!shown || cols.some(c => c.key === '_pic') || !rows.some(r => typeof r.sku === 'string' && r.sku)) return cols
  const at = cols.findIndex(c => c.key === 'sku')
  // after the SKU, never first: a grouped table writes the group's name in the first column
  const i = at >= 0 ? at + 1 : 1
  return [...cols.slice(0, i), pictureCol(), ...cols.slice(i)]
}

export type PictureChange = { kind: 'keep' } | { kind: 'remove' } | ({ kind: 'new' } & NewPicture)

/**
 * The picture on the item form: pick a photo to add or replace, remove, or undo. Nothing is sent until the item is
 * saved; a picture is optional and never stops the item from saving.
 */
export function PictureField({ item, change, onChange, disabled }: { item?: Item; change: PictureChange; onChange: (c: PictureChange) => void; disabled?: boolean }) {
  const { toast } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const current = item?.pictureId
  const family = !current && item?.familyPictureId
  const shownSrc = change.kind === 'new' ? change.picture : change.kind === 'remove' ? undefined : current ? pictureUrl(current, true) : family ? pictureUrl(family, true) : undefined
  const pick = async (files: FileList | null) => {
    const f = files?.[0]
    if (!f) return
    setBusy(true)
    try { onChange({ kind: 'new', ...await makePicture(f) }) }
    catch (e) { toast('err', (e as Error).message) }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  const status = change.kind === 'new' ? t('New picture, saved with the item.') : change.kind === 'remove' ? t('The picture will be removed when you save.')
    : current ? '' : family ? t('Shows the product family\'s picture. Add one for this variant if it looks different.') : t('No picture yet. Optional: JPG, PNG or WebP up to 10 MB.')
  return (
    <div className="pic-field" data-testid="item-picture">
      <span className={`pic-box${shownSrc ? '' : ' none'}`}>{shownSrc
        ? <button type="button" className="pic-box-btn" onClick={() => setPreview(true)} title={t('Show picture')} data-testid="item-picture-show"><img src={shownSrc} alt={t('Item picture')} /></button>
        : <ImagePlus size={22} aria-hidden />}</span>
      <div className="pic-side">
        <div className="pic-acts">
          {!disabled && change.kind !== 'remove' && <label className={`btn btn-sm${busy ? ' disabled' : ''}`} data-testid="item-picture-pick">
            {current || change.kind === 'new' ? <RefreshCw size={14} aria-hidden /> : <ImagePlus size={14} aria-hidden />} {current || change.kind === 'new' ? t('Replace picture') : t('Add picture')}
            <input ref={input} type="file" accept={PICTURE_ACCEPT} hidden disabled={busy} onChange={e => void pick(e.target.files)} data-testid="item-picture-file" /></label>}
          {!disabled && change.kind === 'keep' && current && <button type="button" className="btn btn-sm" onClick={() => onChange({ kind: 'remove' })} data-testid="item-picture-remove"><Trash2 size={14} aria-hidden /> {t('Remove picture')}</button>}
          {!disabled && change.kind !== 'keep' && <button type="button" className="link small" onClick={() => onChange({ kind: 'keep' })} data-testid="item-picture-undo"><Undo2 size={13} aria-hidden /> {t('Undo')}</button>}
        </div>
        {busy ? <p className="small muted">{t('Preparing the picture…')}</p> : status && <p className="small muted" data-testid="item-picture-status">{status}</p>}
      </div>
      {preview && shownSrc && <PicturePreview src={change.kind === 'new' ? change.picture : undefined} id={change.kind === 'new' ? undefined : (current || family) || undefined} title={item ? `${item.sku} · ${item.name}` : t('Item picture')} onClose={() => setPreview(false)} />}
    </div>
  )
}

/** The pictures of a document's items, for the cards beside the document and not in its lines, so the line grid stays compact
 *  (client, 31 Dec). Each item once; an item without a picture is left out, and with none at all there is no card. */
export function docPictures(idx: Index, lines: { sku?: string | null }[] | null | undefined): ReactNode {
  const skus = [...new Set((lines ?? []).map(l => l.sku ?? ''))].filter(s => s && pictureOf(idx.items.get(s)))
  if (!skus.length) return null
  return <AsideBlock title="Item pictures"><ul className="doc-pics" data-testid="doc-pics">{skus.map(s => <li key={s}><ItemThumb sku={s} size={64} /><span className="small" title={idx.items.get(s)?.name}>{idx.items.get(s)?.name}</span></li>)}</ul></AsideBlock>
}
