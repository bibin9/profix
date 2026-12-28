import { t as tx } from '../lib/i18n'
import { useRef, useState, type SelectHTMLAttributes } from 'react'
import { t, tAttr } from '../lib/i18n'
import { useApp } from '../lib/store'
import { catNewOnServer } from '../lib/server'
import { catNodes, treeOrder } from '../lib/catalogue'
import type { CatNode } from '../lib/types'
import { Btn, Field, Modal } from './ui'

const NEW = '__new__'
/**
 * The item category picker (BR-17, BR-18): every active category of the tree, shown with its full path
 * (Stationery › Pen › Ball Pen), so typing any part of it finds it. "+ New category…" opens a small popup that adds
 * one, under the category picked here by default, and picks it straight away: the form is never left.
 */
export function CategorySelect({ value, onChange, testid = 'item-cat', blank = 'Not set', ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: string; onChange: (id: string) => void; testid?: string; blank?: string | false
}) {
  const { idx, serverAct } = useApp()
  const d = idx.data
  const all = catNodes(d)
  const canEdit = !!d.catalogue?.canEdit
  const [adding, setAddingState] = useState<{ name: string; parentId: string } | null>(null)
  const selRef = useRef<HTMLSelectElement>(null)
  const setAdding = (v: { name: string; parentId: string } | null) => { setAddingState(v); if (!v) setTimeout(() => selRef.current?.focus(), 0) }
  const opts = treeOrder(all, value)
  const save = () => {
    if (!adding?.name.trim()) return
    void serverAct(() => catNewOnServer(adding.name, adding.parentId || null), (r: CatNode) => `${r.path} added to item categories.`)
      .then(r => { if (r) { setAdding(null); onChange(r.id) } })
  }
  return (
    <span className="ms-pick">
      <select {...rest} ref={selRef} value={value} data-testid={testid} title={canEdit ? tAttr('Alt+C: add a category') : undefined}
        onKeyDown={e => { if (e.altKey && e.code === 'KeyC' && canEdit) { e.preventDefault(); setAdding({ name: '', parentId: value }) } rest.onKeyDown?.(e) }}
        onChange={e => { if (e.target.value === NEW) setAdding({ name: e.target.dataset.typed?.trim() ?? '', parentId: value }); else onChange(e.target.value) }}>
        {blank !== false && <option value="">{t(blank)}</option>}
        {canEdit && <option value={NEW}>+ New category…</option>}
        {opts.map(n => <option key={n.id} value={n.id}>{n.path}{n.active ? '' : ' (inactive)'}</option>)}
      </select>
      {adding && <Modal help="inventory:categories#Add a category or subcategory" title="New category" onClose={() => setAdding(null)} actions={<>
        <Btn onClick={() => setAdding(null)}>Cancel</Btn>
        <Btn variant="primary" disabled={!adding.name.trim()} onClick={save} data-testid={`${testid}-new-save`}>Add</Btn>
      </>}>
        <div className="form-grid flat" data-testid={`${testid}-new`}>
          <Field label="Name" required><input autoFocus value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} data-testid={`${testid}-new-name`} /></Field>
          <Field label="Under" hint="Leave as Top level for a new main category">
            <select value={adding.parentId} onChange={e => setAdding({ ...adding, parentId: e.target.value })} data-testid={`${testid}-new-parent`}>
              <option value="">{tx('Top level')}</option>
              {treeOrder(all).map(n => <option key={n.id} value={n.id}>{n.path}</option>)}
            </select></Field>
        </div>
      </Modal>}
    </span>
  )
}
