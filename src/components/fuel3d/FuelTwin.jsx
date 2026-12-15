/**
 * The fuel twin in AzStage (via StageGate), with the scene inside. The 3D code
 * is a separate chunk, loaded only when this is shown. The card decides when it
 * may show (FUEL_3D_ENABLED, a saved 3D choice, no blocker); otherwise it
 * shows FlatForecourt. Plan camera for the forecourt; Walk for the tanks,
 * because a level is a height.
 */
import { lazy, useState } from 'react';
import { StageGate, TwinList } from '@/stage';

const FuelTwinScene = lazy(() => import('./FuelTwinScene'));

const pill = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-xs)', padding: '0 12px', borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap',
  font: '500 13px/1 var(--font)', border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

export default function FuelTwin({ forecourt, scene, height = 400, now, ...sceneProps }) {
  const [camera, setCamera] = useState('plan');
  const hasTanks = forecourt.tanks.length > 0;
  const items = [
    ...forecourt.islands.flatMap((i) => i.pumps.map((p) => ({ id: p.id, label: p.name, known: p.state.known, spoken: p.spoken }))),
    ...forecourt.tanks.map((t) => ({ id: t.id, label: t.label, known: t.level.litres !== null, spoken: t.spoken })),
  ];
  return (
    <>
      <div data-testid="fuel-3d" data-camera={camera} style={{ position: 'relative', height, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
        <StageGate flat={null} flatLabel="Loading the 3D forecourt" cameraMode={camera} now={now} fit={{ width: scene.width, depth: scene.depth }}>
          <FuelTwinScene scene={scene} {...sceneProps} />
        </StageGate>
        {hasTanks && (
          <div role="group" aria-label="Camera" style={{ position: 'absolute', top: 10, left: 10, display: 'flex', gap: 6 }}>
            <button type="button" style={pill(camera === 'plan')} aria-pressed={camera === 'plan'} onClick={() => setCamera('plan')}>Forecourt plan</button>
            <button type="button" style={pill(camera === 'walk')} aria-pressed={camera === 'walk'} onClick={() => setCamera('walk')}>Tanks</button>
          </div>
        )}
      </div>
      <TwinList label="The pumps and tanks" testId="fuel-3d-list" items={items} selectedId={sceneProps.selectedId} onSelect={sceneProps.onSelect} />
    </>
  );
}
