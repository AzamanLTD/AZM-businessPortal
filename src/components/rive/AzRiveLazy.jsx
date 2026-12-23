import { Component, Suspense, lazy } from 'react';

const AzRive = lazy(() => import('./AzRive'));

class Catch extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail?.(); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/**
 * Lazy AzRive. While the Rive runtime loads, and if it cannot load or the
 * file fails, the static `fallback` is shown instead. Same props as AzRive.
 */
export default function AzRiveLazy({ fallback = null, onFail, ...props }) {
  return (
    <Catch fallback={fallback} onFail={onFail}>
      <Suspense fallback={fallback}>
        <AzRive fallback={fallback} onFail={onFail} {...props} />
      </Suspense>
    </Catch>
  );
}
