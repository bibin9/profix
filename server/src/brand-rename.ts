/**
 * The owner's request of 26 Dec: the sample company on UAT carries the Delmon logo (from the brand guide) and the name
 * Delmon where it said Marwa Coast. Runs with every release and does its work once: only names that still say
 * "Marwa Coast" are changed, so a name or logo chosen later in Company Profile stays. Only where the sample company is
 * loaded. Sign-ins, e-mail addresses, posted entries and the change history stay as they are.
 */
import { readFileSync } from 'node:fs'
import type { Db } from './db.js'
import { withCompany } from './db.js'

export const LOGO = () => `data:image/png;base64,${readFileSync(new URL('../assets/delmon-logo.png', import.meta.url)).toString('base64')}`
/** Delmon green, from the brand guide: the documents' headings, tables and totals go with the logo. */
export const GREEN = '#006838'
/** Every other place a company's own name is kept, besides the company itself. */
const NAMES: [string, string][] = [['mail_settings', 'from_name'], ['bank_account', 'account_name'], ['einv_settings', 'legal_name'], ['einv_settings', 'tally_company'], ['party', 'name'], ['party', 'legal_name'], ['party', 'bank_account_name']]

export async function renameSampleCompany(db: Db): Promise<number> {
  if (!(await db.query(`SELECT 1 FROM company WHERE id='marwa'`)).rowCount) return 0
  const logo = LOGO()
  const was = (await db.query<{ id: string; name: string }>(`SELECT id, name FROM company WHERE name LIKE '%Marwa Coast%' OR legal_name LIKE '%Marwa Coast%'`)).rows
  for (const c of was) await withCompany(db, c.id, async tx => {
    // the main company takes the logo; a sister company only when it has none of its own
    await tx.query(`UPDATE company SET name=replace(name,'Marwa Coast','Delmon'), legal_name=replace(legal_name,'Marwa Coast','Delmon'), print_bank=replace(print_bank,'Marwa Coast','Delmon'),
      print_notes=replace(print_notes,'Marwa Coast','Delmon'), doc_footer=replace(doc_footer,'Marwa Coast','Delmon'),
      logo_url=CASE WHEN id='marwa' OR COALESCE(logo_url,'')='' THEN $2 ELSE logo_url END,
      features=COALESCE(features,'{}'::jsonb) || jsonb_build_object('paper', COALESCE(features->'paper','{}'::jsonb) || $3::jsonb), version=version+1 WHERE id=$1`, [c.id, logo, JSON.stringify({ accent: GREEN })])
    for (const [table, col] of NAMES) await tx.query(`UPDATE ${table} SET ${col}=replace(${col},'Marwa Coast','Delmon') WHERE company_id=$1 AND ${col} LIKE '%Marwa Coast%'`, [c.id])
    await tx.query(`INSERT INTO audit_log (company_id, action, entity, entity_id, before, after) VALUES ($1,'update','company',$1,$2,$3)`,
      [c.id, JSON.stringify({ name: c.name }), JSON.stringify({ name: c.name.replace('Marwa Coast', 'Delmon'), logoUrl: `${logo.length} characters`, documentColour: GREEN })])
  })
  return was.length
}
