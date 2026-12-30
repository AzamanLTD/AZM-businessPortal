import { useId, useLayoutEffect, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { transit, transitOpsApi } from '@/lib/marketplaceApi';
import { ASK_NOW, SEND_NOW } from '@/lib/liveRead';
import { ghs, isOpenTrip, when } from '@/lib/transitView';
import { ConfirmDialog, FormProblem } from './TransitBits';

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const changed = 'The trip or its figures changed. Close this review and check the trip again.';

// The list includes reservations. The report counts sold seats and the
// payments the operator may need to return. Read both at each review.
async function review(trip, businessId) {
  const [list, answer] = await Promise.all([
    transit.list({}, businessId),
    transitOpsApi.tripReport(trip.id, businessId),
  ]);
  const current = list?.trips?.find((row) => row.id === trip.id);
  const { trip: details, seats, money, direct } = answer?.report || {};
  if (list?.success !== true || answer?.success !== true || !current || !details ||
    !isOpenTrip(trip.status) || !Number.isFinite(Date.parse(trip.departureAt)) ||
    [current, details].some((row) => row.id !== trip.id || row.status !== trip.status ||
      row.departureAt !== trip.departureAt || row.routeName !== trip.routeName ||
      (row.businessProfileId != null && row.businessProfileId !== businessId)) ||
    current.vehicleId !== trip.vehicleId ||
    ['bookings', 'seats'].some((field) => !count(trip._count?.[field]) || trip._count[field] !== current._count?.[field]) ||
    !count(seats?.sold) || !count(money?.amountUnknown) || money.currency !== 'GHS' ||
    (direct && direct.currency !== 'GHS')) throw new Error(changed);
  // A missing total cannot be treated as a known zero. Older reports do
  // not split direct payments and counter cash. Keep those explicitly unknown.
  const amount = (value) => value === null
    ? money.amountUnknown > 0
    : typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value);
  if (money.amountUnknown > seats.sold ||
    ![money.sold, money.held, money.released].every(amount) ||
    (money.counterCash !== null && !amount(money.counterCash)) ||
    (direct && ![direct.paid, direct.toCollect].every(amount))) throw new Error(changed);
  const { cancellationReview } = answer.report;
  if (cancellationReview !== undefined &&
    (typeof cancellationReview !== 'string' || !/^[0-9a-f]{64}$/.test(cancellationReview))) throw new Error(changed);
  return {
    cancellationReview,
    sold: seats.sold, counter: seats.counter, boarded: seats.boarded,
    fares: money.sold, held: money.held, released: money.released, cash: money.counterCash,
    paid: direct?.paid, toCollect: direct?.toCollect, unknown: money.amountUnknown,
  };
}

export default function CancelTrip({ trip, businessId, onClose, onDone, refresh }) {
  const opening = useId();
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const initial = useQuery({
    ...ASK_NOW, queryKey: ['cancel-review', businessId, trip.id, opening],
    queryFn: () => review(trip, businessId), gcTime: 0, retry: false,
    placeholderData: () => undefined, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const figures = initial.data;
  const cancel = useMutation({
    ...SEND_NOW, gcTime: 0, retry: false,
    mutationFn: async () => {
      const fresh = await review(trip, businessId);
      if (!active.current || JSON.stringify(fresh) !== JSON.stringify(figures)) throw new Error(changed);
      const result = await transitOpsApi.cancelTrip(trip.id, businessId, fresh.cancellationReview);
      if (result?.success !== true || result.tripId !== trip.id) throw new Error('The cancellation could not be confirmed. Check the trip again.');
      return result;
    },
    onSuccess: (answer) => { if (active.current) onDone(answer); },
    onError: () => { if (active.current) refresh(); },
  });
  const error = initial.error || cancel.error;
  return (
    <ConfirmDialog open title={initial.isLoading ? 'Checking this trip' : 'Cancel this trip?'}
      confirmLabel="Cancel the trip" cancelLabel="Keep the trip" danger
      disabled={!figures || Boolean(error) || initial.isFetching} busy={cancel.isPending}
      onClose={() => { if (error) refresh(); onClose(); }} onConfirm={() => cancel.mutate()}>
      <p><span className="i-strong">{trip.routeName}</span>, leaving {when(trip.departureAt)}.</p>
      {error ? <FormProblem>{error.message}</FormProblem> : figures && (
        <>
          <p>Bookings {trip._count.bookings} · Seats taken {trip._count.seats} · Seats sold {figures.sold}</p>
          <p>Cash at the counter {ghs(figures.cash)} · Paid directly {ghs(figures.paid)} · Held by Azaman {ghs(figures.held)}</p>
          {(figures.unknown > 0 || figures.cash == null || figures.paid == null || figures.held == null) &&
            <p>Some amounts are unknown. Check the payment records before you cancel.</p>}
          <p>Cancelling ends all active bookings. Azaman returns held fares. Return cash at the counter and check direct refunds under Payments. This cannot be undone.</p>
        </>
      )}
    </ConfirmDialog>
  );
}
