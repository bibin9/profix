import { forbidden, type Principal } from './access.js'

/**
 * Platform admins (1 Jan 2027): the people who run the PROfixs server, not a role of a company. They are named only on the host,
 * in PLATFORM_ADMINS, as "company id:user id" separated by commas (for example "marwa:u-admin"). Ids, not emails: a company's
 * Owner can give a user any email, but never an id of another company. Not set: there is no platform admin.
 */
export function isPlatformAdmin(p: Pick<Principal, 'companyId' | 'userId'>, env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.PLATFORM_ADMINS ?? '').split(',').map(x => x.trim()).filter(Boolean).includes(`${p.companyId}:${p.userId}`)
}
export function requirePlatformAdmin(p: Principal) {
  if (!isPlatformAdmin(p)) throw forbidden('Only a platform admin can open the system backups.')
}
