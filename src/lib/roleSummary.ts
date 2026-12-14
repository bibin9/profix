/**
 * Users & Roles, read at a glance (round 8: the permission grid was a wall of tick boxes): how many of the rights a role
 * has, the modules grouped by area so a group can be folded away, and whether any user has the role. Display only.
 */
export interface PermGroup { id: string; label: string; modules: string[] }
/** The areas the permission grid groups its modules into, in this order; a module in none of them goes under Other. */
export const PERM_AREAS: readonly { id: string; label: string; modules: readonly string[] }[] = [
  { id: 'selling', label: 'Sales and customers', modules: ['sales', 'crm'] },
  { id: 'buying', label: 'Purchase and stock', modules: ['procurement', 'inventory', 'manufacturing', 'branches'] },
  { id: 'money', label: 'Money, people and projects', modules: ['finance', 'hr', 'projects'] },
  { id: 'setup', label: 'Reports and settings', modules: ['reports', 'settings'] },
]
export function permGroups(moduleIds: readonly string[]): PermGroup[] {
  const out: PermGroup[] = PERM_AREAS.map(a => ({ id: a.id, label: a.label, modules: moduleIds.filter(m => a.modules.includes(m)) }))
  const rest = moduleIds.filter(m => !PERM_AREAS.some(a => a.modules.includes(m)))
  if (rest.length) out.push({ id: 'other', label: 'Other', modules: rest })
  return out.filter(g => g.modules.length > 0)
}
/** How many of the rights shown a role has: ticked boxes of all the boxes for these modules. */
export function permTally(perms: Partial<Record<string, readonly string[] | undefined>>, moduleIds: readonly string[], actions: readonly string[]): { on: number; of: number } {
  let on = 0
  for (const m of moduleIds) for (const a of actions) if (perms[m]?.includes(a)) on++
  return { on, of: moduleIds.length * actions.length }
}
/** How many users have the role; a role with none is shown as Not in use. */
export const roleUserCount = (users: readonly { roleId: string }[], roleId: string) => users.filter(u => u.roleId === roleId).length
