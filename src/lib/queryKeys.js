/**
 * Query-key factory — §5.1 of the INSTRUMENT spec.
 * No component hand-types a query key array. Every key comes from here.
 */

export const qk = {
  orders: {
    all:    (businessId) => ['orders', businessId],
    list:   (businessId, filters) => ['orders', businessId, 'list', filters],
    detail: (businessId, orderId) => ['orders', businessId, 'detail', orderId],
  },
  guests: {
    all:    (businessId) => ['guests', businessId],
    detail: (businessId, guestId) => ['guests', businessId, 'detail', guestId],
  },
  finance: {
    ledger:     (businessId, range) => ['finance', businessId, 'ledger', range],
    settlement: (businessId) => ['finance', businessId, 'settlement'],
  },
  kitchen: {
    tickets: (businessId) => ['kitchen', businessId, 'tickets'],
    soldOut: (businessId) => ['kitchen', businessId, 'sold-out'],
    stats:   (businessId) => ['kitchen', businessId, 'stats'],
    settings: (businessId) => ['kitchen', businessId, 'settings'],
    staff:   (businessId) => ['kitchen', businessId, 'staff'],
  },
  rooms:    { all: (businessId) => ['rooms', businessId] },
  fleet:    { vehicles: (businessId) => ['fleet', businessId, 'vehicles'] },
  invoices: {
    all:  (businessId) => ['invoices', businessId],
    list: (businessId, filters) => ['invoices', businessId, 'list', filters],
  },
  // Payments made outside Azaman (src/lib/directPayments.js).
  payments: {
    root:   ['direct-payments'],
    all:    (businessId) => ['direct-payments', businessId],
    counts: (businessId) => ['direct-payments', businessId, 'counts'],
    list:   (businessId, filters) => ['direct-payments', businessId, 'list', filters],
    one:    (businessId, kind, id) => ['direct-payments', businessId, 'one', kind, id],
    history: (businessId, kind, id) => ['direct-payments', businessId, 'one', kind, id, 'history'],
  },
  notifications: { all: (businessId) => ['notifications', businessId] },
  employees:     { all: (businessId) => ['employees', businessId] },
  teamChat: {
    members: (businessId, userId) => ['team-chat', businessId, userId, 'members'],
    thread:  (businessId, userId, memberId) => ['team-chat', businessId, userId, 'thread', memberId],
    unread:  (userId) => ['team-unread', userId],
  },
  products:      { all: (businessId) => ['products', businessId] },
};
