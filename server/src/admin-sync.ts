/**
 * Runs on every deploy (after migrations), whatever SEED_SAMPLE says, so the sample company's "admin" sign-in
 * always works on UAT:
 *  - ADMIN_PASSWORD, when set, always becomes admin's password (to recover a forgotten one).
 *  - Otherwise, until admin has chosen their own password, the starting password follows SEED_PASSWORD
 *    (it may have been set on the host after admin was first added).
 *  - Either way a lock from earlier wrong tries is cleared, and admin is added if the sample company lacks it.
 * Does nothing when the sample company is not loaded.
 */
import { createPool, type Db } from './db.js'
import { hashPassword } from './password.js'
import { seedSample, seedOpeningStock } from './sample.js'
import { renameSampleCompany } from './brand-rename.js'
import { pathToFileURL } from 'node:url'

export async function syncAdmin(db: Db) {
  const forced = process.env.ADMIN_PASSWORD?.trim() || undefined
  const start = process.env.SEED_PASSWORD?.trim() || 'Profix-demo-2026'
  let company = await db.query(`SELECT 1 FROM company WHERE id='marwa'`)
  // a UAT database left empty (the sample was never loaded): load it, so there is something to sign in to.
  // Only where a sample password is set (UAT), and only when the database has no company at all.
  if (!company.rowCount && process.env.SEED_PASSWORD?.trim() && !(await db.query('SELECT 1 FROM company LIMIT 1')).rowCount) {
    await seedSample(db, start)
    await seedOpeningStock(db)
    console.log('admin-sync: the database was empty; loaded the sample company (Marwa Coast Trading LLC).')
    company = await db.query(`SELECT 1 FROM company WHERE id='marwa'`)
  }
  if (!company.rowCount) {
    console.log('admin-sync: sample company not loaded; nothing to do.')
  } else {
    const has = await db.query(`SELECT 1 FROM app_user WHERE company_id='marwa' AND id='u-admin'`)
    if (!has.rowCount) {
      await db.query(`INSERT INTO app_user (company_id, id, email, username, name, role_id, all_branches, password_hash, must_change_pw)
        VALUES ('marwa','u-admin','admin@marwacoast.example',
                CASE WHEN EXISTS (SELECT 1 FROM app_user WHERE lower(username)='admin') THEN NULL ELSE 'admin' END,
                'Admin','owner',true,$1,true)`, [await hashPassword(forced ?? start)])
      console.log('admin-sync: added admin (Owner rights).')
    }
    await db.query(`UPDATE app_user SET username='admin' WHERE company_id='marwa' AND id='u-admin' AND username IS NULL
      AND NOT EXISTS (SELECT 1 FROM app_user WHERE lower(username)='admin')`)
    if (forced) {
      await db.query(`UPDATE app_user SET password_hash=$1, must_change_pw=false, failed_logins=0, locked_until=NULL, active=true WHERE company_id='marwa' AND id='u-admin'`, [await hashPassword(forced)])
      console.log('admin-sync: admin password set from ADMIN_PASSWORD.')
    } else {
      const r = await db.query(`UPDATE app_user SET password_hash=$1, failed_logins=0, locked_until=NULL, active=true WHERE company_id='marwa' AND id='u-admin' AND must_change_pw`, [await hashPassword(start)])
      console.log(r.rowCount ? `admin-sync: admin starting password follows ${process.env.SEED_PASSWORD ? 'SEED_PASSWORD' : 'the sample default'}.`
                             : 'admin-sync: admin has chosen their own password; left as is.')
    }
  }
}

// run as a script (the release step): its own connection
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const db = createPool(process.env.DATABASE_OWNER_URL)
  try {
    await syncAdmin(db)
    // a name that cannot be changed (for example already taken) never stops a release
    const renamed = await renameSampleCompany(db).catch(e => { console.error('brand-rename failed:', e); return 0 })
    if (renamed) console.log(`brand-rename: ${renamed} sample company name(s) now say Delmon.`)
  } finally { await db.end() }
}
