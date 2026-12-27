/* The stages of a deal (CRM stage 0). The company names, orders and adds its own on CRM › CRM Settings; until it does, the
   four there always were. Won and Lost always exist. A deal keeps the stage's key, which never changes; screens show the label. */
import type { Data, DealStage } from './types'
import { audit } from './approvals'
import { PostingError } from './engine'
import { t } from './i18n'

export interface DealStageDef { key: string; label: string; probability: number; /** counted as committed in the forecast */ committed: boolean; active: boolean }
export interface CrmTeam { id: string; name: string; managerId: string; members: string[]; active: boolean }
/** What every CRM screen needs of the setup: stages, teams (managers only), and the users a record may be given to. */
export interface CrmSetup { stages: DealStageDef[]; teams: CrmTeam[]; people: { id: string; name: string }[]; scope: 'all' | 'team' | 'own'; canEdit: boolean
  /** Server: everyone who may work on a deal beside its owner. */ colleagues?: { id: string; name: string }[]
  /** An open deal with nothing happening for this many days is inactive (14 unless set). */ inactiveDays?: number
  /** Server: days after its date an open activity is reported to the team's manager; 0 never (2 unless set). */ escalateDays?: number
  /** What may come of an activity, and the follow-up each books (lib/outcomes; the usual list unless set). */ outcomes?: import('./outcomes').Outcome[]
  /** Server: the categories of complaints, the hours to resolve and when the manager is told; and the teams one can go to. */ tickets?: import('./tickets').TicketSetup; ticketTeams?: { id: string; name: string }[]; /** Server, stage 4: what to do next is suggested, with the reason */ suggestions?: boolean }
export const DEFAULT_STAGES: DealStageDef[] = [
  { key: 'Lead', label: 'Lead', probability: 10, committed: false, active: true }, { key: 'Qualified', label: 'Qualified', probability: 25, committed: false, active: true },
  { key: 'Proposal', label: 'Proposal', probability: 50, committed: false, active: true }, { key: 'Negotiation', label: 'Negotiation', probability: 75, committed: true, active: true },
]
export const stageDefs = (d: Data): DealStageDef[] => (d.crmSetup?.stages.length ? d.crmSetup.stages : DEFAULT_STAGES)
/** The open stages in use, in order. */
export const openStages = (d: Data): DealStageDef[] => stageDefs(d).filter(s => s.active)
export const isOpenStage = (key: DealStage) => key !== 'Won' && key !== 'Lost'
/** Every column of the pipeline: the open stages, then Won and Lost. */
export const boardStages = (d: Data): { key: DealStage; label: string }[] => [...openStages(d), { key: 'Won', label: 'Won' }, { key: 'Lost', label: 'Lost' }]
export const stageLabel = (d: Data, key: DealStage) => stageDefs(d).find(s => s.key === key)?.label ?? key
/** 27 Dec (Arabic): a stage's name on screen. The names PROfix ships with (Lead, Qualified, Proposal, Negotiation, Won, Lost)
 *  are screen text and read in the screen's language; a name the company typed itself stays exactly as typed. */
const SHIPPED_STAGES = new Set(['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'])
export const stageWord = (label: string) => (SHIPPED_STAGES.has(label) ? t(label) : label)
/** The same, from a deal's stage key. */
export const stageShown = (d: Data, key: DealStage) => stageWord(stageLabel(d, key))
/** A record's owner on screen: the shipped "Unassigned" reads in the screen's language; a person's name stays as it is. */
export const ownerWord = (owner: string) => (owner === 'Unassigned' ? t(owner) : owner)
/** The chance of winning at a stage, from 0 to 1. */
export const stageProb = (d: Data, key: DealStage) => (key === 'Won' ? 1 : key === 'Lost' ? 0 : (stageDefs(d).find(s => s.key === key)?.probability ?? 0) / 100)
export const isCommitted = (d: Data, key: DealStage) => !!stageDefs(d).find(s => s.key === key)?.committed
/** The words for the stages that count as committed: "Negotiation", or "Negotiation and Contract". */
export const committedWords = (d: Data) => openStages(d).filter(s => s.committed).map(s => s.label).join(' and ')

const fail = (m: string): never => { throw new PostingError(m) }
/** What is wrong with a list of stages, in words, or null. The server checks the same. */
export function stagesProblem(stages: DealStageDef[]): string | null {
  if (stages.some(s => !s.label.trim())) return 'Name every stage.'
  const names = stages.map(s => s.label.trim().toLowerCase())
  const twice = stages.find((_, i) => names.indexOf(names[i]) !== i)
  if (twice) return `There are two stages called ${twice.label.trim()}. Give each its own name.`
  if (names.some(n => n === 'won' || n === 'lost')) return 'Won and Lost are always there. Name the open stages only.'
  if (stages.some(s => !Number.isInteger(s.probability) || s.probability < 0 || s.probability > 100)) return 'The chance of winning is a whole number between 0 and 100%.'
  if (!stages.some(s => s.active)) return 'Keep at least one open stage in use.'
  return null
}
export const setupOf = (d: Data): CrmSetup => (d.crmSetup ??= { stages: DEFAULT_STAGES.map(s => ({ ...s })), teams: [], people: d.users.filter(u => u.active).map(u => ({ id: u.id, name: u.name })), scope: 'all', canEdit: true })
/** Demo: keep the stages. (The server has its own route.) */
export function saveStages(d: Data, stages: DealStageDef[], by: string) {
  const bad = stagesProblem(stages); if (bad) fail(bad)
  const s = setupOf(d)
  for (const x of stages.filter(y => !y.active)) { const n = d.deals.filter(v => v.stage === x.key).length; if (n) fail(`${n} deal${n === 1 ? ' is' : 's are'} in ${x.label}. Move ${n === 1 ? 'it' : 'them'} to another stage first.`) }
  const taken = new Set(['won', 'lost', ...s.stages.map(x => x.key.toLowerCase())])
  const next = stages.map(x => { if (x.key) return { ...x, label: x.label.trim() }; let k = x.label.trim(), i = 1; while (taken.has(k.toLowerCase())) k = `${x.label.trim()} ${++i}`; taken.add(k.toLowerCase()); return { ...x, key: k, label: x.label.trim() } })
  s.stages = [...next.filter(x => x.active), ...next.filter(x => !x.active)]
  audit(d, by, 'crm-stages', 'CRM Settings', 'Pipeline stages saved', next.map(x => `${x.label} ${x.probability}%`).join(', '))
}
export function saveTeam(d: Data, t: Omit<CrmTeam, 'id'> & { id?: string }, by: string) {
  const s = setupOf(d), name = t.name.trim()
  if (!name) fail('Name the team.')
  if (!t.managerId) fail('Choose the team\'s manager.')
  if (s.teams.some(x => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase())) fail(`There is already a team called ${name}.`)
  const row: CrmTeam = { id: t.id ?? `team-${s.teams.length + 1}-${Date.now()}`, name, managerId: t.managerId, members: t.members.filter(m => m !== t.managerId), active: t.active }
  s.teams = t.id ? s.teams.map(x => (x.id === t.id ? row : x)) : [...s.teams, row]
  audit(d, by, row.id, 'CRM Settings', t.id ? 'Sales team changed' : 'Sales team added', name)
}
/** Demo: after how many quiet days an open deal is inactive. */
export function saveInactiveDays(d: Data, days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 365) fail('Enter 1 to 365 days.')
  setupOf(d).inactiveDays = days
}
