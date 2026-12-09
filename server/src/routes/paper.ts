import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, canBranch, badRequest, notFound, conflict, type Principal } from '../access.js'
import { ensureListValue } from '../lists.js'
import { me } from '../app.js'
import { postOpening, OpeningIn } from './masters.js'

/* Paper and board on the server (full test 9 Dec): an item kept in whole sheets gets its GSM and sheet size, and REAM
   (and PLT) become its pack units with the right number of sheets. The sample paper items come with opening stock. */
const Spec = z.object({
  gsm: z.number().min(20, 'Enter the paper weight in GSM, between 20 and 2000.').max(2000, 'Enter the paper weight in GSM, between 20 and 2000.'),
  widthCm: z.number().gt(0).max(300), lengthCm: z.number().gt(0).max(300),
  sheetsPerReam: z.number().int('Enter the sheets in a ream as a whole number, such as 500 or 250.').min(1),
  reamsPerPallet: z.number().int('Enter the reams on a pallet as a whole number.').min(0).optional(),
})
type SpecT = z.infer<typeof Spec>
const SAMPLE: { sku: string; name: string; spec: SpecT; cost: number; price: number; hs: string; origin: string }[] = [
  { sku: 'PAP-ART300', name: 'Art board gloss 300 gsm 70 × 100', spec: { gsm: 300, widthCm: 70, lengthCm: 100, sheetsPerReam: 100, reamsPerPallet: 40 }, cost: 0.96, price: 1.25, hs: '4810.13.00', origin: 'CN' },
  { sku: 'PAP-WF80', name: 'Woodfree offset 80 gsm 61 × 86', spec: { gsm: 80, widthCm: 61, lengthCm: 86, sheetsPerReam: 500, reamsPerPallet: 50 }, cost: 0.17, price: 0.23, hs: '4802.56.00', origin: 'ID' },
  { sku: 'PAP-A4-80', name: 'Copy paper A4 80 gsm', spec: { gsm: 80, widthCm: 21, lengthCm: 29.7, sheetsPerReam: 500, reamsPerPallet: 200 }, cost: 0.024, price: 0.034, hs: '4802.56.10', origin: 'TH' },
  { sku: 'PAP-DUP250', name: 'Duplex board grey back 250 gsm 65 × 90', spec: { gsm: 250, widthCm: 65, lengthCm: 90, sheetsPerReam: 100, reamsPerPallet: 60 }, cost: 0.52, price: 0.70, hs: '4810.92.00', origin: 'IN' },
]

async function ensureUom(tx: Tx, companyId: string, code: string, name: string) {
  await tx.query(`INSERT INTO uom (company_id, code, name, decimals) VALUES ($1,$2,$3,0) ON CONFLICT (company_id, code) DO NOTHING`, [companyId, code, name])
}
async function setPaper(tx: Tx, p: Principal, sku: string, spec: SpecT | null, ip?: string) {
  const it = (await tx.query<{ uom: string; decimals: number; kind: string; paper: SpecT | null; buy_uom: string | null; sell_uom: string | null }>(
    'SELECT i.uom, u.decimals, i.kind, i.paper, i.buy_uom, i.sell_uom FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom WHERE i.company_id=$1 AND i.sku=$2', [p.companyId, sku])).rows[0]
  if (!it) throw notFound('Item')
  if (!spec) {
    await tx.query('UPDATE item SET paper=NULL, version=version+1 WHERE company_id=$1 AND sku=$2', [p.companyId, sku])
    await audit(tx, p, 'paper', 'item', sku, it.paper, null, ip)
    return
  }
  if (it.kind !== 'stock') throw badRequest(`${sku} is not a stock item. Paper is kept in stock, in sheets.`)
  if (it.decimals !== 0) throw badRequest(`${sku} is kept in ${it.uom}. Paper is kept in whole sheets (SHT or PCS).`)
  const pallet = spec.reamsPerPallet || undefined
  const clean = { gsm: spec.gsm, widthCm: spec.widthCm, lengthCm: spec.lengthCm, sheetsPerReam: spec.sheetsPerReam, ...(pallet ? { reamsPerPallet: pallet } : {}) }
  await ensureUom(tx, p.companyId, 'REAM', 'Ream')
  if (spec.sheetsPerReam > 1)
    await tx.query(`INSERT INTO item_unit (company_id, sku, uom, factor) VALUES ($1,$2,'REAM',$3) ON CONFLICT (company_id, sku, uom) DO UPDATE SET factor=$3`, [p.companyId, sku, spec.sheetsPerReam])
  if (pallet) {
    await ensureUom(tx, p.companyId, 'PLT', 'Pallet')
    await tx.query(`INSERT INTO item_unit (company_id, sku, uom, factor) VALUES ($1,$2,'PLT',$3) ON CONFLICT (company_id, sku, uom) DO UPDATE SET factor=$3`, [p.companyId, sku, spec.sheetsPerReam * pallet])
  }
  await tx.query(`UPDATE item SET paper=$3, buy_uom=COALESCE(buy_uom, $4), sell_uom=COALESCE(sell_uom, 'REAM'), version=version+1 WHERE company_id=$1 AND sku=$2`,
    [p.companyId, sku, JSON.stringify(clean), pallet ? 'PLT' : 'REAM'])
  await audit(tx, p, 'paper', 'item', sku, it.paper, clean, ip)
}

export async function paperRoutes(app: FastifyInstance) {
  const db = app.db
  app.post('/items/:sku/paper', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    const b = z.object({ paper: Spec.nullable() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => { await setPaper(tx, p, sku, b.paper, req.ip); return { sku, paper: b.paper } })
  })
  app.post('/paper/sample', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    requirePerm(p, 'inventory', 'post')
    return withCompany(db, p.companyId, async tx => {
      const have = new Set((await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND sku = ANY($2)', [p.companyId, SAMPLE.map(s => s.sku)])).rows.map(r => r.sku))
      const todo = SAMPLE.filter(s => !have.has(s.sku))
      if (!todo.length) throw conflict('The sample paper items are already there.')
      const wh = (await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM warehouse WHERE company_id=$1 AND active ORDER BY code', [p.companyId])).rows.find(w => canBranch(p, w.branch_id))
      if (!wh) throw badRequest('Add a warehouse first.')
      await ensureUom(tx, p.companyId, 'SHT', 'Sheet')
      await ensureListValue(tx, p.companyId, 'item_category', 'Paper & Board', 'Paper & Board')
      for (const g of ['Paper', 'Board']) await ensureListValue(tx, p.companyId, 'item_group', g, g, 'Paper & Board')
      for (const s of todo) {
        await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, kind, std_cost, sale_price, reorder_level, tax_code, hs_code, origin)
                        VALUES ($1,$2,$3,NULL,'SHT','Paper & Board',$4,'stock',$5,$6,$7,'SR',$8,$9)`,
          [p.companyId, s.sku, s.name, s.spec.gsm >= 200 ? 'Board' : 'Paper', s.cost, s.price, s.spec.sheetsPerReam * 20, s.hs, s.origin])
        await audit(tx, p, 'create', 'item', s.sku, null, { sku: s.sku, name: s.name, sample: 'paper' }, req.ip)
        await setPaper(tx, p, s.sku, s.spec, req.ip)
        await postOpening(tx, p, s.sku, OpeningIn.parse({ qty: String(s.spec.sheetsPerReam * (s.spec.reamsPerPallet ?? 10) * 3), unitCost: String(s.cost), stores: [{ wh: wh.id, qty: String(s.spec.sheetsPerReam * (s.spec.reamsPerPallet ?? 10) * 3) }] }), req.ip)
      }
      return { added: todo.map(s => s.sku), wh: wh.id }
    })
  })
}
