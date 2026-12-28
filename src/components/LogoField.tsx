import { tAttr } from '../lib/i18n'
import { useRef, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'

/** About 400 KB of image: a letterhead only needs a few hundred pixels across. */
export const LOGO_MAX_BYTES = 400 * 1024
export const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?'

/** The company's logo, or a placeholder with its initials until one is chosen. The box takes the logo's own shape, so a
 *  wide logo is as readable as a square one (28 Dec); its limits are in styles.css, .co-logo.has. */
export function CompanyLogo({ logo, name, size = 32, color }: { logo?: string; name: string; size?: number; color?: string }) {
  return logo
    ? <span className="co-logo has" style={{ '--logo-h': `${size}px` } as React.CSSProperties}><img src={logo} alt={`${name} logo`} /></span>
    : <span className="co-logo" style={{ width: size, height: size, fontSize: size * 0.4, background: color || 'var(--teal)' }} aria-hidden title={tAttr('No logo yet')}>{initials(name)}</span>
}

/** Choose a logo: turned into a data URI in the browser, so it is kept with the company's records (and on the
 *  server in the company row) rather than as a file that a redeploy would lose. Pattern from WB ERP's LogoField. */
export function LogoField({ value, onChange, name, testid = 'logo', what = 'logo', help }: { value?: string; onChange: (v: string) => void; name: string; testid?: string; /** what the image is, for its labels (default logo) */ what?: string; help?: string }) {
  const [err, setErr] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="logo-field" data-testid={testid}>
      <span className={value ? 'logo-box has' : 'logo-box'}>
        {value ? <img src={value} alt={`${name || 'Company'} ${what}`} data-testid={`${testid}-img`} /> : <span className="logo-ph" data-testid={`${testid}-placeholder`}><ImagePlus size={18} />Your {what} here</span>}
      </span>
      <div className="logo-side">
        <div className="logo-btns">
          <button type="button" className="btn btn-default btn-sm" onClick={() => ref.current?.click()} data-testid={`${testid}-choose`}>{value ? `Change ${what}` : 'Choose an image'}</button>
          {value && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(''); setErr('') }} data-testid={`${testid}-remove`}><X size={13} /> Remove</button>}
        </div>
        <input ref={ref} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" data-testid={`${testid}-file`}
          onChange={e => {
            const file = e.target.files?.[0]; e.target.value = ''
            if (!file) return
            setErr('')
            if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type)) { setErr('Choose a PNG, JPEG, GIF, WebP or SVG image.'); return }
            if (file.size > LOGO_MAX_BYTES) { setErr(`That image is ${Math.round(file.size / 1024)} KB. Keep it under ${LOGO_MAX_BYTES / 1024} KB; a letterhead only needs to be a few hundred pixels wide.`); return }
            const r = new FileReader()
            r.onload = () => onChange(String(r.result ?? ''))
            r.onerror = () => setErr('That file could not be read.')
            r.readAsDataURL(file)
          }} />
        <p className="muted small">{help ?? <>Shown on the menu and at the top of printed invoices, orders and statements. Each company has its own, so a document never goes out on another company's letterhead. A PNG with a transparent background prints best.</>}</p>
        {err && <p className="neg small" role="alert" data-testid={`${testid}-error`}>{err}</p>}
      </div>
    </div>
  )
}
