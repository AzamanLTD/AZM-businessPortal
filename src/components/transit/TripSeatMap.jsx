// src/components/transit/TripSeatMap.jsx
// A trip's seats: which are booked, which are blocked, which tier each is.
//
// The server (controllers/marketplaceSeatMapController.js):
//   GET /api/marketplace-seat-map/:tripId  { seatMap: { layout, rows, cols } | null, bookedSeats,
//                                            fareUsdc, tierFares, vehicleCapacity }
//   PUT /api/marketplace-seat-map/:tripId  the owner, or staff holding transit.fleet.manage
// The map belongs to the VEHICLE, so a change is a change for every trip it runs.
// A cell of type NONE (or EMPTY) is a walkway or a door, never a seat.

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Armchair } from 'lucide-react';
import { transit as transitApi } from '@/lib/marketplaceApi';
import { Button, Dialog, Empty, Input, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { LoadFailed, SeatButton, SeatGrid, SpaceCell } from '@/components/transit/TransitBits';
import {
  SEAT_TIERS, isBlockedCell, isSeatCell, makeGrid, serverSaid, toNum, usd, vehicleName,
} from '@/lib/transitView';

const LEGEND = [
  ['ECONOMY', 'Economy'], ['STANDARD', 'Standard'], ['VIP', 'VIP'], ['BOOKED', 'Booked'], ['BLOCKED', 'Blocked'],
];

export default function TripSeatMap({ trip, canEdit, onClose }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(null);       // cells, once the person has changed them (or started a grid)
  const [draftSize, setDraftSize] = useState(null); // { rows, cols } of a grid started from nothing
  const [fares, setFares] = useState(null);       // what is typed in the tier fare boxes
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  const q = useQuery({
    queryKey: ['seat-map', trip.id],
    queryFn: async () => {
      const answer = await transitApi.getSeatMap(trip.id);
      if (!answer || typeof answer !== 'object' || !('seatMap' in answer)) throw new Error('The server answered the seat map in a shape this page does not know.');
      return answer;
    },
    staleTime: 0,
    gcTime: 0,
  });

  const data = q.data;
  const map = data?.seatMap || null;
  const cells = draft ?? map?.layout ?? null;
  const cols = draftSize?.cols ?? map?.cols ?? 0;
  const rows = draftSize?.rows ?? map?.rows ?? 0;
  const booked = new Map((data?.bookedSeats || []).map((b) => [b.seatId, b.passengerName || null]));
  const typedFares = fares ?? Object.fromEntries(Object.entries(data?.tierFares || {}).map(([k, v]) => [k, String(v)]));

  const startGrid = () => {
    const capacity = toNum(trip.vehicle?.capacity) || 0;
    const startCols = 4;
    const startRows = capacity > 0 ? Math.ceil(capacity / startCols) : 6;
    setDraft(makeGrid(startRows, startCols, [], (n) => capacity > 0 && n > capacity));
    setDraftSize({ rows: startRows, cols: startCols });
  };

  // Economy, then Standard, then VIP, then blocked, then back to Economy.
  const cycle = (seatId) => {
    if (!canEdit || booked.has(seatId)) return;
    setDraft((cells || []).map((c) => {
      if (c.seatId !== seatId || !isSeatCell(c)) return c;
      if (isBlockedCell(c)) return { ...c, status: 'AVAILABLE', tier: 'ECONOMY' };
      const at = SEAT_TIERS.indexOf(c.tier || 'ECONOMY');
      if (at === SEAT_TIERS.length - 1) return { ...c, status: 'BLOCKED' };
      return { ...c, status: 'AVAILABLE', tier: SEAT_TIERS[at + 1] };
    }));
  };

  const save = async () => {
    setProblem('');
    const tierFares = {};
    for (const tier of SEAT_TIERS) {
      const text = String(typedFares[tier] ?? '').trim();
      if (text === '') continue;
      const n = Number(text);
      if (!Number.isFinite(n) || n <= 0 || n > 10000) { setProblem(`The ${tier.toLowerCase()} fare must be more than 0 and at most 10,000 USDC, or left empty.`); return; }
      tierFares[tier] = n;
    }
    setSaving(true);
    try {
      await transitApi.updateSeatMap(trip.id, { layout: cells, rows: rows || Math.max(...cells.map((c) => c.row), 1), cols, tierFares });
      toast.go('Seat map saved');
      qc.invalidateQueries({ queryKey: ['seat-map', trip.id] });
      qc.invalidateQueries({ queryKey: ['transit-trips'] });
      onClose();
    } catch (e) {
      setProblem(serverSaid(e, 'The seat map could not be saved.'));
    }
    setSaving(false);
  };

  const body = () => {
    if (q.isLoading) return <Skel style={{ height: 260 }} />;
    if (q.isError) return <LoadFailed query={q} subject="this seat map" />;
    if (!cells) {
      return (
        <Empty
          icon={Armchair}
          title="This vehicle has no seat map yet"
          body={canEdit
            ? 'Start a grid from its capacity, then mark seats, blocks and tiers.'
            : 'Someone who may manage the fleet (transit.fleet.manage) sets it up.'}
          action={canEdit ? <Button variant="primary" onClick={startGrid}>Start a seat grid</Button> : null}
        />
      );
    }
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-3)' }}>
          This is the seat map of {vehicleName(trip.vehicle)}: a change here is a change for every trip it runs.
          {canEdit ? ' Click a seat to change its tier, then to block it.' : ' You can look at it; changing it needs transit.fleet.manage.'}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, font: '500 var(--t-xs)/1 var(--font)', color: 'var(--text-2)' }}>
          {LEGEND.map(([kind, label]) => (
            <span key={kind} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <SeatButton cell={{ seatId: '' }} paint={kind}>{''}</SeatButton>{label}
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {SEAT_TIERS.map((tier) => (
            <Input
              key={tier}
              label={`${tier[0]}${tier.slice(1).toLowerCase()} fare (USDC)`}
              type="number" min="0" step="0.01" inputMode="decimal"
              placeholder={usd(data?.fareUsdc)}
              value={typedFares[tier] ?? ''}
              disabled={!canEdit}
              onChange={(e) => setFares({ ...typedFares, [tier]: e.target.value })}
              style={{ width: 130 }}
            />
          ))}
        </div>
        <SeatGrid
          cells={cells}
          cols={cols || 4}
          renderCell={(cell) => {
            if (!isSeatCell(cell)) return <SpaceCell />;
            const isBooked = booked.has(cell.seatId);
            const who = booked.get(cell.seatId);
            const paint = isBooked ? 'BOOKED' : isBlockedCell(cell) ? 'BLOCKED' : (cell.tier || 'ECONOMY');
            return (
              <SeatButton
                cell={cell}
                paint={paint}
                disabled={isBooked || !canEdit}
                onClick={() => cycle(cell.seatId)}
                title={isBooked ? (who ? `Booked: ${who}` : 'Booked') : `${cell.seatId}, ${paint.toLowerCase()}`}
              />
            );
          }}
        />
        {problem && <div role="alert" style={{ font: '500 var(--t-sm)/1.4 var(--font)', color: 'var(--stop)' }}>{problem}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</Button>
          {canEdit && <Button variant="primary" onClick={save} busy={saving}>Save seat map</Button>}
        </div>
      </div>
    );
  };

  return (
    <Dialog open onClose={onClose} title={`Seats: ${trip.routeName}`} width={600}>
      {body()}
    </Dialog>
  );
}
