/**
 * The shelf twin in AzStage (via StageGate), with the scene inside. The 3D code
 * is a separate chunk, loaded only when this is shown. The page decides when
 * it may show (SHELF_3D_ENABLED, and the stage tier not Still); otherwise it
 * shows FlatShelfMap.
 */
import { lazy } from 'react';
import { StageGate } from '@/stage';

const ShelfTwinScene = lazy(() => import('./ShelfTwinScene'));

export default function ShelfTwin({ scene, height = 460, now, ...sceneProps }) {
  return (
    <div data-testid="shelf-3d" style={{ position: 'relative', height, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
      <StageGate flat={null} flatLabel="Loading the 3D shelves" cameraMode="walk" now={now} fit={{ width: scene.width, depth: scene.depth }}>
        <ShelfTwinScene scene={scene} {...sceneProps} />
      </StageGate>
    </div>
  );
}
