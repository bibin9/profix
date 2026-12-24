/* The lists of the books kept between reads (performance test, 24 Dec). After every save the screens read about a hundred
   lists again although a save changes a handful, so on large books each save took as long as signing in. The server now
   says which tables a list was made from, and which tables changed since a moment it names (the cursor): a list none of
   whose tables changed is still exactly what a new read would give, and is used as it is. See server/src/changes.ts. */

/** The server's answer to GET /books/changes. */
export interface BookChanges { version: string; cursor: string; today: string; all?: true; tables: Record<string, string> }
/** A list as read: its rows, the tables it was made from, and the cursor taken before it was read. */
export interface Kept<T = unknown> { value: T; tables: string[]; at: string; readAt: number }

/** An approval says when it is due and who it waits for now, which moves with the clock alone: such a list is kept for a few minutes. */
const BY_THE_CLOCK = ['approval_request', 'process_template']
const CLOCK_MS = 10 * 60_000
const later = (a: string, b: string) => BigInt(a) > BigInt(b)

export class KeptBooks {
  private readonly lists = new Map<string, Kept>()
  private version = ''
  private today = ''
  forget() { this.lists.clear() }
  /** The moment to ask changes from: the oldest among the lists kept; nothing kept, nothing to ask from. */
  since(): string | null {
    let min: string | null = null
    for (const l of this.lists.values()) if (min === null || later(min, l.at)) min = l.at
    return min
  }
  /** Take the server's answer: another version of the server, or another day, starts afresh (dates decide what is overdue). */
  start(c: BookChanges | null) {
    if (!c || c.version !== this.version || c.today !== this.today) this.forget()
    if (c) { this.version = c.version; this.today = c.today }
  }
  /** What was read before, and whether it still stands as it is. */
  look<T>(name: string, c: BookChanges | null, now = Date.now()): { kept: Kept<T>; stands: boolean } | null {
    const l = this.lists.get(name) as Kept<T> | undefined
    if (!l || !c) return null
    const stands = !c.all && !l.tables.some(t => c.tables[t] !== undefined && !later(l.at, c.tables[t]))
      && !(now - l.readAt > CLOCK_MS && l.tables.some(t => BY_THE_CLOCK.includes(t)))
    // nothing it is made from changed up to this answer's cursor: from now on only what comes after counts
    if (stands && later(c.cursor, l.at)) l.at = c.cursor
    return { kept: l, stands }
  }
  /** Keep a list just read. Without its tables, or a cursor taken before the read, it is not kept; an older read never replaces a newer one. */
  keep<T>(name: string, value: T, tables: string[] | null, c: BookChanges | null, now = Date.now()) {
    const was = this.lists.get(name)
    if (was && c && later(was.at, c.cursor)) return
    if (!tables?.length || !c) { this.lists.delete(name); return }
    this.lists.set(name, { value, tables, at: c.cursor, readAt: now })
  }
}

/** Add the documents written since to the list held, in the server's order (newest first). Null when the counts do not agree. */
export function mergeNews<T extends { id: string; date: string; docNo: string }>(held: T[], news: { rows: T[]; total: number; parts: number }, partsOf: (x: T) => number): T[] | null {
  let rows = held
  if (news.rows.length) {
    const byId = new Map(held.map(x => [x.id, x]))
    for (const x of news.rows) byId.set(x.id, x)
    rows = [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.docNo < b.docNo ? 1 : a.docNo > b.docNo ? -1 : 0))
  }
  return rows.length === news.total && rows.reduce((s, x) => s + partsOf(x), 0) === news.parts ? rows : null
}

/** The same for a list in the server's own order: every row counts by its version, so a row that changed without coming is noticed. */
export function mergeRows<T extends { id: string; version: number }>(held: T[], news: { rows: T[]; total: number; parts: number }, order: (a: T, b: T) => number): T[] | null {
  let rows = held
  if (news.rows.length) {
    const byId = new Map(held.map(x => [x.id, x]))
    for (const x of news.rows) byId.set(x.id, x)
    rows = [...byId.values()].sort(order)
  }
  return rows.length === news.total && rows.reduce((s, x) => s + x.version, 0) === news.parts ? rows : null
}
