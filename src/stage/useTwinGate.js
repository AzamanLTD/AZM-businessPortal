import { useMemo } from 'react';
import { useAzTier } from './useAzTier';
import { twinBlocker } from './twinBlocker';

/** { tier, blocker }: the stage's tier, and why the 3D view may not show (null when it may). */
export function useTwinGate(enabled) {
  const [tier] = useAzTier();
  const blocker = useMemo(() => twinBlocker({ enabled, tier }), [enabled, tier]);
  return { tier, blocker };
}
