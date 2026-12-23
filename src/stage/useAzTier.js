import { useCallback, useEffect, useState } from 'react';
import { TIER_CHANGED_EVENT, computeTier, readOverride, writeOverride } from './tier';
import { detectWebGL2 } from './useWebGL2';

function prefersReducedMotion() {
  try {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

function snapshot() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  let storage = null;
  try { storage = window.localStorage; } catch { /* blocked */ }
  return computeTier({
    reducedMotion: prefersReducedMotion(),
    cores: nav.hardwareConcurrency,
    memory: nav.deviceMemory,
    webgl2: detectWebGL2(),
    override: readOverride(storage),
  });
}

/**
 * 'full' | 'lite' | 'still' from reduced motion, cores/memory, WebGL2 and the
 * person's own choice in localStorage (azaman_visual_tier_override).
 * Returns [tier, setOverride]; setOverride(null) clears the choice.
 */
export function useAzTier() {
  const [tier, setTier] = useState(snapshot);

  useEffect(() => {
    let mq;
    try { mq = window.matchMedia?.('(prefers-reduced-motion: reduce)'); } catch { /* none */ }
    const refresh = () => setTier(snapshot());
    mq?.addEventListener?.('change', refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener(TIER_CHANGED_EVENT, refresh);
    return () => {
      mq?.removeEventListener?.('change', refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener(TIER_CHANGED_EVENT, refresh);
    };
  }, []);

  const setOverride = useCallback((next) => {
    let storage = null;
    try { storage = window.localStorage; } catch { /* blocked */ }
    writeOverride(storage, next);
    setTier(snapshot());
  }, []);

  return [tier, setOverride];
}
