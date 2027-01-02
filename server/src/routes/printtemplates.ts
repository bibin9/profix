import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, conflict, notFound, requirePerm } from '../access.js'
import { me } from '../app.js'

/* 31 Dec (client): print templates. A company makes its own pages for quotations, invoices and every other document (where the
   logo goes, which fields are on it, the font, the columns, the words) and picks one for each document type. They are kept with
   the company's features, beside its one standard design (/company/paper), and only the settings right changes them. */
const words = (max: number) => z.string().max(max)
const key = z.string().min(1).max(80)
const record = <T extends z.ZodTypeAny>(v: T, max: number) => z.record(key, v).refine(r => Object.keys(r).length <= max, 'The template has too many settings.')
/** 2 Jan: what the company's own QR code opens: its contact card, a WhatsApp chat or a link */
export const ContactQr = z.object({ opens: z.enum(['card', 'whatsapp', 'link']), to: z.string().max(300), words: z.string().max(60) }).strict()
const Block = z.object({ id: z.string().regex(/^([a-z]{2,12}|(text|line)[1-6])$/), align: z.enum(['left', 'center', 'right']).optional(), size: z.number().min(50).max(250).optional(), look: z.enum(['plain', 'box', 'fill', 'colour']).optional(), across: z.boolean().optional() }).strict()
const Layout = z.object({
  font: z.enum(['plex', 'calibri', 'inter', 'roboto', 'opensans', 'jakarta', 'arial', 'times', 'georgia']),
  size: z.number().min(80).max(130), margin: z.number().min(6).max(30), top: z.number().min(0).max(90), logo: z.number().min(6).max(60), table: z.enum(['colour', 'lines', 'grid', 'stripes']),
  rows: z.array(z.object({ band: z.boolean().optional(), cells: z.array(z.object({ w: z.number().min(1).max(12), items: z.array(Block).min(1).max(30) }).strict()).min(1).max(4) }).strict()).min(1).max(40),
  off: z.array(key).max(200), offCols: z.array(z.string().regex(/^[a-z]{1,20}$/)).max(60), pictures: z.boolean().optional(), order: record(z.array(key).max(200), 10),
  labels: record(words(80), 300), widths: record(z.number().min(5).max(150), 60), texts: record(words(1000), 6), qr: ContactQr.optional(),
}).strict()
const TemplateIn = z.object({
  name: z.string().trim().min(1, 'Enter a name for the template.').max(60, 'Keep the name under 60 letters.'), rev: z.number().int().min(0),
  accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'The colour must be a hex code such as #0f5c63.'), arabic: z.boolean(), message: words(1000), layout: Layout,
  /** the document types it is used for from now on, chosen when it is made */
  use: z.array(z.string().regex(/^[a-z-]{2,30}$/)).max(60).default([]),
}).strict()
const MAX = 30
type Template = Omit<z.infer<typeof TemplateIn>, 'use'> & { id: string }
type Kept = { paperTemplates: Template[]; paperUse: Record<string, string> }

export async function printTemplateRoutes(app: FastifyInstance) {
  const db = app.db
  const readId = (params: unknown) => { const r = z.object({ id: z.string().regex(/^[a-z0-9-]{4,40}$/) }).safeParse(params); if (!r.success) throw notFound('Print template'); return r.data.id }
  /** Reads what is kept with the row locked, changes it and writes it back, with what changed in the audit log. */
  const change = (p: ReturnType<typeof me>, ip: string, entityId: string, fn: (k: Kept) => { action: string; was: unknown; now: unknown }) => withCompany(db, p.companyId, async tx => {
    const cur = (await tx.query<{ features: Partial<Kept> | null }>('SELECT features FROM company WHERE id=$1 FOR UPDATE', [p.companyId])).rows[0]
    if (!cur) throw notFound('Company')
    const kept: Kept = { paperTemplates: [...(cur.features?.paperTemplates ?? [])], paperUse: { ...(cur.features?.paperUse ?? {}) } }
    const { action, was, now } = fn(kept)
    await tx.query(`UPDATE company SET features=COALESCE(features, '{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.companyId, JSON.stringify(kept)])
    await audit(tx, p, action, 'print_template', entityId, was, now, ip)
    return kept
  })

  app.put('/company/print-templates/:id', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const id = readId(req.params)
    const parsed = TemplateIn.safeParse(req.body)
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Check the template.')
    const { use, ...b } = parsed.data
    const blocks = b.layout.rows.flatMap(r => r.cells.flatMap(c => c.items.map(x => x.id)))
    if (!blocks.includes('lines')) throw badRequest('The items table must stay on the page.')
    if (new Set(blocks).size !== blocks.length) throw badRequest('Each block can be on the page once.')
    return change(p, req.ip, id, k => {
      const at = k.paperTemplates.findIndex(t => t.id === id), was = k.paperTemplates[at]
      if (k.paperTemplates.some(t => t.id !== id && t.name.toLowerCase() === b.name.toLowerCase())) throw conflict('Another template has this name.')
      if (!was && b.rev > 0) throw conflict('This template was deleted by someone else.')
      if (was && (was.rev ?? 0) !== b.rev) throw conflict('Someone else changed this template after you opened it. Close it and open it again to see their changes.')
      if (!was && k.paperTemplates.length >= MAX) throw badRequest(`A company can keep up to ${MAX} templates. Delete one that is not used first.`)
      const now: Template = { id, ...b, accent: b.accent.toLowerCase(), rev: b.rev + 1 }
      if (was) k.paperTemplates[at] = now; else k.paperTemplates.push(now)
      for (const kind of use) k.paperUse[kind] = id
      return { action: was ? 'update' : 'create', was: was ?? null, now: { ...now, ...(use.length ? { use } : {}) } }
    })
  })
  app.delete('/company/print-templates/:id', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const id = readId(req.params)
    return change(p, req.ip, id, k => {
      const was = k.paperTemplates.find(t => t.id === id)
      if (!was) throw notFound('Print template')
      k.paperTemplates = k.paperTemplates.filter(t => t.id !== id)
      // the documents it was used for go back to the standard design
      k.paperUse = Object.fromEntries(Object.entries(k.paperUse).filter(([, v]) => v !== id))
      return { action: 'delete', was, now: null }
    })
  })
  app.put('/company/print-template-use', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const parsed = z.object({ use: z.record(z.string().regex(/^[a-z-]{2,30}$/), z.string().max(40)) }).strict().safeParse(req.body)
    if (!parsed.success || Object.keys(parsed.data.use).length > 60) throw badRequest('Choose the documents and the template.')
    return change(p, req.ip, 'use', k => {
      const was = { ...k.paperUse }
      for (const [kind, id] of Object.entries(parsed.data.use)) {
        if (!id) delete k.paperUse[kind]
        else if (k.paperTemplates.some(t => t.id === id)) k.paperUse[kind] = id
        else throw conflict('This template was deleted by someone else.')
      }
      return { action: 'update', was, now: k.paperUse }
    })
  })
}
