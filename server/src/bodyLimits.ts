import type { FastifyInstance } from 'fastify'
import { Decimal } from 'decimal.js'
import { HttpError } from './access.js'
import { QTY_MAX } from './money.js'

/**
 * Round 16 (16 Dec, from the user: "That kind of checking every screen is required right?"). One check in front of every
 * save the server takes, so no screen can store an absurd figure even when its page misses one:
 * - a quantity (qty, quantity, …Qty) at most 9,999,999.9999 either way;
 * - a money figure (amount, price, cost, salary, allowance, debit, credit, balance, total, …) at most 999,999,999.99 either way;
 * - a date (…date, …Date, …On) a real calendar day between 1900 and 2100.
 * Only numbers and number-like strings under those names are looked at; codes, phone numbers, TRNs and IBANs are strings under
 * other names and pass untouched. Each route keeps its own checks (required fields, at least zero, decimals); this only adds a
 * ceiling they did not have. The message names the field and, inside a list of lines, the line.
 */
export const MONEY_MAX = new Decimal('999999999.99')
export const YEAR_MIN = 1900
export const YEAR_MAX = 2100

const QTY_KEY = /^(qty|quantity)$|(Qty|Quantity)$/
const MONEY_KEY = /^(amount|price|cost|total|net|gross|debit|credit|balance|salary|basic|paid|fee|charge|rent|deposit|advance|bonus|deduction|overtime)$|(Amount|Price|Cost|Total|Debit|Credit|Balance|Salary|Allowance|Fee|Charge|Limit|Budget|Deduction|Advance|Bonus|Rent|Deposit|Paid)$/
const DATE_KEY = /(^date$|Date$|^(dueOn|validUntil|expiresOn|joinedOn|startOn|endOn)$)/

const words = (k: string) => { const w = k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/\bqty\b/, 'quantity'); return w.charAt(0).toUpperCase() + w.slice(1) }
const grouped = (d: Decimal, dp: number) => d.toFixed(dp).replace(/\.0+$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const asNumber = (v: unknown): Decimal | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? new Decimal(v) : null
  if (typeof v === 'string') { const s = v.trim().replace(/,/g, ''); return /^-?\d+(\.\d+)?$/.test(s) ? new Decimal(s) : null }
  return null
}
export function realDate(v: string): boolean {
  const m = /^(\d{4,})-(\d{2})-(\d{2})/.exec(v)
  if (!m) return true // not a date written as YYYY-MM-DD: left to the route's own check
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (y < YEAR_MIN || y > YEAR_MAX || mo < 1 || mo > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

/** The first figure in a request body that is over its limit, as a sentence for the user, or null when all is well. */
export function bodyProblem(body: unknown): string | null {
  const walk = (v: unknown, key: string, where: string, depth: number): string | null => {
    if (depth > 8 || v == null) return null
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length && i < 5000; i++) { const p = walk(v[i], key, /lines?$|items?$|rows?$/i.test(key) ? `Line ${i + 1}: ` : where, depth + 1); if (p) return p }
      return null
    }
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) { const p = walk(x, k, where, depth + 1); if (p) return p }
      return null
    }
    if (!key) return null
    if (QTY_KEY.test(key)) {
      const d = asNumber(v)
      // worded as the document routes word it (qtyTooLarge in money.ts), so a line says the same whichever check meets it first
      if (d && d.abs().gt(QTY_MAX)) return `${where}${words(key)} is too large: one line can hold at most ${grouped(QTY_MAX.floor(), 0)}.`
    } else if (MONEY_KEY.test(key)) {
      const d = asNumber(v)
      if (d && d.abs().gt(MONEY_MAX)) return `${where}${words(key)} is too large. It can be at most ${grouped(MONEY_MAX, 2)}.`
    } else if (DATE_KEY.test(key) && typeof v === 'string' && !realDate(v.trim())) {
      return `${where}${words(key)} is not a real date. Use a date between ${YEAR_MIN} and ${YEAR_MAX}.`
    }
    return null
  }
  return walk(body, '', '', 0)
}

export function registerBodyLimits(app: FastifyInstance) {
  app.addHook('preValidation', async req => {
    if (!req.principal || !req.url.startsWith('/api/') || !['POST', 'PUT', 'PATCH'].includes(req.method)) return
    const p = bodyProblem(req.body)
    if (p) throw new HttpError(400, p, 'bad_request')
  })
}
