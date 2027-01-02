import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { parseXml, tallyDate, type XNode } from './tally.js'

/*
 * The live link from Tally (2 Jan 2027): what the connector on the Tally PC asks Tally, and the file it is downloaded as.
 * TallyPrime and Tally.ERP 9 answer XML requests on a port of the PC they run on (9000, the only one used), only while Tally is
 * open. The requests are written here and not in the connector, so a change to them reaches every PC without a new download.
 * All of them export; the connector itself refuses to pass on anything else, so Tally is only ever read.
 */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const ymd = (d: string) => d.replace(/-/g, '')

/** The companies open in Tally, each with two counters that move when a master or a voucher changes. */
export const ASK_COMPANIES = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>PROfixs Companies</ID></HEADER><BODY><DESC>'
  + '<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="PROfixs Companies" ISMODIFY="No"><TYPE>Company</TYPE>'
  + '<NATIVEMETHOD>Name</NATIVEMETHOD><NATIVEMETHOD>AltMstId</NATIVEMETHOD><NATIVEMETHOD>AltVchId</NATIVEMETHOD><NATIVEMETHOD>StartingFrom</NATIVEMETHOD><NATIVEMETHOD>BooksFrom</NATIVEMETHOD></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'

/** Every master, as Gateway of Tally › Export › Masters writes them to a file. */
export const askMasters = (company: string) => '<ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><EXPORTDATA><REQUESTDESC><REPORTNAME>List of Accounts</REPORTNAME>'
  + `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><ACCOUNTTYPE>All Masters</ACCOUNTTYPE></STATICVARIABLES></REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>`

/** The sales vouchers of a period. Some versions of Tally answer with more days than asked: the reader keeps to the period. */
export const askSales = (company: string, from: string, to: string) => '<ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><EXPORTDATA><REQUESTDESC><REPORTNAME>Voucher Register</REPORTNAME>'
  + `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY><SVFROMDATE TYPE="Date">${ymd(from)}</SVFROMDATE><SVTODATE TYPE="Date">${ymd(to)}</SVTODATE>`
  + '<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME></STATICVARIABLES></REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>'

/** Tally answers in UTF-8 or UTF-16, with or without a byte order mark. */
export function tallyText(b: Buffer): string {
  const enc = b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : (b[0] === 0xff && b[1] === 0xfe) || (b.length > 1 && b[1] === 0) ? 'utf-16le' : 'utf-8'
  return new TextDecoder(enc).decode(b)
}
/** What Tally says instead of data, such as a company that is not open. */
export const tallyRefusal = (xml: string) => /<LINEERROR>([\s\S]*?)<\/LINEERROR>/i.exec(xml)?.[1]?.trim() || (/^\s*<RESPONSE>([^<]+)<\/RESPONSE>\s*$/i.exec(xml)?.[1]?.trim() ?? '')

export interface OpenCompany { name: string; masters: string; vouchers: string; /** the first day of its financial year, and of its books */ year?: string; books?: string }
export function readCompanies(xml: string): OpenCompany[] {
  const out: OpenCompany[] = []
  const walk = (n: XNode) => {
    for (const k of n.kids) {
      const of = (t: string) => k.kids.find(x => x.tag === t)?.text ?? ''
      const name = k.tag === 'COMPANY' ? k.attrs.NAME || of('NAME') || of('NAME.LIST') : ''
      if (name) { if (!out.some(c => c.name === name)) out.push({ name: name.slice(0, 200), masters: of('ALTMSTID').slice(0, 40), vouchers: of('ALTVCHID').slice(0, 40), year: tallyDate(of('STARTINGFROM')), books: tallyDate(of('BOOKSFROM')) }) } else walk(k)
    }
  }
  walk(parseXml(xml))
  return out.slice(0, 100)
}

const day = (d: string, add: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + add); return x.toISOString().slice(0, 10) }
export const addDay = day
/** A period in pieces of one calendar month, so no single answer keeps Tally busy for long. */
export function months(from: string, to: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  for (let a = from; a <= to;) {
    const [y, m] = a.split('-').map(Number) as [number, number]
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    out.push({ from: a, to: end < to ? end : to })
    a = day(end, 1)
  }
  return out
}

/**
 * The connector as one Windows file: double-clicked, it keeps its PowerShell part in the user's own folder and runs its set-up.
 * It carries a one-time code, the address of this server and the link it belongs to. Windows needs CRLF line ends in it.
 */
export async function connectorFile(server: string, linkId: string, code: string): Promise<string> {
  const ps = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'tally-connector.ps1'), 'utf8')
  const head = ['@echo off', 'title PROfixs Tally Connector', 'set "PFX_SELF=%~f0"',
    // started from a newer PowerShell, Windows PowerShell would look for its own commands in the newer one's folders and not find them
    'set "PSModulePath="',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:PFX_SELF); $d=Join-Path $env:LOCALAPPDATA 'PROfixs Tally Connector\\${linkId}'; [void][IO.Directory]::CreateDirectory($d); $f=Join-Path $d 'connector.ps1'; [IO.File]::WriteAllText($f, $t.Substring($t.LastIndexOf('#PS1#')+5)); & $f -Setup -Server '${server}' -Code '${code}'"`,
    'echo.', 'pause', 'exit /b', '#PS1#']
  return (head.join('\n') + '\n' + ps).replace(/\r?\n/g, '\r\n')
}
