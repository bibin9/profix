import type { BuilderSpec } from './reportBuilder'
import type { ReportFolder } from '../lib/types'
import { allFound, hayOf } from '../lib/searchWords'
import { reportWords } from '../lib/reportSearch'

/*
 * Saved reports and their folders (20 Dec, round 4 of the ServiceDesk screens): who sees what, who may change what,
 * and how the Report Library groups them. The server applies the same rules; these only decide what the screen offers.
 */

/** Reports and folders a person sees: everyone's, and their own "only me" ones. */
export const seen = <T extends { visibility?: 'global' | 'private'; createdBy?: string }>(list: T[] | undefined, userId: string) =>
  (list ?? []).filter(x => x.visibility !== 'private' || x.createdBy === userId)

/** May this person change, move or remove it? Its maker always; one everyone sees, also whoever may share reports. */
export const mayChange = (x: { visibility?: 'global' | 'private'; createdBy?: string }, userId: string, canShare: boolean) =>
  x.createdBy === userId || (x.visibility !== 'private' && canShare)

export interface FolderGroup { folder: ReportFolder | null; reports: BuilderSpec[] }

/** Saved reports by folder: each folder in name order (empty ones too, so they can be filled or removed), then those in no folder. */
export function byFolder(reports: BuilderSpec[], folders: ReportFolder[]): FolderGroup[] {
  const known = new Set(folders.map(f => f.id))
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  const out: FolderGroup[] = [...folders].sort(byName).map(f => ({ folder: f, reports: reports.filter(r => r.folderId === f.id).sort(byName) }))
  const loose = reports.filter(r => !r.folderId || !known.has(r.folderId)).sort(byName)
  if (loose.length) out.push({ folder: null, reports: loose })
  return out
}

/** What a search in the Report Library finds: reports by their own name, and folders by theirs with every report in them. */
export function matchSaved(reports: BuilderSpec[], folders: ReportFolder[], q: string): { reports: BuilderSpec[]; folders: ReportFolder[] } {
  const s = q.trim().toLowerCase()
  if (!s) return { reports, folders }
  // 26 Dec: the words in any order, as in the list of standard reports
  const words = reportWords(q)
  const has = (x: { name: string }) => x.name.toLowerCase().includes(s) || allFound(hayOf(x.name), words)
  const named = new Set(folders.filter(has).map(f => f.id))
  const found = reports.filter(r => has(r) || (!!r.folderId && named.has(r.folderId)))
  return { reports: found, folders: folders.filter(f => named.has(f.id) || found.some(r => r.folderId === f.id)) }
}

/** The folders a report may go in: a report everyone sees may not hide in someone's own folder. */
export const foldersFor = (folders: ReportFolder[], visibility: 'global' | 'private') =>
  visibility === 'private' ? folders : folders.filter(f => f.visibility !== 'private')
