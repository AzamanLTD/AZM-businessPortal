/**
 * The ride twin in AzStage (via StageGate), with the scene inside. The 3D code
 * is a separate chunk, loaded only when this is shown. The page decides when it
 * may show (RIDE_3D_ENABLED, a saved 3D choice, and no blocker); otherwise it
 * shows FlatRouteBoard. A route is a map, not a room: Plan camera only.
 */
import { lazy } from 'react';
import { StageGate, TwinList } from '@/stage';
import { allVehicles } from './rideModel';

const RideTwinScene = lazy(() => import('./RideTwinScene'));

export default function RideTwin({ board, scene, height = 380, now, ...sceneProps }) {
  return (
    <>
      <div data-testid="ride-3d" style={{ position: 'relative', height, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
        <StageGate flat={null} flatLabel="Loading the 3D route board" cameraMode="plan" now={now} fit={{ width: scene.width, depth: scene.depth }}>
          <RideTwinScene scene={scene} {...sceneProps} />
        </StageGate>
      </div>
      <TwinList
        label="The vehicles"
        testId="ride-3d-list"
        items={allVehicles(board).map((v) => ({ id: v.id, label: `${v.label} · ${v.line}`, known: v.known, spoken: v.spoken }))}
        selectedId={sceneProps.selectedId}
        onSelect={sceneProps.onSelect}
      />
    </>
  );
}
