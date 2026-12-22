import type { FastifyInstance, FastifyRequest } from 'fastify'
import { withCompany, cq, type Db } from './db.js'
import { me } from './app.js'
import * as proc from './process/engine.js'
import type { DocType, Flow } from './process/model.js'

/*
 * Draft then Submit, switched per document type (21 Dec, client: "if some client don't want draft and submit").
 * Process Setup › a step's "Save as draft first" switch. When it is off for the branch, the document is submitted as soon
 * as it is saved: the server calls the document's own Submit (or, where an approval rule holds the step, Send for
 * approval) for the same user, so every check that Submit makes (credit limit, mandatory fields, approvals, audit) still
 * applies. If that Submit is refused, the document stays a Draft with the reason, and the user can still submit it by hand.
 */
export interface AutoSubmit { ok: boolean; message?: string; approval?: boolean }

/** True when Process Setup switches the draft off for this step at this branch. */
export async function draftOff(app: FastifyInstance, req: FastifyRequest, flow: Flow, step: string, branchId: string | null): Promise<boolean> {
  const p = me(req)
  const def = await withCompany(app.db, p.companyId, tx => proc.currentDef(tx, p, flow, branchId))
  return def?.rules.draft?.[step] === false
}

/**
 * After a document is saved as a draft: when the switch is off, submit it now and answer with the submitted document.
 * `submit` is the API path of the document's Submit; `read` (optional) reads it again after a submit whose answer is not
 * the document itself. `gate` names the approval step: where the saved document's actions offer Send for approval
 * (submit_approval), it is sent for approval instead of submitted.
 */
export async function afterDraftSave<T extends { id: string; actions?: string[] }>(app: FastifyInstance, req: FastifyRequest, o: {
  flow: Flow; step: string; branchId: string | null; saved: T; submit: string; read?: string; gate?: DocType
}): Promise<T & { autoSubmit?: AutoSubmit }> {
  if (!(await draftOff(app, req, o.flow, o.step, o.branchId))) return o.saved
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['content-length', 'content-type', 'transfer-encoding', 'connection', 'idempotency-key'].includes(k)) headers[k] = v
  headers['content-type'] = 'application/json'
  // read here, so it must come back plain: a browser's gzip would leave a large answer unreadable (found 22 Dec on Submit)
  headers['accept-encoding'] = 'identity'
  const approval = !!o.gate && !!o.saved.actions?.includes('submit_approval')
  const r = await app.inject({ method: 'POST', url: approval ? '/api/approvals' : o.submit, headers,
    payload: JSON.stringify(approval ? { docType: o.gate, docId: o.saved.id, note: '' } : {}) })
  // the save's own Idempotency-Key is not passed on: the submit is a different request (and a retried save answers from the first)
  if (r.statusCode !== 200) {
    let message = 'It was saved as a draft. Submit it when ready.'
    try { const b = r.json() as { message?: string }; if (b.message) message = `${b.message} It was saved as a draft.` } catch { /* keep the plain message */ }
    return { ...o.saved, autoSubmit: { ok: false, message } }
  }
  const read = approval || o.read ? await app.inject({ method: 'GET', url: o.read ?? o.submit.replace(/\/submit$|\/confirm$/, ''), headers }) : null
  const doc = read && read.statusCode === 200 ? read.json() as T : approval ? o.saved : r.json() as T
  return { ...doc, autoSubmit: { ok: true, ...(approval ? { approval: true } : {}) } }
}

/** The branch of a store (null when no store is given). */
export async function branchOfWh(db: Db, companyId: string, wh: string | null | undefined): Promise<string | null> {
  if (!wh) return null
  return (await cq<{ b: string }>(db, companyId, 'SELECT branch_id AS b FROM warehouse WHERE company_id=$1 AND id=$2', [companyId, wh])).rows[0]?.b ?? null
}
