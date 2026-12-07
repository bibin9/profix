import type { Tx } from './db.js'
import type { Principal } from './access.js'

export async function audit(tx: Tx, p: Pick<Principal, 'companyId' | 'userId'> | { companyId: string; userId: null },
  action: string, entity: string, entityId: string, before: unknown, after: unknown, ip?: string) {
  await tx.query(
    `INSERT INTO audit_log (company_id, user_id, action, entity, entity_id, before, after, ip) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [p.companyId, p.userId, action, entity, entityId, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), ip ?? null])
}
