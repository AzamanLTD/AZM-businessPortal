/**
 * The restaurant floor twin, in the portal: AzStage (via StageGate) with the
 * floor scene inside, and the controls for how to look at it. The 3D code is a
 * separate chunk, loaded only when this is shown.
 *
 * The page decides when this may show (see floor3dSupport): with reduced
 * motion, no WebGL2 or the Still tier it shows FlatFloorPlan instead.
 */
import { lazy, useState } from 'react';
import { StageGate, TwinList } from '@/stage';
import { spokenStatus } from './floorTwinModel';

const FloorTwinScene = lazy(() => import('./FloorTwinScene'));

const pill = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-xs)', padding: '0 12px', borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap',
  font: '500 13px/1 var(--font)', border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

export default function FloorTwin({ scene, editing, height = 460, tier, now, initialCamera = 'walk', compact = false, ...sceneProps }) {
  const [camera, setCamera] = useState(initialCamera);
  const [turn, setTurn] = useState(0);
  // Arranging happens on the plan: top-down, so what is dragged is where it lands.
  const mode = editing ? 'plan' : camera;
  const walk = mode === 'walk';
  return (
    <>
    <div data-testid="floor-3d" data-camera={mode} style={{ position: 'relative', height, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
      <StageGate flat={null} flatLabel="Loading the 3D floor" cameraMode={mode} now={now} fit={{ width: scene.room.x1 - scene.room.x0, depth: scene.room.z1 - scene.room.z0 }}>
        <FloorTwinScene scene={scene} walk={walk} turn={turn} editing={editing} tier={tier} compact={compact} {...sceneProps} />
      </StageGate>
      {!editing && !compact && (
        <div role="group" aria-label="Camera" style={{ position: 'absolute', top: 10, left: 10, display: 'flex', gap: 6 }}>
          <button type="button" style={pill(mode === 'walk')} aria-pressed={mode === 'walk'} onClick={() => setCamera('walk')}>Walk around</button>
          <button type="button" style={pill(mode === 'plan')} aria-pressed={mode === 'plan'} onClick={() => setCamera('plan')}>Plan</button>
          {walk && <button type="button" style={pill(false)} onClick={() => setTurn((t) => (t + 1) % 4)}>Turn the room</button>}
        </div>
      )}
    </div>
    {/* The picture is not the only way in: every table is also a button in a list. */}
    <TwinList
      label="The tables"
      testId="floor-3d-list"
      items={scene.items.map((i) => ({ id: i.id, label: i.label, known: i.visual.known, spoken: `${i.label}, ${spokenStatus(i.visual)}` }))}
      selectedId={sceneProps.selectedId}
      onSelect={sceneProps.onSelect}
    />
    </>
  );
}
