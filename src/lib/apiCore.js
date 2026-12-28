/**
 * Shared request core for the Business Portal API layer.
 * Access JWTs live only in memory. The refresh token is kept by the backend
 * in an HttpOnly cookie after the one-time business-session bootstrap.
 */

import { disconnectSocket, updateSocketToken } from './socket';

const BASE_URL = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://azm-backend-9o0b.onrender.com' : 'http://localhost:3000');
const REQUEST_TIMEOUT_MS = 30_000;
let accessToken = null;
let refreshPromise = null;

// Explicit sign-in or sign-out starts a different session. Renewal keeps it.
let generation = 0;
let rotation = 0;
let pendingLogout = null;
// A failed logout can leave the HttpOnly cookie intact across a reload.
// Only an explicit sign-in can allow cookie restoration again.
const SIGNED_OUT = 'biz_signed_out';
function contextChanged() {
  return Object.assign(new Error('Your session or business changed. Check the current page before trying again.'), {
    code: 'REQUEST_CONTEXT_CHANGED',
  });
}
function beginSession() {
  generation += 1;
  refreshPromise = null;
}
export function setAccessToken(token) {
  beginSession();
  if (token) localStorage.removeItem(SIGNED_OUT);
  applyToken(token);
}
function applyToken(token) {
  rotation += 1;
  accessToken = token || null;
  if (accessToken) updateSocketToken(accessToken);
}
export function getAccessToken() { return accessToken; }
export function clearAccessToken() {
  beginSession();
  accessToken = null;
  disconnectSocket();
}

// options.timeoutMs: a longer wait for a call that sends a file over a slow connection.
async function fetchWithTimeout(url, { timeoutMs = REQUEST_TIMEOUT_MS, ...options }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function refreshSession() {
  if (localStorage.getItem(SIGNED_OUT)) throw contextChanged();
  if (!refreshPromise) {
    const started = generation;
    refreshPromise = fetchWithTimeout(`${BASE_URL}/api/auth/business-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (generation !== started || localStorage.getItem(SIGNED_OUT)) throw contextChanged();
        if (!res.ok || !data.accessToken) {
          throw Object.assign(new Error('Session refresh failed'), { statusCode: res.status });
        }
        applyToken(data.accessToken);
        return data;
      })
      .finally(() => { if (generation === started) refreshPromise = null; });
  }
  return refreshPromise;
}

export function restoreBusinessSession() { return refreshSession(); }

export async function logoutBusinessSession() {
  // Retire the old session immediately. A late logout response must never
  // clear a newer login. The logout endpoint uses the session cookie.
  clearAccessToken();
  localStorage.setItem(SIGNED_OUT, '1');
  const revocation = fetchWithTimeout(`${BASE_URL}/api/auth/business-session/logout`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
  });
  pendingLogout = revocation;
  try {
    const response = await revocation;
    if (!response.ok) throw new Error('Sign-out was not confirmed.');
  } finally {
    if (pendingLogout === revocation) pendingLogout = null;
  }
}

import { invalidatePermissionCache } from './permissionCache';

/** Whether a refusal names the right it wanted (middleware/requirePermission.js: requiredPermission, "Required: x"). */
export function namesARight(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.requiredPermission != null && data.requiredPermission !== '') return true;
  return typeof data.message === 'string' && /\bRequired:\s*[a-z_]+\.[a-z_.]+/i.test(data.message);
}

// A 401 that asks for a second factor is not an expired session: the backend
// answers 401 for an action-bound step-up challenge (STEP_UP_REQUIRED), a
// missing or wrong authenticator code or password, and from the step-up grant
// route itself. Signing the person out there would lose their work (a payroll
// run, a refund) for a typo. Those reach the caller as a typed error instead.
const SECOND_FACTOR_CODES = new Set([
  'STEP_UP_REQUIRED', '2FA_REQUIRED', 'PASSWORD_REQUIRED', 'TOTP_INVALID', 'TOTP_REPLAYED',
  // Setting a password asks for a fresh Google or Apple sign-in.
  'REAUTH_REQUIRED', 'REAUTH_FAILED', 'REAUTH_STALE',
  // Changing where customers pay asks for the owner's PIN or password.
  'PASSWORD_INVALID', 'PIN_INVALID',
]);
// Its wrong authenticator code comes back as a 401 without a code of its own.
const OWNER_PROOF = /^\/api\/external-payments\/shop\/business\/[^/]+\/method$/;
export function asksSecondFactor(path, status, data) {
  if (status !== 401) return false;
  if (String(path || '').startsWith('/api/step-up/')) return true;
  if (OWNER_PROOF.test(String(path || '')) && !data?.code && /authenticator/i.test(data?.message || '')) return true;
  return Boolean(data && SECOND_FACTOR_CODES.has(data.code));
}

export async function request(path, options = {}) {
  const isLoginCall = path.startsWith('/api/auth/login');
  const isSessionCall = path.startsWith('/api/auth/business-session');

  // Let the old Set-Cookie response finish before establishing a new cookie.
  if (pendingLogout && ['/api/auth/business-session/login', '/api/auth/business-session/sso'].includes(path)) {
    await pendingLogout.catch(() => {});
  }
  const started = generation;
  const adminBizId = localStorage.getItem('admin_selected_biz');
  function checkContext() {
    if (generation !== started || adminBizId !== localStorage.getItem('admin_selected_biz')) {
      throw contextChanged();
    }
  }

  async function send(token) {
    // Preserve caller headers for non-security concerns, but make authentication
    // and business selection authoritative. A caller must not be able to
    // accidentally replace the live JWT or selected business context.
    const headers = new Headers(options.headers || {});
    const isFormDataBody = typeof FormData !== 'undefined' && options.body instanceof FormData;
    if (isFormDataBody) {
      // The browser must generate multipart/form-data with its boundary. A
      // manually supplied Content-Type makes the upload body unparsable.
      headers.delete('Content-Type');
    } else if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) headers.set('Authorization', `Bearer ${token}`);
    else headers.delete('Authorization');
    if (adminBizId) headers.set('x-admin-business-id', adminBizId);
    else headers.delete('x-admin-business-id');

    return fetchWithTimeout(`${BASE_URL}${path}`, {
      ...options,
      credentials: 'include',
      headers,
    });
  }

  // options.asText: a file (a CSV export). An OK answer is returned as text;
  // a refusal is still read as the server's JSON error.
  // options.asBlob: the same for a picture.
  const read = (r) => (options.asBlob && r.ok
    ? r.blob().then((blob) => ({ blob }))
    : options.asText && r.ok
    ? r.text().then((text) => ({ text }))
    : r.json().catch(() => ({ message: r.statusText })));
  let sentAt = rotation;
  let res = await send(accessToken);
  let data = await read(res);
  checkContext();
  const secondFactor = asksSecondFactor(path, res.status, data);
  if (res.status === 401 && !isLoginCall && !isSessionCall && accessToken && !secondFactor) {
    let renewed = sentAt !== rotation;
    try {
      if (!renewed) await refreshSession();
      renewed = true;
    } catch (error) {
      checkContext();
      if (![401, 403].includes(error.statusCode)) throw error;
    }
    checkContext();
    if (renewed && accessToken) {
      sentAt = rotation;
      res = await send(accessToken);
      data = await read(res);
      checkContext();
    }
  }

  if (!res.ok) {
    const msg = data.message || data.error || 'Request failed';
    if (asksSecondFactor(path, res.status, data)) {
      const err = new Error(msg);
      err.statusCode = 401;
      if (data.code) err.code = data.code;
      err.secondFactor = true;
      // A step-up challenge carries what to earn a grant for; the caller
      // echoes it to POST /api/step-up/grant, then retries with the grant in
      // the x-step-up-grant header.
      if (data.code === 'STEP_UP_REQUIRED') {
        err.stepUp = { actionType: data.actionType, actionDigest: data.actionDigest, action: data.action };
      }
      throw err;
    }
    if (res.status === 401 && !isLoginCall && !isSessionCall) {
      if (rotation !== sentAt) throw contextChanged();
      clearAccessToken();
      localStorage.removeItem('biz_user');
      if (window.location.pathname !== '/') window.location.replace('/');
      const err = new Error('Session expired');
      err.statusCode = 401;
      if (data.code) err.code = data.code;
      throw err;
    }
    const err = new Error(msg);
    // Preserve the server error contract for every non-2xx response. Callers
    // use statusCode/code for optimistic-concurrency conflicts and other typed
    // recovery paths; dropping them turns recoverable server responses into
    // generic failures.
    err.statusCode = res.status;
    if (data.code) err.code = data.code;
    if (data.productId) err.productId = data.productId; // the one line of many that was refused
    if (data.triesLeft !== undefined) err.triesLeft = data.triesLeft; // a parcel's code typed wrong
    if (data.requiredPermission !== undefined) err.requiredPermission = data.requiredPermission;
    // A 403 that names a right (requirePermission's refusal) proves the
    // cached permission view is stale (revoked role/permission). Invalidate
    // it so usePermission asks the server for the real set once. Other 403s
    // (business not verified, owner-only, admin view) say nothing about the
    // person's rights and do not cost a request.
    if (res.status === 403 && namesARight(data)) invalidatePermissionCache();
    if (res.status === 402) {
      err.violations = data.violations; err.tier = data.tier; err.stakedBalance = data.stakedBalance;
    }
    throw err;
  }
  if (options.asBlob) return data.blob;
  return options.asText ? data.text : data;
}
