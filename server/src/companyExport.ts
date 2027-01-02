import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Zip, ZipDeflate } from 'fflate'
import { to as copyTo } from 'pg-copy-streams'
import type { Db } from './db.js'
import { areaOf } from './routes/factoryreset.js'

/**
 * "Download my company data" (1 Jan 2027): an Owner's own copy of their company's masters and transactions, a zip with one
 * CSV per list, in a folder per area. It is read through the application's own connection, so row-level security gives only
 * this company's rows, and the company is named in every query as well.
 *
 * Left out: passwords, keys and tokens, the settings of connections to other systems, and what PROfixs writes for itself.
 * Files and pictures are listed, without their content.
 */
const NOT_IN_IT = new Set(['session', 'save_once', 'change_log', 'schema_migration', 'company_backup', 'notification_outbox', 'hidden_doc', 'process_snapshot',
  'tally_feed_key', 'outside_link', 'mail_settings', 'wa_settings', 'ai_settings', 'ai_usage', 'einv_connection', 'user_setting', 'user_home_layout'])
/** Never exported, whatever the table: a column added later with such a name is left out without anyone having to remember. */
export const SECRET_COLUMN = /(^|_)(password|pass|secret|token|hash|salt|enc|api_key|otp|pin)(_|$)/
const SETUP = /^(company|branch|warehouse|role|app_user|user_branch|department|department_head|account|account_group|bank_account|tax_code|cash_vat_settings|ct_settings|einv_settings|currency_detail|custom_field|process_|approver_|approval_|alert_settings|work_calendar|work_holiday|lead_routing|mail_template|report_folder|custom_report)/
const NAMES: Record<string, string> = {
  party: 'Customers and suppliers', party_address: 'Addresses', app_user: 'Users', user_branch: 'Branches of each user', role: 'Roles', branch: 'Branches', warehouse: 'Warehouses',
  account: 'Chart of accounts', uom: 'Units', uom_compound: 'Compound units', item: 'Items', item_cat: 'Item categories', stock_move: 'Stock movements', stock_balance: 'Stock on hand',
  pdc: 'Post-dated cheques', doc_series: 'Document numbers', audit_log: 'Audit log', attachment: 'Attachments (list only)', item_picture: 'Item pictures (list only)', bom: 'Bills of materials', rfq: 'Requests for quotation',
}
const words = (s: string) => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
const q = (s: string) => `"${s.replace(/"/g, '""')}"`

export interface CompanyExport { rows: number; files: number; bytes: number; file: string; dir: string }

export async function buildCompanyExport(db: Db, companyId: string, companyName: string): Promise<CompanyExport> {
  const dir = await mkdtemp(path.join(tmpdir(), 'profix-export-'))
  const file = path.join(dir, `${randomUUID()}.zip`)
  const out = createWriteStream(file, { mode: 0o600 })
  let failed: Error | null = null
  out.on('error', e => { failed = e })
  const zip = new Zip((err, chunk) => { if (err) failed = err; else out.write(chunk) })
  const tx = await db.connect()
  try {
    // one moment for every list, and nothing can be written
    await tx.query(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL jit = off; SELECT set_config('app.company_id', ${tx.escapeLiteral(companyId)}, true), set_config('TimeZone', 'Asia/Dubai', true)`)
    const cols = (await tx.query<{ t: string; c: string; type: string }>(
      `SELECT c.relname AS t, a.attname AS c, a.atttypid::regtype::text AS type FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
        WHERE c.relkind='r' AND c.relnamespace='public'::regnamespace AND has_table_privilege(c.oid, 'SELECT') ORDER BY c.relname, a.attnum`)).rows
    const tables = new Map<string, typeof cols>()
    for (const x of cols) tables.set(x.t, [...(tables.get(x.t) ?? []), x])
    const contents: string[] = []
    let rows = 0, files = 0
    for (const [t, all] of tables) {
      const key = t === 'company' ? 'id' : 'company_id'
      if (NOT_IN_IT.has(t) || !all.some(x => x.c === key)) continue
      const show = all.filter(x => x.type !== 'bytea' && !SECRET_COLUMN.test(x.c) && (x.c !== 'company_id'))
      if (!show.length) continue
      const n = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM ${q(t)} WHERE ${key}=$1`, [companyId])).rows[0]!.n)
      if (!n) continue
      // text a spreadsheet would run as a formula stays text (same rule as csvEscape in src/lib/util.ts)
      const pick = show.map(x => {
        const c = q(x.c)
        const v = ['text', 'character varying', 'jsonb', 'json'].includes(x.type) || x.type.endsWith('[]')
          ? `CASE WHEN ${c}::text ~ '^\\s*[=+\\-@\\t\\r]' AND ${c}::text !~ '^\\s*[+-]?\\d+(\\.\\d+)?\\s*$' THEN '''' || ${c}::text ELSE ${c}::text END` : c
        return `${v} AS ${q(words(x.c))}`
      })
      const name = `${SETUP.test(t) ? 'Company setup' : areaOf(t)}/${NAMES[t] ?? words(t)}.csv`
      const entry = new ZipDeflate(name, { level: 6 })
      zip.add(entry)
      entry.push(Buffer.from('\ufeff'))
      const rowsOut = tx.query(copyTo(`COPY (SELECT ${pick.join(', ')} FROM ${q(t)} WHERE ${key}=${tx.escapeLiteral(companyId)}) TO STDOUT WITH (FORMAT csv, HEADER)`))
      for await (const chunk of rowsOut) {
        entry.push(chunk as Buffer)
        if (failed) throw failed
        if (out.writableNeedDrain) await once(out, 'drain')
      }
      entry.push(new Uint8Array(0), true)
      contents.push(`"${name}",${n}`); rows += n; files++
    }
    await tx.query('COMMIT')
    const about = new ZipDeflate('Contents.csv', { level: 6 })
    zip.add(about)
    about.push(Buffer.from(`\ufeff"${companyName.replace(/"/g, '""').replace(/^(\s*[=+\-@])/, "'$1")}","${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}"\nFile,Records\n${contents.sort().join('\n')}\n`), true)
    zip.end()
    out.end()
    await once(out, 'close')
    if (failed) throw failed
    return { rows, files, file, dir, bytes: (await stat(file)).size }
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {})
    out.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw e
  } finally { tx.release() }
}
