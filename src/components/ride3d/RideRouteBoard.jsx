/**
 * The route board on the Trips page: the operator's vehicles on their routes,
 * from the trips the page has already read (one answer, shared; no extra
 * request). A flat board by default; 3D only for a person who chose it, with
 * the switch on, on a device that can run it. The board never shows a
 * position the server did not send: see rideModel.
 */
import { Suspense, lazy, useMemo, useState } from 'react';
import { Bus } from '@/components/icons';
import { Card, Empty, Skel, Tag } from '@/components/instrument';
import { TwinViewToggle, readView, saveView } from '@/stage';
import { useTwinGate } from '@/stage/useTwinGate';
import { useAuth } from '@/lib/AuthContext';
import FlatRouteBoard from './FlatRouteBoard';
import { allVehicles, boardCounts, routeBoard, seatsText } from './rideModel';
import { RIDE_3D_ENABLED, sceneRoutes } from './rideSupport';

const RideTwin = lazy(() => import('./RideTwin'));

function Detail({ vehicle }) {
  const rows = [
    ['Route', vehicle.line],
    ['Status', vehicle.known || vehicle.why === 'road' ? vehicle.status : '—'],
    ['Departs', vehicle.departs || '—'],
    ['Seats taken', seatsText(vehicle.seats)],
    ['Vehicle', vehicle.plate ? `${vehicle.name} (${vehicle.plate})` : vehicle.name],
    ['Position', vehicle.known ? (vehicle.at === 'end' ? 'At the destination' : 'At the start') : '—'],
  ];
  return (
    <Card>
      <dl data-testid="ride-detail" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0, padding: 16 }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt className="i-small">{k}</dt>
            <dd style={{ margin: 0 }}>{v}</dd>
          </div>
        ))}
      </dl>
      {!vehicle.known && <p className="i-small" style={{ margin: 0, padding: '0 16px 16px' }}>Azaman does not receive where this vehicle is yet, so none is drawn.</p>}
    </Card>
  );
}

/**
 * @param trips  the Trips page's list (an array), or null while it is not readable
 * @param capped true when the server sent a full answer (there may be more trips)
 */
export default function RideRouteBoard({ trips, capped = false, now }) {
  const { user } = useAuth() || {};
  const { tier, blocker } = useTwinGate(RIDE_3D_ENABLED);
  const [view, setViewState] = useState(() => (RIDE_3D_ENABLED ? readView('ride', user?.id) : '2d'));
  const setView = (next) => { setViewState(next); saveView('ride', user?.id, next); };
  const showing3d = RIDE_3D_ENABLED && view === '3d' && !blocker;
  const [selectedId, setSelectedId] = useState(null);

  const board = useMemo(() => routeBoard(trips, now ?? Date.now()), [trips, now]);
  const scene = useMemo(() => sceneRoutes(board), [board]);
  const counts = useMemo(() => boardCounts(board), [board]);
  const selected = useMemo(() => allVehicles(board).find((v) => v.id === selectedId) || null, [board, selectedId]);

  if (!RIDE_3D_ENABLED) return null;
  if (!board) return <Card><div style={{ padding: 20 }}><Skel h={120} /></div></Card>;

  return (
    <section className="i-section" aria-label="Route board" data-testid="ride-route-board">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Route board</h2>
          <p className="i-section__lede">Each vehicle on its route. A vehicle on the road is a dashed outline: Azaman is not sent where it is, so none is guessed.</p>
        </div>
      </div>
      {board.lines.length === 0 ? (
        <Card><Empty icon={Bus} title="No vehicles at a stop or on the road" body="Trips that are scheduled, boarding, delayed, on the road, or arrived today appear here." /></Card>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }} data-testid="ride-counts">
            <Tag tone="neutral">{counts.atStart} at the start</Tag>
            <Tag tone="neutral">{counts.onRoad} on the road, position not shared</Tag>
            <Tag tone="neutral">{counts.arrived} arrived today</Tag>
            {counts.unknown > 0 && <Tag tone="neutral">{counts.unknown} with a status not known</Tag>}
            <span style={{ marginLeft: 'auto' }}>
              <TwinViewToggle label="Route board view" view={showing3d ? '3d' : '2d'} blocker={blocker} onChange={setView} what="See the route board in 3D" />
            </span>
          </div>
          {(capped || board.more > 0) && (
            <p className="i-small" role="status" data-testid="ride-board-partial" style={{ margin: 0 }}>
              {capped ? 'The server sent its first 100 trips, so some may be missing here. ' : ''}
              {board.more > 0 ? `Showing the ${board.shown} nearest departures; ${board.more} more are in the table below.` : ''}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <div style={{ flex: '2 1 480px', minWidth: 0 }}>
              {showing3d ? (
                <Suspense fallback={<Skel h={380} />}>
                  <RideTwin board={board} scene={scene} tier={tier} now={now ? new Date(now) : undefined} selectedId={selectedId} onSelect={setSelectedId} />
                </Suspense>
              ) : (
                <FlatRouteBoard board={board} selectedId={selectedId} tier={tier} onSelect={setSelectedId} />
              )}
            </div>
            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              {selected ? <Detail vehicle={selected} /> : <Card><Empty icon={Bus} title="Pick a vehicle" body="Tap a vehicle to see its trip." /></Card>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
