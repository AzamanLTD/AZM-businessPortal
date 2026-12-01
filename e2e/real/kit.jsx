// e2e/real/kit.jsx
// =============================================================================
// Mount a real page of the portal, as the desk lays it in a sheet, for a
// person signed in to the real backend, and read what happened.
//
// The page is mounted the way the page tests mount pages (QueryClientProvider,
// AuthContext, MemoryRouter, LazyMotion), with the route's own gates (the
// permission gate, the business-type guard, admin view's contract gate) and
// nothing of the portal's API client mocked: every request goes to the server.
// =============================================================================

import React from 'react';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';
import { expect } from 'vitest';

import { AuthContext } from '@/lib/AuthContext';
import { setAccessToken } from '@/lib/apiCore';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { renderBusinessPage } from '@/App';
import AdminContractGate from '@/components/AdminContractGate';
import AdminContextBanner from '@/components/AdminContextBanner';
import BusinessMovedNotice from '@/components/BusinessMovedNotice';
import { SectionBoundary } from '@/components/ErrorBoundary';
import { ADMIN, OWNERS, mustApi, ownerOf, recall, session } from './accounts.js';

export const ledger = () => globalThis.__ledger;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Who is looking ───────────────────────────────────────────────────────────

/** The portal's auth state for a signed-in owner or member of staff: what AuthContext holds after login. */
async function personContext(s) {
  const me = await mustApi(s, 'GET', '/api/business/me');
  const user = { ...s.user, id: s.claims.id, username: s.claims.username, role: s.claims.role };
  return {
    user, bizProfile: me.business, access: me.access,
    isAdmin: false, isAdminView: false, isOwner: me.business.userId === user.id,
    adminBusinesses: [], selectedBusinessId: null, switching: null, switchError: null,
    selectBusiness: async () => ({ ok: false }), clearSwitchError: () => {}, refreshProfile: async () => me,
    token: s.token,
  };
}

/** The owner of the business of this category (accounts.js OWNERS). */
export async function asOwner(category) {
  const { session: s } = await ownerOf(category);
  return { who: 'owner', ...(await personContext(s)) };
}

/** A member of staff (accounts.js STAFF / WITHOUT). */
export async function asStaff(person) {
  const s = await session(person);
  return { who: person.key, ...(await personContext(s)) };
}

/** An admin looking in on a business (x-admin-business-id, as AuthContext.selectBusiness commits it). */
export async function asAdmin(category) {
  const s = await session(ADMIN);
  const biz = recall('businesses')[category];
  const data = await mustApi(s, 'GET', `/api/admin/marketplace-businesses/${biz.id}`);
  const user = { ...s.user, id: s.claims.id, username: s.claims.username, role: s.claims.role };
  return {
    who: 'admin', user, bizProfile: data.business,
    isAdmin: true, isAdminView: true, isOwner: false,
    adminBusinesses: [], selectedBusinessId: biz.id, switching: null, switchError: null,
    selectBusiness: async () => ({ ok: false }), clearSwitchError: () => {}, refreshProfile: async () => data,
    token: s.token,
  };
}

// ── Mounting ─────────────────────────────────────────────────────────────────

function Sheet() {
  const location = useLocation();
  return (
    <SectionBoundary label="This page" resetKey={location.pathname}>
      <AdminContractGate route={location.pathname}>
        <AdminContextBanner />
        <BusinessMovedNotice />
        {renderBusinessPage(location)}
      </AdminContractGate>
    </SectionBoundary>
  );
}

let client = null;

/** Mount the page at `path` for `ctx` (asOwner / asStaff / asAdmin) and wait until it has settled. */
export async function openPage(path, ctx) {
  cleanup();
  setAccessToken(ctx.token);
  try {
    if (ctx.isAdminView) localStorage.setItem('admin_selected_biz', ctx.selectedBusinessId);
    else localStorage.removeItem('admin_selected_biz');
  } catch { /* none */ }
  invalidatePermissionCache();
  ledger().requests.length = 0;
  // The quiet settle() waits for starts now, not at the last page's last
  // answer: a page whose first request starts a moment after it mounts (its
  // code already loaded, the request sent from an effect) is still waited for.
  ledger().lastChange = Date.now();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={ctx}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter initialEntries={[path]}>
            <Sheet />
          </MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  await settle();
  return view;
}

/** Wait until no request is in flight and nothing has been asked for a while. */
export async function settle({ quiet = 700, max = 45_000 } = {}) {
  const start = Date.now();
  await sleep(50);
  for (;;) {
    const l = ledger();
    // A page whose code is still arriving shows the sheet's loading skeleton.
    const arriving = Boolean(document.querySelector('[role="status"][aria-label="Loading"]'));
    if (arriving) l.lastChange = Date.now();
    const busy = arriving || l.inflight > 0 || (client && (client.isFetching() > 0 || client.isMutating() > 0));
    if (!busy && Date.now() - l.lastChange >= quiet) return;
    if (Date.now() - start > max) {
      const pending = l.requests.filter((r) => r.status === null).map((r) => `${r.method} ${r.path}`);
      throw new Error(`The page did not settle in ${max / 1000}s. Still waiting on: ${pending.join(', ') || '(nothing in flight; queries still fetching)'}`);
    }
    await sleep(60);
  }
}

// ── Reading what happened ────────────────────────────────────────────────────

export const requests = () => ledger().requests.slice();
export const asked = (method, pattern) => requests().filter((r) => r.method === method && pattern.test(r.path));
export const answered = (method, pattern) => asked(method, pattern).find((r) => r.status >= 200 && r.status < 300)?.answer;
export const pageText = () => document.body.textContent.replace(/\s+/g, ' ');

/**
 * Server answers that are wrong on the server (reported, with file:line), and
 * that a page may meet. A request matching one is not the page's fault; the
 * page must still say the figure could not be loaded.
 */
export const KNOWN_SERVER_FAULTS = [];

/**
 * A 404 that is the route's way of saying "there is none", which a page
 * reads as such: not a request left unanswered.
 */
export const NONE_ANSWERS = [
  // GET /api/storefront/:businessProfileId/render (public): a business that
  // has not published its storefront answers 404 "Storefront not available."
  { method: 'GET', pattern: /^\/api\/storefront\/[^/]+\/render$/, status: 404 },
];

const faultFor = (r) => KNOWN_SERVER_FAULTS.find((f) => f.method === r.method && f.pattern.test(r.path) && (!f.status || f.status === r.status));
const noneFor = (r) => NONE_ANSWERS.some((f) => f.method === r.method && f.pattern.test(r.path) && f.status === r.status);
export const serverFaultsSeen = [];

// What a page says when it cannot show something, in this portal's words.
export const SAYS_FAILURE = /could not be loaded|couldn't be loaded|could not load|you do not have|no access to|not available in admin view|not shown in admin view|not open to you|not yours|only the owner|refused|isn't available|is not available|not allowed|permission|ask the owner|ask the business owner|try again/i;

/**
 * The page's requests were all answered (no 404, no 5xx, no network error),
 * it did not crash, and wherever it was refused it says so. Returns the
 * refused requests.
 */
export function expectHonestPage(label) {
  const text = pageText();
  const all = requests();
  const broken = [];
  for (const r of all) {
    const bad = r.status === 'ERR' || r.status === null || r.status === 404 || r.status === 429 || r.status >= 500;
    if (!bad || noneFor(r)) continue;
    const known = faultFor(r);
    if (known) { serverFaultsSeen.push({ label, request: `${r.status} ${r.method} ${r.path}`, fault: known.why }); continue; }
    broken.push(`${r.status} ${r.method} ${r.path}${r.answer?.message ? ` (${r.answer.message})` : ''}`);
  }
  expect(broken, `${label}: requests not answered`).toEqual([]);
  expect(text, `${label}: the page crashed`).not.toMatch(/Something went wrong|This page couldn't load/);
  expect(text, `${label}: a value the server never sent`).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]|Invalid Date/);
  const refused = all.filter((r) => r.status === 403 || r.status === 401 || (r.status >= 400 && faultFor(r)));
  if (refused.length) {
    expect(text, `${label}: refused (${refused.map((r) => `${r.status} ${r.method} ${r.path}`).join(', ')}) but the page does not say so`).toMatch(SAYS_FAILURE);
  }
  // Every request answered, yet the page says something could not be
  // loaded: one of its readers refused a real answer (a reader or a
  // stand-in written to the wrong shape).
  const failedAny = all.some((r) => typeof r.status !== 'number' || (r.status >= 400 && !noneFor(r)));
  if (!failedAny) {
    expect(text, `${label}: every request was answered, but the page says something could not be loaded`).not.toMatch(/could not be loaded|couldn't be loaded|could not load/i);
  }
  return refused;
}

/** Each of these values, taken from the server's answer, is on the page. */
export function expectShown(label, values) {
  const text = pageText();
  const missing = values.filter((v) => v != null && v !== '' && !text.includes(String(v)));
  expect(missing, `${label}: the server's values are not on the page`).toEqual([]);
}

export { OWNERS, ADMIN };
