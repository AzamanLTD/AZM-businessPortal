/**
 * What the today page knows about each of the five verticals, and how it
 * works out "what needs you now" from the feeds the page already asks for.
 * Pure: no requests, no React.
 *
 * The business's type (src/lib/businessTypes.js) says which vertical it is:
 * RESTAURANT is Eat, RETAIL is Shop, HOTEL is Stay, TRANSIT is Ride, FUEL is
 * Fuel. Services and general businesses have no vertical pane: they get the
 * money, the orders and what needs them.
 */
import { fmtCount, toNumber } from '@/lib/commerceMoney';
import { ORDER_READ } from '@/lib/ordersModel';
import { toDo } from '@/lib/directPayments';
import { hasWidget } from '@/lib/capabilities';

export const VERTICALS = {
  RESTAURANT: { key: 'eat', label: 'Eat', heading: 'Kitchen and floor, right now' },
  RETAIL: { key: 'shop', label: 'Shop', heading: 'Shelves and sales, right now' },
  HOTEL: { key: 'stay', label: 'Stay', heading: 'The building, right now' },
  TRANSIT: { key: 'ride', label: 'Ride', heading: 'Trips and seats, right now' },
  FUEL: { key: 'fuel', label: 'Fuel', heading: 'The forecourt, right now' },
};

/** The vertical for a business type, or null (services, general). */
export const verticalOf = (type) => VERTICALS[type] || null;

/** A feed that gave a number: `{ state: 'ready', data }`. */
const ready = (feed) => Boolean(feed) && feed.state === 'ready';

/**
 * The things that need someone, as small items. Each is `{ id, label, hint,
 * act, to, state, value, tone, right, error }`:
 *   state  'loading' | 'ready' | 'refused' | 'failed'
 *   value  the server's own count when ready, else null (drawn as "—", never 0)
 *   tone   'stop' | 'hold' | null, set only when the count is above 0
 * A feed that was not asked for (this person may not see it, or this kind of
 * business has none) makes no item at all.
 *
 * @param {string} type  business type
 * @param {object} feeds { payments, orders, invoices, tabs, lowStock, reservations, alerts, trips } in the feedOf shape;
 *   tripsCapped / boardingCapped say the trips, or the boarding ones, may be more than were sent
 */
export function needsYouItems(type, feeds) {
  const items = [];
  const add = (id, label, hint, to, feed, read, extra = {}) => {
    // A kind of business is only told about what it has (src/lib/capabilities.js).
    if (!hasWidget(type, extra.widget || id)) return;
    if (!feed || feed.state === 'off') return;
    const value = ready(feed) ? read(feed.data) : null;
    items.push({
      id, label, hint, to, act: extra.act || 'Open',
      state: feed.state === 'ready' && value === null ? 'failed' : feed.state,
      value,
      tone: value > 0 ? extra.tone || 'hold' : null,
      right: extra.right,
      error: feed.error,
    });
  };

  add('rooms-to-check', 'Check room readiness', 'Arrivals without a confirmed ready room', '/hotel-front-desk', feeds.frontDesk,
    (d) => d.roomsToCheck ?? null, { widget: 'arrivals', act: 'Open the front desk', right: ['hotel.front_desk.manage', 'hotel.guests.view'] });
  add('returned-cleans', 'Sent back', 'Review or reassign these cleans', '/hotel-housekeeping', feeds.housekeeping,
    (d) => d.failed, { widget: 'housekeeping', act: 'See what was sent back', tone: 'stop', right: 'hotel.housekeeping.manage' });
  add('inspect-cleans', 'Awaiting inspection', 'Check the completed work', '/hotel-housekeeping', feeds.housekeeping,
    (d) => d.toInspect, { widget: 'housekeeping', act: 'Inspect the rooms', right: 'hotel.housekeeping.manage' });
  add('boarding-now', 'Boarding now', 'Open departures', '/transit', feeds.trips,
    (rows) => (feeds.boardingCapped ?? feeds.tripsCapped) || rows.some((t) => !t?.status) ? null : rows.filter((t) => t.status === 'BOARDING').length,
    { widget: 'active-trips', act: 'See who is boarding', right: ['transit.trips.view', 'transit.trips.manage'] });

  add('payments-to-check', 'Payments to check', 'Customers say they paid you, or money has to go back', '/payments', feeds.payments, toDo, { act: 'Check the payments' });
  add('orders-waiting', 'Orders waiting', 'Awaiting payment, hand-over or the buyer', '/orders', feeds.orders,
    (s) => toNumber(s.pendingOrders), { act: 'Open the orders', right: ORDER_READ });
  add('orders-disputed', 'Disputed orders', 'A customer opened a dispute on the payment', '/orders?status=DISPUTED', feeds.orders,
    (s) => toNumber(s.disputedOrders), { act: 'Answer the customer', tone: 'stop', right: ORDER_READ });
  add('invoices-unpaid', 'Invoices unpaid', 'Sent, and not paid yet', '/invoices', feeds.invoices, (d) => d.sent, { act: 'See who owes', right: 'invoices.view' });
  add('tabs-to-pay', 'Tabs to be paid', 'Closed, awaiting external payment confirmation', '/dine-in', feeds.tabs, (d) => d.awaitingPayment, { act: 'Confirm the payment', right: 'restaurant.dinein.manage' });
  add('reservations-pending', 'Bookings to confirm', 'Waiting for a yes', type === 'RESTAURANT' ? '/table-bookings' : '/reservations', feeds.reservations, (d) => d.pending, { act: 'Answer them' });

  // Low stock: a shop asks the stock list itself; every other kind reads it
  // from the server's own alerts, which say how many items are low.
  if (type === 'RETAIL') {
    add('low-stock', 'Running low', 'At or under the reorder level', '/retail-inventory', feeds.lowStock, (d) => d.count, { act: 'See what to order', right: 'retail.view' });
  } else if (feeds.alerts && feeds.alerts.state !== 'off') {
    add('low-stock', 'Running low', 'Stock alerts the server listed', '/restaurant-inventory', feeds.alerts,
      (list) => list.filter((i) => i.type === 'LOW_STOCK').length, { act: 'See what to order', right: 'analytics.view', widget: 'low-stock-alerts' });
  }
  return items;
}

/**
 * One sentence about the whole strip, true to what is known:
 *   'loading'  some are still on their way and nothing is yet above 0
 *   'busy'     at least one is above 0; `count` is how many items
 *   'clear'    every item arrived and every one is 0
 *   'unknown'  nothing is above 0 but some did not arrive: not "all clear"
 *   'none'     nothing is asked for this person
 */
export function needsYouSummary(items) {
  if (items.length === 0) return { kind: 'none', count: 0, text: '' };
  const busy = items.filter((i) => i.state === 'ready' && i.value > 0);
  if (busy.length > 0) {
    return { kind: 'busy', count: busy.length, text: `${fmtCount(busy.length)} thing${busy.length === 1 ? '' : 's'} need${busy.length === 1 ? 's' : ''} you` };
  }
  if (items.some((i) => i.state === 'loading')) return { kind: 'loading', count: 0, text: 'Checking what needs you' };
  if (items.every((i) => i.state === 'ready')) return { kind: 'clear', count: 0, text: 'Nothing needs you right now' };
  return { kind: 'unknown', count: 0, text: 'Some figures could not be checked' };
}
