/** Branch scope shared by the charts: the branch picked in the top bar, within the branches the user may see. */
export interface BranchScope { branch: string; branches: 'all' | string[] }
export const inBranch = (s: BranchScope) => (b: string) => (s.branch === 'all' || b === s.branch) && (s.branches === 'all' || s.branches.includes(b))
