/* Punching machines: biometric attendance devices (fingerprint or face terminals such as ZKTeco or eSSL) at the
   warehouse gate or on a project site. Each person is enrolled on the device under a user ID; the device keeps a log
   of every punch. Import the log (downloaded by USB or exported from the vendor's software) and each person's day
   becomes a check-in: the first punch is the time in, the last punch the time out. A device placed on a project site
   tags the day with that project, so it can fill the site muster and the timesheet.
   A live connection (the device pushing punches over the network) would feed this same import; the prototype reads files. */
import type { Data, Employee } from './types'
import { PostingError } from './engine'
import { audit } from './approvals'
import { onLeave } from './hr'
import { checkins, type Checkin } from './checkin'
import { addDays, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export interface PunchDevice {
  id: string; name: string; model: string; serial: string; ip?: string
  /** Where it stands: a branch (office or warehouse) or a project site. */
  branchId?: string; projectId?: string; active: boolean
}
export interface PunchImport {
  id: string; deviceId: string; at: string; by: string; file: string
  punches: number; created: number; updated: number; duplicates: number; skipped: number; unknownIds: string[]
}
export interface Punch { userId: string; date: string; time: string }

export const DEVICE_MODELS = ['ZKTeco K40', 'ZKTeco SpeedFace V5L', 'ZKTeco MB20 (4G, site)', 'eSSL X990', 'Hikvision DS-K1T343', 'Other'] as const
/** Punches this close together are one punch (a person pressing twice). */
export const DOUBLE_PUNCH_MIN = 2

export const devices = (d: Data) => d.punchDevices ?? []
export const punchImports = (d: Data) => d.punchImports ?? []
/** The user ID a person is enrolled under on the devices: set by HR, otherwise the number part of their employee number. */
export const punchIdOf = (e: Employee) => (e.punchId?.trim() || e.no.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))
/** Enrolled user IDs used by more than one person. */
export function punchIdClashes(d: Data) {
  const by = new Map<string, Employee[]>()
  for (const e of d.employees.filter(x => x.status !== 'Left')) { const k = punchIdOf(e); by.set(k, [...(by.get(k) ?? []), e]) }
  return [...by.entries()].filter(([, list]) => list.length > 1).map(([id, list]) => ({ id, list }))
}
export function setPunchId(d: Data, empId: string, value: string, by: string) {
  const e = d.employees.find(x => x.id === empId) ?? fail('Employee not found.')
  const v = value.trim()
  if (v && !/^[A-Za-z0-9-]{1,12}$/.test(v)) fail('A device user ID is up to 12 letters or digits.')
  const clash = d.employees.find(x => x.id !== e.id && x.status !== 'Left' && punchIdOf(x) === (v || punchIdOf({ ...e, punchId: undefined })))
  if (clash) fail(`${clash.name} is already enrolled as ${punchIdOf(clash)}.`)
  e.punchId = v || undefined
  audit(d, by, e.id, e.no, 'Device user ID set', v || `default ${punchIdOf(e)}`)
}

export function addDevice(d: Data, p: Omit<PunchDevice, 'id' | 'active'>, by: string): PunchDevice {
  if (!p.name.trim()) fail('Name the device, for example "Dubai warehouse gate".')
  if (!p.serial.trim()) fail('Enter the serial number printed on the device.')
  if (devices(d).some(x => x.serial.trim().toLowerCase() === p.serial.trim().toLowerCase())) fail(`A device with serial ${p.serial.trim()} is already set up.`)
  if (p.ip && !/^(\d{1,3}\.){3}\d{1,3}$/.test(p.ip.trim())) fail('Enter the IP address as four numbers, for example 192.168.1.201.')
  if (!p.branchId && !p.projectId) fail('Choose where the device stands: a branch or a project site.')
  if (p.projectId && !(d.projects ?? []).some(x => x.id === p.projectId)) fail('Project not found.')
  const dev: PunchDevice = { id: uid('dev'), name: p.name.trim(), model: p.model, serial: p.serial.trim(), ...(p.ip?.trim() ? { ip: p.ip.trim() } : {}), ...(p.projectId ? { projectId: p.projectId } : { branchId: p.branchId }), active: true }
  ;(d.punchDevices ??= []).push(dev)
  audit(d, by, dev.id, dev.name, 'Punching machine added', `${dev.model} · ${dev.serial}`)
  return dev
}
export function moveDevice(d: Data, id: string, where: { branchId?: string; projectId?: string }, by: string) {
  const dev = devices(d).find(x => x.id === id) ?? fail('Device not found.')
  if (!where.branchId && !where.projectId) fail('Choose a branch or a project site.')
  if (where.projectId) { const pr = (d.projects ?? []).find(x => x.id === where.projectId) ?? fail('Project not found.'); if (pr.status !== 'Open') fail(`${pr.no} is ${pr.status.toLowerCase()}.`) }
  delete dev.branchId; delete dev.projectId
  if (where.projectId) dev.projectId = where.projectId; else dev.branchId = where.branchId
  audit(d, by, dev.id, dev.name, 'Punching machine moved', where.projectId ?? where.branchId)
}
export const deviceWhere = (d: Data, dev: PunchDevice) => dev.projectId ? `Site: ${(d.projects ?? []).find(p => p.id === dev.projectId)?.name ?? dev.projectId}` : d.branches.find(b => b.id === dev.branchId)?.name ?? dev.branchId ?? ''

/* ---------------- reading the log ---------------- */
const DATE_RX = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$|^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/
function isoDate(s: string): string | null {
  const m = DATE_RX.exec(s.trim()); if (!m) return null
  const [y, mo, da] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[5], m[4]] // day first (UAE): 03/12/2026 is 3 December
  const iso = `${y}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`
  const t = new Date(iso + 'T00:00:00Z')
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso ? null : iso
}
function hhmm(s: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/.exec(s.trim()); if (!m) return null
  let h = Number(m[1]); const min = Number(m[2])
  if (m[3]) { const pm = /p/i.test(m[3]); if (h < 1 || h > 12) return null; h = (h % 12) + (pm ? 12 : 0) }
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}
function splitDateTime(s: string): { date: string; time: string } | null {
  const m = /^(\S+)[ T]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?)$/.exec(s.trim()); if (!m) return null
  const date = isoDate(m[1]), time = hhmm(m[2])
  return date && time ? { date, time } : null
}
const cells = (line: string, sep: string) => {
  if (sep !== ',') return line.split(sep).map(c => c.trim())
  const out: string[] = []; let cur = '', q = false
  for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur.trim()); cur = '' } else cur += ch }
  out.push(cur.trim()); return out
}

/** Read a punch log. Understands the ZKTeco attendance log (attlog.dat: user ID, date and time, then status columns)
 *  and CSV or tab-separated exports with a header row naming the user ID column and a date-time column (or separate date and time). */
export function parsePunchLog(text: string): { punches: Punch[]; errors: string[]; format: string } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim())
  const punches: Punch[] = [], errors: string[] = []
  if (!lines.length) return { punches, errors: ['The file is empty.'], format: '' }
  const first = lines[0]
  const sep = first.includes('\t') && !first.includes(',') ? '\t' : first.includes(',') ? ',' : first.includes(';') ? ';' : '\t'
  const head = cells(first, sep).map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
  const hasHeader = head.some(h => /date|time/.test(h)) && !splitDateTime(cells(first, sep)[1] ?? '')
  if (hasHeader) {
    const find = (rx: RegExp) => head.findIndex(h => rx.test(h))
    const idCol = find(/^(ac no|ac|user id|userid|user|emp(loyee)? ?(code|id|no)?|enroll(ment)? ?(no|id)|badge( no)?|pin|id|no)$/)
    const dtCol = find(/^(date ?time|check ?time|punch ?time|log ?time|time ?stamp|att(endance)? ?time)$/)
    const dateCol = find(/^(date|punch date|att date|log date)$/), timeCol = find(/^(time|punch|in out time)$/)
    if (idCol < 0) return { punches, errors: ['No user ID column found. Name it "User ID", "AC-No." or "Employee Code".'], format: 'CSV' }
    if (dtCol < 0 && (dateCol < 0 || timeCol < 0)) {
      // ZKTeco CSV exports often call the date-time column just "Time"
      if (timeCol < 0) return { punches, errors: ['No date and time column found. Name it "Date Time", or give "Date" and "Time".'], format: 'CSV' }
    }
    lines.slice(1).forEach((line, i) => {
      const c = cells(line, sep)
      const id = (c[idCol] ?? '').replace(/^0+(?=\d)/, '')
      let dt: { date: string; time: string } | null = null
      if (dtCol >= 0) dt = splitDateTime(c[dtCol] ?? '')
      else if (dateCol >= 0) { const date = isoDate(c[dateCol] ?? ''), time = hhmm(c[timeCol] ?? ''); dt = date && time ? { date, time } : null }
      else dt = splitDateTime(c[timeCol] ?? '')
      if (!id || !dt) { errors.push(`Line ${i + 2}: could not read "${line.slice(0, 60)}".`); return }
      punches.push({ userId: id, ...dt })
    })
    return { punches, errors, format: sep === '\t' ? 'Tab-separated export' : 'CSV export' }
  }
  // attlog.dat: "   12\t2026-12-03 08:01:22\t0\t1\t0\t0" (spaces or tabs)
  lines.forEach((line, i) => {
    const m = /^\s*([A-Za-z0-9]+)[\s,;]+(\S+)[\sT]+(\d{1,2}:\d{2}(?::\d{2})?)/.exec(line)
    const date = m ? isoDate(m[2]) : null, time = m ? hhmm(m[3]) : null
    if (!m || !date || !time) { errors.push(`Line ${i + 1}: could not read "${line.slice(0, 60)}".`); return }
    punches.push({ userId: m[1].replace(/^0+(?=\d)/, ''), date, time })
  })
  return { punches, errors, format: 'ZKTeco attendance log' }
}

/* ---------------- turning punches into check-ins ---------------- */
export type PlanAction = 'New' | 'Out time added' | 'Already imported' | 'Skipped' | 'Unknown ID'
export interface PlanRow { key: string; userId: string; empId?: string; name: string; date: string; in: string; out?: string; punches: number; action: PlanAction; reason?: string; checkinId?: string }
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/** What importing would do, without changing anything: one row per person per day. */
export function planImport(d: Data, deviceId: string, punches: Punch[], on = today()): PlanRow[] {
  const dev = devices(d).find(x => x.id === deviceId) ?? fail('Choose the device the log came from.')
  const byId = new Map<string, Employee>()
  for (const e of d.employees) { const k = punchIdOf(e); if (!byId.has(k) || byId.get(k)!.status === 'Left') byId.set(k, e) }
  // a night shift ends after midnight: an early punch (before 07:00) closes the day before, when that day started in the
  // afternoon and has no punch out yet
  const NIGHT_END = 7 * 60
  const nightOut = (p: Punch) => {
    if (mins(p.time) >= NIGHT_END) return false
    const prev = addDays(p.date, -1), e = byId.get(p.userId)
    const own = [...new Set(punches.filter(x => x.userId === p.userId && x.date === prev && mins(x.time) >= NIGHT_END).map(x => x.time))].sort()
    if (own.length) return mins(own[0]) >= 12 * 60 && own.every(t => mins(t) - mins(own[0]) <= DOUBLE_PUNCH_MIN)
    const have = e ? checkins(d).find(c => c.empId === e.id && c.date === prev) : undefined
    return !!have && mins(have.in) >= 12 * 60 && (!have.out || mins(have.out) < mins(have.in))
  }
  const groups = new Map<string, Punch[]>()
  for (const p0 of punches) {
    const p = nightOut(p0) ? { ...p0, date: addDays(p0.date, -1), time: p0.time, night: true } : p0
    const k = `${p.userId}|${p.date}`; groups.set(k, [...(groups.get(k) ?? []), p])
  }
  const pr = dev.projectId ? (d.projects ?? []).find(x => x.id === dev.projectId) : undefined
  const rows: PlanRow[] = []
  for (const [key, list] of groups) {
    // night punches sort after the day's own, as minutes past midnight of the next day
    const at = (p: Punch & { night?: boolean }) => mins(p.time) + (p.night ? 24 * 60 : 0)
    const sorted = [...new Map(list.map(p => [at(p), p])).entries()].sort((a, b) => a[0] - b[0])
    const keptAt = sorted.filter(([m], i) => i === 0 || m - sorted[i - 1][0] > DOUBLE_PUNCH_MIN)
    const kept = keptAt.map(([, p]) => p.time)
    const { userId, date } = list[0]
    const inT = kept[0], outT = kept.length > 1 ? kept[kept.length - 1] : undefined
    const e = byId.get(userId)
    const row: PlanRow = { key, userId, date, in: inT, ...(outT ? { out: outT } : {}), punches: list.length, name: e?.name ?? `User ${userId}`, empId: e?.id, action: 'New' }
    const skip = (reason: string) => { row.action = 'Skipped'; row.reason = reason }
    if (!e) { row.action = 'Unknown ID'; row.reason = `Nobody is enrolled as ${userId}. Set the person's device user ID.` }
    else if (e.status === 'Left') skip(`${e.name} has left the company.`)
    else if (date > on) skip('The date is in the future: check the device clock.')
    else if (date < e.joinDate) skip(`${e.name} joins on ${e.joinDate}.`)
    else if (onLeave(d, e.id, date)) skip(`${e.name} is on approved leave that day.`)
    else if (d.payrolls.some(r => r.month === date.slice(0, 7) && r.status !== 'Draft')) skip(`Payroll for ${date.slice(0, 7)} is approved: attendance is locked.`)
    else {
      const have = checkins(d).find(c => c.empId === e.id && c.date === date)
      if (have) {
        row.checkinId = have.id
        if (have.source !== 'Device') skip(`Already checked in ${have.source === 'Mobile' ? 'on the mobile app' : 'by hand'} at ${have.in}. That record is kept.`)
        else {
          const lastAt = keptAt.length > 1 ? keptAt[keptAt.length - 1][0] : (inT !== have.in ? keptAt[0][0] : undefined)
          const outAt = (t: string) => mins(t) + (mins(t) < mins(have.in) ? 24 * 60 : 0)
          if (lastAt != null && lastAt > mins(have.in) && (!have.out || lastAt > outAt(have.out))) { row.action = 'Out time added'; row.in = have.in; row.out = outT ?? inT }
          else { row.action = 'Already imported'; row.in = have.in; if (have.out) row.out = have.out }
        }
      }
      if (row.action === 'New' && pr && (pr.status !== 'Open' || date < pr.start)) row.reason = `${pr.no} is not open that day: the check-in is not tagged to the site.`
    }
    rows.push(row)
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
}

/** Import a device log: new days become check-ins (source Device), and a later punch closes an open day. */
export function importPunches(d: Data, deviceId: string, text: string, file: string, by: string, on = today()) {
  const { punches, errors } = parsePunchLog(text)
  if (!punches.length) fail(errors[0] ?? 'No punches found in the file.')
  const dev = devices(d).find(x => x.id === deviceId) ?? fail('Choose the device the log came from.')
  const rows = planImport(d, deviceId, punches, on)
  const pr = dev.projectId ? (d.projects ?? []).find(x => x.id === dev.projectId) : undefined
  let created = 0, updated = 0
  for (const r of rows) {
    if (r.action === 'New') {
      const onSite = pr && pr.status === 'Open' && r.date >= pr.start
      const c: Checkin = { id: uid('chk'), empId: r.empId!, date: r.date, in: r.in, ...(r.out ? { out: r.out } : {}), source: 'Device', deviceId: dev.id, ...(onSite ? { projectId: pr!.id } : {}) }
      ;(d.checkins ??= []).push(c); created++
    } else if (r.action === 'Out time added') {
      const c = checkins(d).find(x => x.id === r.checkinId)!; c.out = r.out; updated++
    }
  }
  const log: PunchImport = { id: uid('pimp'), deviceId: dev.id, at: new Date().toISOString(), by, file: file || 'pasted log', punches: punches.length, created, updated,
    duplicates: rows.filter(r => r.action === 'Already imported').length, skipped: rows.filter(r => r.action === 'Skipped').length,
    unknownIds: [...new Set(rows.filter(r => r.action === 'Unknown ID').map(r => r.userId))] }
  ;(d.punchImports ??= []).push(log)
  audit(d, by, dev.id, dev.name, 'Punch log imported', `${punches.length} punches · ${created} new days · ${updated} out times${log.unknownIds.length ? ` · unknown IDs ${log.unknownIds.join(', ')}` : ''}`)
  return { ...log, rows, errors }
}

/** A sample log for the demo, in the ZKTeco attlog layout: the last working day before `on`, for the people this device serves,
 *  with a double punch, days already on file and one user ID nobody is enrolled under. */
export function sampleLog(d: Data, deviceId: string, on = today()) {
  const dev = devices(d).find(x => x.id === deviceId) ?? fail('Choose a device.')
  let day = addDays(on, -1)
  while ([0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay())) day = addDays(day, -1)
  const people = dev.projectId
    ? d.employees.filter(e => e.status !== 'Left' && e.missionProjectId === dev.projectId)
    : d.employees.filter(e => e.status !== 'Left' && e.branchId === dev.branchId && (e.department === 'Warehouse' || e.department === 'Logistics'))
  const out: string[] = []
  const t = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const rowOn = (date: string, id: string, m: number, state: number) => out.push(`${id.padStart(5, ' ')}\t${date} ${t(m)}:${String(10 + (out.length * 7) % 49).padStart(2, '0')}\t${state}\t1\t0\t0`)
  const row = (id: string, m: number, state: number) => rowOn(day, id, m, state)
  people.filter(e => e.joinDate <= day && !onLeave(d, e.id, day)).forEach((e, k) => {
    const id = punchIdOf(e), arrive = 6 * 60 + 50 + k * 4
    // a day already on file comes out of the device again, exactly as it was: the import spots it
    const have = checkins(d).find(c => c.empId === e.id && c.date === day)
    if (have) {
      row(id, mins(have.in), 0)
      if (have.out) { const o = mins(have.out); if (o < mins(have.in)) rowOn(addDays(day, 1), id, o, 1); else row(id, o, 1) }
      return
    }
    row(id, arrive, 0)
    if (k === 0) row(id, arrive + 1, 0) // pressed twice
    row(id, k % 2 ? 17 * 60 + 5 : 19 * 60 + 40, 1)
  })
  row('77', 7 * 60 + 12, 0); row('77', 16 * 60 + 58, 1)
  return { day, text: out.join('\n') + '\n', file: `${dev.serial}_attlog.dat` }
}

/** Seed: a gate terminal at the Dubai warehouse, one at Sharjah and a 4G terminal on the fit-out site; the mission workers enrolled. */
export function seedDevices(d: Data) {
  d.punchImports = []
  const fit = (d.projects ?? []).find(p => p.status === 'Open' && /fit-out/i.test(p.name))
  d.punchDevices = [
    { id: 'dev-dxb', name: 'Dubai warehouse gate', model: 'ZKTeco SpeedFace V5L', serial: 'CKJA204960112', ip: '192.168.10.201', branchId: 'BR-DXB', active: true },
    { id: 'dev-shj', name: 'Sharjah warehouse', model: 'ZKTeco K40', serial: 'BOCK193260387', ip: '192.168.20.201', branchId: 'BR-SHJ', active: true },
    ...(fit ? [{ id: 'dev-site', name: 'Al Barsha villa site', model: 'ZKTeco MB20 (4G, site)', serial: 'AJYS211460044', projectId: fit.id, active: true }] : []),
  ]
  for (const e of d.employees) if (e.visaType === 'Mission') e.punchId = `90${e.no.replace(/\D/g, '')}`
  // check-ins already in the demo from the warehouse terminals are tagged to their device
  for (const c of checkins(d)) if (c.source === 'Device') { const e = d.employees.find(x => x.id === c.empId); c.deviceId = e?.branchId === 'BR-SHJ' ? 'dev-shj' : 'dev-dxb' }
}
