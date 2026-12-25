/** A large list as the server sends it with pack=1 (server/src/packed.ts): the field names once, then each row as an array. */
export interface Packed { pack: 1; cols: string[]; sub: Record<string, string[]>; rows: unknown[][] }
const isPacked = (x: unknown): x is Packed => !!x && typeof x === 'object' && (x as Packed).pack === 1

const toObject = (cols: string[], row: unknown[]) => { const o: Record<string, unknown> = {}; for (let i = 0; i < cols.length; i++) o[cols[i]!] = row[i]; return o }
/** The rows of a packed list as the same objects the plain list holds. A server that does not pack yet sends the plain list,
 *  which is taken as it is. make: turns each row into what the screens keep as it is read, so both never stand in memory. */
export function unpack<T, R = T>(answer: Packed | T[], make?: (row: T, i: number) => R): R[] {
  if (!isPacked(answer)) return make ? answer.map(make) : answer as unknown as R[]
  const { cols, rows } = answer
  const subs = Object.entries(answer.sub).map(([name, names]) => ({ at: cols.indexOf(name), names })).filter(s => s.at >= 0)
  // each array is let go as soon as its object is made, so the list is not held twice
  const out = rows as unknown[]
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    for (const s of subs) { const inner = row[s.at] as unknown[][] | null; row[s.at] = (inner ?? []).map(x => toObject(s.names, x)) }
    const o = toObject(cols, row) as T
    out[i] = make ? make(o, i) : o
  }
  return out as R[]
}
