import { workplaceRequest } from './workplaceRequest';
/**
 * Azaman Business Portal — API layer.
 * Access JWTs are held in memory by apiCore; refresh tokens are kept in an
 * HttpOnly backend cookie after business-session bootstrap.
 */

import { request, restoreBusinessSession, logoutBusinessSession, setAccessToken } from './apiCore';
export { request };

export const auth = {
  // `totpToken` goes with it when the server answers SSO_TOTP_REQUIRED.
  login: async (email, password, totpToken) => {
    const session = await request('/api/auth/business-session/login', {
      method: 'POST',
      headers: { 'x-auth-client': 'business-portal' },
      body: JSON.stringify({ email, password, totpToken }),
    });
    if (!session.accessToken) throw new Error('Login failed — Azaman did not sign you in.');
    setAccessToken(session.accessToken);
    return session;
  },
  // Google or Apple: the proof from lib/providerSignIn.js. `password` and
  // `totpToken` go with it when the server asks for them. Opens existing
  // accounts only.
  sso: async ({ provider, idToken, password, totpToken }) => {
    const session = await request('/api/auth/business-session/sso', {
      method: 'POST',
      headers: { 'x-auth-client': 'business-portal' },
      body: JSON.stringify({ provider, idToken, password, totpToken }),
    });
    if (!session.accessToken) throw new Error('Login failed — Azaman did not sign you in.');
    setAccessToken(session.accessToken);
    return session;
  },
  restore: restoreBusinessSession,
  logout: logoutBusinessSession,
};

// ── How this person signs in ─────────────────────────────────────────────────
export const security = {
  signInMethods: () => request('/api/security/sign-in-methods'),
  // Ends every session, this one too, and answers a new one for this page.
  setPassword: async (data) => {
    const answer = await request('/api/security/set-password', {
      method: 'POST',
      headers: { 'x-auth-client': 'business-portal' },
      body: JSON.stringify(data),
    });
    if (answer.accessToken) setAccessToken(answer.accessToken);
    return answer;
  },
  backupCodes: () => request('/api/security/2fa/backup-codes'),
  makeBackupCodes: (token) => request('/api/security/2fa/backup-codes', { method: 'POST', body: JSON.stringify({ token }) }),
};

// ── Business Profile ──────────────────────────────────────────────────────────
export const business = {
  me:       ()      => request('/api/business/me'),
  register: (data)  => request('/api/business/register', { method: 'POST', body: JSON.stringify(data) }),
  update:   (data)  => request('/api/business/profile',  { method: 'PATCH', body: JSON.stringify(data) }),
  getPublic:(bizId) => request(`/api/business/${bizId}`),
};

export function productsFor(businessId) {
  return buildProducts(workplaceRequest(request, businessId));
}

function buildProducts(request) {
  const products = {
    list:   (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business/products${qs ? `?${qs}` : ''}`); },
    get:    (id)   => request(`/api/business/products/${id}`),
    create: (data) => request('/api/business/products', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/business/products/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id)   => request(`/api/business/products/${id}`, { method: 'DELETE' }),
    // Cedi prices, exact 2dp text. `items` is [{ productId, priceGhs, expectedPriceGhs }], at most 200, all or nothing.
    setPriceGhs: (id, data) => request(`/api/business-os/products/${id}/price-ghs`, { method: 'PUT', body: JSON.stringify(data) }),
    bulkPriceGhs: (items) => request('/api/business-os/products/price-ghs/bulk', { method: 'POST', body: JSON.stringify({ items }) }),
    // What a product is, for customers who browse across shops: see lib/subcategories.js.
    subcategories: () => request('/api/business-os/subcategories'),
    suggestSubcategory: ({ name, sectionId, category }) => request(`/api/business-os/products/subcategories/suggest?${new URLSearchParams({
      name, ...(sectionId ? { sectionId } : {}), ...(category ? { category } : {}) })}`),
    unsorted: (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business-os/products/unsorted${qs ? `?${qs}` : ''}`); },
    setSubcategories: (items) => request('/api/business-os/products/subcategories', { method: 'POST', body: JSON.stringify({ items }) }),
  };
  return products;
}
export const products = buildProducts((...args) => request(...args));

export const orders = {
  list:         (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business/orders${qs ? `?${qs}` : ''}`); },
  // The backend clamps `limit` to 50 and pages by `nextCursor`; a single
  // oversized `limit` silently truncates the order surface. `listAll` walks
  // the cursor until the page set is exhausted (bounded by maxPages so a
  // runaway cursor can never loop) and reports honest truncation.
  listAll: async (params = {}, { maxPages = 10, limit = 50 } = {}) => {
    const out = [];
    let cursor = null;
    let total = null;
    for (let page = 0; page < maxPages; page++) {
      const qs = new URLSearchParams({ ...params, limit: String(limit), ...(cursor ? { cursor } : {}) }).toString();
      const result = await request(`/api/business/orders?${qs}`);
      if (!result || !Array.isArray(result.orders)) {
        throw new Error('Unexpected /api/business/orders response shape — expected { orders }.');
      }
      out.push(...result.orders);
      if (typeof result.total === 'number') total = result.total;
      if (!result.hasMore || !result.nextCursor) return { orders: out, total, truncated: false };
      cursor = result.nextCursor;
    }
    return { orders: out, total, truncated: true };
  },
  stats:        ()      => request('/api/business/orders/stats'),
  get:          (id)    => request(`/api/business/orders/${id}`),
  markDelivered:(id, deliveryNotes) => request(`/api/business/orders/${id}/delivered`, { method: 'PATCH', body: JSON.stringify({ deliveryNotes }) }),
};

// Store orders after checkout (backend routes/shopFulfilmentRoutes.js): the
// steps the customer sees, handover by the customer's pickup code, and the
// store's own pickup/delivery switches. The pickup code is never in a read.
export const shopOrders = {
  list:        (view = 'open') => request(`/api/business-os/shop/orders?view=${view === 'done' ? 'done' : 'open'}`),
  moveStage:   (id, stage, expectedCourier = null, expectedDeliveryFeeVersion, businessId) => workplaceRequest(request, businessId)(`/api/business-os/shop/orders/${encodeURIComponent(id)}/stage`, { method: 'POST', body: JSON.stringify(stage === 'OUT_FOR_DELIVERY' ? { stage, expectedCourier, expectedDeliveryFeeVersion } : { stage }) }),
  handOver:    (id, code, collected, businessId) => workplaceRequest(request, businessId)(`/api/business-os/shop/orders/${encodeURIComponent(id)}/handover`, { method: 'POST', body: JSON.stringify({ code, collected: collected === true }) }),
  handOverByQr:(code, collected) => request('/api/business-os/shop/orders/handover', { method: 'POST', body: JSON.stringify({ code, collected: collected === true }) }),
  one:         (id, businessId) => workplaceRequest(request, businessId)(`/api/business-os/shop/orders/${encodeURIComponent(id)}`),
  // `from` is the step on this screen: an order that moved meanwhile answers ORDER_CHANGED.
  stepBack:    (id, from) => request(`/api/business-os/shop/orders/${encodeURIComponent(id)}/stage/back`, { method: 'POST', body: JSON.stringify({ from }) }),
  chooseCourier: (id, courier, previous, expectedDeliveryFeeVersion, businessId) => workplaceRequest(request, businessId)(`/api/business-os/shop/orders/${encodeURIComponent(id)}/courier`, { method: 'POST', body: JSON.stringify({ courier, previous, expectedDeliveryFeeVersion }) }),
  setBranch:   (id, locationId) => request(`/api/business-os/shop/orders/${encodeURIComponent(id)}/branch`, { method: 'POST', body: JSON.stringify({ locationId }) }),
  cancel:      (id, reason) => request(`/api/business-os/shop/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  problems:    (view = 'open') => request(`/api/business-os/shop/problems?view=${view === 'done' ? 'done' : 'open'}`),
  answerProblem: (id, answer) => request(`/api/business-os/shop/problems/${encodeURIComponent(id)}/answer`, { method: 'POST', body: JSON.stringify(answer) }),
  problemGoods:(id, goods) => request(`/api/business-os/shop/problems/${encodeURIComponent(id)}/goods`, { method: 'POST', body: JSON.stringify(goods) }),
  tillProducts:(q) => request(`/api/business-os/pos/products?${new URLSearchParams({ q, limit: '6' })}`),
  // A cash sale taken back, once: { already, order, giveBackGhs, putBack, countByHand }.
  undoSale:    (id, reason, returnedSerialNumbers, businessId) => workplaceRequest(request, businessId)(`/api/business-os/pos/orders/${encodeURIComponent(id)}/undo`, { method: 'POST', body: JSON.stringify({ reason, returnedSerialNumbers }) }),
  settings:    (businessId) => workplaceRequest(request, businessId)('/api/business-os/shop/fulfilment-settings'),
  saveSettings:(options, businessId) => workplaceRequest(request, businessId)('/api/business-os/shop/fulfilment-settings', { method: 'PATCH', body: JSON.stringify(options) }),
};

export const notifications = {
  list:        (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business/notifications${qs ? `?${qs}` : ''}`); },
  unreadCount: ()   => request('/api/business/notifications/unread-count'),
  markRead:    (id) => request(`/api/business/notifications/read/${id}`, { method: 'POST' }),
  markAllRead: ()   => request('/api/business/notifications/read-all', { method: 'POST' }),
};

export const escrow = {
  getForTicket: (ticketId) => request(`/api/escrow/ticket/${ticketId}`),
  satisfy: (escrowId) => request('/api/escrow/satisfy', { method: 'POST', body: JSON.stringify({ escrowId }) }),
  dispute: (escrowId, reason) => request('/api/escrow/dispute', { method: 'POST', body: JSON.stringify({ escrowId, reason }) }),
};

/** One day's orders beside the same day last month. No date is today, chosen by the server. */
export const orderReport = {
  get: (date) => request(`/api/business/order-report${date ? `?date=${encodeURIComponent(date)}` : ''}`),
};

export const analytics = {
  summary: () => request('/api/business/orders/stats'),
  predictive: () => request('/api/business-os/analytics/predictive'),
  // Trailing-30-day customer aggregates. This businessOS endpoint is what the
  // backend authorizes for analytics.view — for owners AND employees (same
  // requirePermission, employment-aware business resolution). Employee-facing
  // KPIs read these server-computed totals; the legacy owner-only orders feed
  // must never be called for an employee account.
  customer30d: () => {
    const start = new Date(); start.setDate(start.getDate() - 30);
    const end = new Date();
    const day = d => d.toISOString().split('T')[0];
    return request(`/api/business-os/analytics/customer?startDate=${day(start)}&endDate=${day(end)}`);
  },
};

export const locations = {
  list: () => request('/api/business/locations'),
  create: (data) => request('/api/business/locations', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/api/business/locations/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id) => request(`/api/business/locations/${id}`, { method: 'DELETE' }),
  // Overnight exceptions can keep a station open after midnight in Ghana.
  getPublic: (bizId) => request(`/api/business/${bizId}/locations?includePreviousDay=1`),
  searchNearby: (params) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business/search/nearby?${qs}`); },
  createTable: (locId, lbl) => request(`/api/business/locations/${locId}/tables`, { method: 'POST', body: JSON.stringify({ label: lbl }) }),
  listTables: (locId) => request(`/api/business/locations/${locId}/tables`),
  deleteTable: (tableId) => request(`/api/business/tables/${tableId}`, { method: 'DELETE' }),
};

export const invoices = {
  list: (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business/invoices${qs ? '?' + qs : ''}`); },
  get: (id) => request(`/api/business/invoices/${id}`),
  create: (data) => request('/api/business/invoices', { method: 'POST', body: JSON.stringify(data) }),
  send: (id) => request(`/api/business/invoices/${id}/send`, { method: 'POST' }),
  email: (id, email) => request(`/api/business/invoices/${id}/email`, { method: 'POST', body: JSON.stringify({ email }) }),
  void: (id) => request(`/api/business/invoices/${id}/void`, { method: 'POST' }),
  // Paid to the shop directly (method CASH | MOMO | BANK), and taking that back.
  markPaid: (id, { method, note }) => request(`/api/business/invoices/${id}/mark-paid`, { method: 'POST', body: JSON.stringify({ method, ...(note ? { note } : {}) }) }),
  undoPaid: (id) => request(`/api/business/invoices/${id}/undo-paid`, { method: 'POST', body: JSON.stringify({}) }),
  // Asks the customer once more, at most once a day.
  remind: (id) => request(`/api/business/invoices/${id}/remind`, { method: 'POST', body: JSON.stringify({}) }),
  // People this shop has dealt with, the latest first; `word` is a name or an AZM ID.
  people: (word = '') => request(`/api/business/invoices/people${word ? `?q=${encodeURIComponent(word)}` : ''}`),
  lookupCustomer: (azamanId) => request(`/api/business/customers/lookup?azamanId=${encodeURIComponent(azamanId)}`),
};

export const reviews = { list: (bizId, params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business/${bizId}/reviews${qs ? '?' + qs : ''}`); } };

export const kyb = {
  status: () => request('/api/business/kyb/status'),
  submit: (documents) => request('/api/business/kyb/submit', { method: 'POST', body: JSON.stringify({ documents }) }),
};

export const businessOS = {
  getPermissionTemplates: () => request('/api/business-os/permission-templates'),
  savePermissionTemplate: (data) => request('/api/business-os/permission-templates', { method: 'POST', body: JSON.stringify(data) }),
  getAuditLog: (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business-os/audit-log${qs ? `?${qs}` : ''}`); },
  getNotificationPrefs: () => request('/api/business-os/notification-preferences'),
  updateNotificationPrefs: (preferences) => request('/api/business-os/notification-preferences', { method: 'PATCH', body: JSON.stringify({ preferences }) }),
  getHoursExceptions: (locationId) => request(`/api/business-os/locations/${locationId}/hours-exceptions`),
  addHoursException: (locationId, data) => request(`/api/business-os/locations/${locationId}/hours-exceptions`, { method: 'POST', body: JSON.stringify(data) }),
  deleteHoursException: (locationId, exceptionId) => request(`/api/business-os/locations/${locationId}/hours-exceptions/${exceptionId}`, { method: 'DELETE' }),
  togglePause: (paused) => request('/api/business-os/pause', { method: 'PATCH', body: JSON.stringify({ paused }) }),
  // The business's look in its portals (businessMeta.portalLook): settings.manage.
  savePortalLook: (look) => request('/api/business-os/portal-look', { method: 'PUT', body: JSON.stringify({ look }) }),
  clearPortalLook: () => request('/api/business-os/portal-look', { method: 'DELETE' }),
};

export const businessOSEmployees = {
  me: () => request('/api/business-os/employees/me'),
  list: (params = {}) => { const qs = new URLSearchParams(params).toString(); return request(`/api/business-os/employees${qs ? `?${qs}` : ''}`); },
  create: (data) => request('/api/business-os/employees', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/api/business-os/employees/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id) => request(`/api/business-os/employees/${id}`, { method: 'DELETE' }),
  setPermissions: (id, permissions, rightsVersion) => request(`/api/business-os/employees/${id}/permissions`, { method: 'POST', body: JSON.stringify({ permissions, rightsVersion }) }),
  // A role change reseeds the permission set, so it has its own authority
  // (employees.permissions); the generic PATCH refuses `role`.
  updateRole: (id, role, rightsVersion) => request(`/api/business-os/employees/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role, rightsVersion }) }),
};

// Private messages between two people of one business (routes/businessOSTeamChatRoutes.js).
// The business is named on every request, so the server never picks another of the person's businesses.
const teamHeaders = (businessId) => ({ 'x-azaman-business': businessId });
const teamMember = (memberId) => `/api/business-os/employees/team/${encodeURIComponent(memberId)}`;
const teamThread = (memberId) => `${teamMember(memberId)}/messages`;
export const teamChat = {
  members: (businessId) => request('/api/business-os/employees/team', { headers: teamHeaders(businessId) }),
  messages: (businessId, memberId) => request(teamThread(memberId), { headers: teamHeaders(businessId) }),
  send: (businessId, memberId, { text, requestId }) => request(teamThread(memberId), {
    method: 'POST', headers: teamHeaders(businessId), body: JSON.stringify({ text, requestId }),
  }),
  // messageId: the newest incoming message shown. It and those before it are read.
  read: (businessId, memberId, messageId) => request(`${teamMember(memberId)}/read`, {
    method: 'POST', headers: teamHeaders(businessId), body: JSON.stringify({ messageId }),
  }),
  // Covers every business the person may write at now, so it names none.
  unread: () => request('/api/business-os/employees/team/unread'),
};
