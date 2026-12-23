import { useEffect, useRef, useState } from 'react';
import { TWIN_STATE_LABEL, twinState } from './twinState';
import './twinState.css';

/**
 * Wraps anything a twin shows and draws its live state the same way everywhere.
 * Pass the server's value and the person's in-flight request; this decides.
 * The spring/shake plays only when the state changes to confirmed/rejected,
 * never on first draw, and never on the 'still' tier or under reduced motion.
 */
export default function TwinStateFrame({ serverState, pending = null, tier = 'full', children, className = '' }) {
  const state = twinState(serverState, pending);
  const prev = useRef(state);
  const [moving, setMoving] = useState(null);

  useEffect(() => {
    if (prev.current !== state && (state === 'confirmed' || state === 'rejected')) {
      setMoving(state);
      const id = setTimeout(() => setMoving(null), 340);
      prev.current = state;
      return () => clearTimeout(id);
    }
    prev.current = state;
    return undefined;
  }, [state]);

  const label = TWIN_STATE_LABEL[state];
  return (
    <div
      className={`az-twin ${className}`.trim()}
      data-twin-state={state}
      data-tier={tier}
      data-moving={moving || undefined}
      aria-busy={state === 'pending' || undefined}
    >
      {label ? <span className="az-twin__label" role="status">{label}</span> : null}
      {children}
    </div>
  );
}
