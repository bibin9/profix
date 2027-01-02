/* A stand-in mail server for the browser tests (21 Dec, email from PROfixs): it speaks just enough SMTP for the server's
   mail client, keeps every email it is given in memory, and never sends anything anywhere. Like the AI Ask stand-in, the
   test starts it on a local port and points the company's mail account at it.
   - a password of "wrong" is refused (535), as a real server refuses a bad login;
   - a recipient with "reject" in the address is refused (550), as a real server refuses an unknown mailbox. */
import net from 'node:net'

export interface SunkMail { from: string; to: string[]; data: string; user: string }

export async function startSmtpSink(port: number): Promise<{ mails: SunkMail[]; close: () => Promise<void> }> {
  const mails: SunkMail[] = []
  const server = net.createServer(sock => {
    let buf = '', inData = false, from = '', to: string[] = [], data = '', user = '', authStep: '' | 'user' | 'pass' = ''
    const say = (s: string) => sock.write(s + '\r\n')
    say('220 sink.local ESMTP stand-in')
    sock.on('data', chunk => {
      buf += chunk.toString('latin1')
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n')
          if (end < 0) return
          data += buf.slice(0, end); buf = buf.slice(end + 5); inData = false
          mails.push({ from, to, data: data.replace(/^\.\./gm, '.'), user }); from = ''; to = []; data = ''
          say('250 2.0.0 queued')
          continue
        }
        const nl = buf.indexOf('\r\n')
        if (nl < 0) return
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2)
        const cmd = line.toUpperCase()
        if (authStep === 'user') { user = Buffer.from(line, 'base64').toString(); authStep = 'pass'; say('334 UGFzc3dvcmQ6'); continue }
        if (authStep === 'pass') { authStep = ''; say(Buffer.from(line, 'base64').toString() === 'wrong' ? '535 5.7.8 Authentication failed' : '235 2.7.0 Authentication successful'); continue }
        if (cmd.startsWith('EHLO')) { say('250-sink.local'); say('250-AUTH PLAIN LOGIN'); say('250 8BITMIME') }
        else if (cmd.startsWith('HELO')) say('250 sink.local')
        else if (cmd.startsWith('AUTH PLAIN')) {
          const parts = Buffer.from(line.slice(11).trim(), 'base64').toString().split('\0')
          user = parts[1] ?? ''
          say(parts[2] === 'wrong' ? '535 5.7.8 Authentication failed' : '235 2.7.0 Authentication successful')
        } else if (cmd.startsWith('AUTH LOGIN')) { authStep = 'user'; say('334 VXNlcm5hbWU6') }
        else if (cmd.startsWith('MAIL FROM:')) { from = line.slice(10).trim().replace(/^<|>.*$/g, ''); say('250 2.1.0 ok') }
        else if (cmd.startsWith('RCPT TO:')) {
          const a = line.slice(8).trim().replace(/^<|>.*$/g, '')
          if (/reject/i.test(a)) say('550 5.1.1 No such mailbox'); else { to.push(a); say('250 2.1.5 ok') }
        } else if (cmd === 'DATA') { inData = true; say('354 end with <CRLF>.<CRLF>') }
        else if (cmd === 'RSET') { from = ''; to = []; say('250 ok') }
        else if (cmd === 'NOOP') say('250 ok')
        else if (cmd === 'QUIT') { say('221 bye'); sock.end() }
        else say('502 5.5.2 not implemented')
      }
    })
    sock.on('error', () => undefined)
  })
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(port, '127.0.0.1', () => res()) })
  return { mails, close: () => new Promise(res => server.close(() => res())) }
}
