/**
 * The flat 2D building: the same twin with nothing on a GPU. It is the floor
 * for reduced motion and for browsers with no WebGL2, the view while the 3D
 * loads, and the keyboard way round the building.
 *
 * A room is a plain tile: its status is the word on a tinted label, never its
 * fill; an unknown status is a grey "—". Each tile is wrapped in TwinStateFrame,
 * so a change the server has not confirmed shows dashed with "updating…".
 *
 * Keyboard: Tab goes to the building once; the arrow keys then move between
 * rooms (left and right along a floor, up and down between floors), Enter or
 * Space opens the room.
 */
import { useRef, useState } from 'react';
import TwinStateFrame from '@/stage/states/TwinStateFrame';
import { allRooms, neighbourRoom, roomVisual, serverStatusOf, spokenRoom } from './stayTwinModel';

const toneInk = (tone) => (tone === 'neutral' ? 'var(--text-2)' : `var(--${tone})`);
const toneFill = (tone) => (tone === 'neutral' ? 'var(--surface-sunk)' : `var(--${tone}-bg)`);

export default function FlatBuildingPlan({ building, selectedId = null, selectedFloor = null, tier = 'still', pendingOf, onSelect }) {
  const root = useRef(null);
  const rooms = allRooms(building);
  const [focusId, setFocusId] = useState(null);
  // The one tile in the tab order: the one last focused, else the selected one, else the first.
  const stop = [focusId, selectedId].find((id) => rooms.some((r) => r.id === id)) ?? rooms[0]?.id;

  const onKeyDown = (event, id) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const next = neighbourRoom(building, id, event.key);
    setFocusId(next);
    root.current?.querySelector(`[data-room-id="${CSS.escape(String(next))}"]`)?.focus();
  };

  return (
    <div ref={root} data-testid="flat-building" role="group" aria-label="Rooms, floor by floor" style={{ display: 'grid', gap: 14 }}>
      {building.floors.map((floor) => (
        <section
          key={floor.key}
          aria-label={floor.label}
          data-testid={`flat-floor-${floor.key}`}
          style={{
            display: 'grid', gridTemplateColumns: '88px 1fr', gap: 12, alignItems: 'start', padding: 10, borderRadius: 'var(--r3)',
            background: 'var(--surface-sunk)', border: `1px solid ${selectedFloor === floor.key ? 'var(--accent-edge)' : 'var(--line)'}`,
          }}
        >
          <div style={{ font: '600 13px/1.3 var(--font)', color: 'var(--text-2)', paddingTop: 10 }}>{floor.label}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {floor.rooms.map((placed) => {
              const { room } = placed;
              const visual = roomVisual(room);
              const selected = placed.id === selectedId;
              return (
                <TwinStateFrame key={placed.id} serverState={serverStatusOf(room)} pending={pendingOf?.(placed.id) ?? null} tier={tier}>
                  <button
                    type="button"
                    data-testid={`room-tile-${placed.id}`}
                    data-room-id={placed.id}
                    data-known={visual.known ? 'true' : 'false'}
                    data-state={visual.key}
                    aria-pressed={selected}
                    aria-label={spokenRoom(room, visual)}
                    tabIndex={placed.id === stop ? 0 : -1}
                    onFocus={() => setFocusId(placed.id)}
                    onKeyDown={(e) => onKeyDown(e, placed.id)}
                    onClick={() => onSelect(placed.id)}
                    style={{
                      display: 'grid', gap: 2, justifyItems: 'start', width: 92, height: 62, padding: '8px 10px', cursor: 'pointer', borderRadius: 'var(--r3)',
                      border: `1px solid ${selected ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
                      background: selected ? 'var(--accent-soft)' : 'var(--surface)', color: 'var(--text)', textAlign: 'left',
                      opacity: visual.known ? 1 : 0.6,
                    }}
                  >
                    <span style={{ font: '600 14px/1.2 var(--font)' }}>{room.roomNumber}</span>
                    <span style={{ maxWidth: '100%', padding: '2px 6px', marginLeft: -2, borderRadius: 'var(--rp)', font: '500 12px/1.2 var(--font)', color: toneInk(visual.tone), background: toneFill(visual.tone) }}>
                      {visual.label}
                    </span>
                  </button>
                </TwinStateFrame>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
