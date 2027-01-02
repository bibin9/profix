import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, docVisible, forbidden, badRequest, notFound, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'
import { sealKey } from '../ask.js'
import { EMAIL_RE, mailBody, mailErrorText, mailReady, mailSettings, sendMail } from '../mail.js'

/*
 * Email from PROfixs (21 Dec, stationery checklist 8.8).
 * - GET/PUT /settings/mail: the company's mail account (administrators change it; the password is write-only).
 * - POST /settings/mail/test: send a short test email to check the account.
 * - GET /mail/status: whether email can go out from PROfixs, for the Email popup.
 * - POST /mail/send: one document (quotation, invoice, statement; BR-108: sales order, delivery note, credit note, purchase
 *   order) to the customer or supplier, its PDF attached, with copies (Cc) when asked. The same permission as the
 *   document's Email button: a quotation needs sales create, an invoice sales or finance view, a statement finance export.
 * Every email sent or tried is kept in mail_log and the audit trail; GET /mail/log?docType&docId lists a document's.
 */
const isAdmin = (p: Principal) => can(p, 'settings', 'create')
const seesSettings = (p: Principal) => can(p, 'settings', 'view') || isAdmin(p)
// BR-108 (20 Dec): every customer and supplier document that has a PDF, not only quotations, invoices and statements
const DOC_TYPES = ['quotation', 'invoice', 'statement', 'sales_order', 'delivery_note', 'credit_note', 'purchase_order'] as const
export type DocType = typeof DOC_TYPES[number]
/** The fields a message template may use, filled from the document in the browser. */
const TEMPLATE_FIELDS = ['party', 'contact', 'docNo', 'date', 'amount', 'dueDate', 'company', 'user']
/** At most this many emails a person may send in an hour, so a mistake cannot flood the company's mail account. */
const PER_HOUR = 60

export function mayEmail(p: Principal, t: DocType): boolean {
  if (t === 'quotation') return can(p, 'sales', 'create')
  if (t === 'invoice' || t === 'sales_order' || t === 'credit_note') return can(p, 'sales', 'view') || can(p, 'finance', 'view')
  // the delivery note goes with the goods: sales, finance and the warehouse that sent them
  if (t === 'delivery_note') return can(p, 'sales', 'view') || can(p, 'finance', 'view') || can(p, 'inventory', 'view')
  if (t === 'purchase_order') return can(p, 'procurement', 'view') || can(p, 'finance', 'view')
  return can(p, 'finance', 'export')
}
/** BR-108: where each further document is kept, how its number reads and which branch it belongs to. */
const DOC_TABLE: Partial<Record<DocType, { table: string; what: string; branch: string }>> = {
  sales_order: { table: 'sales_order d', what: 'Sales order', branch: 'd.branch_id' },
  credit_note: { table: 'credit_note d', what: 'Credit note', branch: 'd.branch_id' },
  purchase_order: { table: 'purchase_order d', what: 'Purchase order', branch: 'd.branch_id' },
  // a delivery note's branch is its warehouse's
  delivery_note: { table: 'delivery_note d JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh', what: 'Delivery note', branch: 'w.branch_id' },
}
const AUDIT_ENTITY: Record<DocType, string> = { invoice: 'sales_invoice', quotation: 'quotation', statement: 'party', sales_order: 'sales_order', delivery_note: 'delivery_note', credit_note: 'credit_note', purchase_order: 'purchase_order' }

const addresses = (label: string, max: number) => z.string().trim().max(1000).transform((s, ctx) => {
  const list = s.split(/[,;]\s*/).map(x => x.trim()).filter(Boolean)
  if (list.length > max) ctx.addIssue({ code: 'custom', message: `${label}: at most ${max} addresses.` })
  const bad = list.find(a => !EMAIL_RE.test(a))
  if (bad) ctx.addIssue({ code: 'custom', message: `${label}: "${bad}" is not an email address.` })
  return list
})

export async function mailRoutes(app: FastifyInstance) {
  const db = app.db

  const view = (s: Awaited<ReturnType<typeof mailSettings>>) => ({
    enabled: s.enabled, host: s.host, port: s.port, secure: s.secure, username: s.username, hasPassword: !!s.passwordEnc, passHint: s.passHint,
    fromName: s.fromName, fromEmail: s.fromEmail, replyTo: s.replyTo, bcc: s.bcc, updatedAt: s.updatedAt, updatedBy: s.updatedBy, ready: mailReady(s),
  })

  app.get('/settings/mail', async req => {
    const p = me(req)
    if (!seesSettings(p)) throw forbidden('Only an administrator can see the email settings.')
    return withCompany(db, p.companyId, async tx => ({ ...view(await mailSettings(tx, p.companyId)), canManage: isAdmin(p) }))
  })

  app.put('/settings/mail', async req => {
    const p = me(req)
    if (!isAdmin(p)) throw forbidden('Only an administrator can change the email settings.')
    const one = (label: string) => z.string().trim().max(200).refine(x => !x || EMAIL_RE.test(x), `${label}: enter one email address, for example sales@company.ae.`)
    const b = z.object({
      enabled: z.boolean(),
      host: z.string().trim().max(200).regex(/^[A-Za-z0-9.-]*$/, 'Mail server: a name such as smtp.office365.com, without http:// or a port.'),
      port: z.number().int().min(1).max(65535), secure: z.boolean(),
      username: z.string().trim().max(200),
      // a new password replaces the old; leave it out to keep the one saved; clearPassword removes it
      password: z.string().min(1).max(300).optional(), clearPassword: z.boolean().optional(),
      fromName: z.string().trim().max(120), fromEmail: one('Send from'), replyTo: one('Replies go to'), bcc: one('Copy of every email to'),
    }).strict().parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await mailSettings(tx, p.companyId)
      const enc = b.clearPassword ? null : b.password ? sealKey(b.password) : before.passwordEnc
      const hint = b.clearPassword ? null : b.password ? `${b.password.length} characters` : before.passHint
      if (b.enabled) {
        if (!b.host) throw badRequest('Enter the mail server before turning email sending on.')
        if (!b.fromEmail) throw badRequest('Enter the address emails are sent from before turning email sending on.')
        if (b.username && !enc) throw badRequest('Enter the mail account\'s password before turning email sending on.')
      }
      await tx.query(`INSERT INTO mail_settings (company_id, enabled, host, port, secure, username, password_enc, pass_hint, from_name, from_email, reply_to, bcc, updated_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (company_id) DO UPDATE SET enabled=$2, host=$3, port=$4, secure=$5, username=$6, password_enc=$7, pass_hint=$8, from_name=$9, from_email=$10, reply_to=$11, bcc=$12, updated_by=$13, updated_at=now()`,
        [p.companyId, b.enabled, b.host, b.port, b.secure, b.username, enc, hint, b.fromName, b.fromEmail, b.replyTo, b.bcc, p.userId])
      const after = await mailSettings(tx, p.companyId)
      // the audit trail records that the password changed, never the password
      const trail = (x: typeof before) => ({ ...view(x), updatedAt: undefined, updatedBy: undefined })
      await audit(tx, p, 'update', 'mail_settings', p.companyId, trail(before), trail(after), req.ip)
      return { ...view(after), canManage: true }
    })
  })

  const log = (tx: Parameters<Parameters<typeof withCompany>[2]>[0], p: Principal, x: { docType: DocType | 'test' | 'report'; docId: string; docNo: string; to: string[]; cc?: string[]; subject: string; attachment: string; ok: boolean; error?: string }) =>
    tx.query(`INSERT INTO mail_log (company_id, user_id, doc_type, doc_id, doc_no, recipients, cc, subject, attachment, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [p.companyId, p.userId, x.docType, x.docId, x.docNo, x.to.join(', '), (x.cc ?? []).join(', '), x.subject, x.attachment, x.ok ? 'sent' : 'failed', x.error ?? null])

  app.post('/settings/mail/test', async req => {
    const p = me(req)
    if (!isAdmin(p)) throw forbidden('Only an administrator can send a test email.')
    const b = z.object({ to: addresses('To', 1) }).strict().parse(req.body)
    if (!b.to.length) throw badRequest('Enter the address the test email goes to.')
    const s = await withCompany(db, p.companyId, tx => mailSettings(tx, p.companyId))
    if (!mailReady(s)) throw badRequest('Save the mail account and turn email sending on first.')
    const subject = 'PROfixs test email'
    try {
      await sendMail(s, { to: b.to, subject, text: 'This is a test email from PROfixs. Email sending works: quotations, orders, delivery notes, invoices, credit notes and statements can now be emailed from PROfixs with their PDF attached.' })
    } catch (e) {
      const msg = mailErrorText(e)
      await withCompany(db, p.companyId, tx => log(tx, p, { docType: 'test', docId: '', docNo: '', to: b.to, subject, attachment: '', ok: false, error: msg }))
      throw new HttpError(502, msg, 'mail_failed')
    }
    await withCompany(db, p.companyId, tx => log(tx, p, { docType: 'test', docId: '', docNo: '', to: b.to, subject, attachment: '', ok: true }))
    return { sent: true, to: b.to }
  })

  app.get('/mail/status', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const s = await mailSettings(tx, p.companyId)
      return { ready: mailReady(s), from: mailReady(s) ? (s.fromName ? `${s.fromName} <${s.fromEmail}>` : s.fromEmail) : null }
    })
  })

  app.post('/mail/send', { bodyLimit: 12 * 1024 * 1024 }, async req => {
    const p = me(req)
    const b = z.object({
      docType: z.enum(DOC_TYPES), docId: z.string().trim().min(1).max(80),
      to: addresses('To', 10), cc: addresses('Cc', 10).default([]), subject: z.string().trim().min(1, 'Enter a subject.').max(200), body: z.string().max(10000),
      filename: z.string().trim().min(1).max(120).regex(/^[^/\\]+\.pdf$/i, 'The attachment must be a PDF file name.'),
      pdf: z.string().max(11 * 1024 * 1024),
    }).strict().parse(req.body)
    if (!mayEmail(p, b.docType)) throw forbidden(`Your role cannot email ${b.docType === 'statement' ? 'statements' : `${b.docType}s`}.`)
    if (!b.to.length) throw badRequest('Enter the address the email goes to.')
    const pdf = Buffer.from(b.pdf, 'base64')
    if (pdf.length < 100 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('The attachment is not a PDF. Close the popup and try again.')
    if (pdf.length > 8 * 1024 * 1024) throw badRequest('The PDF is over 8 MB, too large to email.')

    const { s, docNo } = await withCompany(db, p.companyId, async tx => {
      // the document must be this company's and one this person may open
      let docNo = '', partyId = ''
      if (b.docType === 'quotation') {
        const q = (await tx.query<{ doc_no: string; branch_id: string; customer_id: string }>('SELECT doc_no, branch_id, customer_id FROM quotation WHERE company_id=$1 AND id=$2', [p.companyId, b.docId])).rows[0]
        if (!q || !canBranch(p, q.branch_id)) throw notFound('Quotation')
        docNo = q.doc_no; partyId = q.customer_id
      } else if (b.docType === 'invoice') {
        const v = (await tx.query<{ doc_no: string; branch_id: string; customer_id: string }>('SELECT doc_no, branch_id, customer_id FROM sales_invoice WHERE company_id=$1 AND id=$2', [p.companyId, b.docId])).rows[0]
        if (!v || !canBranch(p, v.branch_id) || !(await docVisible(tx, p, 'sales_invoice', b.docId))) throw notFound('Invoice')
        docNo = v.doc_no; partyId = v.customer_id
      } else if (DOC_TABLE[b.docType]) {
        const t = DOC_TABLE[b.docType]!
        const r = (await tx.query<{ doc_no: string; branch_id: string; customer_id: string | null }>(`SELECT d.doc_no, ${t.branch} AS branch_id, to_jsonb(d)->>'customer_id' AS customer_id FROM ${t.table} WHERE d.company_id=$1 AND d.id=$2`, [p.companyId, b.docId])).rows[0]
        if (!r || !canBranch(p, r.branch_id)) throw notFound(t.what)
        docNo = r.doc_no; partyId = r.customer_id ?? ''
      } else {
        const c = (await tx.query<{ name: string }>('SELECT name FROM party WHERE company_id=$1 AND id=$2', [p.companyId, b.docId])).rows[0]
        if (!c) throw notFound('Customer or supplier')
        docNo = c.name; partyId = b.docId
      }
      const recent = (await tx.query<{ n: string }>(`SELECT count(*) AS n FROM mail_log WHERE company_id=$1 AND user_id=$2 AND at > now() - interval '1 hour'`, [p.companyId, p.userId])).rows[0]!
      if (Number(recent.n) >= PER_HOUR) throw new HttpError(429, `You have sent ${PER_HOUR} emails in the last hour. Wait a little, then send again.`, 'rate_limited')
      return { s: await mailSettings(tx, p.companyId), docNo }
    })
    if (!mailReady(s)) throw badRequest('Email sending is not set up. An administrator sets up the company\'s mail account in Settings › Email Sending.')
    const entry = { docType: b.docType, docId: b.docId, docNo, to: b.to, cc: b.cc, subject: b.subject, attachment: b.filename }
    try {
      await sendMail(s, { to: b.to, cc: b.cc, subject: b.subject, ...mailBody(b.body), attachment: { filename: b.filename, content: pdf } })
    } catch (e) {
      const msg = mailErrorText(e)
      await withCompany(db, p.companyId, async tx => { await log(tx, p, { ...entry, ok: false, error: msg }) })
      throw new HttpError(502, msg, 'mail_failed')
    }
    await withCompany(db, p.companyId, async tx => {
      await log(tx, p, { ...entry, ok: true })
      await audit(tx, p, 'email', AUDIT_ENTITY[b.docType], b.docId, null, { to: b.to, ...(b.cc.length ? { cc: b.cc } : {}), subject: b.subject, attachment: b.filename }, req.ip)
    })
    return { sent: true, to: b.to, from: s.fromEmail }
  })

  /* 29 Dec (Delmon's required reports): the report on the screen, as the PDF and the Excel file the person sees, to whoever
     they choose. It needs the right to export reports; the files are what that person could already download. */
  app.post('/mail/report', { bodyLimit: 24 * 1024 * 1024 }, async req => {
    const p = me(req)
    const name = (ext: string) => z.string().trim().min(1).max(160).regex(new RegExp(`^[^/\\\\]+\\.${ext}$`, 'i'), `The attachment must be a .${ext} file.`)
    const b = z.object({
      title: z.string().trim().min(1).max(200), to: addresses('To', 10), cc: addresses('Cc', 10).default([]),
      subject: z.string().trim().min(1, 'Enter a subject.').max(200), body: z.string().max(10000),
      pdf: z.object({ filename: name('pdf'), content: z.string().max(11 * 1024 * 1024) }).strict().optional(),
      excel: z.object({ filename: name('xlsx'), content: z.string().max(11 * 1024 * 1024) }).strict().optional(),
    }).strict().parse(req.body)
    if (!can(p, 'reports', 'export')) throw forbidden('Your role cannot email reports.')
    if (!b.to.length) throw badRequest('Enter the address the email goes to.')
    if (!b.pdf && !b.excel) throw badRequest('Attach the report as a PDF, an Excel file or both.')
    const pdf = b.pdf && Buffer.from(b.pdf.content, 'base64'), xlsx = b.excel && Buffer.from(b.excel.content, 'base64')
    if (pdf && (pdf.length < 100 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-')) throw badRequest('The attachment is not a PDF. Close the popup and try again.')
    if (xlsx && (xlsx.length < 100 || xlsx.subarray(0, 2).toString('latin1') !== 'PK')) throw badRequest('The attachment is not an Excel file. Close the popup and try again.')
    if ((pdf?.length ?? 0) + (xlsx?.length ?? 0) > 12 * 1024 * 1024) throw badRequest('The files are over 12 MB together, too large to email. Send one of them, or a shorter period.')
    const s = await withCompany(db, p.companyId, async tx => {
      const recent = (await tx.query<{ n: string }>(`SELECT count(*) AS n FROM mail_log WHERE company_id=$1 AND user_id=$2 AND at > now() - interval '1 hour'`, [p.companyId, p.userId])).rows[0]!
      if (Number(recent.n) >= PER_HOUR) throw new HttpError(429, `You have sent ${PER_HOUR} emails in the last hour. Wait a little, then send again.`, 'rate_limited')
      return mailSettings(tx, p.companyId)
    })
    if (!mailReady(s)) throw badRequest('Email sending is not set up. An administrator sets up the company\'s mail account in Settings › Email Sending.')
    const files = [...(pdf ? [{ filename: b.pdf!.filename, content: pdf, contentType: 'application/pdf' }] : []), ...(xlsx ? [{ filename: b.excel!.filename, content: xlsx, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }] : [])]
    const names = files.map(f => f.filename).join(', ')
    const entry = { docType: 'report' as const, docId: '', docNo: b.title, to: b.to, cc: b.cc, subject: b.subject, attachment: names }
    try {
      await sendMail(s, { to: b.to, cc: b.cc, subject: b.subject, ...mailBody(b.body), files })
    } catch (e) {
      const msg = mailErrorText(e)
      await withCompany(db, p.companyId, async tx => { await log(tx, p, { ...entry, ok: false, error: msg }) })
      throw new HttpError(502, msg, 'mail_failed')
    }
    await withCompany(db, p.companyId, async tx => {
      await log(tx, p, { ...entry, ok: true })
      await audit(tx, p, 'email', 'report', b.title, null, { to: b.to, ...(b.cc.length ? { cc: b.cc } : {}), subject: b.subject, attachment: names }, req.ip)
    })
    return { sent: true, to: b.to, from: s.fromEmail }
  })

  /* BR-108 point 6: message templates per kind of document. Anyone signed in reads them (the Email popup starts from
     them); only an administrator changes them. A template is plain text with fields in braces, filled in the browser
     from the document: {party} {contact} {docNo} {date} {amount} {dueDate} {company} {user}. */
  app.get('/mail/templates', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT t.doc_type AS "docType", t.subject, t.body, coalesce(u.name, t.updated_by) AS "updatedBy", to_char(t.updated_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS "updatedAt"
         FROM mail_template t LEFT JOIN app_user u ON u.company_id=t.company_id AND u.id=t.updated_by WHERE t.company_id=$1 ORDER BY t.doc_type`, [p.companyId])).rows)
  })
  app.put('/settings/mail/templates/:docType', async req => {
    const p = me(req)
    if (!isAdmin(p)) throw forbidden('Only an administrator can change the email templates.')
    const docType = z.enum(DOC_TYPES).parse((req.params as { docType: string }).docType)
    const b = z.object({ subject: z.string().trim().min(1, 'Enter a subject.').max(200), body: z.string().trim().min(1, 'Enter the message.').max(5000) }).strict().parse(req.body)
    const unknown = [...`${b.subject} ${b.body}`.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]!).filter(f => !TEMPLATE_FIELDS.includes(f))
    if (unknown.length) throw badRequest(`Unknown field {${unknown[0]}}. Use ${TEMPLATE_FIELDS.map(f => `{${f}}`).join(', ')}.`)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT subject, body FROM mail_template WHERE company_id=$1 AND doc_type=$2', [p.companyId, docType])).rows[0] ?? null
      await tx.query(`INSERT INTO mail_template (company_id, doc_type, subject, body, updated_by) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (company_id, doc_type) DO UPDATE SET subject=$3, body=$4, updated_by=$5, updated_at=now()`, [p.companyId, docType, b.subject, b.body, p.userId])
      await audit(tx, p, 'update', 'mail_template', docType, before, b, req.ip)
      return { docType, ...b }
    })
  })
  app.delete('/settings/mail/templates/:docType', async req => {
    const p = me(req)
    if (!isAdmin(p)) throw forbidden('Only an administrator can change the email templates.')
    const docType = z.enum(DOC_TYPES).parse((req.params as { docType: string }).docType)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('DELETE FROM mail_template WHERE company_id=$1 AND doc_type=$2 RETURNING subject, body', [p.companyId, docType])).rows[0] ?? null
      if (before) await audit(tx, p, 'delete', 'mail_template', docType, before, null, req.ip)
      return { docType, standard: true }
    })
  })

  app.get('/mail/log', async req => {
    const p = me(req)
    const q = z.object({ docType: z.enum(DOC_TYPES), docId: z.string().min(1).max(80) }).parse(req.query)
    if (!mayEmail(p, q.docType) && !seesSettings(p)) throw forbidden()
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT to_char(l.at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS at, coalesce(u.name, l.user_id) AS "by", l.recipients AS "to", l.cc, l.subject, l.attachment, l.status, l.error
         FROM mail_log l LEFT JOIN app_user u ON u.company_id=l.company_id AND u.id=l.user_id
        WHERE l.company_id=$1 AND l.doc_type=$2 AND l.doc_id=$3 ORDER BY l.at DESC LIMIT 50`, [p.companyId, q.docType, q.docId])).rows)
  })
}
