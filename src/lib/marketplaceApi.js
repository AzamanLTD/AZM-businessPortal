import { workplaceRequest } from './workplaceRequest';
import { request } from './apiCore';
import { readReservationStats, readCheckInStats, readReviewStats, readInvoiceStats } from './statsShapes';
import { KITCHEN_STATUSES } from './kitchenBoard';

// The counting endpoints each answer in their own shape. Every one comes back
// from here as `{ stats }`, read by statsShapes.js, so no page has to know.
// A count read by its reader; an answer the reader does not recognise fails
// the request, so the page shows a failure rather than zeros.
const counted = (path, read) => async () => {
  const stats = read(await request(path));
  if (stats === null) throw new Error('The answer about these figures could not be read.');
  return { stats };
};

export const transit = {
  // Backend: GET /api/marketplace/business/trips — scoped to the caller's
  // own business (NOT the customer-facing browse endpoint, which mixed in
  // every business's trips).
  list: (params = {}, businessId) => {
    const qs = new URLSearchParams(params).toString();
    return workplaceRequest(request, businessId)(`/api/marketplace/business/trips${qs ? `?${qs}` : ''}`);
  },
  // Backend: no single-trip GET exists, use list with id filter
  get: (id) => request(`/api/marketplace/business/trips?id=${id}`),
  // Backend: POST /api/marketplace/business/trips — requires vehicleId
  create: (data) => request('/api/marketplace/business/trips', { method: 'POST', body: JSON.stringify(data) }),
  // Backend: PATCH /api/marketplace/business/trips/:id — ownership-checked,
  // partial update. vehicleId is intentionally immutable after creation.
  update: (id, data, businessId) => workplaceRequest(request, businessId)(`/api/marketplace/business/trips/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  // Backend: DELETE /api/marketplace/business/trips/:id — ownership-checked,
  // blocked (400) if the trip already has seat bookings.
  remove: (id, businessId) => workplaceRequest(request, businessId)(`/api/marketplace/business/trips/${id}`, { method: 'DELETE' }),
  // Backend: GET /api/marketplace-seat-map/:tripId
  getSeatMap: (tripId, businessId) => workplaceRequest(request, businessId)(`/api/marketplace-seat-map/${tripId}`),
  // The PUT names the vehicle and the map version the manager saw on the GET.
  updateSeatMap: (tripId, payload, businessId) => workplaceRequest(request, businessId)(`/api/marketplace-seat-map/${tripId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  // Backend: GET /api/marketplace/transit/trips/:id/book (not quite - check)
  bookings: (tripId) => request(`/api/marketplace/transit/trips/${tripId}/book`, { method: 'POST' }),
};

/** The catalogue's sections (menu sections, shop shelves) of the business named: { success, sections }. */
export const sectionsFor = (businessId) => ({
  list: () => workplaceRequest(request, businessId)('/api/business/catalog/sections'),
});

export const reservations = {
  // Backend uses /api/reservations (not /api/business/reservations)
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/reservations/business/me${qs ? `?${qs}` : ''}`);
  },
  get: (id) => request(`/api/reservations/${id}`),
  confirm: (id) => request(`/api/reservations/${id}/confirm`, { method: 'PATCH' }),
  cancel: (id, reason) => request(`/api/reservations/${id}/cancel`, { method: 'PATCH', body: JSON.stringify({ reason }) }),
  // The BUSINESS's cancel. `cancel` above is the guest's own endpoint (it finds
  // the reservation by the caller's customerId), so for a business it is a 404.
  // A booking paid in the app is refunded in the same step; needs reservations.manage or hotel.front_desk.manage.
  decline: (id, reason) => request(`/api/reservations/${id}/decline`, { method: 'PATCH', body: JSON.stringify({ reason }) }),
  markNoShow: (id) => request(`/api/reservations/${id}/no-show`, { method: 'PATCH' }),
  checkIn: (id) => request(`/api/reservations/${id}/checkin`, { method: 'PATCH' }),
  checkOut: (id) => request(`/api/reservations/${id}/checkout`, { method: 'PATCH' }),
  // Bare counts of the business's reservations. The owner and staff holding a
  // reservations right (reservations.view, reservations.manage,
  // hotel.front_desk.manage, hotel.guests.view) are answered; anyone else is a 403.
  stats: counted('/api/business/reservations/stats', readReservationStats),
};

export const checkIn = {
  verifyToken: (token) => request('/api/marketplace/checkin/verify', { method: 'POST', body: JSON.stringify({ token }) }),
  searchByAzamanId: (azamanId) => request(`/api/marketplace/checkin/search?azamanId=${encodeURIComponent(azamanId)}`),
  directCheckIn: (reservationId) => request('/api/marketplace/checkin/direct', { method: 'POST', body: JSON.stringify({ reservationId }) }),
  // A stay paid in the app, checked in by the guest's photo ID and AZM-ID.
  // The payment stays held until the guest confirms in the app, or 24 hours.
  byIdCheck: (reservationId, azamanId) => request(`/api/reservations/${encodeURIComponent(reservationId)}/checkin-by-id`, { method: 'POST', body: JSON.stringify({ azamanId }) }),
  // The same people as reservations.stats above: the owner, staff holding a
  // reservations or front-desk right, or an admin scoped to the business.
  todayStats: counted('/api/business/checkin/stats', readCheckInStats),
  recentCheckIns: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business/checkin/recent${qs ? `?${qs}` : ''}`);
  },
};

export const reviews = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business/reviews${qs ? `?${qs}` : ''}`);
  },
  // Staff with a review right are answered too (the server finds the business by employment).
  stats: counted('/api/business/reviews/stats', readReviewStats),
  // The business's own list, newest first, 50 a page (100 at most):
  // GET /api/business-os/marketing/reviews?rating=1..5&source=order|invoice|reservation|transit&limit=&cursor=
  // answers { success, reviews, hasMore, nextCursor }. Read: marketing.view, reviews.view or reviews.respond.
  feed: ({ rating, source, cursor, limit } = {}) => {
    const qs = new URLSearchParams({
      ...(rating && rating !== 'all' ? { rating: String(rating) } : {}),
      ...(source && source !== 'all' ? { source } : {}),
      ...(limit ? { limit: String(limit) } : {}),
      ...(cursor ? { cursor } : {}),
    }).toString();
    return request(`/api/business-os/marketing/reviews${qs ? `?${qs}` : ''}`);
  },
  // Answers { data: review } (no `success` key); errors are { message }. Needs marketing.publish or reviews.respond.
  respond: (reviewId, response) => request(`/api/business-os/marketing/reviews/${reviewId}/respond`, { method: 'POST', body: JSON.stringify({ response }) }),
  // Writes an audit entry for Azaman's admins and nothing else; answers { ok, message }. Needs marketing.publish or reviews.respond.
  flag: (reviewId, reason) => request(`/api/business-os/marketing/reviews/${reviewId}/flag`, { method: 'POST', body: JSON.stringify({ reason }) }),
  promoteToStory: (reviewId) => request(`/api/marketplace/reviews/${reviewId}/share-story`, { method: 'POST' }),
  stories: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business/stories${qs ? `?${qs}` : ''}`);
  },
};

export const marketplaceStats = {
  overview: () => request('/api/business/marketplace/stats'),
};

export const marketplaceApi = {
  // ── Dine-In (uses /api/dine-in/tabs) ─────────────────────────────────────
  // Location/table are optional only for backwards-compatible callers. When
  // supplied, the server validates ownership and persists the context on the
  // tab; clients do not get to choose billing authority.
  // `currency: 'GHS'` opens a cedi tab: priced from each item's confirmed cedi
  // price and closed at the counter with cash. Left out, the tab is in USDC
  // and the guest pays it in the app. A tab cannot change currency later.
  // `walkIn: true` opens a tab for a guest without the app (no AZM-ID): it is
  // a cedi tab closed with cash, named by `guestLabel` or by its table's label
  // (services/marketplace/dineInService.js openTab; refused with
  // WALK_IN_LABEL_REQUIRED when it has neither).
  openDineInTab: (businessProfileId, customerAzamanId, { locationId, tableId, currency, walkIn, guestLabel } = {}) =>
    request('/api/dine-in/tabs', {
      method: 'POST',
      body: JSON.stringify({
        businessProfileId, customerAzamanId, locationId, tableId, ...(currency ? { currency } : {}),
        ...(walkIn ? { walkIn: true, ...(guestLabel ? { guestLabel } : {}) } : {}),
      }),
    }),

  // For an item on the menu the server takes the price from the product (the
  // confirmed cedi price on a cedi tab) and ignores any price sent. `priceGhs`
  // is only for a line that is not on the menu, on a cedi tab: an exact string.
  // `selection`: what was chosen ({ Size: 'Large', Extras: ['Egg'] }); `note`: for the kitchen, up to 300 letters.
  // The server makes the dish's kitchen ticket in the same step; `send` says the
  // person adding it sends it too, so it does not wait for a waiter's yes.
  addDineInItem: (tabId, { productId, name, unitPriceUsdc, priceGhs, quantity, selection, note, send }) =>
    request(`/api/dine-in/tabs/${tabId}/items`, { method: 'POST', body: JSON.stringify({ productId, name, unitPriceUsdc, priceGhs, quantity, selection, note, send }) }),

  // The guest paid cash at the counter. Only an OPEN tab can be closed this
  // way. The server works out tax and the total, refuses short cash, and
  // records the tab and the business's cedi income together or not at all.
  // The same idempotencyKey replays the same close; it never records twice.
  cashCloseDineInTab: ({ tabId, cashReceived, idempotencyKey }) =>
    request('/api/business-os/pos/cash-close-tab', {
      method: 'POST',
      body: JSON.stringify({ tabId, cashReceived, idempotencyKey, currency: 'GHS' }),
    }),

  // Tax is server-authoritative for business-side dine-in settlement. The
  // portal may supply an optional tip, but must not submit a tax rate.
  finalizeDineInTab: (tabId, { tipUsdc } = {}) =>
    request(`/api/dine-in/tabs/${tabId}/finalize`, { method: 'POST', body: JSON.stringify({ tipUsdc }) }),

  getDineInTab: (tabId) => request(`/api/dine-in/tabs/${tabId}`),
  getOpenTabs: () => request('/api/dine-in/tabs'),
  confirmDineInTab: (tabId) => request(`/api/dine-in/tabs/${tabId}/pay`, { method: 'POST', body: JSON.stringify({}) }),
  reportDineInDefault: (tabId, reason) => request(`/api/dine-in/tabs/${tabId}/default`, { method: 'POST', body: JSON.stringify({ reason }) }),

  // ── Guests (uses /api/dine-in/guests) ────────────────────────────────────
  getGuests: () => request('/api/dine-in/guests'),
  // The server reads `query` (it was sent as `q`, so every search came back
  // empty). It searches people who have had a tab here before, by username or
  // AZM-ID; a first-time guest is found by typing their AZM-ID in full.
  searchGuest: (query) => request(`/api/dine-in/guests/search?query=${encodeURIComponent(query)}`),

  // ── Ad Posts (uses /api/ad-posts) ─────────────────────────────────────────
  getAdPosts: (businessProfileId) => request(`/api/ad-posts/active/${businessProfileId}`),
  createAdPost: (data) => request('/api/ad-posts', { method: 'POST', body: JSON.stringify(data) }),
  deleteAdPost: (adPostId) => request(`/api/ad-posts/${adPostId}`, { method: 'DELETE' }),
  getAdFeed: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/ad-posts/feed${qs ? `?${qs}` : ''}`);
  },

  // ── Showcase (uses /api/showcases) ────────────────────────────────────────
  getShowcase: (businessProfileId) => request(`/api/showcases/${businessProfileId}`),
  addShowcaseSlide: (businessProfileId, data) => request('/api/showcases', { method: 'POST', body: JSON.stringify({ businessProfileId, ...data }) }),
  updateShowcaseSlide: (slideId, data) => request(`/api/showcases/${slideId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  removeShowcaseSlide: (businessProfileId, slideId) => request(`/api/showcases/${slideId}`, { method: 'DELETE' }),
  reorderShowcase: (businessProfileId, slides) => request('/api/showcases/reorder', { method: 'POST', body: JSON.stringify({ slides }) }),

  // ── Follows (uses /api/follows) ───────────────────────────────────────────
  followBusiness: (businessProfileId) => request('/api/follows', { method: 'POST', body: JSON.stringify({ businessProfileId }) }),
  unfollowBusiness: (businessProfileId) => request(`/api/follows/${businessProfileId}`, { method: 'DELETE' }),
  checkFollowing: (businessProfileId) => request(`/api/follows/check/${businessProfileId}`),
  getMyFollowing: () => request('/api/follows/following'),
  getMyFollowers: () => request('/api/follows/followers'),

  // ── Finance (uses /api/marketplace-finance) ──────────────────────────────
  getFinanceStats: () => request('/api/marketplace-finance/stats'),
  getFinanceTransactions: () => request('/api/marketplace-finance/transactions'),

  // ── Seat Map (uses /api/marketplace-seat-map) ─────────────────────────────
  getSeatMap: (tripId) => request(`/api/marketplace-seat-map/${tripId}`),
  saveSeatMap: (tripId, layout) => request(`/api/marketplace-seat-map/${tripId}`, { method: "PUT", body: JSON.stringify({ layout }) }),

  // ── Penalty Policy (uses /api/marketplace-penalty) ────────────────────────
  getPenaltyPolicy: () => request('/api/marketplace-penalty'),
  updatePenaltyPolicy: (data) => request('/api/marketplace-penalty', { method: "PUT", body: JSON.stringify(data) }),

  // ── Reservations: counter-propose (uses existing reservation routes) ──────
  counterProposeReservation: (resId, data) =>
    request(`/api/reservations/${resId}/counter-propose`, { method: 'POST', body: JSON.stringify(data) }),
  acceptCounterProposal: (resId) =>
    request(`/api/reservations/${resId}/accept-counter`, { method: 'POST' }),
};

// ── Employee Management ──────────────────────────────────────────────────
// All endpoints are under /api/business-os/ and use the request() function already imported at top of file

// ── Workforce API ────────────────────────────────────────────────────────────
// Names the workplace a request is for. With none named the server answers for
// the person's default one.
const atWorkplace = (businessId) => (businessId ? { headers: { 'x-azaman-business': businessId } } : {});

export const employeeApi = {
  // Employee CRUD
  list: (params = {}, businessId) => {
    const qs = new URLSearchParams(params).toString();
    return workplaceRequest(request, businessId)(`/api/business-os/employees${qs ? `?${qs}` : ''}`);
  },
  getEmployees: (businessId) => request('/api/business-os/employees', atWorkplace(businessId)),
  getEmployee: (id) => request(`/api/business-os/employees/${id}`),
  addEmployee: (data) => request('/api/business-os/employees', { method: 'POST', body: JSON.stringify(data) }),
  create: (data) => request('/api/business-os/employees', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/api/business-os/employees/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id) => request(`/api/business-os/employees/${id}`, { method: 'DELETE' }),
  // r26: ACTIVE <-> SUSPENDED transitions use the DEDICATED status route
  // behind the employees.terminate authority (the generic PATCH refuses
  // status changes server-side).
  updateStatus: (id, status) => request(`/api/business-os/employees/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  updatePermissions: (id, permissions, rightsVersion) => request(`/api/business-os/employees/${id}/permissions`, { method: 'POST', body: JSON.stringify({ permissions, rightsVersion }) }),
  // r26/P0-B — role changes are authority-bearing: dedicated route behind the
  // employees.permissions authority, with a server-side delegation ceiling.
  updateRole: (id, role, rightsVersion) => request(`/api/business-os/employees/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role, rightsVersion }) }),
  permissionTemplates: () => request('/api/business-os/permission-templates'),
  // Self-service (employee's own data)
  me: (businessId) => workplaceRequest(request, businessId)('/api/business-os/employees/me'),
  dashboard: () => request('/api/business-os/employees/my-dashboard'),
  myShifts: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/employees/my-shifts${qs ? `?${qs}` : ''}`);
  },
  getShifts: (params = {}) => {
    if (typeof params === 'string') return request(`/api/business-os/employees/my-shifts?week=${params}`);
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/employees/my-shifts${qs ? `?${qs}` : ''}`);
  },
  myTeam: () => request('/api/business-os/employees/my-team'),
  myPayroll: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/employees/my-payroll${qs ? `?${qs}` : ''}`);
  },
  myEarnings: () => request('/api/business-os/employees/my-earnings'),
  ewaRequest: (data) => request('/api/business-os/employees/my-ewa-request', { method: 'POST', body: JSON.stringify(data) }),
  myFeedback: () => request('/api/business-os/employees/my-feedback'),
  // Open shifts for swap
  openShifts: () => request('/api/business-os/employees/shifts/open'),
  clockIn: (shiftId) => request(`/api/business-os/employees/shifts/${shiftId}/clock-in`, { method: 'POST' }),
  clockOut: (shiftId) => request(`/api/business-os/employees/shifts/${shiftId}/clock-out`, { method: 'POST' }),
  requestSwap: (shiftId, data) => request(`/api/business-os/employees/shifts/${shiftId}/request-swap`, { method: 'POST', body: JSON.stringify(data) }),
  swapRequests: () => request('/api/business-os/shifts/swaps'),
  claimSwap: (id) => request(`/api/business-os/shifts/swaps/${id}/claim`, { method: 'POST' }),
  // Time-off (self)
  requestTimeOff: (data) => request('/api/business-os/time-off', { method: 'POST', body: JSON.stringify(data) }),
  timeOff: () => request('/api/business-os/employees/my-time-off'),
  myTimeOff: () => request('/api/business-os/time-off/my-requests'),
  // The worker's own request: the server finds the employee from who is asking.
  requestOwnTimeOff: (data) => request('/api/business-os/employees/time-off', { method: 'POST', body: JSON.stringify(data) }),
};

export const shiftApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/shifts${qs ? `?${qs}` : ''}`);
  },
  getShifts: (params = {}) => shiftApi.list(params),
  create: (data) => request('/api/business-os/shifts', { method: 'POST', body: JSON.stringify(data) }),
  createShift: (data) => request('/api/business-os/shifts', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/api/business-os/shifts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id) => request(`/api/business-os/shifts/${id}`, { method: 'DELETE' }),
  clockIn: (id) => request(`/api/business-os/shifts/${id}/clock-in`, { method: 'POST' }),
  clockOut: (id) => request(`/api/business-os/shifts/${id}/clock-out`, { method: 'POST' }),
  markNoShow: (id) => request(`/api/business-os/shifts/${id}/no-show`, { method: 'POST' }),
  teamOnDuty: () => request('/api/business-os/shifts/team/on-duty'),
  teamUpcoming: () => request('/api/business-os/shifts/team/upcoming'),
  mySchedule: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/shifts/my-schedule${qs ? `?${qs}` : ''}`);
  },
  createRotation: (data) => request('/api/business-os/shifts/rotation', { method: 'POST', body: JSON.stringify(data) }),
  // Swaps
  createSwap: (data) => request('/api/business-os/shifts/swaps', { method: 'POST', body: JSON.stringify(data) }),
  claimSwap: (id) => request(`/api/business-os/shifts/swaps/${id}/claim`, { method: 'POST' }),
  approveSwap: (id) => request(`/api/business-os/shifts/swaps/${id}/approve`, { method: 'POST' }),
  rejectSwap: (id, note) => request(`/api/business-os/shifts/swaps/${id}/reject`, { method: 'POST', body: JSON.stringify({ managerNote: note }) }),
  listSwaps: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/shifts/swaps${qs ? `?${qs}` : ''}`);
  },
};

export const timeOffApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/time-off${qs ? `?${qs}` : ''}`);
  },
  create: (data) => request('/api/business-os/time-off', { method: 'POST', body: JSON.stringify(data) }),
  approve: (id) => request(`/api/business-os/time-off/${id}/approve`, { method: 'POST' }),
  reject: (id, note) => request(`/api/business-os/time-off/${id}/reject`, { method: 'POST', body: JSON.stringify({ managerNote: note }) }),
  myRequests: () => request('/api/business-os/time-off/my-requests'),
};

export const payrollApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/payroll${qs ? `?${qs}` : ''}`);
  },
  summary: (period) => request(`/api/business-os/payroll/summary${period ? `?period=${period}` : ''}`),
  process: (data) => request('/api/business-os/payroll/process', { method: 'POST', body: JSON.stringify(data) }),
  processPayroll: (data) => request('/api/business-os/payroll/process', { method: 'POST', body: JSON.stringify(data) }),
  disburse: (data) => request('/api/business-os/payroll/disburse', { method: 'POST', body: JSON.stringify(data) }),
  /** Wages the business paid itself. `how`: CASH, MOMO or BANK. `records`: [{ id, net }], net as shown ("2000.00"). */
  paidByHand: (data) => request('/api/business-os/payroll/paid-by-hand', { method: 'POST', body: JSON.stringify(data) }),
  notPaid: (id) => request(`/api/business-os/payroll/${encodeURIComponent(id)}/not-paid`, { method: 'POST' }),
};

export const ewaApi = {
  eligibility: (employeeId) => request(`/api/business-os/ewa/eligibility/${employeeId}`),
  withdraw: (data) => request('/api/business-os/ewa/withdraw', { method: 'POST', body: JSON.stringify(data) }),
  history: (employeeId) => request(`/api/business-os/ewa/history/${employeeId}`),
  summary: () => request('/api/business-os/ewa/summary'),
};

export const feedbackApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/feedback${qs ? `?${qs}` : ''}`);
  },
  give: (data) => request('/api/business-os/feedback', { method: 'POST', body: JSON.stringify(data) }),
  forEmployee: (employeeId) => request(`/api/business-os/feedback/for/${employeeId}`),
  byEmployee: (employeeId) => request(`/api/business-os/feedback/by/${employeeId}`),
};

export const financeApi = {
  getLedger: () => request('/api/business-os/ledger'),
  getDashboard: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/finance/dashboard${qs}`);
  },
  getPnL: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/finance/pl${qs}`);
  },
  getCashflow: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/finance/cashflow${qs}`);
  },
  getExpenses: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/finance/expenses${qs}`);
  },
  getEscrowHeld: () => request('/api/business-os/finance/escrow-held'),
  getRecurring: () => request('/api/business-os/finance/recurring'),
  createRecurring: (data) => request('/api/business-os/finance/recurring', { method: 'POST', body: JSON.stringify(data) }),
  updateRecurring: (id, data) => request(`/api/business-os/finance/recurring/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteRecurring: (id) => request(`/api/business-os/finance/recurring/${id}`, { method: 'DELETE' }),
  getPayrollPosition: () => request('/api/business-os/finance/payroll-position'),
  getLedgerDashboard: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/ledger/dashboard${qs}`);
  },
  getProfitLoss: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/ledger/profit-loss${qs}`);
  },
  getLedgerExpenses: (params) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request(`/api/business-os/ledger/expenses${qs}`);
  },
  createLedgerEntry: (data) => request('/api/business-os/ledger', { method: 'POST', body: JSON.stringify(data) }),
  deleteLedgerEntry: (id) => request(`/api/business-os/ledger/${id}`, { method: 'DELETE' }),
  // The paper of an expense: private, so it is read only when somebody opens it.
  getExpensePaper: (id) => request(`/api/business-os/finance/spending/${encodeURIComponent(id)}/photo`, { cache: 'no-store' }),
  sendExpensePaper: (id, file) => {
    const body = new FormData();
    body.append('photo', file, 'receipt'); // the name the file has on this device stays here
    return request(`/api/business-os/finance/spending/${encodeURIComponent(id)}/photo`, { method: 'POST', body, timeoutMs: 120_000 });
  },
};

export function hotelOpsApiFor(businessId) {
  return buildHotelOpsApi(workplaceRequest(request, businessId));
}

function buildHotelOpsApi(request) {
  const hotelOpsApi = {
    // Rooms
    getRooms: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request(`/api/business-os/hotel/rooms${qs ? `?${qs}` : ''}`);
    },
    rooms: (params = {}) => hotelOpsApi.getRooms(params),  // alias
    createRoom: (data) => request('/api/business-os/hotel/rooms', { method: 'POST', body: JSON.stringify(data) }),
    updateRoomStatus: (id, status) => request(`/api/business-os/hotel/rooms/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    getRoomRack: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request(`/api/business-os/hotel/room-rack${qs ? `?${qs}` : ''}`);
    },

    // Housekeeping
    getHousekeepingTasks: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request(`/api/business-os/hotel/housekeeping${qs ? `?${qs}` : ''}`);
    },
    housekeeping: (params = {}) => hotelOpsApi.getHousekeepingTasks(params),  // alias
    assignTask: (id, employeeId) => request(`/api/business-os/hotel/housekeeping/${id}/assign`, { method: 'POST', body: JSON.stringify({ employeeId }) }),
    // The person asking takes a task nobody has and starts it; the owner needs no place on the staff list.
    takeTask: (id) => request(`/api/business-os/hotel/housekeeping/${id}/take`, { method: 'POST' }),
    updateChecklist: (id, checklist) => request(`/api/business-os/hotel/housekeeping/${id}/checklist`, { method: 'PATCH', body: JSON.stringify({ checklist }) }),
    // The route reads { itemIndex, done } and nothing else (businessOSRoutes.js PATCH /hotel/housekeeping/:id/checklist);
    // ticking the last item completes the task on the server.
    setChecklistItem: (id, itemIndex, done) => request(`/api/business-os/hotel/housekeeping/${id}/checklist`, { method: 'PATCH', body: JSON.stringify({ itemIndex, done }) }),
    // data is { photoProofUrl?, notes? }
    completeTask: (id, data) => request(`/api/business-os/hotel/housekeeping/${id}/complete`, { method: 'POST', ...(data ? { body: JSON.stringify(data) } : {}) }),
    inspectTask: (id, data) => request(`/api/business-os/hotel/housekeeping/${id}/inspect`, { method: 'POST', body: JSON.stringify(data) }),
    updateHousekeepingStatus: (id, status) => {
      // Map simple status to appropriate backend action
      if (status === 'COMPLETED' || status === 'DONE') return hotelOpsApi.completeTask(id);
      return hotelOpsApi.updateChecklist(id, { status });
    },

    // Front Desk
    getFrontDesk: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request(`/api/business-os/hotel/front-desk${qs ? `?${qs}` : ''}`);
    },
    arrivals: (date) => hotelOpsApi.getFrontDesk({ type: 'arrivals', date }),
    departures: (date) => hotelOpsApi.getFrontDesk({ type: 'departures', date }),
    inHouse: () => hotelOpsApi.getFrontDesk({ type: 'inhouse' }),

    // Rate Calendar
    getRateCalendar: (days = 14) => request(`/api/business-os/hotel/rate-calendar?days=${days}`),
    upsertRateOverride: (data) => request('/api/business-os/hotel/rate-calendar', { method: 'POST', body: JSON.stringify(data) }),
    // The hotel's own choices: a weekend price or none, rooms for the day or not, and its times.
    // Read: hotel.rates.manage, settings.manage or hotel.front_desk.manage; saved with either of the first two.
    // Only what is sent changes; the answer is { success, settings } as they now stand.
    settings: () => request('/api/business-os/hotel/settings'),
    saveSettings: (data) => request('/api/business-os/hotel/settings', { method: 'PUT', body: JSON.stringify(data) }),
    // The usual price of a night, a weekend night or the day ({ kind: NIGHT | WEEKEND | DAY }), for a room, a type or all.
    setRoomPrice: (data) => request('/api/business-os/hotel/room-price', { method: 'PUT', body: JSON.stringify(data) }),
    deleteRateOverride: (id) => request(`/api/business-os/hotel/rate-calendar/${id}`, { method: 'DELETE' }),
    // Room Block
    blockRoom: (roomId, data) => request(`/api/business-os/hotel/rooms/${roomId}/block`, { method: 'POST', body: JSON.stringify(data) }),
    deleteRoomBlock: (blockId) => request(`/api/business-os/hotel/rooms/block/${blockId}`, { method: 'DELETE' }),
    // Room CRUD
    updateRoom: (id, data) => request(`/api/business-os/hotel/rooms/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    bulkCreateRooms: (data) => request('/api/business-os/hotel/rooms/bulk', { method: 'POST', body: JSON.stringify(data) }),
    // Front Desk extended
    walkIn: (data) => request('/api/business-os/hotel/front-desk/walk-in', { method: 'POST', body: JSON.stringify(data) }),
    moveRoom: (reservationId, data) => request(`/api/business-os/hotel/front-desk/${reservationId}/move-room`, { method: 'POST', body: JSON.stringify(data) }),
    // Housekeeping create
    createTask: (data) => request('/api/business-os/hotel/housekeeping', { method: 'POST', body: JSON.stringify(data) }),
    // { success, templates: { TASK_TYPE: [string] } }
    getHousekeepingTemplates: () => request('/api/business-os/hotel/housekeeping/templates'),
  };
  return hotelOpsApi;
}
export const hotelOpsApi = buildHotelOpsApi((...args) => request(...args));

// The room bill of a checked-in stay (AzamanLTD/AZM-backend#474,
// routes/businessOSStayFolioRoutes.js). Every answer carries the bill as
// { success, data: bill }; refusals are { success, code, message }.
//   bill: hotel.folio.view · charges / chargeTable: hotel.folio.post ·
//   finalize / settleCash: hotel.folio.settle
const stayPath = (reservationId) => `/api/business-os/hotel/stays/${encodeURIComponent(reservationId)}`;
export function roomBillApiFor(businessId) {
  const send = workplaceRequest(request, businessId);
  const post = (id, action, body, headers) => send(`${stayPath(id)}/${action}`, {
    method: 'POST', body: JSON.stringify(body), headers,
  });
  return {
    get: (id) => send(`${stayPath(id)}/bill`),
    open: (id, roomId) => post(id, 'open', { roomId }),
    charge: (id, body, key) => post(id, 'charges/reviewed', body, { 'Idempotency-Key': key }),
    chargeTable: (id, tabId) => post(id, 'charge-table', { tabId }),
    finalize: (id, review) => post(id, 'finalize', review),
    settleCash: (id, body) => post(id, 'settle-cash', body),
  };
}

export const restaurantOpsApi = {
  // Kitchen Display System
  getKitchenOrders: () => request('/api/business-os/restaurant/kds'),
  // The server takes ONE status, or none for the live board (PENDING, HELD,
  // NEW, PREPARING and READY). It has no "all": that is asked for status by status
  // and put together here. The old code dropped the status altogether, so the
  // Served and All tabs showed the cooking queue again. `station` is not a
  // server filter and is not sent.
  kitchenOrders: async (params = {}) => {
    const { status, locationId, limit, businessId } = params;
    // `limit` (1 to 200, newest handed over first) trims the SERVED list only;
    // an older server ignores it and sends them all.
    const ask = (one) => {
      const qs = new URLSearchParams({
        ...(one ? { status: one } : {}), ...(locationId ? { locationId } : {}),
        ...(one === 'SERVED' && Number.isInteger(limit) && limit > 0 ? { limit: String(Math.min(200, limit)) } : {}),
      }).toString();
      return request(`/api/business-os/restaurant/kds${qs ? `?${qs}` : ''}`, atWorkplace(businessId));
    };
    if (status === 'ALL') {
      const boards = await Promise.all(KITCHEN_STATUSES.map(ask));
      const allOrders = boards.flatMap((b) => b?.board?.allOrders || []);
      return { success: true, board: { allOrders } };
    }
    return ask(KITCHEN_STATUSES.includes(status) ? status : null);
  },
  createKitchenOrder: (data) => request('/api/business-os/restaurant/kds', { method: 'POST', body: JSON.stringify(data) }),
  updateOrderStatus: (id, status, businessId, review) => request(`/api/business-os/restaurant/kds/${encodeURIComponent(id)}/status`, { ...atWorkplace(businessId), method: 'PATCH', body: JSON.stringify({ ...review, status }) }),
  bumpKitchenOrder: (id, businessId) => request(`/api/business-os/restaurant/kds/${id}/bump`, { ...atWorkplace(businessId), method: 'POST' }),
  updateItemStatus: (orderId, itemId, status, businessId, review) => request(`/api/business-os/restaurant/kds/${encodeURIComponent(orderId)}/item-status`, { ...atWorkplace(businessId), method: 'PATCH', body: JSON.stringify({ ...review, itemId, status }) }),
  // The server reads `employeeId` (it was sent as `chefId` and ignored).
  assignChef: (orderId, employeeId, businessId, review) => request(`/api/business-os/restaurant/kds/${encodeURIComponent(orderId)}/assign-chef`, { ...atWorkplace(businessId), method: 'POST', body: JSON.stringify({ ...review, employeeId }) }),
  // A ticket that waits for a waiter: yes sends it in, no takes the dish off the tab.
  confirmKitchenOrder: (id, businessId) => request(`/api/business-os/restaurant/kds/${id}/confirm`, { ...atWorkplace(businessId), method: 'POST' }),
  declineKitchenOrder: (id, businessId) => request(`/api/business-os/restaurant/kds/${id}/decline`, { ...atWorkplace(businessId), method: 'POST' }),
  confirmTabKitchen: (dineInTabId) => request('/api/business-os/restaurant/kds/confirm-tab', { method: 'POST', body: JSON.stringify({ dineInTabId }) }),
  // The hold: new tickets queue until it is let go, or until one is released by hand.
  kitchenSettings: (businessId) => request('/api/business-os/restaurant/kitchen/settings', atWorkplace(businessId)),
  setKitchenRouting: (kitchenRouting, businessId) => request('/api/business-os/restaurant/kitchen/settings', { ...atWorkplace(businessId), method: 'PUT', body: JSON.stringify({ kitchenRouting }) }),
  holdKitchen: (on, businessId) => request('/api/business-os/restaurant/kitchen/hold', { ...atWorkplace(businessId), method: 'POST', body: JSON.stringify({ on, ...(on ? {} : { releaseQueued: true }) }) }),
  releaseKitchenOrders: (orderIds, businessId, locationId, expectedUpdatedAt) => request('/api/business-os/restaurant/kitchen/release', { ...atWorkplace(businessId), method: 'POST', body: JSON.stringify({ orderIds, locationId, expectedUpdatedAt }) }),
  getKitchenStats: (businessId) => request('/api/business-os/restaurant/kds/stats', atWorkplace(businessId)),

  // Tables
  getTables: (params) => request(`/api/business-os/restaurant/tables${params?.locationId ? '?locationId=' + params.locationId : ''}`),
  tables: () => restaurantOpsApi.getTables(),  // alias
  updateTableStatus: (id, status) => request(`/api/business-os/restaurant/tables/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  // Table codes (AZM-backend routes/businessOSRoutes.js): { qr: { tableId, label, token, url } }.
  // Replacing a code retires the printed one at once.
  getTableQr: (id) => request(`/api/business-os/restaurant/tables/${encodeURIComponent(id)}/qr`),
  rotateTableQr: (id) => request(`/api/business-os/restaurant/tables/${encodeURIComponent(id)}/qr/rotate`, { method: 'POST', body: '{}' }),
  // Restaurant reports (AZM-backend services/restaurantReportService.js): paid
  // cedi bills only; { report: { covers, turns, sellers, waiters, ... } }.
  getRestaurantReport: ({ from, to, locationId } = {}) => {
    const qs = new URLSearchParams(Object.entries({ from, to, locationId }).filter(([, v]) => v)).toString();
    return request(`/api/dine-in/reports${qs ? `?${qs}` : ''}`);
  },

  // 86'd Items
  get86edItems: (businessId) => request('/api/business-os/restaurant/86ed-items', atWorkplace(businessId)),
  async toggle86({ productId, is86ed, businessId }) {
    if (typeof productId !== 'string' || !productId.trim() || typeof is86ed !== 'boolean') {
      throw new Error('Choose a dish and specify whether it is sold out.');
    }
    const result = await request('/api/business-os/restaurant/toggle-86', {
      ...atWorkplace(businessId),
      method: 'POST', body: JSON.stringify({ productId, is86ed }),
    });
    if (result?.success !== true || result.product?.id !== productId || result.product.isAvailable !== !is86ed) {
      throw new Error('Dish availability unconfirmed. Check the menu before trying again.');
    }
    return result;
  },

  // ── Waitlist (Module 04) ────────────────────────────────────────────────
  // Everyone still to be seated, called or not, oldest first; one branch's (and those of no branch) when named.
  getWaitlist: ({ locationId } = {}) => request(`/api/business-os/restaurant/waitlist${locationId ? `?locationId=${encodeURIComponent(locationId)}` : ''}`),
  addWaitlist: (data) => request('/api/business-os/restaurant/waitlist', { method: 'POST', body: JSON.stringify(data) }),
  // Opens the table for the party (their bill is on their own phone when they have Azaman) and takes them off the list.
  seatWaiting: (id, tableId) => request(`/api/business-os/restaurant/waitlist/${encodeURIComponent(id)}/seat`, { method: 'POST', body: JSON.stringify({ tableId }) }),
  updateWaitlist: (id, data) => request(`/api/business-os/restaurant/waitlist/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  removeWaitlist: (id) => request(`/api/business-os/restaurant/waitlist/${id}`, { method: 'DELETE' }),

  // ── Table metadata / floor plan (Module 04) ───────────────────────────
  updateTableMetadata: (tableId, metadata) => request(`/api/business-os/restaurant/tables/${tableId}/metadata`, { method: 'PATCH', body: JSON.stringify({ metadata }) }),

  // ── Catalog sections (Module 04) ──────────────────────────────────────
  getSections: () => request('/api/business/catalog/sections'),
  createSection: (data) => request('/api/business/catalog/sections', { method: 'POST', body: JSON.stringify(data) }),
  updateSection: (id, data) => request(`/api/business/catalog/sections/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteSection: (id) => request(`/api/business/catalog/sections/${id}`, { method: 'DELETE' }),
  reorderSections: (orderedIds) => request('/api/business-os/restaurant/sections/reorder', { method: 'PATCH', body: JSON.stringify({ orderedIds }) }),
  // The order of every section in one go (the server checks each is the
  // business's and writes them in one transaction): menu or retail right.
  arrangeSections: (orderedIds) => request('/api/business-os/catalog/sections/reorder', { method: 'PATCH', body: JSON.stringify({ orderedIds }) }),
  // The shop's featured shelf, shown first on the store page; at most one.
  featureSection: (id, featured) => request(`/api/business-os/catalog/sections/${id}/featured`, { method: 'PATCH', body: JSON.stringify({ featured }) }),
};

export const transitOpsApi = {
  // Fleet
  getVehicles: (businessId) => request('/api/business-os/transit/fleet', atWorkplace(businessId)),
  fleet: (businessId) => transitOpsApi.getVehicles(businessId),  // alias
  updateVehicleStatus: (id, status) => request(`/api/business-os/transit/vehicles/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  createVehicle: (data) => request('/api/business-os/transit/fleet', { method: 'POST', body: JSON.stringify(data) }),
  // A vehicle's seat grid: { layout, rows, cols, expectedUpdatedAt } (transit.fleet.manage).
  saveSeatMap: (vehicleId, data, businessId) => workplaceRequest(request, businessId)(`/api/business-os/transit/vehicles/${vehicleId}/seat-map`, { method: 'PUT', body: JSON.stringify(data) }),
  // The business's trips (an array, newest first; transit.trips.view).
  trips: (businessId) => request('/api/business-os/transit/trips', atWorkplace(businessId)),

  // Maintenance
  maintenance: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/transit/fleet/maintenance${qs ? `?${qs}` : ''}`);
  },
  createMaintenance: (data) => request('/api/business-os/transit/fleet/maintenance', { method: 'POST', body: JSON.stringify(data) }),
  updateMaintenance: (id, data) => request(`/api/business-os/transit/fleet/maintenance/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  // One record's quotes, decisions and actual cost: both answer { success, journal }. A step is
  // { version, action: QUOTE | APPROVE | DECLINE | COMPLETE, amountGhs?, workshop?, note? }.
  maintenanceJournal: (id) => request(`/api/business-os/transit/fleet/maintenance/${encodeURIComponent(id)}/journal`),
  addToMaintenanceJournal: (id, step) => request(`/api/business-os/transit/fleet/maintenance/${encodeURIComponent(id)}/journal`, { method: 'POST', body: JSON.stringify(step) }),
  // The private receipt of one QUOTE or COMPLETE entry. It is attached once and never replaced:
  // POST (multipart, one `receipt`) answers { success, revision, hasReceipt: true }, GET answers
  // { success, revision, mime, image } with the picture as base64. Neither belongs in any cache.
  // Without a version, the current receipt. An earlier version is answered to the owner only.
  maintenanceReceipt: (id, revision, version = null) => request(`/api/business-os/transit/fleet/maintenance/${encodeURIComponent(id)}/journal/${revision}/receipt${version === null ? '' : `?version=${version}`}`, { cache: 'no-store' }),
  attachMaintenanceReceipt: (id, revision, file) => {
    const body = new FormData();
    body.append('receipt', file, 'receipt'); // the name the file has on this device stays here
    return request(`/api/business-os/transit/fleet/maintenance/${encodeURIComponent(id)}/journal/${revision}/receipt`, { method: 'POST', body, timeoutMs: 120_000 });
  },
  // Owner only. expectedVersion is the version of the receipt that was on the screen; it stays stored.
  correctMaintenanceReceipt: (id, revision, { file, expectedVersion, reason }) => {
    const body = new FormData();
    body.append('receipt', file, 'receipt');
    body.append('expectedVersion', String(expectedVersion));
    body.append('reason', reason);
    return request(`/api/business-os/transit/fleet/maintenance/${encodeURIComponent(id)}/journal/${revision}/receipt/correction`, { method: 'POST', body, timeoutMs: 120_000 });
  },

  // Drivers
  // The roster: { success, roster: [assignments] }. With startDate and endDate (YYYY-MM-DD, both) the
  // server sends only the assignments dated between them; without them it sends every one ever made.
  drivers: (params = {}, businessId) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/transit/drivers${qs ? `?${qs}` : ''}`, atWorkplace(businessId));
  },
  assignDriver: (data) => request('/api/business-os/transit/drivers/assign', { method: 'POST', body: JSON.stringify(data) }),
  updateDriverStatus: (id, status, expectedTripId, businessId) =>
    workplaceRequest(request, businessId)(`/api/business-os/transit/drivers/${encodeURIComponent(id)}/status`, {
      method: 'PATCH', body: JSON.stringify({ status, expectedTripId }),
    }),
  driverSchedule: () => request('/api/business-os/transit/drivers/my-schedule'),

  // Cargo & IROPS
  cargo: (params = {}) => cargoApi.list(params),
  createCargo: (data) => cargoApi.create(data),
  updateCargoStatus: (id, status) => cargoApi.updateStatus(id, status),
  iropsReassign: (data, businessId) => cargoApi.reassign(data, businessId),

  // Manifests
  getManifests: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/transit/manifests${qs ? `?${qs}` : ''}`);
  },
  liveManifest: (tripId) => request(`/api/business-os/transit/manifests/${tripId}`),
  // Board by ID check: { bookingId, azamanId } (transit.manifests.manage).
  boardPassenger: (data) => request('/api/business-os/transit/manifests/board', { method: 'POST', body: JSON.stringify(data) }),
  // Board a ticket sold at the counter by the code on it (transit.manifests.manage). Answers { success, method:
  // 'COUNTER_TICKET', booking: { id, bookingRef, status, tripId, checkedInAt }, seats, buyerName, paidBy }.
  boardTicket: ({ bookingRef, code }) => request('/api/business-os/transit/manifests/board-ticket', { method: 'POST', body: JSON.stringify({ bookingRef, code }) }),

  // Routes — use transit trips endpoint
  routes: () => request('/api/business/transit/trips'),

  // Module 05: Route Templates
  routeTemplates: () => request('/api/business-os/transit/routes'),
  createRouteTemplate: (data) => request('/api/business-os/transit/routes', { method: 'POST', body: JSON.stringify(data) }),
  deleteRouteTemplate: (id) => request(`/api/business-os/transit/routes/${id}`, { method: 'DELETE' }),
  generateTrips: (data) => request('/api/business-os/transit/routes/generate-trips', { method: 'POST', body: JSON.stringify(data) }),

  // Module 05: Trip Cancel
  cancelTrip: (tripId, businessId, cancellationReview) => workplaceRequest(request, businessId)(`/api/business-os/transit/trips/${tripId}/cancel`, { method: 'POST', body: JSON.stringify({ cancellationReview }) }),

  // Ride: the crew taps (boarding, delayed with minutes and a reason, departed, arrived). Every
  // passenger is told by the server; eventId makes a retried tap safe.
  tripStatus: (tripId, body) => request(`/api/business-os/transit/trips/${tripId}/status`, { method: 'POST', body: JSON.stringify(body) }),
  // Ride: an arrived trip's report (seats, app vs counter, boarded, cedis), settling it again
  // (safe to repeat), and its passenger list as CSV text.
  tripReport: (tripId, businessId) => workplaceRequest(request, businessId)(`/api/business-os/transit/trips/${tripId}/report`, { cache: 'no-store' }),
  settleTrip: (tripId) => request(`/api/business-os/transit/trips/${tripId}/settle`, { method: 'POST' }),
  passengerListCsv: (tripId) => request(`/api/business-os/transit/manifests/${tripId}/export`, { asText: true }),

  // Module 05: Maintenance Overdue
  maintenanceOverdue: () => request('/api/business-os/transit/maintenance/overdue'),
};


// ── Transit: Cargo & IROPS ─────────────────────────────────────────────────────
export const cargoApi = {
  limits: () => request('/api/business-os/transit/parcel-limits'),
  saveLimits: (data) => request('/api/business-os/transit/parcel-limits', { method: 'PUT', body: JSON.stringify(data) }),
  declineRequest: (id, reason, at) => request(`/api/business-os/transit/parcel-requests/${encodeURIComponent(id)}/decline`, {
    ...atWorkplace(at), method: 'POST', body: JSON.stringify({ reason }),
  }),
  requests: (tripId, cursor, at) => {
    const params = new URLSearchParams();
    if (tripId) params.set('tripId', tripId);
    if (cursor) params.set('cursor', cursor);
    return request('/api/business-os/transit/parcel-requests' + (params.size ? `?${params}` : ''), atWorkplace(at));
  },
  list: (params = {}, businessId) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/transit/cargo${qs ? `?${qs}` : ''}`, atWorkplace(businessId));
  },
  create: (data, at) => request('/api/business-os/transit/cargo', { ...atWorkplace(at), method: 'POST', body: JSON.stringify(data) }),
  setPrice: (id, priceGhs, at, { expectedTripId, expectedUpdatedAt }) => request(`/api/business-os/transit/cargo/${encodeURIComponent(id)}`, {
    ...atWorkplace(at), method: 'PATCH', body: JSON.stringify({ priceGhs, expectedTripId, expectedUpdatedAt }),
  }),
  openParcel: (id, at, signal) => request(`/api/business-os/transit/cargo/${encodeURIComponent(id)}`, { ...atWorkplace(at), cache: 'no-store', signal }),
  updateStatus: (id, status, reason, at, review) => request(`/api/business-os/transit/cargo/${encodeURIComponent(id)}/status`, { ...atWorkplace(at), method: 'PATCH', body: JSON.stringify({ status, reason, ...review }) }),
  handOver: (id, code, at, review) => request(`/api/business-os/transit/cargo/${encodeURIComponent(id)}/handover`, { ...atWorkplace(at), method: 'POST', body: JSON.stringify({ code, ...review }) }),
  renewCode: (id, at, review) => request(`/api/business-os/transit/cargo/${encodeURIComponent(id)}/code`, { ...atWorkplace(at), method: 'POST', body: JSON.stringify(review ?? {}) }),
  moveToTrip: (parcelIds, tripId, at, review) => request('/api/business-os/transit/cargo/move', { ...atWorkplace(at), method: 'POST', body: JSON.stringify({ ...review, parcelIds, tripId }) }),
  reassign: (data, businessId) => workplaceRequest(request, businessId)('/api/business-os/transit/irops/reassign', { method: 'POST', body: JSON.stringify(data) }),

  // Module 05: Proof of Delivery
  attachProof: (id, url, at, review) => request(`/api/business-os/transit/cargo/${encodeURIComponent(id)}/proof`, { ...atWorkplace(at), method: 'PATCH', body: JSON.stringify({ proofOfDeliveryUrl: url, ...review }) }),
};

// ── Restaurant: Inventory & Recipes ────────────────────────────────────────────
export const inventoryApi = {
  list: () => request('/api/business-os/restaurant/inventory'),
  create: (data) => request('/api/business-os/restaurant/inventory', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/api/business-os/restaurant/inventory/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  // quantity MUST be the exact decimal string typed by the operator (restock
  // fingerprint v2 digests the string itself); idempotencyKey binds retries
  // of the SAME purchase — never reuse it for a different one.
  restock: (id, quantity, idempotencyKey) => request(`/api/business-os/restaurant/inventory/${id}/restock`, { method: 'POST', body: JSON.stringify({ quantity, idempotencyKey }) }),
  // §r40.4 — SERVER-OWNED RESTOCK INTENTS (final-audit P1 redesign): the
  // server mints and owns the durable operation identity; the intent id IS
  // the idempotency key sent with the restock. quantity is the EXACT
  // decimal string typed by the operator (stored and resent verbatim —
  // restock fingerprint v2 digests the string itself).
  createRestockIntent: (itemId, quantity) => request('/api/business-os/restaurant/inventory/restock-intents', { method: 'POST', body: JSON.stringify({ itemId, quantity }) }),
  unresolvedRestockIntents: () => request('/api/business-os/restaurant/inventory/restock-intents'),
  ackRestockIntent: (intentId) => request(`/api/business-os/restaurant/inventory/restock-intents/${intentId}/ack`, { method: 'POST' }),
  cancelRestockIntent: (intentId) => request(`/api/business-os/restaurant/inventory/restock-intents/${intentId}/cancel`, { method: 'POST' }),
  recipes: () => request('/api/business-os/restaurant/recipes'),
  linkIngredient: (productId, data) => request(`/api/business-os/restaurant/recipes/${productId}/link`, { method: 'POST', body: JSON.stringify(data) }),
  unlinkIngredient: (productId, itemId) => request(`/api/business-os/restaurant/recipes/${productId}/link/${itemId}`, { method: 'DELETE' }),
  deductForOrder: (orderId) => request(`/api/business-os/restaurant/inventory/deduct/${orderId}`, { method: 'POST' }),
};


// ── Phase 3 Retail: Suppliers, Purchase Orders, Stock Counts ────────────────
export function retailApiFor(businessId) {
  return buildRetailApi(workplaceRequest(request, businessId));
}

function buildRetailApi(request) {
  const retailApi = {
    // Suppliers
    listSuppliers: () => request('/api/business-os/retail/suppliers'),
    createSupplier: (data) => request('/api/business-os/retail/suppliers', { method: 'POST', body: JSON.stringify(data) }),
    updateSupplier: (id, data) => request(`/api/business-os/retail/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    deleteSupplier: (id) => request(`/api/business-os/retail/suppliers/${id}`, { method: 'DELETE' }),

    // Purchase Orders
    listPurchaseOrders: ({ openBefore } = {}) => request('/api/business-os/retail/purchase-orders'
      + (openBefore ? `?${new URLSearchParams({ openBefore })}` : '')),
    createPurchaseOrder: (data) => request('/api/business-os/retail/purchase-orders', { method: 'POST', body: JSON.stringify(data) }),
    updatePurchaseOrder: (id, data) => request(`/api/business-os/retail/purchase-orders/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),

    // Stock Counts
    listStockCounts: () => request('/api/business-os/retail/stock-counts'),
    createStockCount: (data) => request('/api/business-os/retail/stock-counts', { method: 'POST', body: JSON.stringify(data) }),
    updateStockCountItem: (countId, itemId, data) => request(`/api/business-os/retail/stock-counts/${countId}/items/${itemId}`, { method: 'PATCH', body: JSON.stringify(data) }),
    reconcileStockCount: (id, expectedLines) => request(`/api/business-os/retail/stock-counts/${id}/reconcile`, { method: 'POST', body: JSON.stringify({ expectedLines }) }),

    // Stock history: { type: SALE | RECEIPT | COUNT, productId, limit, cursor }
    stockMovements: (params = {}) => {
      const qs = new URLSearchParams(params).toString();
      return request(`/api/business-os/retail/stock-movements${qs ? `?${qs}` : ''}`);
    },

    lookupReceivedSerial: (serialNumber) => request('/api/business-os/retail/serials/lookup', {
      method: 'POST', body: JSON.stringify({ serialNumber }),
    }),

    stockOverview: ({ q, cursor }) => {
      const params = new URLSearchParams({ q, limit: '25' });
      if (cursor) params.set('cursor', cursor);
      return request('/api/business-os/retail/stock-overview?' + params.toString());
    },

    // Units set aside for orders awaiting handover: { items: [{ id, stockQty, reservedQty }] }
    reservedStock: () => request('/api/business-os/retail/reserved-stock'),

    // Low Stock
    lowStock: () => request('/api/business-os/retail/low-stock'),

    // Product barcode/SKU update
    updateProductBarcode: (productId, data) => request(`/api/business-os/retail/products/${productId}/barcode`, { method: 'PATCH', body: JSON.stringify(data) }),
  };
  return retailApi;
}
export const retailApi = buildRetailApi((...args) => request(...args));
export default marketplaceApi;


// ── MODULE 06: Universal Booking, Orders & Invoicing ────────────────────────
export const bookingOpsApi = {
  // Tax Presets
  taxPresets: () => request('/api/business-os/tax-presets'),
  createTaxPreset: (data) => request('/api/business-os/tax-presets', { method: 'POST', body: JSON.stringify(data) }),
  updateTaxPreset: (id, data) => request(`/api/business-os/tax-presets/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTaxPreset: (id) => request(`/api/business-os/tax-presets/${id}`, { method: 'DELETE' }),

  // Overbooking toggle
  setOverbooking: (allowed) => request('/api/business-os/overbooking', { method: 'PATCH', body: JSON.stringify({ allowed }) }),

  // Reservation Reschedule
  proposeReschedule: (id, data) => request(`/api/business-os/reservations/${id}/propose-reschedule`, { method: 'POST', body: JSON.stringify(data) }),
  respondReschedule: (id, accept) => request(`/api/business-os/reservations/${id}/respond-reschedule`, { method: 'POST', body: JSON.stringify({ accept }) }),

  // Slot Preview
  slotsPreview: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/availability/slots-preview${qs ? '?' + qs : ''}`);
  },

  // Bulk Order Operations
  bulkOrderStatus: (orderIds, status) => request('/api/business-os/orders/bulk-status', { method: 'POST', body: JSON.stringify({ orderIds, status }) }),

  // Order Refund
  refundOrder: (id, reason) => request(`/api/business-os/orders/${id}/refund`, { method: 'POST', body: JSON.stringify({ reason }) }),

  // Invoice Stats
  // Needs the invoices.view right.
  invoiceStats: counted('/api/business-os/invoices/stats', readInvoiceStats),

  // Recurring Invoices (Phase 3)
  listRecurring: () => request('/api/business-os/invoices/recurring'),
  enableRecurring: (invoiceId, interval) => request(`/api/business-os/invoices/${invoiceId}/enable-recurring`, { method: 'POST', body: JSON.stringify({ interval }) }),
  disableRecurring: (invoiceId) => request(`/api/business-os/invoices/${invoiceId}/disable-recurring`, { method: 'POST' }),

  // Booking Dashboard
  bookingDashboard: () => request('/api/business-os/booking/dashboard'),
};

// ── Analytics API ────────────────────────────────────────────────────────────
export const analyticsApi = {
  getCustomer: () => request('/api/business-os/analytics/customer'),
  getOperational: () => request('/api/business-os/analytics/operational'),
};

// ── Module 08: Marketing & Promotions API ──────────────────────────────────
export const marketingApi = {
  // Promotions CRUD
  getPromotions: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/marketing/promotions${qs ? `?${qs}` : ''}`);
  },
  createPromotion: (data) => request('/api/business-os/marketing/promotions', { method: 'POST', body: JSON.stringify(data) }),
  updatePromotion: (id, data) => request(`/api/business-os/marketing/promotions/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deletePromotion: (id) => request(`/api/business-os/marketing/promotions/${id}`, { method: 'DELETE' }),

  // Review management
  respondToReview: (reviewId, response) => request(`/api/business-os/marketing/reviews/${reviewId}/respond`, { method: 'POST', body: JSON.stringify({ response }) }),
  flagReview: (reviewId, reason) => request(`/api/business-os/marketing/reviews/${reviewId}/flag`, { method: 'POST', body: JSON.stringify({ reason }) }),

  // Broadcast to followers
  broadcast: (title, message) => request('/api/business-os/marketing/broadcast', { method: 'POST', body: JSON.stringify({ title, message }) }),
  getFollowers: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/business-os/marketing/followers${qs ? `?${qs}` : ''}`);
  },
  // Past broadcasts (marketing.view or followers.broadcast): { success, broadcasts: [{ id, title, message, recipientCount, sentAt }] }.
  broadcastHistory: () => request('/api/business-os/marketing/broadcast/history'),
};


// ── Phase 2: In-Portal Messaging API (Section 3) ───────────────────────────
export const messagingApi = {
  getConversations: () => request('/api/business-os/messages/conversations'),
  startConversation: (recipientUserId) =>
    request('/api/business-os/messages/conversations', { method: 'POST', body: JSON.stringify({ recipientUserId }) }),
  getMessages: (conversationId) => request(`/api/business-os/messages/${conversationId}`),
  sendMessage: (conversationId, content) =>
    request(`/api/business-os/messages/${conversationId}/send`, { method: 'POST', body: JSON.stringify({ content }) }),
};
