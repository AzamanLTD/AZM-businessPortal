import { Suspense, lazy } from 'react';
import Flat2D from './Flat2D';
import { useAzTier } from './useAzTier';
import TwinBoundary from './TwinBoundary';

// The 3D engine (three, fiber, drei, postprocessing) loads only when a twin is actually shown in 3D.
const AzStage = lazy(() => import('./AzStage'));

/**
 * Shows the 3D stage, or the flat 2D twin when WebGL2 is missing, motion is
 * reduced or the tier is 'still'. `flat` is the twin's own 2D rendering.
 */
export default function StageGate({ flat, flatLabel, children, ...stageProps }) {
  const [tier] = useAzTier();
  if (tier === 'still') {
    return <Flat2D label={flatLabel} reason="still">{flat}</Flat2D>;
  }
  return (
    <TwinBoundary>
      <Suspense fallback={<Flat2D label={flatLabel} reason="loading">{flat}</Flat2D>}>
        <AzStage tier={tier} {...stageProps}>{children}</AzStage>
      </Suspense>
    </TwinBoundary>
  );
}
