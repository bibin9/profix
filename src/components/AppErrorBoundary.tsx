/* Round 5: if a screen fails to draw, show a short message with a Reload button instead of a blank white page. When the
 * cause is a new version having gone live, reload once by itself. */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { isStaleChunkError, reloadForNewVersion } from '../lib/staleBuild'

interface State { error: unknown; reloading: boolean }

/** 22 Dec (UAT deep test): `inline` is the same message inside one screen, so the menus and the top bar stay and the user can go
 *  elsewhere; `quiet` is for a helper drawn beside the app (the dropdown search, field help): if it fails it steps aside, as
 *  an error there took the whole page away, outside every boundary. */
export class AppErrorBoundary extends Component<{ children: ReactNode; inline?: boolean; quiet?: boolean }, State> {
  state: State = { error: null, reloading: false }
  static getDerivedStateFromError(error: unknown): Partial<State> { return { error } }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (isStaleChunkError(error) && reloadForNewVersion()) { this.setState({ reloading: true }); return }
    console.error('Screen failed to draw', error, info.componentStack)
  }
  render() {
    if (!this.state.error) return this.props.children
    if (this.props.quiet) return null
    const stale = isStaleChunkError(this.state.error)
    return (
      <div className={this.props.inline ? 'app-error app-error-inline' : 'app-error'} role="alert" data-testid="app-error">
        <div className="card app-error-card">
          <h2>{this.state.reloading ? 'Loading the new version…' : stale ? 'A new version is available' : 'This screen could not be shown'}</h2>
          <p className="muted">{stale ? 'PROfixs was updated while this page was open. Reload to continue. Nothing you saved is lost.' : 'Something went wrong while drawing this screen. Reload to try again. Nothing you saved is lost.'}</p>
          {!this.state.reloading && <button type="button" className="btn btn-primary" onClick={() => location.reload()} data-testid="app-error-reload">Reload</button>}
        </div>
      </div>
    )
  }
}
