/**
 * ErrorBoundary — Production-grade error boundary (Section 11, Phase 2)
 *
 * Two variants:
 *   1. <ErrorBoundary> — full-page boundary at the app root (existing usage)
 *   2. <SectionBoundary label="..."> — lightweight inline boundary for widgets/sections
 *      Shows a small inline card instead of blanking the whole page.
 */
import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from '@/components/icons';
// The button straight from its file: this boundary wraps the whole app, so it
// leans on as little of the kit as it can.
import Button from '@/components/instrument/Button';

const clearPortalSession = () => {
  // Remove only the Business Portal's known session keys. Never clear the
  // entire origin storage: users may have unrelated preferences/cached state
  // shared by other modules on the same origin.
  localStorage.removeItem('biz_user');
  localStorage.removeItem('admin_selected_biz');
};

// ── Full-page boundary (app root) ─────────────────────────────────────────────

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary]', error, errorInfo);
    this.setState({ errorInfo });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          aria-live="assertive"
          style={{ padding: '48px 24px', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', fontFamily: 'var(--font)' }}
        >
          <div style={{ maxWidth: 480, width: '100%', textAlign: 'center' }}>
            <div aria-hidden style={{ width: 48, height: 48, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', color: 'var(--text-2)', display: 'grid', placeItems: 'center', margin: '0 auto 16px' }}>
              <AlertTriangle size={22} strokeWidth={1.75} />
            </div>
            <h2 style={{ margin: '0 0 8px', font: '600 20px/1.3 var(--font)', letterSpacing: '-0.012em', color: 'var(--text)' }}>Something went wrong</h2>
            <p className="i-muted" style={{ margin: '0 0 24px' }}>
              The portal hit an unexpected error. Reload the portal first; signing in again resets only the Business Portal session.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <Button
                type="button"
                variant="primary"
                icon={RefreshCw}
                onClick={() => { this.setState({ hasError: false, error: null, errorInfo: null }); window.location.href = '/'; }}>
                Reload the portal
              </Button>
              <Button
                type="button"
                icon={RotateCcw}
                onClick={() => { clearPortalSession(); window.location.href = '/login'; }}>
                Sign in again
              </Button>
            </div>
            {process.env.NODE_ENV === 'development' && (
              <details style={{ marginTop: 32, textAlign: 'left', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--r4)', padding: 16 }}>
                <summary className="i-small" style={{ cursor: 'pointer', fontWeight: 500 }}>Dev: error details</summary>
                <pre className="i-code" style={{ fontSize: 13, whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: 'var(--text-2)', margin: '12px 0 0' }}>
                  {this.state.error?.message}{'\n\n'}{this.state.error?.stack}
                </pre>
              </details>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Section-level inline boundary ─────────────────────────────────────────────

export class SectionBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.warn(`[SectionBoundary: ${this.props.label}]`, error, info);
  }

  // `resetKey` (a sheet's address, say): when it changes, what failed is
  // drawn again, so one broken page does not stay broken on the next.
  componentDidUpdate(prev) {
    if (this.state.hasError && prev.resetKey !== this.props.resetKey) this.setState({ hasError: false });
  }

  render() {
    if (this.state.hasError) {
      const label = this.props.label || 'This section';
      return (
        <div role="alert" className="i-banner" style={{ alignItems: 'center', margin: '4px 0' }}>
          <AlertTriangle size={18} strokeWidth={1.75} color="var(--stop)" aria-hidden style={{ marginTop: 0 }} />
          <div className="i-banner__body">
            <div className="i-banner__title">{label} couldn't load</div>
            <div className="i-small">There was an error rendering this content.</div>
          </div>
          <Button type="button" size="sm" icon={RotateCcw} onClick={() => this.setState({ hasError: false })}>
            Try again
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
