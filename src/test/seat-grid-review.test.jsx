import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LazyMotion, domAnimation } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TripSeatMap from '@/components/transit/TripSeatMap';
import { confirmedGrid, gridVersion } from '@/lib/seatGridReview';
import { toast } from '@/lib/toast';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn() } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const stamp = (n) => new Date(Date.UTC(2026, 11, 21, 14, 0, 0, n)).toISOString();
const map = (n = 1, tier = 'ECONOMY') => ({
  vehicleId: 'bus', updatedAt: stamp(n), rows: 1, cols: 1,
  layout: [{ seatId: '1A', type: 'WINDOW', row: 1, col: 1, tier, status: 'AVAILABLE' }],
});
const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
const changed = () => response({ success: false, code: 'SEAT_MAP_CHANGED', message: 'Reload the seat map.' }, 409);
const save = () => screen.getByRole('button', { name: 'Save seat map' });

function start(seatMap = map()) {
  const state = { seatMap, vehicleId: 'bus', puts: [], fares: [], onPut: null, onFare: null };
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method === 'PATCH' && path === '/api/marketplace/business/trips/trip') {
      state.fares.push(JSON.parse(options.body));
      return state.onFare?.() || response({ success: true, trip: { id: 'trip' } });
    }
    if (path !== '/api/marketplace-seat-map/trip') throw new Error('Unexpected request');
    if (options.method === 'PUT') {
      const sent = JSON.parse(options.body);
      state.puts.push(sent);
      if (state.onPut) return state.onPut(sent);
      if ((state.seatMap?.updatedAt ?? null) !== sent.expectedUpdatedAt || sent.expectedVehicleId !== state.vehicleId) return changed();
      state.seatMap = { rows: sent.rows, cols: sent.cols, layout: sent.layout, updatedAt: stamp(1 + state.puts.length), vehicleId: state.vehicleId };
      return response({ success: true, seatMap: state.seatMap });
    }
    return response({ success: true, tripId: 'trip', vehicleId: state.vehicleId, seatMap: state.seatMap, vehicleCapacity: 2, bookedSeats: [] });
  }));
  render(
    <QueryClientProvider client={client}>
      <LazyMotion features={domAnimation}>
        <TripSeatMap trip={{ id: 'trip', routeName: 'Cape Coast', vehicleId: 'bus', vehicle: { id: 'bus', capacity: 2 } }}
          businessId="operator" scope="shift" canEdit onClose={onClose} />
      </LazyMotion>
    </QueryClientProvider>,
  );
  return { state, onClose, client };
}

describe('Reviewing a shared vehicle grid from the trip', () => {
  it('uses the exact seat map version, keeps stale edits visible and sends no fares before the map is accepted', async () => {
    const { state, onClose } = start();
    fireEvent.click(await screen.findByTitle('1A, economy'));
    fireEvent.change(screen.getByLabelText(/Standard fare/), { target: { value: '48' } });
    state.seatMap = map(5, 'VIP');
    fireEvent.click(save());
    await screen.findByText(/seat grid changed elsewhere/i);
    expect(state.puts[0]).toMatchObject({ expectedVehicleId: 'bus', expectedUpdatedAt: stamp(1) });
    expect(state.fares).toHaveLength(0);
    expect(screen.getByTitle('1A, standard')).toBeVisible();
    expect(screen.getByLabelText(/Standard fare/)).toHaveValue(48);
    expect(save()).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Discard edits and load latest grid/ }));
    await screen.findByTitle('1A, VIP');
    expect(screen.getByLabelText(/Standard fare/)).toHaveValue(null);
    expect(state.puts).toHaveLength(1);
    expect(save()).toBeEnabled();
  });

  it('guards the initial drawing with explicit absence and the assigned vehicle', async () => {
    const { state, onClose } = start(null);
    fireEvent.click(await screen.findByText('Start a seat grid'));
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(state.puts).toHaveLength(1);
    expect(state.puts[0]).toMatchObject({ expectedUpdatedAt: null, expectedVehicleId: 'bus', rows: 1, cols: 4 });
  });

  it('prevents a background refresh from silently rebasing a first drawing on a new manager grid', async () => {
    const { state, client } = start(null);
    fireEvent.click(await screen.findByText('Start a seat grid'));
    state.seatMap = map(6, 'VIP');
    await client.refetchQueries({ queryKey: ['seat-map'] });
    await screen.findByText(/seat grid changed elsewhere/i);
    expect(screen.getByTitle('1B, economy')).toBeVisible();
    expect(save()).toBeDisabled();
    expect(state.puts).toHaveLength(0);
  });

  it('does not reuse the old vehicle when a trip is reassigned, even if neither bus had a map', async () => {
    const { state } = start(null);
    fireEvent.click(await screen.findByText('Start a seat grid'));
    state.vehicleId = 'replacement';
    fireEvent.click(save());
    await screen.findByText(/vehicle for this trip changed/i);
    expect(save()).toBeDisabled();
    expect(state.puts).toHaveLength(1);
  });

  it('keeps a booked-seat refusal editable and does not mislabel it as a version conflict', async () => {
    const { state } = start();
    fireEvent.click(await screen.findByTitle('1A, economy'));
    state.onPut = () => response({ success: false, code: 'SEAT_MAP_BOOKED_SEATS', message: 'Seat 1A is booked.' }, 409);
    fireEvent.click(save());
    await screen.findByText('Seat 1A is booked.');
    expect(save()).toBeEnabled();
    expect(screen.queryByText(/seat grid changed elsewhere/i)).toBeNull();
  });

  it('rejects an unrelated success reply before the fare write or success message', async () => {
    const { state, onClose } = start();
    fireEvent.change(await screen.findByLabelText(/Standard fare/), { target: { value: '48' } });
    state.onPut = () => response({ success: true, seatMap: { ...map(2), vehicleId: 'other' } });
    fireEvent.click(save());
    await screen.findByText(/saved seat grid could not be confirmed/i);
    expect(save()).toBeDisabled();
    expect(screen.getByRole('button', { name: /Discard edits and load latest grid/ })).toBeEnabled();
    expect(state.fares).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('uses the newly confirmed version on a retry after the separate fare change failed', async () => {
    const { state, onClose } = start();
    fireEvent.change(await screen.findByLabelText(/Standard fare/), { target: { value: '48' } });
    state.onFare = () => response({ success: false, message: 'Fare not accepted.' }, 400);
    fireEvent.click(save());
    await screen.findByText(/seat map was saved, but the tier fares were not/);
    expect(toast.go).not.toHaveBeenCalled();
    state.onFare = null;
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(state.puts.map(body => body.expectedUpdatedAt)).toEqual([stamp(1), stamp(2)]);
  });

  it('does not turn a missing version into absence or accept unchanged or mismatched save replies', () => {
    const sent = { ...map(), expectedUpdatedAt: stamp(1) };
    expect(gridVersion(null, 'bus')).toBeNull();
    expect(gridVersion(undefined, 'bus')).toBeUndefined();
    expect(gridVersion({ ...map(), updatedAt: undefined }, 'bus')).toBeUndefined();
    expect(gridVersion({ ...map(), updatedAt: 'yesterday' }, 'bus')).toBeUndefined();
    for (const wrong of [map(), map(0), map(2, 'VIP'), { ...map(2), rows: 3 }, { ...map(2), vehicleId: 'other' }]) {
      expect(() => confirmedGrid({ success: true, seatMap: wrong }, 'bus', sent)).toThrow(/could not be confirmed/);
    }
  });
});
