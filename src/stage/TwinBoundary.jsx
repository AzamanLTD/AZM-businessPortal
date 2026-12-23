import { Component } from 'react';
import Flat2D from './Flat2D';

/**
 * Catches a 3D chunk that would not download (offline, a stale deploy) or a
 * WebGL context that could not start, and says so instead of leaving a blank
 * panel or taking the page down. The page's own flat view stays one tap away.
 */
export default class TwinBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() { /* nothing to report: the message below is the whole handling */ }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Flat2D label="The 3D view could not start" reason="error">
        <div role="alert" data-testid="twin-failed" style={{ display: 'grid', placeItems: 'center', gap: 10, height: '100%', minHeight: 200, padding: 24, textAlign: 'center' }}>
          <div className="i-small">The 3D view could not start here. Everything it shows is in the list below and on the 2D plan.</div>
          <button type="button" className="i-btn i-btn--sm" onClick={() => this.setState({ failed: false })}>Try again</button>
        </div>
      </Flat2D>
    );
  }
}
