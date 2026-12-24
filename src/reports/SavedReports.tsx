import { useState } from 'react'
import { BookOpen, Folder, Pencil, Trash2 } from 'lucide-react'
import { t as tAria, tf } from '../lib/i18n'
import { useApp } from '../lib/store'
import { Btn, Modal } from '../components/ui'
import { FieldLabel } from '../components/FieldHelp'
import type { ModuleId, ReportFolder } from '../lib/types'
import { builderLink, sourceById, type BuilderSpec } from './reportBuilder'
import { byFolder, foldersFor, mayChange, seen } from './savedReportList'
import { deleteCustomReportOnServer, deleteReportFolderOnServer, moveCustomReportOnServer, renameReportFolderOnServer } from '../lib/server'

/*
 * All reports › Saved reports, in folders (20 Dec, round 4 of the ServiceDesk screens).
 * Each folder lists its reports; a report can be moved to another folder from its own row, and a folder renamed or
 * removed from its heading (its reports then go back to no folder). Everything happens on this one page.
 */
type Ask = { kind: 'del-report'; r: BuilderSpec } | { kind: 'del-folder'; f: ReportFolder; n: number } | { kind: 'rename'; f: ReportFolder }

export function SavedReports({ q, ok, embedded }: { q: string; ok: (m: ModuleId) => boolean; /** inside the library's own Saved reports tab, which has the heading */ embedded?: boolean }) {
  const { idx, act, user, server, serverAct } = useApp()
  const [ask, setAsk] = useState<Ask | null>(null)
  const [newName, setNewName] = useState('')
  const canShare = server ? !!idx.data.reportCanShare : true
  // the offline demo keeps its old rule: the maker or the Owner may remove a saved report
  const may = (x: BuilderSpec | ReportFolder) => server ? mayChange(x, user.id, canShare) : x.createdBy === user.id || user.roleId === 'owner'
  const folders = seen(idx.data.reportFolders, user.id)
  const saved = seen(idx.data.customReports, user.id).filter(r => ok(sourceById(r.source)?.module ?? 'reports'))
  const s = q.trim().toLowerCase()
  const shown = saved.filter(r => !s || r.name.toLowerCase().includes(s))
  if (!saved.length && !folders.length) return null
  const groups = byFolder(shown, s ? folders.filter(f => shown.some(r => r.folderId === f.id)) : folders)
  const useFolders = folders.length > 0
  const by = (r: BuilderSpec) => r.createdByName ?? idx.data.users.find(u => u.id === r.createdBy)?.name ?? 'someone'

  const move = (r: BuilderSpec, folderId: string) => {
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
      <button className="lib-item" onClick={() => builderLink(r)} data-testid={`lib-saved-${r.name}`}><b>{r.name}</b><span className="small muted">{tAria(sourceById(r.source)?.label ?? '')} · {r.visibility === 'private' ? tAria('only you') : tf('everyone · by {name}', { name: by(r) })}</span></button>
      {r.visibility === 'private' && <span className="tag" data-testid={`lib-private-${r.name}`}>{tAria('Only me')}</span>}
      {useFolders && may(r) && <select className="lib-move" value={r.folderId && folders.some(f => f.id === r.folderId) ? r.folderId : ''} onChange={e => move(r, e.target.value)} aria-label={`${tAria('Move to folder')}: ${r.name}`} data-testid={`lib-move-${r.name}`}>
        <option value="">{tAria('No folder')}</option>{foldersFor(folders, r.visibility ?? 'global').map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}
      {may(r) && <button className="icon-btn" aria-label={`${tAria('Delete')} ${r.name}`} onClick={() => server ? setAsk({ kind: 'del-report', r }) : removeReport(r)} data-testid={`lib-delete-${r.name}`}><Trash2 size={14} /></button>}
    </li>)

  return (
    <section className={embedded ? 'lib-saved lib-saved-embedded' : 'card lib-area lib-saved'} data-testid="lib-saved">
      {!embedded && <h3><BookOpen size={16} /> {tAria('Saved reports')}</h3>}
      {groups.length === 0 && <p className="small muted">{tAria('No saved report matches.')}</p>}
      {groups.map(g => g.folder ? (
        <div key={g.folder.id} className="lib-folder" data-testid={`lib-folder-${g.folder.name}`}>
          <h4 className="lib-folder-head"><Folder size={14} aria-hidden /> <span>{g.folder.name}</span>
            <span className="small muted">{g.reports.length}{g.folder.visibility === 'private' ? ` · ${tAria('only me')}` : ''}</span>
            {may(g.folder) && <span className="lib-folder-acts">
              <button className="icon-btn" aria-label={`${tAria('Rename folder')} ${g.folder.name}`} onClick={() => { setNewName(g.folder!.name); setAsk({ kind: 'rename', f: g.folder! }) }} data-testid={`lib-folder-rename-${g.folder.name}`}><Pencil size={13} /></button>
              <button className="icon-btn" aria-label={`${tAria('Remove folder')} ${g.folder.name}`} onClick={() => setAsk({ kind: 'del-folder', f: g.folder!, n: saved.filter(r => r.folderId === g.folder!.id).length })} data-testid={`lib-folder-delete-${g.folder.name}`}><Trash2 size={13} /></button>
            </span>}</h4>
          {g.reports.length ? <ul className="lib-list">{g.reports.map(row)}</ul> : <p className="small muted lib-folder-empty">{tAria('Empty. Move a report here, or pick this folder when you save one.')}</p>}
        </div>
      ) : (
        <div key="none" className="lib-folder" data-testid="lib-folder-none">
          {useFolders && <h4 className="lib-folder-head"><span>{tAria('Not in a folder')}</span><span className="small muted">{g.reports.length}</span></h4>}
          <ul className="lib-list">{g.reports.map(row)}</ul>
        </div>))}
      {ask?.kind === 'del-report' && <Modal title="Delete this report?" onClose={() => setAsk(null)} testid="lib-confirm"
        actions={<><Btn onClick={() => setAsk(null)}>Keep it</Btn><Btn variant="danger" onClick={() => { removeReport(ask.r); setAsk(null) }} data-testid="lib-confirm-yes">Delete</Btn></>}>
        <p>{tf(ask.r.visibility === 'private' ? '“{name}” goes for you. The records it shows are not touched.' : '“{name}” goes for everyone in the company. The records it shows are not touched.', { name: ask.r.name })}</p></Modal>}
      {ask?.kind === 'del-folder' && <Modal title="Remove this folder?" onClose={() => setAsk(null)} testid="lib-confirm"
        actions={<><Btn onClick={() => setAsk(null)}>Keep it</Btn><Btn variant="danger" onClick={() => { removeFolder(ask.f); setAsk(null) }} data-testid="lib-confirm-yes">Remove folder</Btn></>}>
        <p>{ask.n ? tf(ask.n === 1 ? 'Its report stays, in no folder.' : 'Its {n} reports stay, in no folder.', { n: ask.n }) : tAria('It is empty.')}</p></Modal>}
      {ask?.kind === 'rename' && <Modal title="Rename folder" onClose={() => setAsk(null)} testid="lib-rename"
        actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn variant="primary" disabled={!newName.trim()} onClick={() => { rename(ask.f, newName.trim()); setAsk(null) }} data-testid="lib-rename-save">Rename</Btn></>}>
        <label className="field"><FieldLabel text="Folder name" /><input autoFocus value={newName} onChange={e => setNewName(e.target.value)} data-testid="lib-rename-input" /></label></Modal>}
    </section>
  )
}
