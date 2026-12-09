/* Reading a punching machine's attendance log on the server: the ZKTeco attlog.dat layout (user ID, date and time, then
   status columns) and CSV or tab-separated exports with a header row naming the user ID column and a date-time column
   (or separate date and time). Dates are read day first (UAE): 03/12/2026 is 3 December. Same rules as the prototype. */
export interface Punch { userId: string; date: string; time: string }

const DATE_RX = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$|^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/
function isoDate(s: string): string | null {
  const m = DATE_RX.exec(s.trim()); if (!m) return null
  const [y, mo, da] = m[1] ? [m[1], m[2] ?? '', m[3] ?? ''] : [m[6] ?? '', m[5] ?? '', m[4] ?? '']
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
  const date = isoDate(m[1] ?? ''), time = hhmm(m[2] ?? '')
  return date && time ? { date, time } : null
}
const cells = (line: string, sep: string) => {
  if (sep !== ',') return line.split(sep).map(c => c.trim())
  const out: string[] = []; let cur = '', q = false
  for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur.trim()); cur = '' } else cur += ch }
  out.push(cur.trim()); return out
}

export function parsePunchLog(text: string): { punches: Punch[]; errors: string[]; format: string } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim())
  const punches: Punch[] = [], errors: string[] = []
  const first = lines[0]
  if (first === undefined) return { punches, errors: ['The file is empty.'], format: '' }
  const sep = first.includes('\t') && !first.includes(',') ? '\t' : first.includes(',') ? ',' : first.includes(';') ? ';' : '\t'
  const head = cells(first, sep).map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
  const hasHeader = head.some(h => /date|time/.test(h)) && !splitDateTime(cells(first, sep)[1] ?? '')
  if (hasHeader) {
    const find = (rx: RegExp) => head.findIndex(h => rx.test(h))
    const idCol = find(/^(ac no|ac|user id|userid|user|emp(loyee)? ?(code|id|no)?|enroll(ment)? ?(no|id)|badge( no)?|pin|id|no)$/)
    const dtCol = find(/^(date ?time|check ?time|punch ?time|log ?time|time ?stamp|att(endance)? ?time)$/)
    const dateCol = find(/^(date|punch date|att date|log date)$/), timeCol = find(/^(time|punch|in out time)$/)
    if (idCol < 0) return { punches, errors: ['No user ID column found. Name it "User ID", "AC-No." or "Employee Code".'], format: 'CSV' }
    if (dtCol < 0 && timeCol < 0) return { punches, errors: ['No date and time column found. Name it "Date Time", or give "Date" and "Time".'], format: 'CSV' }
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
  lines.forEach((line, i) => {
    const m = /^\s*([A-Za-z0-9]+)[\s,;]+(\S+)[\sT]+(\d{1,2}:\d{2}(?::\d{2})?)/.exec(line)
    const date = m ? isoDate(m[2] ?? '') : null, time = m ? hhmm(m[3] ?? '') : null
    if (!m || !date || !time) { errors.push(`Line ${i + 1}: could not read "${line.slice(0, 60)}".`); return }
    punches.push({ userId: (m[1] ?? '').replace(/^0+(?=\d)/, ''), date, time })
  })
  return { punches, errors, format: 'ZKTeco attendance log' }
}
