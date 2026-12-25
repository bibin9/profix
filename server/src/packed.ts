import type { FastifyReply } from 'fastify'
import type { Tx } from './db.js'

/*
 * The largest lists of the books (the ledger, stock moves, sales invoices), sent small when the screens ask with pack=1
 * (performance report, 25 Dec). A list written as objects repeats every field name on every row: two years of a busy
 * trader's ledger came to 47 MB, most of it names. Packed, the names are sent once and each row is a plain array, made as
 * text by the database, so this server neither builds the objects nor writes them out while other people wait. The figures
 * are the same, digit for digit. The screens turn the rows back into the same objects (src/lib/unpack.ts). Without pack=1
 * every answer is as it always was.
 */
export interface Packing {
  /** the fields of a row, in order */
  cols: string[]
  /** fields sent as text, so that a figure or a long number arrives as the full list sends it */
  text?: string[]
  /** a field that holds rows itself: the fields of those, in order */
  sub?: Record<string, string[]>
}

/** Runs a list query and gives the answer with its rows packed, in the query's order. It is returned as text, not sent from
 *  here, so the database connection is free again before a slow line has taken it all. */
export async function packedAnswer(reply: FastifyReply, tx: Pick<Tx, 'query'>, sql: string, args: unknown[], pack: Packing, more: Record<string, unknown> = {}): Promise<string> {
  const row = pack.cols.map(c => `x."${c}"${pack.text?.includes(c) ? '::text' : ''}`).join(', ')
  const r = await tx.query<{ rows: string }>(`SELECT '[' || COALESCE(string_agg(json_build_array(${row})::text, ','), '') || ']' AS rows FROM (${sql}) x`, args)
  const head = JSON.stringify({ pack: 1, cols: pack.cols, sub: pack.sub ?? {}, ...more })
  void reply.type('application/json; charset=utf-8')
  return `${head.slice(0, -1)},"rows":${r.rows[0]!.rows}}`
}
/** A row inside a row: an array of these values, or with names when the list is not packed. */
export const jsonRow = (packed: boolean, fields: [name: string, sql: string][]) =>
  packed ? `json_build_array(${fields.map(f => f[1]).join(', ')})` : `json_build_object(${fields.map(f => `'${f[0]}', ${f[1]}`).join(', ')})`

/* When many people sign in at the same moment (the start of a working day), only a few of these large lists are made at a
   time and the rest wait their turn here, without a database connection. The small lists, My Tasks and every save then go
   between them, and the server never holds many large lists at once. */
const AT_ONCE = 3
let making = 0
const waiting: (() => void)[] = []
export async function fewAtOnce<T>(make: () => Promise<T>): Promise<T> {
  if (making < AT_ONCE) making++
  else await new Promise<void>(go => waiting.push(go))
  try { return await make() } finally {
    const next = waiting.shift()
    // the place goes straight to the one waiting longest
    if (next) next(); else making--
  }
}
