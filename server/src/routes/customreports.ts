import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import type { Tx } from '../db.js'
import { me } from '../app.js'

/*
 * Report Builder on the server (20 Dec, from the ServiceDesk screens the user shared): saved reports and their folders.
 * - Anyone who may open reports keeps reports and folders for themselves ("only me").
 * - Keeping one for everyone, or changing or removing one that everyone sees, needs the reports Create right
 *   (the Owner's, unless an administrator gives it to another role); its maker may always change their own.
 * - A saved report is only its layout; whoever opens it sees only what their own role may see.
 * The layout is sent as JSON text, so the server's figure checks (which read numbers under names like "total") never
 * mistake a report's settings for a document.
 */
const Vis = z.enum(['global', 'private'])
const MAX_SPEC = 128 * 1024
const ReportFields = {
  name: z.string().trim().min(1, 'Give the report a name.').max(120),
  source: z.string().trim().min(1).max(60).regex(/^[a-z0-9-]+$/, 'Unknown data source.'),
  spec: z.string().max(MAX_SPEC, 'This report is too large to keep.'),
  visibility: Vis,
  folderId: z.string().trim().max(60).nullish(),
}
const ReportIn = z.object({ ...ReportFields, visibility: Vis.default('global') })
/** A change sends only what changes: no default here, so moving a report never changes who can open it. */
const ReportPatch = z.object(ReportFields).partial().extend({ version: z.number().int().optional() })
const FolderIn = z.object({ name: z.string().trim().min(1, 'Give the folder a name.').max(80), visibility: Vis.default('global') })

interface RRow { id: string; name: string; source: string; spec: unknown; visibility: 'global' | 'private'; folderId: string | null; createdBy: string; createdByName: string | null; createdAt: string; updatedAt: string; version: number }
interface FRow { id: string; name: string; visibility: 'global' | 'private'; createdBy: string; createdAt: string; version: number }

const mayShare = (p: Principal) => can(p, 'reports', 'create')
/** May this person change or remove it? Its maker always; one everyone sees, also whoever may share reports. */
const mayChange = (p: Principal, x: { visibility: string; created_by: string }) => x.created_by === p.userId || (x.visibility === 'global' && mayShare(p))
const parseSpec = (s: string) => { try { const v = JSON.parse(s) as unknown; if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(); return v } catch { throw badRequest('The report could not be read.') } }

export async function customReportRoutes(app: FastifyInstance) {
  const db = app.db

  /** The saved reports and folders this person may see: everyone's, and their own. */
  app.get('/custom-reports', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    return withCompany(db, p.companyId, async tx => {
      const reports = (await tx.query<RRow>(`SELECT r.id, r.name, r.source, r.spec, r.visibility, r.folder_id AS "folderId", r.created_by AS "createdBy", u.name AS "createdByName",
          r.created_at AS "createdAt", r.updated_at AS "updatedAt", r.version
        FROM custom_report r LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.created_by
        WHERE r.company_id=$1 AND (r.visibility='global' OR r.created_by=$2) ORDER BY lower(r.name), r.id`, [p.companyId, p.userId])).rows
      const folders = (await tx.query<FRow>(`SELECT id, name, visibility, created_by AS "createdBy", created_at AS "createdAt", version FROM report_folder
        WHERE company_id=$1 AND (visibility='global' OR created_by=$2) ORDER BY lower(name), id`, [p.companyId, p.userId])).rows
      return { reports, folders, canShare: mayShare(p) }
    })
  })

  app.post('/custom-reports', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    const b = ReportIn.parse(req.body)
    if (b.visibility === 'global' && !mayShare(p)) throw forbidden('Your role can keep reports for yourself only. Choose "Only me", or ask an administrator.')
    const spec = parseSpec(b.spec)
    return withCompany(db, p.companyId, async tx => {
      if (b.folderId) await folderOk(tx, p, b.folderId)
      const id = `rep-${randomUUID().slice(0, 12)}`
      await tx.query(`INSERT INTO custom_report (company_id, id, name, source, spec, visibility, folder_id, created_by) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)`,
        [p.companyId, id, b.name, b.source, JSON.stringify(spec), b.visibility, b.folderId ?? null, p.userId])
      await audit(tx, p, 'create', 'custom_report', id, null, { name: b.name, source: b.source, visibility: b.visibility, folderId: b.folderId ?? null }, req.ip)
      return { id, name: b.name, visibility: b.visibility, folderId: b.folderId ?? null, version: 1 }
    })
  })

  app.put('/custom-reports/:id', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(req.params)
    const b = ReportPatch.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ name: string; visibility: string; created_by: string; folder_id: string | null; version: number }>('SELECT name, visibility, created_by, folder_id, version FROM custom_report WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur || (cur.visibility === 'private' && cur.created_by !== p.userId)) throw notFound('No such report.')
      if (!mayChange(p, cur)) throw forbidden('Only the person who made this report, or a role that may share reports, can change it.')
      if (b.visibility === 'global' && cur.visibility !== 'global' && !mayShare(p)) throw forbidden('Your role can keep reports for yourself only.')
      if (b.version !== undefined && b.version !== cur.version) throw conflict('Someone else changed this report since you opened it. Open it again to see their change.')
      if (b.folderId) await folderOk(tx, p, b.folderId)
      const spec = b.spec !== undefined ? JSON.stringify(parseSpec(b.spec)) : null
      const r = await tx.query<{ version: number }>(`UPDATE custom_report SET name=COALESCE($3, name), source=COALESCE($4, source), spec=COALESCE($5::jsonb, spec), visibility=COALESCE($6, visibility),
          folder_id=CASE WHEN $7::boolean THEN $8 ELSE folder_id END, updated_by=$9, updated_at=now(), version=version+1 WHERE company_id=$1 AND id=$2 RETURNING version`,
        [p.companyId, id, b.name ?? null, b.source ?? null, spec, b.visibility ?? null, b.folderId !== undefined, b.folderId ?? null, p.userId])
      await audit(tx, p, 'update', 'custom_report', id, { name: cur.name, visibility: cur.visibility, folderId: cur.folder_id }, { name: b.name ?? cur.name, visibility: b.visibility ?? cur.visibility, folderId: b.folderId === undefined ? cur.folder_id : b.folderId }, req.ip)
      return { id, version: r.rows[0]!.version }
    })
  })

  app.delete('/custom-reports/:id', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ name: string; visibility: string; created_by: string }>('SELECT name, visibility, created_by FROM custom_report WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur || (cur.visibility === 'private' && cur.created_by !== p.userId)) throw notFound('No such report.')
      if (!mayChange(p, cur)) throw forbidden('Only the person who made this report, or a role that may share reports, can remove it.')
      await tx.query('DELETE FROM custom_report WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'delete', 'custom_report', id, { name: cur.name, visibility: cur.visibility }, null, req.ip)
      return { ok: true }
    })
  })

  app.post('/report-folders', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    const b = FolderIn.parse(req.body)
    if (b.visibility === 'global' && !mayShare(p)) throw forbidden('Your role can make folders for yourself only. Choose "Only me", or ask an administrator.')
    return withCompany(db, p.companyId, async tx => {
      const id = `fld-${randomUUID().slice(0, 12)}`
      await tx.query('INSERT INTO report_folder (company_id, id, name, visibility, created_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, b.name, b.visibility, p.userId])
      await audit(tx, p, 'create', 'report_folder', id, null, { name: b.name, visibility: b.visibility }, req.ip)
      return { id, name: b.name, visibility: b.visibility }
    })
  })

  app.put('/report-folders/:id', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(req.params)
    const b = FolderIn.pick({ name: true }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ name: string; visibility: string; created_by: string }>('SELECT name, visibility, created_by FROM report_folder WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur || (cur.visibility === 'private' && cur.created_by !== p.userId)) throw notFound('No such folder.')
      if (!mayChange(p, cur)) throw forbidden('Only the person who made this folder, or a role that may share reports, can rename it.')
      await tx.query('UPDATE report_folder SET name=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name])
      await audit(tx, p, 'update', 'report_folder', id, { name: cur.name }, { name: b.name }, req.ip)
      return { id, name: b.name }
    })
  })

  /** Removing a folder keeps its reports: they go back to no folder. */
  app.delete('/report-folders/:id', async req => {
    const p = me(req)
    requirePerm(p, 'reports', 'view')
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ name: string; visibility: string; created_by: string }>('SELECT name, visibility, created_by FROM report_folder WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur || (cur.visibility === 'private' && cur.created_by !== p.userId)) throw notFound('No such folder.')
      if (!mayChange(p, cur)) throw forbidden('Only the person who made this folder, or a role that may share reports, can remove it.')
      const moved = await tx.query('UPDATE custom_report SET folder_id=NULL, updated_at=now() WHERE company_id=$1 AND folder_id=$2', [p.companyId, id])
      await tx.query('DELETE FROM report_folder WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'delete', 'report_folder', id, { name: cur.name }, { reportsMovedOut: moved.rowCount ?? 0 }, req.ip)
      return { ok: true, reportsMovedOut: moved.rowCount ?? 0 }
    })
  })
}

/** A folder this person may file into: one everyone sees, or their own. */
async function folderOk(tx: Tx, p: Principal, folderId: string) {
  const f = (await tx.query<{ visibility: string; created_by: string }>('SELECT visibility, created_by FROM report_folder WHERE company_id=$1 AND id=$2', [p.companyId, folderId])).rows[0]
  if (!f || (f.visibility === 'private' && f.created_by !== p.userId)) throw badRequest('No such folder.')
}
