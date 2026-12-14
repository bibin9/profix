import { execFileSync } from 'node:child_process'

/* Since 14 Dec (Codex audit) each user's last branch is kept with their account and restored at their next sign-in, in
   any browser. Tests that pick a branch call this afterwards, so the tests after them start where a fresh user starts
   (the user's default branch), as they did when the branch was kept per browser. Test database only. */
const ADMIN = process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres'
export function forgetBranches() {
  execFileSync('psql', [`${ADMIN.replace(/\/[^/]*$/, '')}/profix_e2e`, '-q', '-c', 'UPDATE app_user SET last_branch = NULL'], { stdio: 'ignore' })
}
