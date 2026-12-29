import { afterEach, describe, expect, it, vi } from 'vitest';
import { request } from './apiCore';
import { parcelDeparture, sameDeparture, saveParcelStep } from './parcelStep';

vi.mock('./apiCore', async original => ({ ...await original(), request: vi.fn() }));

const parcel = {
  id: 'parcel1', businessProfileId: 'biz1', waybillNumber: 'W-AB1234', transitTripId: 'trip1',
  status: 'IN_TRANSIT', hasCode: true, codeBlocked: false, nextSteps: ['DELIVERED', 'LOST'],
  updatedAt: '2026-12-28T12:00:00.000Z',
};
const code = { kind: 'handover', code: '042713' };
const photo = { kind: 'proof', url: 'https://example.invalid/parcel' };
const deliveredAt = '2026-12-28T12:01:00.000Z';
const delivered = {
  ...parcel, status: 'DELIVERED', deliveredAt, updatedAt: deliveredAt,
  handoverReview: { independent: false, deliveryId: 'event1', method: 'CODE' },
};
const review = { expectedTripId: 'trip1', expectedUpdatedAt: parcel.updatedAt };
const submit = (action = code, row = parcel, signal = new AbortController().signal) =>
  saveParcelStep(row, 'biz1', action, signal);
const result = row => ({ success: true, parcel: row, changed: true });

afterEach(() => vi.resetAllMocks());

describe('Code renewal and trip reassignment', () => {
  const waiting = { ...parcel, status: 'PENDING', nextSteps: ['LOADED'] };
  const trip = { id: 'trip2', departureAt: '2099-10-26T14:00:00.000Z', origin: 'Osu', destination: 'Ho', status: 'BOARDING' };
  const renew = { kind: 'code' };
  const move = { kind: 'move', departure: parcelDeparture(trip, waiting) };
  const moved = { ...waiting, transitTripId: trip.id, updatedAt: deliveredAt };
  const renewed = { ...result({ ...waiting, updatedAt: deliveredAt }), handoverCode: '012345' };

  it('keeps the selected schedule separate from a later timetable change', () => {
    const mutableTrip = { ...trip };
    const selected = parcelDeparture(mutableTrip, waiting);
    mutableTrip.destination = 'Accra';
    expect(sameDeparture(selected, parcelDeparture(mutableTrip, waiting))).toBe(false);
    expect(selected.destination).toBe('Ho');
  });

  it.each([
    { departureAt: '2000-01-01T12:00:00.000Z' }, { origin: '' }, { destination: null }, { status: 'DEPARTED' },
    { businessProfileId: 'other' }, { id: waiting.transitTripId },
  ])('does not offer an unavailable trip (%j)', bad => {
    expect(parcelDeparture({ ...trip, ...bad }, waiting)).toBeNull();
  });

  it('requires the reviewed version to issue a fresh code including a leading zero', async () => {
    request.mockResolvedValue(renewed);
    expect((await submit(renew, waiting)).made.handoverCode).toBe('012345');
    expect(request.mock.calls[0][0]).toBe('/api/business-os/transit/cargo/parcel1/code');
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual(review);
    expect(request.mock.calls[0][1].headers).toEqual({ 'x-azaman-business': 'biz1' });
  });

  it.each([
    { changed: false }, { handoverCode: '12345' }, { parcel: waiting }, { parcel: moved },
    { parcel: { ...renewed.parcel, waybillNumber: 'W-OTHER' } },
  ])('never displays a code from an unconfirmed renewal (%j)', async bad => {
    request.mockResolvedValue({ ...renewed, ...bad });
    expect((await submit(renew, waiting)).problem).toMatch(/not confirmed/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('names the source parcel version and the precise destination in the move', async () => {
    request.mockResolvedValue({ success: true, moved: 1, trip, parcels: [moved] });
    expect(await submit(move, waiting)).toEqual({ saved: true });
    expect(request.mock.calls[0][0]).toBe('/api/business-os/transit/cargo/move');
    expect(request.mock.calls[0][1].headers).toEqual({ 'x-azaman-business': 'biz1' });
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
      expectedParcels: [{ id: waiting.id, ...review }], parcelIds: [waiting.id],
      tripId: trip.id, expectedDepartureAt: trip.departureAt, origin: trip.origin, destination: trip.destination,
    });
  });

  it.each([
    { trip: { ...trip, departureAt: '2099-10-26T15:00:00.000Z' } }, { moved: 0 },
    { parcels: [waiting] }, { parcels: [{ ...moved, status: 'LOADED' }] },
  ])('rejects a mismatching moved record or schedule (%j)', async bad => {
    request.mockResolvedValue({ success: true, moved: 1, trip, parcels: [moved], ...bad });
    expect((await submit(move, waiting)).problem).toMatch(/not confirmed/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    [renew, { statusCode: 409, code: 'PARCEL_CHANGED' }, /parcel changed/],
    [move, { statusCode: 409, code: 'TRIP_CHANGED' }, /departure changed/],
    [move, { statusCode: 409, code: 'PARCEL_CHANGED' }, /parcel changed/],
    [renew, { statusCode: 401 }, /Access changed/],
    [move, { statusCode: 403 }, /Access changed/],
    [renew, new Error('network'), /not confirmed/],
    [move, new Error('network'), /not confirmed/],
  ])('does not replay after refusal or lost reply (%j, %j)', async (action, error, problem) => {
    request.mockRejectedValue(error);
    expect((await submit(action, waiting)).problem).toMatch(problem);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('Scoped station handover', () => {
  it.each([
    [code, 'POST', 'handover', { code: code.code }, delivered],
    [photo, 'PATCH', 'proof', { proofOfDeliveryUrl: photo.url }, { ...delivered, proofOfDeliveryUrl: photo.url }],
    [{ kind: 'status', status: 'LOST', reason: 'Not on coach' }, 'PATCH', 'status',
      { status: 'LOST', reason: 'Not on coach' }, { ...parcel, status: 'LOST' }],
  ])('checks the reviewed trip and version before confirming %j', async (action, method, route, fields, row) => {
    request.mockResolvedValue(result(row));
    await expect(submit(action)).resolves.toEqual({ saved: true });
    expect(request).toHaveBeenCalledTimes(1);
    const [[path, options]] = request.mock.calls;
    expect(path).toBe('/api/business-os/transit/cargo/parcel1/' + route);
    expect(options.method).toBe(method);
    expect(options.headers).toEqual({ 'x-azaman-business': 'biz1' });
    expect(JSON.parse(options.body)).toEqual({ ...fields, ...review });
  });

  it.each([
    { businessProfileId: 'biz2' }, { transitTripId: null }, { updatedAt: 'bad' }, { codeBlocked: true }, { nextSteps: [] },
  ])('refuses a stale or unusable handover before sending (%j)', async bad => {
    expect((await submit(code, { ...parcel, ...bad })).problem).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not let a proof link claim delivery of a lost parcel', async () => {
    expect((await submit(photo, { ...parcel, status: 'LOST' })).problem).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([{ statusCode: 401 }, { statusCode: 403 }, { code: 'REQUEST_CONTEXT_CHANGED' }])(
    'does not recover a write under an expired or revoked session (%j)', async error => {
      request.mockRejectedValue({ ...error, message: 'Private account information' });
      expect((await submit()).problem).toMatch(/Access changed/);
      expect(request).toHaveBeenCalledTimes(1);
    });

  it('does not read under a new user after the original station view was closed', async () => {
    const controller = new AbortController();
    request.mockImplementation(async () => { controller.abort(); throw new Error('Network'); });
    expect((await submit(code, parcel, controller.signal)).problem).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refreshes the version after an incorrect code and keeps the retry manual', async () => {
    request.mockRejectedValueOnce({ statusCode: 409, code: 'CODE_WRONG', triesLeft: 3 })
      .mockResolvedValueOnce(result({ ...parcel, updatedAt: deliveredAt })).mockResolvedValueOnce(result(delivered));
    const next = await submit();
    expect(next.problem).toContain('3 tries left');
    expect(JSON.stringify(next)).not.toContain(code.code);
    expect(request).toHaveBeenCalledTimes(2);
    await expect(submit(code, next.retry)).resolves.toEqual({ saved: true });
    expect(JSON.parse(request.mock.calls[2][1].body).expectedUpdatedAt).toBe(deliveredAt);
  });

  it('accepts only a matching recorded handover after a lost answer and never retries the code', async () => {
    request.mockRejectedValueOnce(new Error('Network')).mockResolvedValueOnce(result(delivered));
    expect((await submit()).recovered).toMatch(/confirms delivery/);
    expect(request).toHaveBeenCalledTimes(2);
    const [path, options] = request.mock.calls[1];
    expect(path).toBe('/api/business-os/transit/cargo/parcel1');
    expect(options.headers).toEqual({ 'x-azaman-business': 'biz1' });
    expect(options.cache).toBe('no-store');
    expect(options.body).toBeUndefined();
    expect(options.method).toBeUndefined();
  });

  it.each([
    { id: 'parcel2' }, { businessProfileId: 'biz2' }, { transitTripId: 'trip2' }, { waybillNumber: 'W-X' },
    { deliveredAt: undefined }, { status: 'IN_TRANSIT' }, { handoverReview: null },
    { handoverReview: { ...delivered.handoverReview, method: 'WITHOUT_CODE' } },
    { handoverReview: { ...delivered.handoverReview, independent: true } },
  ])('never credits a duplicate response with a mismatching record (%j)', async bad => {
    request.mockResolvedValueOnce({ ...result(delivered), changed: false })
      .mockResolvedValueOnce(result({ ...delivered, ...bad }));
    expect((await submit()).problem).toMatch(/not confirmed/);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not accept a different proof link, even when a matching parcel is delivered', async () => {
    const other = { ...delivered, proofOfDeliveryUrl: 'https://example.invalid/wrong',
      handoverReview: { ...delivered.handoverReview, method: 'PROOF_LINK' } };
    request.mockResolvedValue(result(other));
    expect((await submit(photo)).problem).toMatch(/not confirmed/);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('reports an ambiguous result without disclosing the code or a server error', async () => {
    request.mockResolvedValueOnce({ success: true }).mockRejectedValueOnce(new Error(code.code));
    const answer = await submit();
    expect(answer.problem).toMatch(/not confirmed/);
    expect(JSON.stringify(answer)).not.toContain(code.code);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
