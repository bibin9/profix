import type { ModuleId } from '../lib/types'

/** Modules whose home is the Workspace page (kept apart so the app knows them without loading the Workspace charts). */
export const WORKSPACE_MODULES: ModuleId[] = ['sales', 'procurement', 'inventory', 'finance', 'crm', 'hr', 'projects', 'manufacturing']
