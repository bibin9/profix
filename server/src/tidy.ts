/* Report step 7 (21 Dec): tidy test branches and users out of a company that is shown to clients.
 * Nothing is deleted. A branch can be given a proper name; a user can be switched off (they can no longer sign in,
 * and an Owner can switch them back on in Users & Roles). Every change is in the Audit Log. */

/** Words that usually mean a record was made for testing. Whole words only, so "Contest Trading" is not one. */
const TEST_WORDS = ['test', 'tests', 'testing', 'tester', 'qa', 'uat', 'demo', 'dummy', 'temp', 'tmp', 'sample', 'trial', 'xxx', 'asdf', 'qwerty', 'foo', 'bar']
const TEST_DOMAINS = ['example.com', 'example.org', 'test.com', 'test.local', 'mailinator.com']

/** Why a name, code or sign-in looks like a test, in plain words, or null when it does not. */
export function testLook(...values: (string | null | undefined)[]): string | null {
  for (const raw of values) {
    const v = (raw ?? '').trim()
    if (!v) continue
    const low = v.toLowerCase()
    const at = low.lastIndexOf('@')
    if (at > 0 && TEST_DOMAINS.includes(low.slice(at + 1))) return `email at ${low.slice(at + 1)}`
    // split camel case and digits off words, so "QAUser2" and "test_user" both find their word
    const words = v.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    const hit = words.find(w => TEST_WORDS.includes(w)) ?? (low.startsWith('qa') && /^qa[\d._-]/.test(low) ? 'qa' : undefined)
    if (hit) return `"${hit}" in ${v}`
    if (/^\d+$/.test(v) && v.length > 1) return `only digits: ${v}`
    if (/^(.)\1{3,}$/.test(low)) return `one letter repeated: ${v}`
  }
  return null
}

export type TidyBranch = { id: string; code: string; name: string; city: string; active: boolean; warehouses: number; users: number; looksTest: string | null }
export type TidyUser = { id: string; name: string; email: string; username: string; roleId: string; roleName: string; active: boolean; lastLoginAt: string | null; you: boolean; looksTest: string | null }

/** What one change would do, or why it cannot be done. */
export type TidyStep = { kind: 'rename-branch' | 'switch-off-user'; id: string; label: string; from: string; to: string; refused?: string }
