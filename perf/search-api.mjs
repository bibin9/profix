// Item search API timing: 30 typical lookups x 5 runs each, as the Sales user (aisha) and the Owner (layla).
const base = 'http://localhost:4100/api'
const login = async who => { const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${who}@marwacoast.example`, password: 'Profix-e2e-2026' }) }); return r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') }
const qs = ['', 'led', 'led panel', 'voltex cable', 'cable 2.5mm', 'ball pen blue', 'syn-04567', 'SYN-49999', '6290000031234', 'kestrel switch 16a red', 'model 500', 'zzzz nothing', 'a', 'socket white', 'flood light 36w', 'gridmax', 'copy paper a4',
  'distribution board', 'fan 100mm gold', 'rcd 63a', 'conduit 25mm', 'syn04567', 'downlight 12w silver', 'model 99', 'tray 50mm', 'circuit breaker 32a black', 'halcyon', 'gland', 'extension lead red', 'lumora led bulb 9w white']
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)] }
for (const who of process.argv.slice(2).length ? process.argv.slice(2) : ['aisha', 'layla']) {
  const ck = await login(who)
  const times = [], per = []
  for (const q of qs) {
    const t = []
    let tot = 0
    for (let k = 0; k < 5; k++) {
      const s = encodeURIComponent(JSON.stringify({ q, ctx: 'sell', limit: 25, offset: 0 }))
      const t0 = performance.now(); const r = await fetch(`${base}/item-search?s=${s}`, { headers: { cookie: ck } }); const j = await r.json(); t.push(performance.now() - t0); tot = j.total
      if (!r.ok) throw new Error(JSON.stringify(j))
    }
    times.push(...t); per.push(`${JSON.stringify(q).padEnd(32)} found ${String(tot).padStart(6)}  median ${pct(t, 50).toFixed(0)} ms  max ${Math.max(...t).toFixed(0)} ms`)
  }
  console.log(`\n== ${who}: ${times.length} searches  p50 ${pct(times, 50).toFixed(0)} ms  p95 ${pct(times, 95).toFixed(0)} ms  max ${Math.max(...times).toFixed(0)} ms`)
  console.log(per.join('\n'))
}
