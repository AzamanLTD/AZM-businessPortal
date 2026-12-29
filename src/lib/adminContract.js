// src/lib/adminContract.js
// =============================================================================
// Admin business-context contract map — which portal routes the server contract
// actually supports while an ADMIN is scoped to a business via
// x-admin-business-id.
//
// This map is for an admin who only looks in. In one of Azaman's own testing
// businesses the server answers an admin as the owner on every route, so the
// gate is not used there (AuthContext actsAsOwner).
//
// Verified against the backend (read-only, no backend change in this PR):
//   • /api/business-os/*  — requirePermission resolves
//     req.adminBusinessScope (middleware/adminBusinessScope.js) and grants
//     impersonating admins resolvedPermissions ['*']  → FULL admin support.
//   • /api/dine-in/*      — dineInController honors req.adminBusinessScope.
//   • /api/direct-messages/* — businessDirectMessageRoutes honors adminScope.
//   • /api/storefront/me/*  — requirePermission('storefront.manage') → supported.
//   • /api/admin/marketplace-businesses* — admin-only listing/detail.
//   • EVERYTHING ELSE resolves the business from the CALLER'S OWN identity
//     (ownership/employment): /api/business/*, /api/marketplace/*,
//     /api/reservations/*, /api/escrow/*, /api/ad-posts/*, /api/showcases/*,
//     /api/follows/*, /api/marketplace-seat-map/*, /api/payout-destinations/*,
//     /api/storefront/:businessProfileId/* (public render paths excepted).
//     For a scoped admin these fail closed (403/empty-of-the-admin's-own) —
//     they are OWNER-ONLY surfaces and must be refused honestly in admin view,
//     never presented as fake empty success.
//
// Levels:
//   'supported'  — every data call on the route is admin-capable.
//   'mixed'      — the page mixes admin-capable and owner-only surfaces; the
//                  gate renders an honest limitation banner naming the
//                  owner-only surfaces, and the page still renders its
//                  admin-capable parts.
//   'owner-only' — no admin-capable data; the gate refuses the whole route
//                  with an honest explanation.
//   'mock-only'  — the page has no live backend at all (client-side state
//                  only); it must stay mock-only until the separate backend
//                  security task lands.
// =============================================================================

export const ADMIN_ROUTE_CONTRACT = {
  // ── Fully supported (Business OS / dine-in / direct messages / storefront) ──
  '/admin-marketplace': { level: 'supported' }, // the admin landing surface itself
  '/seat-map': { level: 'supported' },          // pure redirect to /transit — renders no data
  '/messages': { level: 'supported' },
  // The tabs are dine-in routes (admin-capable); the menu on the page is the
  // product catalog, which the server finds by its caller and refuses an
  // admin (checked against the server, 30 Nov).
  '/dine-in': { level: 'mixed', ownerOnly: ['menu (product catalog)'] },
  // Business groups count the CALLER's own businesses: an admin gets zeros.
  '/groups': { level: 'owner-only' },
  '/employees': { level: 'supported' },
  '/scheduling': { level: 'supported' },
  '/payroll': { level: 'supported' },
  '/time-off': { level: 'supported' },
  // Messaging config is found by the caller's ownership on main: an admin
  // sees "not connected". Back to supported once the server reads the
  // scoped business (backend batch, fault C2).
  '/settings/messaging': { level: 'owner-only' },
  // The business's look is kept on the server (businessMeta.portalLook, read with the
  // profile, saved with PUT and DELETE /api/business-os/portal-look: settings.manage);
  // the page shows it to an admin looking in but locks it. Light or dark, movement and
  // the menu are each person's own and stay on their device.
  '/settings/appearance': { level: 'supported' },
  '/hotel-rooms': { level: 'supported' },
  '/hotel-housekeeping': { level: 'supported' },
  '/fuel-board': { level: 'supported' },
  '/guests': { level: 'supported' },
  '/storefront': { level: 'supported' },
  '/storefront/analytics': { level: 'supported' },
  // Every Presence route is /api/business-os/presence (requirePermission), which
  // answers an admin scoped to the business; the location list falls back to
  // present-now for them. A read-only admin role is refused changes by the
  // server, and the page shows its refusal as said.
  '/presence/beacons': { level: 'supported' },

  // ── Mixed (admin-capable + owner-only surfaces on the same page) ────────────
  // Reservation, check-in, review and invoice counts answer an admin scoped
  // to the business (routes/businessRoutes.js actingFor, requirePermission);
  // the order feed and the trip list are still found by the owner.
  '/': {
    level: 'mixed',
    ownerOnly: ['legacy order feed', 'trip list'],
  },
  '/analytics': {
    level: 'mixed',
    ownerOnly: ['order history feed'],
  },
  '/finance': {
    level: 'mixed',
    ownerOnly: ['payout destinations'],
  },
  '/finance/pnl': { level: 'mixed', ownerOnly: ['payout destinations'] },
  '/finance/expenses': { level: 'mixed', ownerOnly: ['payout destinations'] },
  '/finance/payouts': { level: 'mixed', ownerOnly: ['payout destinations'] },
  '/finance/disputes': { level: 'mixed', ownerOnly: ['payout destinations'] },
  // Fleet, drivers and manifests read only Business OS routes, which an admin
  // looking in is answered (checked 30 Nov against main).
  '/transit-fleet': { level: 'supported' },
  '/transit-drivers': { level: 'supported' },
  '/transit-counter': { level: 'owner-only' },
  '/transit-manifests': { level: 'supported' },
  '/transit-cargo': { level: 'mixed', ownerOnly: ['legacy trips', 'seat maps'] },
  '/transit': { level: 'mixed', ownerOnly: ['legacy trips', 'seat maps'] },
  // The kitchen and stock pages no longer read the owner's product catalog.
  '/restaurant-kitchen': { level: 'supported' },
  '/restaurant-inventory': { level: 'supported' },
  '/restaurant-tables': { level: 'mixed', ownerOnly: ['locations', 'tables'] },
  // The switches are the owner's own profile; the codes and reports are
  // Business OS / dine-in routes.
  '/restaurant-table-codes': { level: 'mixed', ownerOnly: ['dine-in switches'] },
  '/restaurant-reports': { level: 'supported' },
  '/table-bookings': { level: 'mixed', ownerOnly: ['locations'] },
  '/retail-inventory': { level: 'mixed', ownerOnly: ['product catalog'] },
  '/pos': { level: 'mixed', ownerOnly: ['product catalog'] },
  // GET /api/business/order-report resolves the scoped business (services/businessActor).
  '/order-report': { level: 'supported' },
  '/orders': { level: 'mixed', ownerOnly: ['legacy order feed'] },
  '/orders/:id': { level: 'mixed', ownerOnly: ['legacy order feed'] },
  '/invoices': { level: 'mixed', ownerOnly: ['legacy invoice feed', 'customer lookup', 'locations'] },
  '/products': { level: 'mixed', ownerOnly: ['product catalog', 'locations'] },
  '/reservations': { level: 'mixed', ownerOnly: ['locations', 'tables'] },
  // Promotions, followers and broadcast history answer an admin; ads and the
  // business profile are the owner's.
  '/marketing': { level: 'mixed', ownerOnly: ['ads', 'business profile'] },
  '/marketing/web-ordering': { level: 'mixed', ownerOnly: ['business profile'] },
  '/storefront/experience': { level: 'mixed', ownerOnly: ['product catalog', 'legacy trips'] },
  '/hotel-front-desk': { level: 'mixed', ownerOnly: ['legacy reservation mutations'] },

  // ── Owner-only (no admin-capable data; refuse the route) ───────────────────
  '/checkin': { level: 'owner-only' },
  '/hotel-event-entry': { level: 'owner-only' },
  // A hotel's stay terms: GET /api/reservations/policy/checkin and
  // /policy/penalties find the business by the caller and answer an admin
  // "Business profile not found." (checked against the server, 30 Nov).
  '/settings/stays': { level: 'owner-only' },
  // Rewards: the server's routes name the business in the address and would answer an admin looking in,
  // but the till and the vouchers are the business's own to act on, so the portal does not offer them
  // in admin view.
  '/marketing/rewards': { level: 'owner-only' },
  // Pairing a phone sends its scans to the portal user who showed the code;
  // an admin looking in has no phone to pair.
  '/settings/devices': { level: 'owner-only' },
  '/notifications': { level: 'owner-only' },
  // Team messages belong to the two people in them: the server refuses an admin
  // looking in (routes/businessOSTeamChatRoutes.js, TEAM_CHAT_PRIVATE).
  '/team-chat': { level: 'owner-only', reason: 'Team messages are private to the people in them. An admin looking in cannot read or send them.' },
  // Whether money reached the shop is the shop's own word (outsidePayments/people.js): an admin looking in is refused.
  '/payments': { level: 'owner-only', reason: 'Only the business can say whether money reached it. An admin looking in cannot answer.' },
  '/payments/:kind/:id': { level: 'owner-only', reason: 'Only the business can say whether money reached it. An admin looking in cannot answer.' },
  '/settings': { level: 'owner-only' },
  '/showcase': { level: 'owner-only' },
  '/onboarding': { level: 'owner-only' },
  '/kyb': { level: 'owner-only' },
  '/locations': { level: 'owner-only' },
  // The review feed, its counts and replies are on /api/business-os and
  // /api/business/reviews/stats (requirePermission): an admin looking in is
  // answered for the scoped business (checked against the server, 30 Nov).
  '/reviews': { level: 'supported' },

  // ── Mock-only (no live backend; stays a preview until the separate
  //    backend security task for developer API keys/webhooks lands) ──────────
  '/settings/developer': { level: 'mock-only' },
};

// Explicit 'unverified' state: a route NOT in the map has never been checked
// against the actual backend admin contract. It FAILS CLOSED in admin view —
// never silently treated as 'supported' — with an explanation that the route
// is not yet certified for cross-business viewing.
export const UNVERIFIED_ROUTE_CONTRACT = Object.freeze({ level: 'unverified' });

/** Resolve the admin contract for a pathname against the map (supports
 *  '/orders/:id'-style params). Unknown/missing pathnames resolve to the
 *  explicit unverified state — the map is the record, and anything outside
 *  it must be certified before it renders in admin view. */
export function adminContractFor(pathname) {
  if (!pathname) return UNVERIFIED_ROUTE_CONTRACT;
  const exact = ADMIN_ROUTE_CONTRACT[pathname];
  if (exact) return exact;
  const segments = pathname.split('/').filter(Boolean);
  for (const [route, contract] of Object.entries(ADMIN_ROUTE_CONTRACT)) {
    const patSegs = route.split('/').filter(Boolean);
    if (patSegs.length !== segments.length) continue;
    const match = patSegs.every((s, i) => s.startsWith(':') || s === segments[i]);
    if (match) return contract;
  }
  return UNVERIFIED_ROUTE_CONTRACT;
}

/** True when the route can render ANY admin-capable business data. */
export function adminRouteRenderable(contract) {
  return contract?.level === 'supported' || contract?.level === 'mixed';
}
