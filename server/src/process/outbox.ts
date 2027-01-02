import { withCompany, withTx, type Db } from '../db.js'
import { mailErrorText, mailReady, mailSettings, sendMail } from '../mail.js'

/* Workflow Studio 1A (22 Dec): sends the approval and step emails that Process Setup records in notification_outbox,
   through the company's own mail account (Settings › Email Sending).
   - The email is written in the same transaction as the approval, so nothing is sent for something that was undone.
   - An email is claimed first (its next try is moved on, in its own short transaction) and sent after, so no database lock
     is held while the mail server answers, and two servers never take the same one. A server that stops half way leaves
     the email to be tried again when the claim runs out: at worst it is sent twice, never lost.
   - A refusal is tried again after 1, 5, 30 and 120 minutes, then shown as failed with a Retry button.
   - An email that waited more than a day (sending was off) is not sent: the news is old, and it was in the app's bell. */

const RETRY_MIN = [1, 5, 30, 120]
const CLAIM_MIN = 10
const BATCH = 25

interface Row { id: string; to_address: string; subject: string; body: string; attempts: number }

/** Send what is due for one company. Returns how many went out and how many were refused. */
export async function sendDue(db: Db, companyId: string): Promise<{ sent: number; refused: number }> {
  const out = { sent: 0, refused: 0 }
  const got = await withCompany(db, companyId, async tx => {
    const s = await mailSettings(tx, companyId)
    if (!mailReady(s)) return null
    await tx.query(`UPDATE notification_outbox SET status='failed', last_error='Not sent: it had waited more than a day.' WHERE company_id=$1 AND status='queued' AND attempts=0 AND created_at < now() - interval '1 day'`, [companyId])
    const rows = (await tx.query<Row>(
      `UPDATE notification_outbox o SET attempts=o.attempts+1, next_try_at=now() + make_interval(mins => $2)
        WHERE o.company_id=$1 AND o.id IN (SELECT id FROM notification_outbox WHERE company_id=$1 AND status='queued' AND next_try_at <= now() ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
        RETURNING o.id::text, o.to_address, o.subject, o.body, o.attempts`, [companyId, CLAIM_MIN, BATCH])).rows
    return { s, rows }
  })
  for (const m of got?.rows ?? []) {
    let error: string | null = null
    try { await sendMail(got!.s, { to: [m.to_address], subject: m.subject, text: `${m.body}\n\nOpen PROfixs to see it: the bell at the top, or Approvals.` }) } catch (e) { error = mailErrorText(e) }
    await withCompany(db, companyId, async tx => {
      if (error === null) await tx.query(`UPDATE notification_outbox SET status='sent', sent_at=now(), last_error=NULL WHERE company_id=$1 AND id=$2`, [companyId, m.id])
      else {
        const wait = RETRY_MIN[m.attempts - 1]
        await tx.query(`UPDATE notification_outbox SET status=$3, last_error=$4, next_try_at=now() + make_interval(mins => $5) WHERE company_id=$1 AND id=$2`, [companyId, m.id, wait === undefined ? 'failed' : 'queued', error, wait ?? 0])
      }
    })
    if (error === null) out.sent++; else out.refused++
  }
  return out
}

/** Send what is due for every company (the server's timer). One company's trouble does not hold up another. */
export async function sendAllDue(db: Db) {
  const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT outbox_companies_due() AS id')).rows.map(r => r.id))
  for (const id of ids) try { await sendDue(db, id) } catch (e) { console.error('approval emails failed for a company:', (e as Error).message) }
}
