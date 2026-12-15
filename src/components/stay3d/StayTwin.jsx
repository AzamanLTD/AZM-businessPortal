/**
 * The hotel building twin, in the portal: AzStage (via StageGate) with the
 * building inside, and the controls for how to look at it. The 3D code is a
 * separate chunk, loaded only when this is shown.
 *
 * The page decides when this may show (see stayTwinSupport): with reduced
 * motion, no WebGL2 or the Still tier it shows FlatBuildingPlan instead.
 */
import { lazy, useState } from 'react';
import { StageGate, TwinList } from '@/stage';
import { allRooms, roomVisual, spokenRoom } from './stayTwinModel';

const StayTwinScene = lazy(() => import('./StayTwinScene'));

const pill = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-xs)', padding: '0 12px', borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap',
  font: '500 13px/1 var(--font)', border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

export default function StayTwin({ building, floorKey, height = 480, tier, now, ...sceneProps }) {
  const [camera, setCamera] = useState('walk');
  const walk = camera === 'walk';
  return (
    <>
    <div data-testid="stay-3d" data-camera={camera} style={{ position: 'relative', height, borderRadius: 'var(--r4)', border: '1px solid var(--line)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
      <StageGate flat={null} flatLabel="Loading the 3D building" cameraMode={camera} now={now}>
        <StayTwinScene building={building} walk={walk} floorKey={floorKey} tier={tier} {...sceneProps} />
      </StageGate>
      <div role="group" aria-label="Camera" style={{ position: 'absolute', top: 10, left: 10, display: 'flex', gap: 6 }}>
        <button type="button" style={pill(walk)} aria-pressed={walk} onClick={() => setCamera('walk')}>Whole building</button>
        <button type="button" style={pill(!walk)} aria-pressed={!walk} onClick={() => setCamera('plan')}>Floor plan</button>
      </div>
    </div>
    <TwinList
      label="The rooms"
      testId="stay-3d-list"
      items={allRooms(building).map((r) => {
        const visual = roomVisual(r.room);
        return { id: r.id, label: `Room ${r.number}`, known: visual.known, spoken: spokenRoom(r.room, visual) };
      })}
      selectedId={sceneProps.selectedId}
      onSelect={sceneProps.onSelect}
    />
    </>
  );
}
