import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, HttpError, requirePerm, requireScreenForPath } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { aiErrorText, aiSettings, monthUsage, openKey } from '../ask.js'
import { fileKind, matchBill, readBillFile, Unreadable } from '../readBill.js'

const MAX_BYTES = 5 * 1024 * 1024

/** POST /ai/read-bill: a supplier's bill read from its file, for the New bill form to fill in. Saves nothing but the usage and the audit entry. */
export async function readBillRoutes(app: FastifyInstance) {
  const db = app.db
  app.post('/ai/read-bill', { bodyLimit: 8 * 1024 * 1024 }, async req => {
    const p = me(req)
    // the same right as entering the bill, on the same screen
    requireScreenForPath(p, 'POST', '/api/purchase-bills')
    requirePerm(p, 'finance', 'create')
    const b = z.object({ fileName: z.string().trim().min(1).max(200), content: z.string().min(1) }).strict().parse(req.body)
    const data = Buffer.from(b.content.replace(/^data:[^,]*,/, ''), 'base64')
    const kind = fileKind(data)
    if (!kind) throw badRequest('Choose a PDF or a photo (JPG, PNG, WebP or GIF).')
    if (data.length > MAX_BYTES) throw badRequest('The file is larger than 5 MB.')
    const { s, u } = await withCompany(db, p.companyId, async tx => ({ s: await aiSettings(tx, p.companyId), u: await monthUsage(tx, p.companyId) }))
    if (!s.readBills || !s.apiKeyEnc) throw new HttpError(409, 'Reading bills is not turned on for this company. An administrator can turn it on in Settings › Smart Alerts & AI Ask.', 'ai_off')
    const apiKey = openKey(s.apiKeyEnc)
    if (!apiKey) throw new HttpError(409, 'The saved API key can no longer be read. An administrator needs to enter it again in Settings.', 'ai_key')
    const log = (status: string, t: { input: number; output: number }, error: string | null) => withCompany(db, p.companyId, tx => tx.query(
      `INSERT INTO ai_usage (company_id, user_id, question, status, input_tokens, output_tokens, tools, error) VALUES ($1,$2,$3,$4,$5,$6,'{read_bill}',$7)`, [p.companyId, p.userId, `Bill: ${b.fileName}`, status, t.input, t.output, error]))
    const none = { input: 0, output: 0 }
    if (u.used >= s.monthlyTokenCap) {
      await log('capped', none, null)
      throw new HttpError(409, `This month's AI allowance (${s.monthlyTokenCap.toLocaleString('en-US')} tokens) is used up. Enter the bill by hand, or ask an administrator to raise the cap in Settings.`, 'ai_capped')
    }
    let r: Awaited<ReturnType<typeof readBillFile>>
    try { r = await readBillFile({ apiKey, settings: s, kind, data }) } catch (e) {
      const known = e instanceof Unreadable
      const msg = known ? e.message : aiErrorText(e)
      await log('error', known ? e.tokens : none, msg)
      req.log.warn({ err: (e as Error).message }, 'read bill failed')
      throw new HttpError(known ? 422 : 502, msg, known ? 'unreadable' : 'ai_error')
    }
    await log('ok', r.tokens, null)
    return withCompany(db, p.companyId, async tx => {
      // what the AI read, word for word: the draft made from it records what the user then changed
      await audit(tx, p, 'ai.read_bill', 'ai_usage', b.fileName, null, { file: b.fileName, read: r.read }, req.ip)
      if (!r.read.is_supplier_bill) return { isBill: false as const, what: r.read.what_it_is }
      return { isBill: true as const, fill: await matchBill(tx, p, r.read, today()) }
    })
  })
}
