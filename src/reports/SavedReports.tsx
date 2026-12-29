import { useId, useState } from 'react'
import { BookOpen, ChevronDown, FileChartColumn, Folder, FolderInput, FolderOpen, Pencil, Trash2 } from 'lucide-react'
import { t as tAria, tCount, tf } from '../lib/i18n'
import { useApp } from '../lib/store'
import { Btn, Modal } from '../components/ui'
import { cx } from '../lib/util'
import { FieldLabel } from '../components/FieldHelp'
import type { ModuleId, ReportFolder } from '../lib/types'
import { builderLink, sourceById, type BuilderSpec } from './reportBuilder'
import { byFolder, foldersFor, matchSaved, mayChange, seen } from './savedReportList'
import { deleteCustomReportOnServer, deleteReportFolderOnServer, moveCustomReportOnServer, renameReportFolderOnServer } from '../lib/server'

/*
 * Report Library › Saved reports, in folders (20 Dec, round 4 of the ServiceDesk screens).
 * Each folder lists its reports; a report can be moved to another folder from its own row, and a folder renamed or
 * removed from its heading (its reports then go back to no folder). Everything happens on this one page.
 * 27 Dec: each folder is a box with its reports inside it, and its heading closes and opens it. Folders start open.
 */
type Ask = { kind: 'del-report'; r: BuilderSpec } | { kind: 'del-folder'; f: ReportFolder; n: number } | { kind: 'rename'; f: ReportFolder }

const NO_FOLDER = 'none'

export function SavedReports({ q, ok, embedded }: { q: string; ok: (m: ModuleId) => boolean; /** inside the library's own Saved reports tab, which has the heading */ embedded?: boolean }) {
  const { idx, act, user, server, serverAct } = useApp()
  const [ask, setAsk] = useState<Ask | null>(null)
  const [newName, setNewName] = useState('')
  const uid = useId()
  const [closed, setClosed] = useState<string[]>([])
  const canShare = server ? !!idx.data.reportCanShare : true
  // the offline demo keeps its old rule: the maker or the Owner may remove a saved report
  const may = (x: BuilderSpec | ReportFolder) => server ? mayChange(x, user.id, canShare) : x.createdBy === user.id || user.roleId === 'owner'
  const folders = seen(idx.data.reportFolders, user.id)
  const saved = seen(idx.data.customReports, user.id).filter(r => ok(sourceById(r.source)?.module ?? 'reports'))
  if (!saved.length && !folders.length) return null
  // a search finds a report by its own name or its folder's (25 Dec)
  const found = matchSaved(saved, folders, q)
  const groups = byFolder(found.reports, found.folders)
  const useFolders = folders.length > 0
  const by = (r: BuilderSpec) => r.createdByName ?? idx.data.users.find(u => u.id === r.createdBy)?.name ?? 'someone'

  const toggle = (id: string) => setClosed(c => c.includes(id) ? c.filter(x => x !== id) : [...c, id])
  const move = (r: BuilderSpec, folderId: string) => {
    // the folder it goes to opens, so the report is seen arriving there
    setClosed(c => c.filter(x => x !== (folderId || NO_FOLDER)))
    const f = folders.find(x => x.id === folderId)
    const said = f ? tf('Moved “{name}” to {folder}.', { name: r.name, folder: f.name }) : tf('Moved “{name}” out of its folder.', { name: r.name })
    if (server) void serverAct(() => moveCustomReportOnServer(r.id, folderId || null), said)
    else act(d => { d.customReports = (d.customReports ?? []).map(x => x.id === r.id ? { ...x, folderId: folderId || undefined } : x) }, said)
  }
  const removeReport = (r: BuilderSpec) => {
    if (server) void serverAct(() => deleteCustomReportOnServer(r.id), `Deleted “${r.name}”.`)
    else act(d => { d.customReports = (d.customReports ?? []).filter(x => x.id !== r.id) }, `Deleted “${r.name}”.`)
  }
  const removeFolder = (f: ReportFolder) => {
    const said = tf('Removed the folder {folder}. Its reports are kept, in no folder.', { folder: f.name })
    if (server) void serverAct(() => deleteReportFolderOnServer(f.id), said)
    else act(d => { d.reportFolders = (d.reportFolders ?? []).filter(x => x.id !== f.id); d.customReports = (d.customReports ?? []).map(x => x.folderId === f.id ? { ...x, folderId: undefined } : x) }, said)
  }
  const rename = (f: ReportFolder, name: string) => {
    const said = tf('Renamed the folder to {folder}.', { folder: name })
    if (server) void serverAct(() => renameReportFolderOnServer(f.id, name), said)
    else act(d => { d.reportFolders = (d.reportFolders ?? []).map(x => x.id === f.id ? { ...x, name } : x) }, said)
  }

  const row = (r: BuilderSpec) => (
    <li key={r.id} data-testid={`lib-saved-row-${r.name}`}>
      <button className="lib-item" onClick={() => builderLink(r)} data-testid={`lib-saved-${r.name}`}><FileChartColumn className="lib-item-ic" size={18} aria-hidden /><b>{r.name}</b><span className="small muted">{tAria(sourceById(r.source)?.label ?? '')} · {r.visibility === 'private' ? tAria('only you') : tf('everyone · by {name}', { name: by(r) })}</span></button>
      {r.visibility === 'private' && <span className="tag" data-testid={`lib-private-${r.name}`}>{tAria('Only me')}</span>}
      {useFolders && may(r) && <span className="lib-move" title={tAria('Move to folder')}><FolderInput size={14} aria-hidden /><span aria-hidden>{tAria('Move')}</span><select value={r.folderId && folders.some(f => f.id === r.folderId) ? r.folderId : ''} onChange={e => move(r, e.target.value)} aria-label={`${tAria('Move to folder')}: ${r.name}`} data-testid={`lib-move-${r.name}`}>
        <option value="">{tAria('No folder')}</option>{foldersFor(folders, r.visibility ?? 'global').map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></span>}
      {may(r) && <button className="icon-btn" aria-label={`${tAria('Delete')} ${r.name}`} onClick={() => server ? setAsk({ kind: 'del-report', r }) : removeReport(r)} data-testid={`lib-delete-${r.name}`}><Trash2 size={14} /></button>}
    </li>)

  return (
    <section className={embedded ? 'lib-saved lib-saved-embedded' : 'card lib-area lib-saved'} data-testid="lib-saved">
      {!embedded && <h3><BookOpen size={16} /> {tAria('Saved reports')}</h3>}
      {groups.length === 0 && <p className="small muted">{tAria('No saved report matches.')}</p>}
      {groups.map(g => {
        // reports in no folder get the same box, once there are folders to tell them from
        const f = g.folder, id = f?.id ?? NO_FOLDER, name = f?.name ?? tAria('Not in a folder')
        const boxed = !!f || useFolders
        // a search always shows what it found
        const open = !boxed || !!q.trim() || !closed.includes(id)
        const Ic = open ? FolderOpen : Folder
        return (
          <div key={id} className={cx('lib-folder', boxed && 'lib-folder-box', !f && 'lib-folder-loose')} data-testid={f ? `lib-folder-${f.name}` : 'lib-folder-none'}>
            {boxed && <div className="lib-folder-head">
              <h4><button type="button" className="lib-folder-toggle" aria-expanded={open} aria-controls={`${uid}-${id}`} disabled={!!q.trim()} onClick={() => toggle(id)} data-testid={`lib-folder-toggle-${f?.name ?? NO_FOLDER}`}>
                <ChevronDown className="lib-folder-chev" size={16} aria-hidden />
                {f && <Ic className="lib-folder-ic" size={20} aria-hidden />}
                <span className="lib-folder-name">{name}</span>
                <span className="lib-folder-n">{tCount(g.reports.length, 'report', 'reports')}{f?.visibility === 'private' ? ` · ${tAria('only me')}` : ''}</span></button></h4>
              {f && may(f) && <span className="lib-folder-acts">
                <button className="icon-btn" aria-label={`${tAria('Rename folder')} ${f.name}`} title={tAria('Rename folder')} onClick={() => { setNewName(f.name); setAsk({ kind: 'rename', f }) }} data-testid={`lib-folder-rename-${f.name}`}><Pencil size={14} /></button>
                <button className="icon-btn" aria-label={`${tAria('Remove folder')} ${f.name}`} title={tAria('Remove folder')} onClick={() => setAsk({ kind: 'del-folder', f, n: saved.filter(r => r.folderId === f.id).length })} data-testid={`lib-folder-delete-${f.name}`}><Trash2 size={14} /></button>
              </span>}</div>}
            <div id={`${uid}-${id}`} className="lib-folder-body" hidden={!open}>
              {g.reports.length ? <ul className="lib-list">{g.reports.map(row)}</ul> : <p className="small muted lib-folder-empty">{tAria('Empty. Move a report here, or pick this folder when you save one.')}</p>}
            </div>
          </div>)
      })}
      {ask?.kind === 'del-report' && <Modal ask title="Delete this report?" onClose={() => setAsk(null)} testid="lib-confirm"
        actions={<><Btn onClick={() => setAsk(null)}>Keep it</Btn><Btn variant="danger" onClick={() => { removeReport(ask.r); setAsk(null) }} data-testid="lib-confirm-yes">Delete</Btn></>}>
        <p>{tf(ask.r.visibility === 'private' ? '“{name}” goes for you. The records it shows are not touched.' : '“{name}” goes for everyone in the company. The records it shows are not touched.', { name: ask.r.name })}</p></Modal>}
      {ask?.kind === 'del-folder' && <Modal ask title="Remove this folder?" onClose={() => setAsk(null)} testid="lib-confirm"
        actions={<><Btn onClick={() => setAsk(null)}>Keep it</Btn><Btn variant="danger" onClick={() => { removeFolder(ask.f); setAsk(null) }} data-testid="lib-confirm-yes">Remove folder</Btn></>}>
        <p>{ask.n ? tf(ask.n === 1 ? 'Its report stays, in no folder.' : 'Its {n} reports stay, in no folder.', { n: ask.n }) : tAria('It is empty.')}</p></Modal>}
      {ask?.kind === 'rename' && <Modal title="Rename folder" onClose={() => setAsk(null)} testid="lib-rename"
        actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="primary" disabled={!newName.trim()} onClick={() => { rename(ask.f, newName.trim()); setAsk(null) }} data-testid="lib-rename-save">Rename</Btn></>}>
        <label className="field"><FieldLabel text="Folder name" /><input autoFocus value={newName} onChange={e => setNewName(e.target.value)} data-testid="lib-rename-input" /></label></Modal>}
    </section>
  )
}
