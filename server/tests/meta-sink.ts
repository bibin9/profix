/* A stand-in for Meta's WhatsApp service for the tests: it answers the three questions PROfix asks (the number, the approved
   templates, send this), keeps every message in memory and never sends anything. The access token "wrong…" is refused as Meta
   refuses a bad one, a number ending in 000 is not on WhatsApp, and one ending in 050 asked WhatsApp to stop offers. */
import http from 'node:http'
import { createHmac } from 'node:crypto'

export interface SunkWa { id: string; to: string; type: string; text?: { body: string }; template?: { name: string; language: { code: string }; components?: { parameters: { text: string }[] }[] } }
export const WA_SECRET = '0123456789abcdef0123456789abcdef'
export const WA_TOKEN = 'EAAG-stand-in-access-token-1234'
export const TEMPLATES = [
  { name: 'led_offer', language: 'en', status: 'APPROVED', category: 'MARKETING', components: [{ type: 'BODY', text: 'Hello {{1}}, this month LED panels are 8% off for {{2}}.' }, { type: 'FOOTER', text: 'Reply STOP to stop offers' }] },
  { name: 'with_picture', language: 'en', status: 'APPROVED', category: 'MARKETING', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'See this' }] },
  { name: 'not_yet', language: 'en', status: 'PENDING', category: 'MARKETING', components: [{ type: 'BODY', text: 'Wait' }] },
]
export async function startMetaSink(port: number): Promise<{ sent: SunkWa[]; close: () => Promise<void> }> {
  const sent: SunkWa[] = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', d => { raw += d }).on('end', () => {
      const say = (status: number, j: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)) }
      const no = (status: number, code: number, message: string) => say(status, { error: { code, message } })
      if (req.headers.authorization !== `Bearer ${WA_TOKEN}`) return no(401, 190, 'Invalid OAuth access token')
      if (req.method === 'GET') return say(200, req.url!.includes('message_templates') ? { data: TEMPLATES } : { display_phone_number: '+971 4 555 0100', verified_name: 'Marwa Coast' })
      const m = JSON.parse(raw) as SunkWa
      if (m.to.endsWith('000')) return no(400, 131026, 'Message undeliverable')
      if (m.to.endsWith('050')) return no(400, 131050, 'User has stopped')
      const id = `wamid.${sent.length + 1}.${Date.now()}`
      sent.push({ ...m, id }); say(200, { messaging_product: 'whatsapp', messages: [{ id }] })
    })
  })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  return { sent, close: () => new Promise(r => { server.close(() => r()); server.closeAllConnections() }) }
}
/** What Meta would post to PROfix, with its signature. */
export function hook(phoneNumberId: string, value: object, secret = WA_SECRET): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '97145550100', phone_number_id: phoneNumberId }, ...value } }] }] })
  return { body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') } }
}
