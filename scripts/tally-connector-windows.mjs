/* The Tally connector on a real Windows (.github/workflows/tally-connector-windows.yml): the file a customer downloads is started
   as a double-click starts it, by cmd.exe and the Windows PowerShell that comes with Windows. PROfixs and Tally are stand-ins here:
   the real server and the screen are tested in server/tests/tally-link.test.ts and e2e-server/tally-live.spec.ts.
   Run on Windows, with nothing on port 9000: npx tsx scripts/tally-connector-windows.mjs. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { ASK_COMPANIES, askMasters, connectorFile, tallyText } from '../server/src/tallyLink.ts'

const KEY = 'k'.repeat(40), CODE = 'one-time-code-1234567890', LINK = 'abcd1234', CO = 'Sand & Sea LLC'
const body = req => new Promise(ok => { const b = []; req.on('data', d => b.push(d)).on('end', () => ok(Buffer.concat(b))) })
const listen = (port, on) => new Promise(ok => { const s = createServer(async (q, r) => on(q, r, await body(q))); s.listen(port, '127.0.0.1', () => ok(s)) })
const until = async (what, is, seconds = 60) => { for (const t = Date.now(); Date.now() - t < seconds * 1000;) { if (is()) { console.log('ok  ' + what); return } await new Promise(r => setTimeout(r, 300)) } throw new Error('Not seen in time: ' + what) }

/* ---- Tally: answers in UTF-16, as it often does ---- */
const answer = Buffer.from('\ufeff<ENVELOPE><BODY><LEDGER NAME="Al Noor مؤسسة"/></BODY></ENVELOPE>', 'utf16le')
let asked = []
const tally = await listen(9000, (_q, r, b) => { asked.push(b.toString('utf8')); r.end(asked.at(-1).includes('PROfixs Companies') ? Buffer.from('<ENVELOPE><COMPANY NAME="Sand &amp; Sea LLC"/></ENVELOPE>') : answer) })

/* ---- PROfixs ---- */
let hellos = [], results = [], gone = false, job = true, paired = 0
const site = await listen(4100, (q, r, b) => {
  const u = new URL(q.url, 'http://x'), send = (code, j) => { r.statusCode = code; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(j)) }
  if (u.pathname.endsWith('/pair')) { assert.equal(b.toString(), CODE); return paired++ ? send(400, { error: 'code_used', message: 'This connector file was already used.' }) : send(200, { key: KEY, company: 'Marwa Coast Trading LLC' }) }
  if (gone) return send(401, { error: 'tally_link_gone', message: 'gone' })
  assert.equal(q.headers.authorization, 'Bearer ' + KEY)
  if (u.pathname.endsWith('/hello')) { const state = u.searchParams.get('state'); hellos.push(state); const jobs = state === 'open' && job ? [{ id: 'masters', xml: askMasters(CO) }, { id: 'bad', xml: askMasters(CO).replace('Export Data', 'Import Data') }] : []; if (jobs.length) job = false; return send(200, { ask: ASK_COMPANIES, jobs, wait: 1 }) }
  results.push([u.pathname.split('/').at(-1), u.searchParams.get('job'), b]); send(200, { ok: true })
})

/* ---- the customer's PC ---- */
const downloads = path.join(process.env.RUNNER_TEMP ?? process.env.TEMP, 'My Downloads'); mkdirSync(downloads, { recursive: true })
const file = path.join(downloads, 'PROfixs Tally Connector.cmd'); writeFileSync(file, await connectorFile('http://127.0.0.1:4100', LINK, CODE))
const { spawn } = await import('node:child_process')
const doubleClick = () => new Promise(ok => { const p = spawn('cmd.exe', ['/d', '/s', '/c', `""${file}""`], { windowsVerbatimArguments: true }); let out = ''; p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { out += d }); p.stdin.end('\r\n'); p.on('exit', () => ok(out)) })
const first = await doubleClick(); console.log(first)
assert.match(first, /Done\. This PC is connected to Marwa Coast Trading LLC/)
const dir = path.join(process.env.LOCALAPPDATA, 'PROfixs Tally Connector', LINK), startup = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
const shortcut = () => readdirSync(startup).find(f => f.startsWith('PROfixs Tally Connector'))
assert.ok(shortcut(), 'starts with Windows'); console.log('ok  starts with Windows: ' + shortcut())
assert.ok(!readFileSync(path.join(dir, 'settings.json'), 'utf8').includes(KEY), 'the key is sealed'); console.log('ok  the key is sealed for this Windows user')
await until('it runs by itself and finds Tally', () => hellos.includes('open'))
await until('what Tally sent arrives byte for byte', () => results.some(([, id, b]) => id === 'masters' && b.equals(answer)))
assert.match(tallyText(results.find(x => x[1] === 'masters')[2]), /مؤسسة/)
await until('a request that is not an export is refused', () => results.some(([kind, id]) => kind === 'failed' && id === 'bad'))
assert.ok(asked.every(x => !x.includes('Import Data')), 'and Tally never sees it')
assert.match(await doubleClick(), /already used/); console.log('ok  the same file a second time says it was used')

/* ---- the PC is switched off and on ---- */
const running = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${LINK}*connector.ps1*' -and $_.ProcessId -ne $PID }`
const { PSModulePath: _newer, ...env } = process.env // as Windows itself would start it
const ps = c => spawnSync('powershell.exe', ['-NoProfile', '-Command', c], { encoding: 'utf8', env }).stdout.trim()
assert.equal(ps(`@(${running}).Count`), '1', 'one connector at a time')
ps(`${running} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`); await new Promise(r => setTimeout(r, 1500)); hellos = []
ps(`Start-Process '${path.join(startup, shortcut())}'`)
await until('after a restart it works again', () => hellos.includes('open'))

/* ---- Tally closed, then Disconnect in PROfixs ---- */
tally.closeAllConnections(); await new Promise(r => tally.close(r)); hellos = []
await until('Tally closed is told', () => hellos.includes('closed'))
gone = true
await until('disconnected: no longer starts with Windows', () => !shortcut())
await until('disconnected: the key is removed', () => !existsSync(path.join(dir, 'settings.json')))
await until('disconnected: it has stopped', () => ps(`@(${running}).Count`) === '0')
site.closeAllConnections(); site.close(); console.log('The connector works on Windows.')
