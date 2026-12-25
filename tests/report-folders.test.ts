/* Round 4 of the ServiceDesk screens (20 Dec): saved reports in folders and the matrix view in the report builder.
   The screens in every role, on desktop and phone sizes, are in e2e-server/…report-builder.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { runSpec, sourceById, MATRIX_MAX_COLS, type BuilderSpec } from '../src/reports/reportBuilder'
import { outTable } from '../src/reports/outTable'
import { byFolder, foldersFor, matchSaved, mayChange, seen } from '../src/reports/savedReportList'
import type { ReportFolder } from '../src/lib/types'
import { GRID_AR } from '../src/lib/i18n-grid'

const rep = (id: string, name: string, extra: Partial<BuilderSpec> = {}): BuilderSpec => ({ id, name, source: 'sales-invoices', columns: [], conds: [], groupBy: '', chart: 'none', sort: null, ...extra })
const fol = (id: string, name: string, extra: Partial<ReportFolder> = {}): ReportFolder => ({ id, name, visibility: 'global', createdBy: 'u1', ...extra })

test('a person sees everyone’s reports and folders and their own private ones, never someone else’s private ones', () => {
  const list = [rep('a', 'A', { visibility: 'global', createdBy: 'u2' }), rep('b', 'B', { visibility: 'private', createdBy: 'u1' }), rep('c', 'C', { visibility: 'private', createdBy: 'u2' })]
  assert.deepEqual(seen(list, 'u1').map(r => r.id), ['a', 'b'])
  assert.deepEqual(seen(list, 'u2').map(r => r.id), ['a', 'c'])
  assert.deepEqual(seen(undefined, 'u1'), [])
})

test('the maker may always change a report; one everyone sees, also a role that may share reports', () => {
  assert.equal(mayChange({ visibility: 'private', createdBy: 'u1' }, 'u1', false), true)
  assert.equal(mayChange({ visibility: 'global', createdBy: 'u2' }, 'u1', false), false)
  assert.equal(mayChange({ visibility: 'global', createdBy: 'u2' }, 'u1', true), true)
  assert.equal(mayChange({ visibility: 'private', createdBy: 'u2' }, 'u1', true), false)
})

test('the library groups reports by folder in name order, keeps empty folders, and puts the rest last', () => {
  const folders = [fol('f2', 'Month-end'), fol('f1', 'Debtors'), fol('f3', 'Empty one')]
  const reports = [rep('r1', 'Zeta', { folderId: 'f2' }), rep('r2', 'Alpha', { folderId: 'f2' }), rep('r3', 'Loose'), rep('r4', 'Gone', { folderId: 'f-deleted' }), rep('r5', 'Aged', { folderId: 'f1' })]
  const g = byFolder(reports, folders)
  assert.deepEqual(g.map(x => x.folder?.name ?? '(none)'), ['Debtors', 'Empty one', 'Month-end', '(none)'])
  assert.deepEqual(g[2]!.reports.map(r => r.name), ['Alpha', 'Zeta'])
  assert.deepEqual(g[1]!.reports, [])
  // a report in a folder this person cannot see (or that is gone) is still listed, in no folder
  assert.deepEqual(g[3]!.reports.map(r => r.name), ['Gone', 'Loose'])
  assert.equal(byFolder([], []).length, 0)
})

test('a report everyone sees cannot go into someone’s own folder', () => {
  const folders = [fol('f1', 'Shared'), fol('f2', 'Mine', { visibility: 'private' })]
  assert.deepEqual(foldersFor(folders, 'global').map(f => f.id), ['f1'])
  assert.deepEqual(foldersFor(folders, 'private').map(f => f.id), ['f1', 'f2'])
})

const idx = buildIndex(seedData())
const base = { ...rep('', 'Matrix test'), columns: sourceById('sales-invoices')!.defaults }
const keyOf = (label: RegExp) => sourceById('sales-invoices')!.fields.find(f => label.test(f.label))!.key

test('the matrix counts records one field by another, and its totals add up both ways', () => {
  const rows = keyOf(/^customer$/i), cols = keyOf(/^status$/i)
  const out = runSpec(idx, { ...base, matrix: { rows, cols, measure: 'count' } })
  assert.ok(out.matrix, 'a matrix')
  const m = out.matrix!
  assert.ok(m.data.length > 1 && m.colKeys.length > 1)
  assert.equal(m.totals.total, out.rows.length)
  for (const c of m.colKeys) assert.equal(m.data.reduce((t, r) => t + (Number(r[c.key]) || 0), 0), m.totals[c.key], c.label)
  for (const r of m.data) assert.equal(m.colKeys.reduce((t, c) => t + (Number(r[c.key]) || 0), 0), r.total, String(r.name))
  const tab = outTable(out, base)
  assert.equal(tab.kind, 'matrix')
  assert.equal(tab.cols.length, m.colKeys.length + 2)
})

test('a matrix of an amount sums it, and an average total is the average over the records, not of the cells', () => {
  const rows = keyOf(/^customer$/i), cols = keyOf(/^status$/i)
  const amt = sourceById('sales-invoices')!.fields.find(f => f.type === 'aed')!.key
  const sum = runSpec(idx, { ...base, matrix: { rows, cols, measure: amt } }).matrix!
  const all = runSpec(idx, base)
  assert.ok(Math.abs(sum.totals.total! - all.totals[amt]!) < 0.02, `${sum.totals.total} vs ${all.totals[amt]}`)
  const avg = runSpec(idx, { ...base, matrix: { rows, cols, measure: amt, agg: 'avg' } }).matrix!
  const want = all.rows.reduce((t, r) => t + (Number(r[amt]) || 0), 0) / all.rows.length
  assert.ok(Math.abs(avg.totals.total! - want) < 0.02, `${avg.totals.total} vs ${want}`)
})

test('a wide matrix keeps the first columns and adds the rest under Other; the same field both ways is no matrix', () => {
  const rows = keyOf(/^status$/i), cols = keyOf(/^customer$/i)
  const m = runSpec(idx, { ...base, matrix: { rows, cols, measure: 'count' } }).matrix!
  assert.ok(m.colKeys.length <= MATRIX_MAX_COLS)
  if (m.colKeys.length === MATRIX_MAX_COLS) assert.equal(m.colKeys.at(-1)!.label, 'Other')
  assert.equal(m.totals.total, runSpec(idx, base).rows.length)
  assert.equal(runSpec(idx, { ...base, matrix: { rows, cols: rows, measure: 'count' } }).matrix, null)
  assert.equal(runSpec(idx, base).matrix, null, 'no matrix unless asked: every saved report opens as before')
})

test('every new label of round 4 has its Arabic', () => {
  for (const k of ['Folder', 'No folder', 'New folder…', 'Saved reports', 'Move to folder', 'Rename folder', 'Remove folder', 'Matrix', 'Count of records', 'Worked out as', 'Keep it'])
    assert.ok(GRID_AR[k], k)
})

test('a search finds a saved report by its own name or its folder’s, and a folder with nothing in it (25 Dec)', () => {
  const folders = [fol('f1', 'Month-end'), fol('f2', 'Empty one'), fol('f3', 'Debtors')]
  const reports = [rep('r1', 'Zeta', { folderId: 'f1' }), rep('r2', 'Alpha', { folderId: 'f1' }), rep('r3', 'Aged month', { folderId: 'f3' }), rep('r4', 'Loose')]
  const find = (q: string) => { const m = matchSaved(reports, folders, q); return [m.reports.map(r => r.id), m.folders.map(f => f.id)] }
  assert.deepEqual(find('  MONTH-e '), [['r1', 'r2'], ['f1']], 'the folder’s name brings all its reports')
  assert.deepEqual(find('month'), [['r1', 'r2', 'r3'], ['f1', 'f3']], 'a folder by name, and another for the report in it')
  assert.deepEqual(find('zet'), [['r1'], ['f1']], 'text anywhere in the report’s name, shown in its folder')
  assert.deepEqual(find('empty'), [[], ['f2']])
  assert.deepEqual(find('nothing like it'), [[], []])
  assert.equal(matchSaved(reports, folders, ' ').reports.length, 4)
})

test('the words said after saving, and the folder counts, have their Arabic (25 Dec)', () => {
  for (const k of ['Saved “{name}” for you only, in the folder {folder}. It is in Report Library › Saved reports.', 'Saved “{name}” for everyone, in the folder {folder}. It is in Report Library › Saved reports.',
    'Saved “{name}” for you only. It is in Report Library › Saved reports.', 'Saved “{name}” for everyone. It is in Report Library › Saved reports.', 'folder found', 'folders found']) assert.ok(GRID_AR[k], k)
})
