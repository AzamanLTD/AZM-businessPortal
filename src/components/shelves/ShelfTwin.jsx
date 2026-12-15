/**
 * The shelf twin in AzStage (via StageGate), with the scene inside. The 3D code
 * is a separate chunk, loaded only when this is shown. The page decides when
 * it may show (SHELF_3D_ENABLED, and the stage tier not Still); otherwise it
 * shows FlatShelfMap.
 */
import { lazy } from 'react';
import { StageGate, TwinList } from '@/stage';
import { spokenSlot, stockDepth } from './shelfModel';

const ShelfTwinScene = lazy(() => import('./ShelfTwinScene'));

export default function ShelfTwin({ scene, height = 460, now, ...sceneProps }) {
  const products = scene.aisles.flatMap((a) => a.shelves.flatMap((sh) => sh.slots.map((slot) => slot.product)));
  return (
    <>
    <div data-testid="shelf-3d" style={{ position: 'relative', height, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
      <StageGate flat={null} flatLabel="Loading the 3D shelves" cameraMode="walk" now={now} fit={{ width: scene.width, depth: scene.depth }}>
        <ShelfTwinScene scene={scene} {...sceneProps} />
      </StageGate>
    </div>
    <TwinList
      label="The products"
      testId="shelf-3d-list"
      items={products.map((p) => ({ id: p.id, label: p.name || 'Unnamed product', known: stockDepth(p).level !== 'unknown', spoken: spokenSlot(p) }))}
      selectedId={sceneProps.selectedId}
      onSelect={sceneProps.onSelect}
    />
    </>
  );
}
