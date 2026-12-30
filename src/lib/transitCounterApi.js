// src/lib/transitCounterApi.js
// The station counter's requests, as the server serves them
// (AZM-backend routes/businessOSRoutes.js, services/transitCounterSaleService.js).
// Every route needs 'transit.counter.sell' and finds the business from the caller.
//
//   GET  /api/business-os/transit/counter/setup                 { currency, paidBy, sms: { available } }
//   GET  /api/business-os/transit/counter/trips?date=YYYY-MM-DD { trips: [{ id, routeName, origin, destination,
//        departureAt, status, availableSeats, capacity, vehicle, fareGhs, sellable }] } (still on sale that day)
//   GET  /api/business-os/transit/counter/trips/:id/seats       { seats: [{ seatId, row, col, type, tier, status,
//        fareGhs, heldByYou? }], availableCount, totalSeats }; status AVAILABLE | OCCUPIED | HELD | BLOCKED | SPACE
//   POST /api/business-os/transit/counter/sales                 { tripId, seatIds, buyerName, buyerPhone?, sendSms?,
//        expectedTotalGhs, expectedDepartureAt?, expectedVehicleId?, expectedSeats?: [{ seatId, row, col, fareGhs }] }
//        → 201 { booking, ticket, sms }.
//        Cash only, CONFIRMED at once. No idempotency key:
//        a request that got no answer may still have sold the seats.
//   GET  /api/business-os/transit/counter/sales/:bookingId/ticket      { ticket } (reprint)
//   POST /api/business-os/transit/counter/sales/:bookingId/ticket/sms  { ticket, sms } (send again)
//   GET  /api/business-os/transit/manifests/:tripId             { manifest: { passengers } } ('transit.manifests.view'),
//        read to find counter sales again (passenger.channel === 'COUNTER').
//
// The wallet hold route (POST .../counter/wallet-holds) is not called: the launch moves no wallet money from
// the counter, as in the app.

import { request } from './apiCore';

const id = (v) => encodeURIComponent(String(v));

export const counterApi = {
  setup: () => request('/api/business-os/transit/counter/setup'),
  trips: (date) => request(`/api/business-os/transit/counter/trips?date=${encodeURIComponent(date)}`),
  seats: (tripId) => request(`/api/business-os/transit/counter/trips/${id(tripId)}/seats`),
  sell: (body) => request('/api/business-os/transit/counter/sales', { method: 'POST', body: JSON.stringify(body) }),
  ticket: (bookingId) => request(`/api/business-os/transit/counter/sales/${id(bookingId)}/ticket`),
  resendSms: (bookingId) => request(`/api/business-os/transit/counter/sales/${id(bookingId)}/ticket/sms`, { method: 'POST' }),
  manifest: (tripId) => request(`/api/business-os/transit/manifests/${id(tripId)}`),
};
