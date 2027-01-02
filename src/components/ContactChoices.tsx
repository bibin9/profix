/* Where the company's own address, phone, email and QR code stand on a document (2 Jan): on the Customise panel for the standard
   design, and what the code opens also in the print template designer, where the parts are moved on the page itself. */
import { useId } from 'react'
import { DETAILS, QR_OPENS, QR_WORDS, SPOTS, needsAddress, qrProblem, type ContactQr, type PaperContact, type Seller, type Spot } from '../lib/companyContact'
import { t as tx, tf, joinList } from '../lib/i18n'
import './contactChoices.css'

const NAME = { address: 'Address', phone: 'Phone', email: 'Email', qr: 'Contact QR' } as const

/** What the code opens, its link or number, and the words under it. */
export function QrChoice({ value: q, seller, onChange, id }: { value: ContactQr; seller: Seller; onChange: (q: ContactQr) => void; id: string }) {
  const wrong = qrProblem(seller, q), uid = useId()
  return <div className="cc-qr">
    <label><span>{tx('The code opens')}</span><select value={q.opens} onChange={e => onChange({ ...q, opens: e.target.value as ContactQr['opens'], to: '' })} data-testid={`${id}-opens`}>{QR_OPENS.map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}</select></label>
    {q.opens !== 'card' && <label><span>{tx(q.opens === 'link' ? 'Web address' : 'WhatsApp number')}</span><input type="text" dir="ltr" inputMode={q.opens === 'link' ? 'url' : 'tel'} maxLength={300} value={q.to} placeholder={q.opens === 'link' ? 'https://www.yourcompany.ae' : seller.phone} aria-invalid={!!wrong || undefined} aria-describedby={wrong ? uid : undefined} onChange={e => onChange({ ...q, to: e.target.value })} data-testid={`${id}-to`} /></label>}
    {wrong && <p className="small bad-text" id={uid} data-testid={`${id}-problem`}>{tx(wrong)}</p>}
    <label><span>{tx('Words under the code')}</span><input type="text" maxLength={60} value={q.words} placeholder={QR_WORDS[q.opens]} onChange={e => onChange({ ...q, words: e.target.value })} data-testid={`${id}-words`} /></label>
  </div>
}

export function ContactChoices({ value: c, seller, kind, onChange }: { value: PaperContact; seller: Seller; /** the document on the screen */ kind: string; onChange: (c: PaperContact) => void }) {
  const blank = DETAILS.filter(k => !seller[k]?.trim())
  const keeps = needsAddress(kind)
  return <fieldset className="cc" data-testid="doc-contact"><legend>{tx('Your contact details and QR code')}</legend>
    {([...DETAILS, 'qr'] as const).map(k => <label key={k} className="cc-row"><span>{tx(NAME[k])}</span>
      <select value={c[k]} onChange={e => onChange({ ...c, [k]: e.target.value as Spot })} data-testid={`doc-contact-${k}`}>{SPOTS.map(([s, l]) => <option key={s} value={s}>{tx(l)}</option>)}</select></label>)}
    {blank.length > 0 && <p className="small muted" data-testid="doc-contact-blank">{tf('Not filled in yet: {list}. Add it in Settings, Company Profile.', { list: joinList(blank.map(k => tx(NAME[k]))) })}</p>}
    {c.address === 'off' && <p className="small muted" data-testid="doc-contact-law">{tx(keeps ? 'This document keeps your address: UAE law asks for it on a tax invoice and a credit note.' : 'Tax invoices and credit notes still show your address, as UAE law asks for it.')}</p>}
    {c.qr !== 'off' && <QrChoice value={c.code} seller={seller} id="doc-qr" onChange={code => onChange({ ...c, code })} />}
  </fieldset>
}
