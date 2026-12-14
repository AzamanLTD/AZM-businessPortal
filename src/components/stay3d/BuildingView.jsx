/**
 * The Building tab of Rooms: every room of the hotel, floor by floor, each
 * showing the status the server sent. Click a room for its panel: change its
 * housekeeping status, open the room's details (the existing room dialog) or
 * go to the front desk for its stay.
 *
 * A status change is shown as "updating…" until the server's own list says so:
 * the tile never changes on the click. If the server refuses, the tile shakes
 * and says "not saved".
 *
 * 2D (the flat plan) is the building; 3D is an opt-in view of the same rooms
 * (VITE_BUILDING_3D). With reduced motion, no WebGL2 or the Still quality the
 * flat plan is all there is.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import { hotelOpsApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import { toast } from '@/lib/toast';
import { settableStatuses, roomStatus, roomTypeLabel } from '@/lib/hotelModel';
import { Button, Card, CardBody, CardHead, Skel, Tag } from '@/components/instrument';
import { useAzTier } from '@/stage/useAzTier';
import FlatBuildingPlan from './FlatBuildingPlan';
import { buildingOf, roomVisual, stateCounts } from './stayTwinModel';
import {
  BLOCKER_TEXT, BUILDING_3D_ENABLED, readBuildingView, saveBuildingView, stillReason,
} from './stayTwinSupport';

const StayTwin = lazy(() => import('./StayTwin'));

const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-xs)', padding: '0 12px', borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap',
  font: '500 13px/1 var(--font)', border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

/** The button for each status a person may set by hand (the server's own list, settableStatuses). */
const ACTION = {
  AVAILABLE: 'Mark ready',
  DIRTY: 'Mark dirty',
  CLEANING: 'Start cleaning',
  MAINTENANCE: 'Out of service',
  RESERVED: 'Mark reserved',
};

/** How long a refused change stays marked "not saved". */
const REJECTED_MS = 1800;
/** How long to wait for the server's own list to show a change it accepted, before the tile goes back to what the list says. */
const CONFIRM_WAIT_MS = 10_000;

export default function BuildingView({ rooms, canManage, onOpenRoom, onChanged }) {
  const { user } = useAuth() || {};
  const navigate = useNavigate();
  const [tier] = useAzTier();
  const blocker = useMemo(() => (!BUILDING_3D_ENABLED ? 'off' : tier === 'still' ? stillReason() : null), [tier]);
  const [view, setViewState] = useState(() => (BUILDING_3D_ENABLED ? readBuildingView(user?.id) : '2d'));
  const setView = (next) => { setViewState(next); saveBuildingView(user?.id, next); };
  const showing3d = BUILDING_3D_ENABLED && view === '3d' && !blocker;

  const building = useMemo(() => buildingOf(rooms), [rooms]);
  const counts = useMemo(() => stateCounts(rooms), [rooms]);
  const [selectedId, setSelectedId] = useState(null);
  const [floorKey, setFloorKey] = useState(null);
  const selected = rooms.find((r) => r.id === selectedId) || null;

  // A change asked for: in flight, then accepted but not yet in the server's list, or refused.
  const [awaiting, setAwaiting] = useState(null);   // { id, requested } accepted; waits for the list to say so
  const [rejectedId, setRejectedId] = useState(null);
  const timers = useRef([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const status = useMutation({
    mutationFn: ({ id, next }) => hotelOpsApi.updateRoomStatus(id, next),
    onSuccess: (_answer, { id, next, number }) => {
      toast.go(`Room ${number} is now ${roomStatus(next).label.toLowerCase()}`);
      setAwaiting({ id, requested: next });
      timers.current.push(setTimeout(() => setAwaiting((a) => (a && a.id === id && a.requested === next ? null : a)), CONFIRM_WAIT_MS));
      onChanged?.();
    },
    onError: (error, { id }) => {
      toast.stop(error?.message || 'The status was not changed.');
      setRejectedId(id);
      timers.current.push(setTimeout(() => setRejectedId((r) => (r === id ? null : r)), REJECTED_MS));
    },
  });

  // The server's list says it: the change is confirmed, nothing is left to wait for.
  useEffect(() => {
    if (awaiting && rooms.find((r) => r.id === awaiting.id)?.status === awaiting.requested) setAwaiting(null);
  }, [rooms, awaiting]);

  const pendingOf = (id) => {
    if (rejectedId === id) return { status: 'rejected' };
    if (status.isPending && status.variables?.id === id) return { requested: status.variables.next };
    if (awaiting?.id === id) return { requested: awaiting.requested };
    return null;
  };

  const chooseFloor = (key) => setFloorKey((current) => (current === key ? null : key));
  const select = (id) => setSelectedId((current) => (current === id ? null : id));

  return (
    <div data-testid="building-view" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16, alignItems: 'start' }}>
      <Card style={{ minWidth: 0 }}>
        <CardHead>
          <div style={{ display: 'grid', gap: 2 }}>
            <div>Building</div>
            <div className="i-small">Select a room to see it and change its status. The arrow keys move between rooms.</div>
          </div>
          {BUILDING_3D_ENABLED && (
            <div role="group" aria-label="Building view" style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
              <button type="button" style={chip(view === '2d' || Boolean(blocker))} aria-pressed={view === '2d'} onClick={() => setView('2d')}>2D</button>
              <button
                type="button"
                style={{ ...chip(view === '3d' && !blocker), opacity: blocker ? 0.55 : 1, cursor: blocker ? 'not-allowed' : 'pointer' }}
                aria-pressed={view === '3d' && !blocker}
                disabled={Boolean(blocker)}
                title={blocker ? BLOCKER_TEXT[blocker] : 'See the building in 3D'}
                onClick={() => setView('3d')}
              >
                3D
              </button>
            </div>
          )}
        </CardHead>
        <CardBody>
          <div role="group" aria-label="Floor" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            <button type="button" style={chip(floorKey === null)} aria-pressed={floorKey === null} onClick={() => setFloorKey(null)}>All floors</button>
            {building.floors.map((f) => (
              <button key={f.key} type="button" style={chip(floorKey === f.key)} aria-pressed={floorKey === f.key} onClick={() => chooseFloor(f.key)}>{f.label}</button>
            ))}
          </div>
          {showing3d ? (
            <Suspense fallback={<Skel h={480} />}>
              <StayTwin
                building={building}
                floorKey={floorKey}
                tier={tier}
                selectedId={selectedId}
                pendingOf={pendingOf}
                onSelect={select}
                onSelectFloor={chooseFloor}
              />
            </Suspense>
          ) : (
            <FlatBuildingPlan building={building} selectedId={selectedId} selectedFloor={floorKey} tier={tier} pendingOf={pendingOf} onSelect={select} />
          )}
          <p className="i-small" style={{ margin: '12px 0 0' }} data-testid="building-counts">
            {counts.vacant} vacant · {counts.occupied} occupied · {counts.reserved} reserved · {counts.dirty + counts.cleaning} to clean · {counts.maintenance} out of service
            {counts.unknown > 0 ? ` · ${counts.unknown} unknown (—)` : ''}
          </p>
        </CardBody>
      </Card>

      <Card style={{ minWidth: 0 }}>
        <CardHead><div>{selected ? `Room ${selected.roomNumber}` : 'Room'}</div></CardHead>
        <CardBody>
          {!selected ? (
            <p className="i-muted" style={{ margin: 0 }}>Select a room to see its status and change it.</p>
          ) : (
            <RoomPanel
              room={selected}
              canManage={canManage}
              busy={status.isPending && status.variables?.id === selected.id}
              onSet={(next) => status.mutate({ id: selected.id, next, number: selected.roomNumber })}
              onOpen={() => onOpenRoom(selected.id)}
              onFrontDesk={() => navigate('/hotel-front-desk')}
            />
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function RoomPanel({ room, canManage, busy, onSet, onOpen, onFrontDesk }) {
  const visual = roomVisual(room);
  const current = roomStatus(room.status);
  const stay = room.status === 'OCCUPIED' || room.status === 'RESERVED';
  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="room-panel">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="i-caption">Status</span>
        {visual.known ? <Tag tone={current.tone}>{current.label}</Tag> : <span data-testid="room-panel-unknown" style={{ color: 'var(--text-3)' }}>—</span>}
        <span className="i-small">{roomTypeLabel(room.roomType)}{room.floor == null ? '' : ` · floor ${room.floor}`}</span>
      </div>
      {canManage && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {settableStatuses(room).filter((s) => s !== room.status).map((s) => (
              <Button key={s} size="sm" disabled={busy} onClick={() => onSet(s)}>{ACTION[s]}</Button>
            ))}
          </div>
          {room.status === 'OCCUPIED'
            ? <p className="i-small" style={{ margin: 0 }}>A guest is in this room: check them out or move them from the front desk.</p>
            : <p className="i-small" style={{ margin: 0 }}>Occupied is set by check-in, a walk-in or a room move. The room changes here only when the server says it has.</p>}
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <Button size="sm" onClick={onOpen}>{canManage ? 'Room details' : 'View room'}</Button>
        {stay && <Button size="sm" variant="ghost" onClick={onFrontDesk}>Open the front desk</Button>}
      </div>
    </div>
  );
}
