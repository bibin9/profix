import type { AppUser } from './types'

/** The fields of a user the Users & Roles edit panel changes. */
export type UserPatch = Partial<Pick<AppUser, 'name' | 'email' | 'roleId' | 'branches' | 'active'>>

/** Add a change to what the panel holds; a field put back to what is saved is no change (nothing waits to be saved for it). */
export function mergeUserPatch(saved: AppUser, held: UserPatch, change: UserPatch): UserPatch {
  const next: UserPatch = { ...held, ...change }
  for (const k of Object.keys(next) as (keyof UserPatch)[]) if (JSON.stringify(next[k]) === JSON.stringify(saved[k])) delete next[k]
  return next
}

/** What the server takes for a user: role, active and branches (name and email belong to the sign-in). */
export function serverUserPatch(p: UserPatch): { roleId?: string; active?: boolean; branches?: AppUser['branches'] } {
  return { ...(p.roleId ? { roleId: p.roleId } : {}), ...(p.active !== undefined ? { active: p.active } : {}), ...(p.branches ? { branches: p.branches } : {}) }
}

/** Branch ticks: All, or the branches ticked; the last branch cannot be unticked (a user always has at least one). */
export function toggleBranch(cur: AppUser['branches'], branchId: string, on: boolean): AppUser['branches'] {
  if (cur === 'all') return cur
  const next = on ? (cur.includes(branchId) ? cur : [...cur, branchId]) : cur.filter(x => x !== branchId)
  return next.length ? next : cur
}
