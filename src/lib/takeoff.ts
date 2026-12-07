/* Drawing take-off for MEP estimates: read a DXF drawing (the open CAD exchange format AutoCAD and most MEP tools
   export), count the symbol blocks by name and measure cable and pipe runs by layer, then turn the counts into BOQ
   lines with material, labour and the stock item. In production a scanned PDF drawing goes to a vision model for the
   same counts; the DXF path is exact and runs offline. */
import type { Data } from './types'
import { PostingError } from './engine'
import { addLine, type BoqLine } from './estimate'
import { audit } from './approvals'
import { round2 } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export interface DxfModel { inserts: { block: string; layer: string; x: number; y: number }[]; runs: { layer: string; pts: [number, number][]; len: number }[]; unitsToM: number; bounds: [number, number, number, number] }

/** Minimal DXF reader: INSERT (symbol) and LINE / LWPOLYLINE (runs) entities with their layer, and the drawing units. */
export function parseDxf(text: string): DxfModel {
  const raw = text.replace(/\r/g, '').split('\n')
  if (raw.length < 4 || !raw.some(l => l.trim() === 'SECTION')) fail('This is not a DXF drawing. Export the plan from CAD as DXF (any version).')
  const pairs: [number, string][] = []
  for (let i = 0; i + 1 < raw.length; i += 2) pairs.push([Number(raw[i].trim()), raw[i + 1].trim()])
  let units = 4 // millimetres unless $INSUNITS says otherwise
  const iu = pairs.findIndex(([c, v]) => c === 9 && v === '$INSUNITS')
  if (iu >= 0 && pairs[iu + 1]?.[0] === 70) units = Number(pairs[iu + 1][1])
  const unitsToM = units === 6 ? 1 : units === 5 ? 0.01 : units === 1 ? 0.0254 : 0.001
  const inserts: DxfModel['inserts'] = [], runs: DxfModel['runs'] = []
  let inEntities = false
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i]
    if (c === 2 && v === 'ENTITIES') { inEntities = true; continue }
    if (c === 0 && v === 'ENDSEC') inEntities = false
    if (!inEntities || c !== 0) continue
    const body: [number, string][] = []
    for (let j = i + 1; j < pairs.length && pairs[j][0] !== 0; j++) body.push(pairs[j])
    const get = (code: number) => body.find(p => p[0] === code)?.[1]
    const layer = get(8) ?? '0'
    if (v === 'INSERT') inserts.push({ block: get(2) ?? '', layer, x: Number(get(10) ?? 0), y: Number(get(20) ?? 0) })
    else if (v === 'LINE') { const pts: [number, number][] = [[Number(get(10)), Number(get(20))], [Number(get(11)), Number(get(21))]]; runs.push({ layer, pts, len: 0 }) }
    else if (v === 'LWPOLYLINE') {
      const pts: [number, number][] = []
      for (let k = 0; k < body.length; k++) if (body[k][0] === 10) pts.push([Number(body[k][1]), Number(body.find((p, m) => m > k && p[0] === 20)?.[1] ?? 0)])
      if (Number(get(70) ?? 0) & 1 && pts.length > 2) pts.push(pts[0])
      runs.push({ layer, pts, len: 0 })
    }
  }
  for (const r of runs) r.len = round2(r.pts.slice(1).reduce((s, p, k) => s + Math.hypot(p[0] - r.pts[k][0], p[1] - r.pts[k][1]), 0) * unitsToM)
  const xs = [...inserts.map(p => p.x), ...runs.flatMap(r => r.pts.map(p => p[0]))], ys = [...inserts.map(p => p.y), ...runs.flatMap(r => r.pts.map(p => p[1]))]
  if (!xs.length) fail('No symbols or runs found in the drawing.')
  return { inserts, runs, unitsToM, bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }
}

/** How a symbol block or a run layer becomes a BOQ line. Block and layer names follow common MEP CAD standards; unknown ones are listed for a person to map. */
export interface TakeoffRule { match: RegExp; by: 'block' | 'layer'; section: string; description: string; unit: string; sku?: string; matPer: number; labourHrs: number; crew: string; wastage: number; colour: string }
export const RULES: TakeoffRule[] = [
  { match: /^(E[-_])?(LIGHT|LT|LUM)[-_]?(PANEL|PNL)?/i, by: 'block', section: 'Electrical', description: 'Light points with 18W LED panel', unit: 'Point', sku: 'LED-18', matPer: 1, labourHrs: 0.75, crew: 'Electrician', wastage: 0, colour: '#f2b705' },
  { match: /^(E[-_])?(DOWN|DL)/i, by: 'block', section: 'Electrical', description: 'Light points with 9W LED downlight', unit: 'Point', sku: 'BLB-09', matPer: 1, labourHrs: 0.6, crew: 'Electrician', wastage: 0, colour: '#e09f00' },
  { match: /^(E[-_])?(SKT|SOCKET|SSO)/i, by: 'block', section: 'Electrical', description: 'Socket outlets 13A', unit: 'No', sku: 'SKT-13A', matPer: 1, labourHrs: 0.5, crew: 'Electrician', wastage: 0, colour: '#2563eb' },
  { match: /^(E[-_])?(SW|SWITCH)/i, by: 'block', section: 'Electrical', description: 'Light switches 1 gang', unit: 'No', sku: 'SWT-1G', matPer: 1, labourHrs: 0.4, crew: 'Electrician', wastage: 0, colour: '#0ea5a4' },
  { match: /^(E[-_])?(DB|PANELBOARD|DIST)/i, by: 'block', section: 'Electrical', description: 'Distribution board 12-way, wired and tested', unit: 'No', sku: 'DB-12W', matPer: 1, labourHrs: 8, crew: 'Electrician', wastage: 0, colour: '#7c3aed' },
  { match: /^(F[-_])?(SD|SMOKE)/i, by: 'block', section: 'Fire fighting', description: 'Smoke detectors, addressable', unit: 'No', matPer: 1, labourHrs: 0.5, crew: 'Electrician', wastage: 0, colour: '#dc2626' },
  { match: /^(E[-_])?(CABLE|CBL|WIRING)/i, by: 'layer', section: 'Electrical', description: 'Wiring 2.5mm² in conduit, light and socket circuits', unit: 'm', sku: 'CBL-25', matPer: 0.01, labourHrs: 0.08, crew: 'Electrician', wastage: 10, colour: '#ea580c' },
  { match: /^(E[-_])?(CONDUIT|CND)/i, by: 'layer', section: 'Electrical', description: 'PVC conduit 20mm, concealed', unit: 'm', sku: 'CND-20', matPer: 0.34, labourHrs: 0.1, crew: 'Electrician', wastage: 5, colour: '#64748b' },
  { match: /^(P[-_])?(CW|HW|WATER|PPR)/i, by: 'layer', section: 'Plumbing & drainage', description: 'PPR pipework 20–32mm, hot and cold water', unit: 'm', matPer: 1, labourHrs: 0.35, crew: 'Plumber', wastage: 5, colour: '#0284c7' },
]
const ruleFor = (name: string, by: TakeoffRule['by']) => RULES.find(r => r.by === by && r.match.test(name))

export interface TakeoffRow { key: string; source: string; by: 'block' | 'layer'; qty: number; rule?: TakeoffRule }
export function takeoff(m: DxfModel): TakeoffRow[] {
  const rows = new Map<string, TakeoffRow>()
  for (const p of m.inserts) { const r = ruleFor(p.block, 'block'); const k = r ? r.description : `block:${p.block}`; const x = rows.get(k) ?? { key: k, source: p.block, by: 'block' as const, qty: 0, rule: r }; x.qty += 1; rows.set(k, x) }
  for (const run of m.runs) { const r = ruleFor(run.layer, 'layer'); if (!r && /^(0|DEFPOINTS|A[-_]|WALL|GRID|TEXT|DIM)/i.test(run.layer)) continue; const k = r ? r.description : `layer:${run.layer}`; const x = rows.get(k) ?? { key: k, source: run.layer, by: 'layer' as const, qty: 0, rule: r }; x.qty = round2(x.qty + run.len); rows.set(k, x) }
  return [...rows.values()].map(r => ({ ...r, qty: r.by === 'layer' ? Math.ceil(r.qty) : r.qty })).sort((a, b) => (a.rule ? 0 : 1) - (b.rule ? 0 : 1) || a.key.localeCompare(b.key))
}

/** Add the mapped quantities to an estimate as BOQ lines, costed at today's item cost. */
export function addTakeoffToEstimate(d: Data, estimateId: string, rows: TakeoffRow[], drawing: string, by: string) {
  const use = rows.filter(r => r.rule && r.qty > 0)
  if (!use.length) fail('Nothing to add: map at least one symbol or layer.')
  const added: BoqLine[] = []
  for (const r of use) {
    const rule = r.rule!
    const cost = rule.sku ? d.items.find(i => i.sku === rule.sku)?.cost ?? 0 : rule.section === 'Fire fighting' ? 95 : 18
    added.push(addLine(d, estimateId, { section: rule.section, description: `${rule.description} (from ${drawing})`, unit: rule.unit, qty: r.qty, sku: rule.sku, matPer: rule.matPer, matRate: cost, wastage: rule.wastage, labourHrs: rule.labourHrs, crew: rule.crew, equipHrs: 0, equipRate: 0 }, by))
  }
  const e = d.estimates?.find(x => x.id === estimateId)
  if (e) audit(d, by, e.id, e.no, 'Drawing take-off', `${drawing}: ${use.map(r => `${r.qty} ${r.rule!.unit} ${r.source}`).join(', ')}`)
  return added
}

/* ---------------- a sample drawing: ground floor electrical layout of a small villa ---------------- */
export function sampleDxf(): string {
  const out: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES']
  const ins = (block: string, layer: string, x: number, y: number) => out.push('0', 'INSERT', '8', layer, '2', block, '10', String(x), '20', String(y), '30', '0')
  const poly = (layer: string, pts: [number, number][], closed = false) => { out.push('0', 'LWPOLYLINE', '8', layer, '90', String(pts.length), '70', closed ? '1' : '0'); for (const [x, y] of pts) out.push('10', String(x), '20', String(y)) }
  // walls: three rooms and a corridor, 18 m × 12 m
  poly('A-WALL', [[0, 0], [18000, 0], [18000, 12000], [0, 12000]], true)
  poly('A-WALL', [[7000, 0], [7000, 12000]]); poly('A-WALL', [[7000, 7000], [18000, 7000]]); poly('A-WALL', [[12500, 0], [12500, 7000]])
  const rooms: [number, number, number, number][] = [[0, 0, 7000, 12000], [7000, 0, 12500, 7000], [12500, 0, 18000, 7000], [7000, 7000, 18000, 12000]]
  let n = 0
  for (const [x0, y0, x1, y1] of rooms) {
    // a grid of panel lights every 2.4 m, sockets along the walls every 3 m, a switch by the door
    const lights: [number, number][] = []
    for (let x = x0 + 1200; x < x1 - 600; x += 2400) for (let y = y0 + 1200; y < y1 - 600; y += 2400) { ins('E-LIGHT-PANEL', 'E-LIGHTING', x, y); lights.push([x, y]); n++ }
    for (let x = x0 + 1500; x < x1 - 500; x += 3000) { ins('E-SKT-13A', 'E-POWER', x, y0 + 300); ins('E-SKT-13A', 'E-POWER', x, y1 - 300) }
    ins('E-SW-1G', 'E-LIGHTING', x0 + 400, y0 + 1000)
    ins('F-SMOKE-DET', 'F-ALARM', (x0 + x1) / 2, (y0 + y1) / 2 + 600)
    // lighting circuit: switch to each light in turn; power ring along the sockets
    poly('E-CABLE', [[x0 + 400, y0 + 1000], ...lights])
    poly('E-CABLE', [[x0 + 300, y0 + 300], [x1 - 300, y0 + 300], [x1 - 300, y1 - 300], [x0 + 300, y1 - 300]])
    poly('E-CONDUIT', [[x0 + 400, y0 + 1000], ...lights])
  }
  ins('E-DB-12W', 'E-POWER', 600, 6000)
  poly('E-CABLE', [[600, 6000], [7000, 6000], [12500, 3500], [18000, 3500]])
  poly('E-CONDUIT', [[600, 6000], [7000, 6000], [12500, 3500], [18000, 3500]])
  void n
  out.push('0', 'ENDSEC', '0', 'EOF')
  return out.join('\n')
}
