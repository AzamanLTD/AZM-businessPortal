// src/components/transit/TripSeatMap.jsx
// A trip's seats: which are booked, which are blocked, which tier each is.
//
// The server (controllers/marketplaceSeatMapController.js):
//   GET /api/marketplace-seat-map/:tripId  { vehicleId, seatMap: { layout, rows, cols, updatedAt } | null, bookedSeats,
//                                            fareGhs, tierFaresGhs, vehicleCapacity }
//   PUT /api/marketplace-seat-map/:tripId  the owner, or staff holding transit.fleet.manage
// The map belongs to the VEHICLE, so a change is a change for every trip it runs.
// A cell of type NONE (or EMPTY) is a walkway or a door, never a seat.

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Armchair } from '@/components/icons';
import { transit as transitApi } from '@/lib/marketplaceApi';
import { confirmedGrid, gridSaveWarning, gridVersion, GRID_CHANGED, GRID_UNKNOWN } from '@/lib/seatGridReview';
import { Button, Dialog, Empty, Input, Skel } from '@/components/instrument';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, isLost } from '@/lib/liveRead';
import { toast } from '@/lib/toast';
import { FormProblem, LoadFailed, SeatButton, SeatGrid, SeatLegend, SpaceCell } from '@/components/transit/TransitBits';
import {
  SEAT_TIERS, cediFare, isBlockedCell, isSeatCell, makeGrid, serverSaid, toNum, vehicleName,
} from '@/lib/transitView';

// The tiers as a person reads them (VIP stays VIP).
const TIER_LABEL = { ECONOMY: 'Economy', STANDARD: 'Standard', VIP: 'VIP' };
const SEAT_WORD = { ECONOMY: 'economy', STANDARD: 'standard', VIP: 'VIP', BOOKED: 'booked', BLOCKED: 'blocked' };
const LEGEND = [
  { caption: 'Free, by tier', items: [['ECONOMY', 'Economy'], ['STANDARD', 'Standard'], ['VIP', 'VIP']] },
  { caption: 'Not free', items: [['BOOKED', 'Booked'], ['BLOCKED', 'Blocked']] },
];

export default function TripSeatMap({ trip, canEdit, canEditFares = canEdit, onClose, scope, businessId }) {
  const qc = useQueryClient();
  const queryKey = ['seat-map', trip.id, scope];
  // A later read can update the bookings. It must not silently pair our
  // edited cells with somebody else's grid size, version or vehicle.
  const [review, setReview] = useState(null);
  const [saveWarning, setSaveWarning] = useState('');
  const [reloading, setReloading] = useState(false);
  const [draft, setDraft] = useState(null);       // cells, once the person has changed them (or started a grid)
  const [draftSize, setDraftSize] = useState(null); // { rows, cols } of a grid started from nothing
  const [fares, setFares] = useState(null);       // what is typed in the tier fare boxes
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  const q = useQuery({
    ...ASK_NOW,
    queryKey,
    placeholderData: () => undefined,
    queryFn: async () => {
      const answer = await transitApi.getSeatMap(trip.id, businessId);
      if (answer?.success !== true || !('seatMap' in answer) || (answer.tripId && answer.tripId !== trip.id)) throw new Error('The answer about the seat map could not be read.');
      return answer;
    },
    staleTime: 0,
    gcTime: 0,
  });

  const data = review ?? q.data;
  const expectedVehicleId = data?.vehicleId;
  const expectedUpdatedAt = gridVersion(data?.seatMap, expectedVehicleId);
  const listedId = trip.vehicleId || trip.vehicle?.id;
  const reassigned = listedId && q.data?.vehicleId && q.data.vehicleId !== listedId;
  const stale = review && (q.data?.vehicleId !== expectedVehicleId ||
    gridVersion(q.data?.seatMap, q.data?.vehicleId) !== expectedUpdatedAt);
  const warning = reassigned ? 'The vehicle for this trip changed. Close this grid and reopen the trip to check the new vehicle.'
    : saveWarning || (stale ? GRID_CHANGED : expectedUpdatedAt === undefined ? GRID_UNKNOWN : '');
  const busy = saving || reloading;
  const editable = canEdit && !warning && !busy && !q.isError;
  const map = data?.seatMap || null;
  const cells = draft ?? map?.layout ?? null;
  const cols = draftSize?.cols ?? map?.cols ?? 0;
  const rows = draftSize?.rows ?? map?.rows ?? 0;
  const booked = new Map(((stale || reassigned ? data : q.data)?.bookedSeats || []).map((b) => [b.seatId, b.passengerName || null]));
  const typedFares = fares ?? Object.fromEntries(Object.entries(data?.tierFaresGhs || {}).map(([k, v]) => [k, String(v)]));

  const startGrid = () => {
    if (!editable) return;
    setReview(data);
    const capacity = toNum(data.vehicleCapacity ?? trip.vehicle?.capacity) || 0;
    const startCols = 4;
    const startRows = capacity > 0 ? Math.ceil(capacity / startCols) : 6;
    setDraft(makeGrid(startRows, startCols, [], (n) => capacity > 0 && n > capacity));
    setDraftSize({ rows: startRows, cols: startCols });
  };

  // Economy, then Standard, then VIP, then blocked, then back to Economy.
  const cycle = (seatId) => {
    if (!editable || booked.has(seatId)) return;
    setReview(data);
    setDraft((cells || []).map((c) => {
      if (c.seatId !== seatId || !isSeatCell(c)) return c;
      if (isBlockedCell(c)) return { ...c, status: 'AVAILABLE', tier: 'ECONOMY' };
      const at = SEAT_TIERS.indexOf(c.tier || 'ECONOMY');
      if (at === SEAT_TIERS.length - 1) return { ...c, status: 'BLOCKED' };
      return { ...c, status: 'AVAILABLE', tier: SEAT_TIERS[at + 1] };
    }));
  };

  const save = async () => {
    if (!editable || (fares !== null && !canEditFares)) return;
    setReview(data);
    setProblem('');
    const tierFaresGhs = {};
    for (const tier of SEAT_TIERS) {
      const text = String(typedFares[tier] ?? '').trim();
      if (text === '') continue;
      const fare = cediFare(text);
      if (fare === null) { setProblem(`The ${SEAT_WORD[tier] || tier.toLowerCase()} fare must be an amount in cedis, more than 0, with at most two decimals, or left empty.`); return; }
      tierFaresGhs[tier] = fare;
    }
    setSaving(true);
    let layoutSaved = false;
    try {
      // The seat map belongs to the vehicle; the tier fares in cedis belong to this trip. Each is its own save, and each is said only once the server has answered it.
      const sent = { layout: cells, rows, cols, expectedUpdatedAt, expectedVehicleId };
      const result = await transitApi.updateSeatMap(trip.id, sent, businessId);
      const seatMap = confirmedGrid(result, expectedVehicleId, sent);
      layoutSaved = true;
      // If the separate fare save fails, retain the actual version just
      // confirmed, so a retry cannot overwrite a subsequent vehicle edit.
      await qc.cancelQueries({ queryKey, exact: true });
      const saved = { ...data, seatMap, rows, cols };
      setReview(saved);
      qc.setQueryData(queryKey, saved);
      qc.invalidateQueries({ queryKey: ['transit-fleet'] });
      if (fares !== null) {
        const fareReply = await transitApi.update(trip.id, { tierFaresGhs }, businessId);
        if (fareReply?.success !== true || fareReply.trip?.id !== trip.id) throw new Error('The fare change could not be confirmed.');
      }
      toast.go('Seat map saved');
      qc.invalidateQueries({ queryKey: ['seat-map'] });
      qc.invalidateQueries({ queryKey: ['transit-trips'] });
      onClose();
    } catch (e) {
      const reason = gridSaveWarning(e);
      if (!layoutSaved && reason) {
        setSaveWarning(reason);
        q.refetch();
        qc.invalidateQueries({ queryKey: ['transit-trips'] });
      } else setProblem(layoutSaved
        ? `The seat map was saved, but the tier fares were not: ${serverSaid(e, 'Azaman refused them.')}`
        : serverSaid(e, 'The seat map could not be saved.'));
      if (layoutSaved) qc.invalidateQueries({ queryKey: ['seat-map', trip.id] });
    }
    setSaving(false);
  };

  const reload = async () => {
    setReloading(true);
    setProblem('');
    try {
      const { data: latest } = await q.refetch({ throwOnError: true });
      if (gridVersion(latest?.seatMap, latest?.vehicleId) === undefined) throw new Error(GRID_UNKNOWN);
      if (listedId && latest.vehicleId !== listedId) {
        qc.invalidateQueries({ queryKey: ['transit-trips'] });
        return;
      }
      setReview(null);
      setDraft(null);
      setDraftSize(null);
      setFares(null);
      setSaveWarning('');
    } catch (e) {
      setProblem(serverSaid(e, 'The latest grid could not be loaded. Your edits are still here.'));
    } finally {
      setReloading(false);
    }
  };

  const reviewNotice = canEdit && warning && <>
    <FormProblem>{warning}</FormProblem>
    {!reassigned && <Button variant="outline" onClick={reload} busy={reloading}>Discard edits and load latest grid</Button>}
  </>;

  const body = () => {
    if (q.isLoading) return <Skel style={{ height: 320 }} />;
    if (isLost(q)) return <LoadFailed query={q} subject="this seat map" />;
    if (!cells) {
      return (
        <>{reviewNotice}{problem && <FormProblem>{problem}</FormProblem>}<Empty
          icon={Armchair}
          title="This vehicle has no seat map yet"
          body={canEdit
            ? 'Start a grid from its capacity, then mark seats, blocks and tiers.'
            : 'Someone who may manage the fleet (transit.fleet.manage) sets it up.'}
          action={canEdit ? <Button variant="primary" disabled={!editable} onClick={startGrid}>Start a seat grid</Button> : null}
        /></>
      );
    }
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <OutOfDate query={q} subject="The seat map" />
        <p className="i-muted" style={{ margin: 0 }}>
          This is the seat map of {vehicleName(trip.vehicle)}: a change here is a change for every trip it runs.
          {canEdit ? ' Click a seat to change its tier, then to block it.' : ' You can look at it; changing it needs transit.fleet.manage.'}
        </p>
        <SeatLegend groups={LEGEND} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {SEAT_TIERS.map((tier) => (
            <Input
              key={tier}
              label={`${TIER_LABEL[tier] || tier} fare (GH₵)`}
              type="number" min="0" step="0.01" inputMode="decimal"
              placeholder={toNum(data?.fareGhs) == null ? '' : String(data.fareGhs)}
              value={typedFares[tier] ?? ''}
              disabled={!editable || !canEditFares}
              onChange={(e) => { setReview(data); setFares({ ...typedFares, [tier]: e.target.value }); }}
              style={{ width: 140 }}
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
                disabled={isBooked || !editable}
                onClick={() => cycle(cell.seatId)}
                title={isBooked ? (who ? `Booked: ${who}` : 'Booked') : `${cell.seatId}, ${SEAT_WORD[paint] || String(paint).toLowerCase()}`}
              />
            );
          }}
        />
        {reviewNotice}
        {fares !== null && !canEditFares && <FormProblem>Your access to edit fares changed. Reopen the trip before saving.</FormProblem>}
        {problem && <FormProblem>{problem}</FormProblem>}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</Button>
          {canEdit && <Button variant="primary" onClick={save} disabled={!editable || (fares !== null && !canEditFares)} busy={saving}>Save seat map</Button>}
        </div>
      </div>
    );
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} title={`Seats: ${trip.routeName}`} width={600}>
      {body()}
    </Dialog>
  );
}
