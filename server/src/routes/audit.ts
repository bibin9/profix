import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cq } from '../db.js'
import { requirePerm } from '../access.js'
import { me } from '../app.js'
import { DOCS } from './history.js'

/** audit entity name -> the document kind whose own panel shows it (for "open the document" from the Audit Log) */
const DOC_OF_ENTITY = new Map<string, string>(Object.entries(DOCS).flatMap(([k, d]) => (d.entities as readonly string[]).map(e => [e, k] as const)))

/**
 * QA 21 Dec: a status change (Submitted, Sent, Lost, Confirm…) records only the status, so its entry had no number and the
 * Audit Log showed the record's internal id. The document's own number is looked up from its table, one row per entry.
 */
const DOC_NO = `(SELECT d.doc_no FROM (${[...new Set(Object.values(DOCS).map(d => d.table as string))].map(t =>
  `SELECT ${t === 'posting_draft' ? 'draft_no' : 'doc_no'} AS doc_no FROM ${t} x WHERE x.company_id=a.company_id AND x.id=a.entity_id AND a.entity = ANY(ARRAY[${
    Object.values(DOCS).filter(d => d.table === t).flatMap(d => [...d.entities]).map(e => `'${e}'`).join(',')}])`).join(' UNION ALL ')}) d LIMIT 1)`

/** The reference people know a record by, from what the entry recorded (document number, name, SKU or code). */
const REF = `coalesce(a.after->>'docNo', a.before->>'docNo', a.after->>'doc_no', a.before->>'doc_no', a.after->>'delivery', a.after->>'sku', a.before->>'sku',
  a.after->>'code', a.before->>'code', a.after->>'name', a.before->>'name', a.after->>'email', a.before->>'email', ${DOC_NO})`

export async function auditRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/audit', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'view')
    const q = z.object({ entity: z.string().optional(), entityId: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query)
    const r = await cq(db, p.companyId, 
      `SELECT a.id, a.at, a.action, a.entity, a.entity_id AS "entityId", a.before, a.after, u.name AS "userName"
         FROM audit_log a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
        WHERE a.company_id=$1 AND ($2::text IS NULL OR a.entity=$2) AND ($3::text IS NULL OR a.entity_id=$3)
        ORDER BY a.id DESC LIMIT $4`, [p.companyId, q.entity ?? null, q.entityId ?? null, q.limit])
    return r.rows
  })

  /**
   * The Audit Log screen (report step 1, 20 Dec): the whole trail, newest first, one page at a time, with filters for
   * dates (company time), user, record type, action and a search over the document number or name. Same permission as
   * the trail above (Settings view); the log stays append-only in the database. Each row says which document panel
   * opens it, when there is one.
   */
  const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  app.get('/audit/log', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'view')
    const q = z.object({
      from: Day.optional(), to: Day.optional(), userId: z.string().max(100).optional(), entity: z.string().max(100).optional(),
      action: z.string().max(100).optional(), q: z.string().trim().max(100).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(50), offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
    }).parse(req.query)
    const where = `a.company_id=$1 AND ($2::date IS NULL OR a.at::date >= $2::date) AND ($3::date IS NULL OR a.at::date <= $3::date)
        AND ($4::text IS NULL OR a.user_id=$4) AND ($5::text IS NULL OR a.entity=$5) AND ($6::text IS NULL OR a.action=$6)
        AND ($7::text IS NULL OR ${REF} ILIKE '%' || $7 || '%' OR a.entity_id ILIKE '%' || $7 || '%' OR coalesce(a.after->>'name', a.before->>'name') ILIKE '%' || $7 || '%'
          -- a user record shows the person's name, so it is found by it
          OR (a.entity='user' AND EXISTS (SELECT 1 FROM app_user x WHERE x.company_id=a.company_id AND x.id=a.entity_id AND x.name ILIKE '%' || $7 || '%')))`
    const args = [p.companyId, q.from ?? null, q.to ?? null, q.userId || null, q.entity || null, q.action || null, q.q ? q.q.replace(/[\\%_]/g, m => `\\${m}`) : null]
    const [rows, total, kinds] = await Promise.all([
      cq(db, p.companyId,
        `SELECT a.id::text AS id, a.at, a.action, a.entity, a.entity_id AS "entityId", coalesce(${REF}, tu.name) AS ref, coalesce(a.after->>'name', a.before->>'name') AS name, a.before, a.after, a.ip,
                a.user_id AS "userId", u.name AS "userName", r.name AS "roleName"
           FROM audit_log a
           LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
           -- the role kept with the entry; sign-in entries keep none, so the person's role (as each document's history does)
           LEFT JOIN role r ON r.company_id=a.company_id AND r.id=coalesce(a.role_id, u.role_id)
           -- a user record is known by the person's name, not its id
           LEFT JOIN app_user tu ON a.entity='user' AND tu.company_id=a.company_id AND tu.id=a.entity_id
          WHERE ${where} ORDER BY a.id DESC LIMIT $8 OFFSET $9`, [...args, q.limit, q.offset]),
      cq(db, p.companyId, `SELECT count(*)::int AS n FROM audit_log a WHERE ${where}`, args),
      // the record types and actions this company's trail holds, for the filter lists
      cq(db, p.companyId, `SELECT DISTINCT entity, action FROM audit_log a WHERE a.company_id=$1`, [p.companyId]),
    ])
    const ks = kinds.rows as { entity: string; action: string }[]
    return {
      total: (total.rows[0] as { n: number }).n,
      rows: (rows.rows as { entity: string }[]).map(r => ({ ...r, doc: DOC_OF_ENTITY.get(r.entity) ?? null })),
      entities: [...new Set(ks.map(k => k.entity))].sort(),
      actions: [...new Set(ks.map(k => k.action))].sort(),
    }
  })
}
