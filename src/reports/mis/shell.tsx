/* What the shell needs before a report screen has downloaded: the loading placeholder and the error panel.
   Kept apart from the report screens so the first screen stays light. */
import { Component, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { t } from '../../lib/i18n'
import './mis-shell.css'

/** A layout-keeping placeholder while a lazy screen loads. */
export function MisLoading({ label = 'Loading the report…' }: { label?: string }) {
  return (
    <div className="mis-shell mis-loading" role="status" aria-live="polite">
      <div className="mis-skel head" /><div className="mis-skel bar" />
      <div className="mis-skel-row">{[0, 1, 2, 3].map(i => <div key={i} className="mis-skel card" />)}</div>
      <div className="mis-skel chart" /><span className="sr-only">{t(label)}</span>
    </div>
  )
}

/** Keeps a failed report (a chunk that did not download, or a calculation error) to its own panel, with a way out. */
export class MisBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e.message : String(e) } }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="mis-shell" role="alert" data-testid="mis-error">
        <section className="mis-shell-err">
          <div aria-hidden><AlertTriangle size={22} /></div>
          <div><h2>{t('This report could not be shown')}</h2>
            <p>{t('Nothing was changed. Check the connection and reload the page; if it happens again, tell your administrator what you were opening.')}</p>
            <p className="mis-shell-detail">{this.state.error}</p>
            <button type="button" className="btn btn-primary" onClick={() => location.reload()}>{t('Reload')}</button></div>
        </section>
      </div>
    )
  }
}
