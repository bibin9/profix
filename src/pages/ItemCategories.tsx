import { useState } from 'react'
import { Plus, Search, Trash2, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { catAttrNewOnServer, catAttrUpdateOnServer, catDeleteOnServer, catNewOnServer, catUpdateOnServer, type CatAttrIn } from '../lib/server'
import { catNodes, effectiveAttrs, itemsToReview, subtreeIds, treeOrder } from '../lib/catalogue'
import type { CatAttr, CatNode } from '../lib/types'
import { Btn, Field, Modal, Section } from '../components/ui'
import { t as tx, tf, tAttr } from '../lib/i18n'

/**
 * Masters › Item Categories (BR-18, BR-19): the nested category tree on the left; the one picked on the right, in the same
 * screen, to rename, move, switch off or delete, add a subcategory, and keep the attributes its items are asked for.
 * Buttons show only when the step is allowed: Delete (here and on its row in the tree, asked once) for one with no
 * items and no subcategories, Switch off for one with no active items or
 * subcategories, Switch on for an inactive one.
 */
export function CategoryTree() {
  const { idx, serverAct, openDrawer } = useApp()
  const d = idx.data
  const all = catNodes(d)
  const canEdit = !!d.catalogue?.canEdit
  const [sel, setSel] = useState<string | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState<{ parentId: string | null; name: string } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [attr, setAttr] = useState<(CatAttrIn & { id?: string; optionsText: string }) | null>(null)
  const [deleting, setDeleting] = useState<CatNode | null>(null)
  const [showOff, setShowOff] = useState(false)
  // 20 Dec: search the tree. A category is found by any part of its name ("ball" finds Ball Pen); several words can be spread
  // over its path, in any order ("pen ball"). The categories above a match stay, opened, so it shows where it sits.
  const [q, setQ] = useState('')
  const shown = (n: CatNode) => showOff || n.active || n.id === sel
  const found = (() => {
    const s = q.trim().toLowerCase()
    if (!s) return null
    const words = s.split(/\s+/).filter(Boolean)
    const hit = (n: CatNode) => { const name = n.name.toLowerCase(), path = n.path.toLowerCase(); return name.includes(s) || (words.length > 1 && words.every(w => path.includes(w)) && words.some(w => name.includes(w))) }
    const byId = new Map(all.map(n => [n.id, n]))
    const matched = all.filter(n => shown(n) && hit(n))
    const keep = new Set<string>()
    for (const m of matched) { let n: CatNode | undefined = m; while (n && !keep.has(n.id)) { keep.add(n.id); n = n.parentId ? byId.get(n.parentId) : undefined } }
    return { matched: new Set(matched.map(n => n.id)), keep }
  })()
  const total = all.filter(shown).length
  const cur = all.find(n => n.id === sel) ?? null
  const kids = (p: string | null) => all.filter(n => n.parentId === p && shown(n) && (!found || found.keep.has(n.id))).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
  const review = itemsToReview(d)
  const subCount = (id: string) => { const ids = subtreeIds(all, id); return d.items.filter(i => i.catId && ids.includes(i.catId)).length }
  // 22 Dec: what stops a delete: items filed in it, switched-off ones included (the server counts those too), and subcategories
  const under = (n: CatNode) => ({ items: Math.max(n.items, d.items.filter(i => i.catId === n.id).length), subs: all.filter(k => k.parentId === n.id).length })
  const empty = (n: CatNode) => { const u = under(n); return !u.items && !u.subs }
  const whyNot = (n: CatNode) => { const u = under(n)
    return u.items && u.subs ? tf("Can't delete: it has items ({items}, inactive ones included) and subcategories ({subs}). Move or delete them first.", u)
      : u.items ? tf("Can't delete: it has items ({items}, inactive ones included). Move them to another category first.", u) : tf("Can't delete: it has subcategories ({subs}). Delete or move them first.", u) }
  const remove = (n: CatNode) => { setDeleting(null); void serverAct(() => catDeleteOnServer(n.id), tf('{name} deleted.', { name: n.path })).then(r => { if (r && sel === n.id) setSel(n.parentId) }) }
  const add = () => adding?.name.trim() && void serverAct(() => catNewOnServer(adding.name, adding.parentId), (r: CatNode) => `${r.path} added.`).then(r => { if (r) { setAdding(null); setSel(r.id); if (r.parentId) setOpen(o => ({ ...o, [r.parentId!]: true })) } })
  const update = (n: CatNode, ch: { name?: string; parentId?: string | null; active?: boolean }, ok: string) => void serverAct(() => catUpdateOnServer(n, ch), ok).then(r => { if (r) { setRenaming(null); setMoving(null) } })
  const saveAttr = () => {
    if (!attr || !cur) return
    const body: CatAttrIn = { name: attr.name, unit: attr.unit, kind: attr.kind, options: attr.kind === 'list' ? [...new Set(attr.optionsText.split(',').map(o => o.trim()).filter(Boolean))] : [], required: attr.required, filterable: attr.filterable }
    const was = attr.id ? (d.catalogue?.attributes ?? []).find(a => a.id === attr.id) : undefined
    void serverAct(() => was ? catAttrUpdateOnServer(was, body) : catAttrNewOnServer(cur.id, body), `${body.name} ${was ? 'saved' : 'added'}.`).then(r => { if (r) setAttr(null) })
  }

  const Row = ({ n, depth }: { n: CatNode; depth: number }) => {
    const ch = kids(n.id)
    const isOpen = found ? true : open[n.id] ?? depth < 1
    return <>
      <li className={`cat-row${sel === n.id ? ' on' : ''}${n.active ? '' : ' muted'}${found?.matched.has(n.id) ? ' found' : ''}`} style={{ paddingInlineStart: depth * 18 }} data-testid={`cat-${n.path}`}>
        {ch.length && !found ? <button className="icon-btn small" aria-label={isOpen ? `Fold ${n.name}` : `Open ${n.name}`} aria-expanded={isOpen} onClick={() => setOpen(o => ({ ...o, [n.id]: !isOpen }))}>{isOpen ? '▾' : '▸'}</button> : <span className="cat-leaf" aria-hidden="true">·</span>}
        <button className="link" onClick={() => setSel(n.id)} aria-pressed={sel === n.id}>{n.name}</button>
        <span className="muted small"> {subCount(n.id)} item{subCount(n.id) === 1 ? '' : 's'}{n.active ? '' : ' · inactive'}</span>
        {canEdit && empty(n) && <button className="icon-btn small cat-del" onClick={() => setDeleting(n)} aria-label={tf('Delete {name}', { name: n.path })} title={tx('Delete')} data-testid={`cat-del-${n.path}`}><Trash2 size={14} aria-hidden /></button>}
      </li>
      {isOpen && ch.map(c => <Row key={c.id} n={c} depth={depth + 1} />)}
    </>
  }
  const own = cur ? (d.catalogue?.attributes ?? []).filter(a => a.catId === cur.id) : []
  const inherited = cur ? effectiveAttrs(d, cur.id).filter(a => a.catId !== cur.id) : []
  const live = cur ? d.items.filter(i => i.catId === cur.id).length : 0
  // 27 Dec: the product families filed here, so an attribute just added can be put on them and more variants made
  const families = cur ? [...d.items, ...(d.inactiveItems ?? [])].filter(i => i.hasVariants && i.catId && subtreeIds(all, cur.id).includes(i.catId)) : []
  const activeKids = cur ? all.filter(n => n.parentId === cur.id && n.active).length : 0
  const anyKids = cur ? all.some(n => n.parentId === cur.id) : false
  const curReview = cur ? review.filter(r => { const it = d.items.find(i => i.sku === r.sku); return it?.catId && subtreeIds(all, cur.id).includes(it.catId) }) : []

  return (
    <div className="ms-two" data-testid="cat-tree-page">
      <Section title="Category tree" actions={<span className="inline-form">
        <label className="check-row inline small"><input type="checkbox" checked={showOff} onChange={e => setShowOff(e.target.checked)} data-testid="cat-show-off" /> {tx('Show inactive')}</label>
        {canEdit && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setAdding({ parentId: null, name: '' })} data-testid="cat-new-top">New category</Btn>}</span>}>
        <p className="small muted">Categories can nest as deep as needed (Stationery › Pen › Ball Pen). Brand stays a separate field on the item; size, colour and model are attributes, not levels.</p>
        {all.length > 0 && <div className="dt-tools cat-search" data-testid="cat-search-bar">
          <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ('') } }} placeholder={tx('Filter this list…')} aria-label={tx('Search categories')} data-testid="cat-search" /></label>
          {q && <button className="icon-btn small" onClick={() => setQ('')} aria-label={tx('Clear search')} data-testid="cat-search-clear"><X size={14} aria-hidden /></button>}
          {found && <span className="muted small" aria-live="polite" data-testid="cat-search-count">{found.matched.size} {tx('of')} {total}</span>}
        </div>}
        <ul className="cat-tree" data-testid="cat-tree">{kids(null).map(n => <Row key={n.id} n={n} depth={0} />)}</ul>
        {!all.length && <p className="small muted">No categories yet.</p>}
        {found && found.matched.size === 0 && <p className="small muted" data-testid="cat-search-none">No category matches “{q.trim()}”.{!showOff && all.some(n => !n.active) ? ' Tick Show inactive to search switched-off ones too.' : ''} <button className="link small" onClick={() => setQ('')}>Clear search</button></p>}
        {review.length > 0 && <p className="small warn-text" data-testid="cat-review-all">{review.length} item{review.length === 1 ? '' : 's'} lack a required attribute value. Pick a category to see them.</p>}
      </Section>
      <Section title={cur ? cur.path : 'Pick a category'} remove={cur && canEdit && empty(cur) && <Btn variant="danger" icon={<Trash2 size={15} />} onClick={() => setDeleting(cur)} data-testid="cat-delete">Delete</Btn>}>
        {!cur ? <p className="small muted">Pick a category on the left to rename, move or switch it off, add a subcategory, or set the attributes its items are asked for.</p> : <div data-testid="cat-panel">
          <p className="small muted">{live} item{live === 1 ? '' : 's'} filed here{anyKids ? `, ${subCount(cur.id) - live} in its subcategories` : ''}.{cur.active ? '' : ' Inactive: not offered for new items.'}</p>
          {canEdit && <div className="inline-form" data-testid="cat-actions">
            {cur.active && <Btn size="sm" onClick={() => setAdding({ parentId: cur.id, name: '' })} data-testid="cat-new-sub">Add subcategory</Btn>}
            <Btn size="sm" onClick={() => setRenaming(cur.name)} data-testid="cat-rename">Rename</Btn>
            <Btn size="sm" onClick={() => setMoving(cur.parentId ?? '')} data-testid="cat-move">Move</Btn>
            {cur.active && live === 0 && activeKids === 0 && <Btn size="sm" onClick={() => update(cur, { active: false }, `${cur.path} switched off.`)} data-testid="cat-off">Switch off</Btn>}
            {!cur.active && <Btn size="sm" onClick={() => update(cur, { active: true }, `${cur.path} switched on.`)} data-testid="cat-on">Switch on</Btn>}
          </div>}
          {canEdit && cur.active && (live > 0 || activeKids > 0) && <p className="small muted" data-testid="cat-why-no-off">It cannot be switched off while it has active items or subcategories; move them first.</p>}
          {canEdit && !empty(cur) && <p className="small muted" data-testid="cat-why-no-delete">{whyNot(cur)}{!showOff && all.some(k => k.parentId === cur.id && !k.active) ? ` ${tx('Tick Show inactive to see its switched-off subcategories.')}` : ''}</p>}
          <h3 className="form-sub">Attributes items here are asked for</h3>
          <div className="table-wrap"><table className="dt compact-table" data-testid="cat-attrs"><thead><tr><th>{tx('Attribute')}</th><th>{tx('Type')}</th><th>{tx('Values')}</th><th>{tx('Required')}</th><th>{tx('Filter')}</th><th /></tr></thead>
            <tbody>
              {inherited.map(a => <tr key={a.id} className="muted"><td>{a.name}{a.unit ? ` (${a.unit})` : ''}</td><td>{a.kind}</td><td>{a.options.join(', ')}</td><td>{a.required ? 'Yes' : 'No'}</td><td>{a.filterable ? 'Yes' : 'No'}</td><td className="small">From {a.from}</td></tr>)}
              {own.map(a => <tr key={a.id} className={a.active ? undefined : 'muted'}><td>{a.name}{a.unit ? ` (${a.unit})` : ''}</td><td>{a.kind}</td><td>{a.options.join(', ')}</td><td>{a.required ? 'Yes' : 'No'}</td><td>{a.filterable ? 'Yes' : 'No'}</td>
                <td>{canEdit && <span className="inline-form">
                  <button className="btn btn-sm btn-edit" onClick={() => setAttr({ id: a.id, name: a.name, unit: a.unit, kind: a.kind, options: a.options, optionsText: a.options.join(', '), required: a.required, filterable: a.filterable })} data-testid={`cat-attr-edit-${a.name}`}>Edit</button>
                  <button className="link small" onClick={() => void serverAct(() => catAttrUpdateOnServer(a as CatAttr, { active: !a.active }), `${a.name} ${a.active ? 'switched off' : 'switched on'}.`)} data-testid={`cat-attr-toggle-${a.name}`}>{a.active ? 'Switch off' : 'Switch on'}</button></span>}</td></tr>)}
              {!inherited.length && !own.length && <tr><td colSpan={6} className="muted small">None yet.</td></tr>}
            </tbody></table></div>
          {canEdit && cur.active && <div className="inline-form"><button className="link small" onClick={() => setAttr({ name: '', unit: '', kind: 'text', options: [], optionsText: '', required: false, filterable: true })} data-testid="cat-attr-add">Add an attribute</button></div>}
          {canEdit && families.length > 0 && <div data-testid="cat-families">
            <h3 className="form-sub">{tx('Product families here')}</h3>
            <p className="small muted">{tx('A new attribute or value is not put on them by itself. Add it to a family here, with the new variants to make.')}</p>
            <ul className="small cat-families">{families.map(f => <li key={f.sku}><span>{f.sku} · {f.name}</span> <Btn size="sm" onClick={() => openDrawer({ kind: 'family-extend', sku: f.sku })} data-testid={`cat-extend-${f.sku}`}>{tx('Add attributes or variants')}</Btn></li>)}</ul>
          </div>}
          {curReview.length > 0 && <>
            <h3 className="form-sub">Items to review</h3>
            <p className="small muted">These items were saved before a required attribute was added. They still work; open one to fill it in.</p>
            <ul className="small" data-testid="cat-review">{curReview.slice(0, 50).map(r => <li key={r.sku}><button className="link small" onClick={() => openDrawer({ kind: 'item', sku: r.sku })}>{r.sku} · {r.name}</button> <span className="muted">needs {r.missing.join(', ')}</span></li>)}</ul>
          </>}
        </div>}
      </Section>
      {adding && <Modal help="inventory:categories#Add a category or subcategory" title={adding.parentId ? `New subcategory under ${all.find(n => n.id === adding.parentId)?.path}` : 'New category'} onClose={() => setAdding(null)} actions={<>
        <Btn onClick={() => setAdding(null)}>Cancel</Btn><Btn variant="primary" disabled={!adding.name.trim()} onClick={add} data-testid="cat-add-save">Add</Btn></>}>
        <Field label="Name" required><input autoFocus value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} data-testid="cat-add-name" /></Field>
      </Modal>}
      {deleting && <Modal ask title={tf('Delete {name}?', { name: deleting.path })} onClose={() => setDeleting(null)} actions={<>
        <Btn variant="primary" onClick={() => setDeleting(null)} data-testid="cat-delete-keep" autoFocus>Keep it</Btn>
        <Btn variant="danger" onClick={() => remove(deleting)} data-testid="cat-delete-yes">Delete</Btn></>}>
        <p>{tf('Nothing uses {name}, so it can be deleted. This cannot be undone; the audit trail keeps a note of it.', { name: deleting.path })}</p>
      </Modal>}
      {renaming !== null && cur && <Modal title={`Rename ${cur.path}`} onClose={() => setRenaming(null)} actions={<>
        <Btn onClick={() => setRenaming(null)}>Cancel</Btn><Btn variant="primary" disabled={!renaming.trim()} onClick={() => update(cur, { name: renaming }, `Renamed to ${renaming.trim()}.`)} data-testid="cat-rename-save">Save</Btn></>}>
        <Field label="Name" required hint="Items stay in it; reports show the new name"><input autoFocus value={renaming} onChange={e => setRenaming(e.target.value)} data-testid="cat-rename-name" /></Field>
      </Modal>}
      {moving !== null && cur && <Modal title={`Move ${cur.path}`} onClose={() => setMoving(null)} actions={<>
        <Btn onClick={() => setMoving(null)}>Cancel</Btn><Btn variant="primary" onClick={() => update(cur, { parentId: moving || null }, `${cur.name} moved.`)} data-testid="cat-move-save">Move</Btn></>}>
        <Field label="Under" hint="Its subcategories and items move with it"><select value={moving} onChange={e => setMoving(e.target.value)} data-testid="cat-move-to">
          <option value="">{tx('Top level')}</option>
          {treeOrder(all).filter(n => !subtreeIds(all, cur.id).includes(n.id)).map(n => <option key={n.id} value={n.id}>{n.path}</option>)}
        </select></Field>
      </Modal>}
      {attr && cur && <Modal help="inventory:categories#Add a category or subcategory" title={attr.id ? `Edit ${attr.name}` : `New attribute for ${cur.path}`} onClose={() => setAttr(null)} actions={<>
        <Btn onClick={() => setAttr(null)}>Cancel</Btn><Btn variant="primary" disabled={!attr.name.trim() || (attr.kind === 'list' && !attr.optionsText.trim())} onClick={saveAttr} data-testid="cat-attr-save">Save</Btn></>}>
        <div className="form-grid flat" data-testid="cat-attr-form">
          <Field label="Name" required><input autoFocus value={attr.name} onChange={e => setAttr({ ...attr, name: e.target.value })} placeholder={tAttr('e.g. Tip size')} data-testid="cat-attr-name" /></Field>
          <Field label="Unit" hint="Optional, e.g. mm, GSM"><input value={attr.unit} onChange={e => setAttr({ ...attr, unit: e.target.value })} data-testid="cat-attr-unit" /></Field>
          <Field label="Type"><select value={attr.kind} onChange={e => setAttr({ ...attr, kind: e.target.value as CatAttr['kind'] })} data-testid="cat-attr-kind"><option value="text">Text</option><option value="number">Number</option><option value="list">Dropdown (pick from values)</option></select></Field>
          {attr.kind === 'list' && <Field label="Values" required wide hint="Separate with commas, e.g. Black, Blue, Red"><input value={attr.optionsText} onChange={e => setAttr({ ...attr, optionsText: e.target.value })} data-testid="cat-attr-options" /></Field>}
          <label className="check-row"><input type="checkbox" checked={attr.required} onChange={e => setAttr({ ...attr, required: e.target.checked })} data-testid="cat-attr-required" /> Required on new items (items already saved are listed for review)</label>
          <label className="check-row"><input type="checkbox" checked={attr.filterable} onChange={e => setAttr({ ...attr, filterable: e.target.checked })} data-testid="cat-attr-filter" /> Offer as a search filter</label>
        </div>
      </Modal>}
    </div>
  )
}
