// src/hooks/usePermission.js
// =============================================================================
// AZM Business Portal — Permission Hook
//
// Resolves the current user's effective permission set for the active
// business — a CACHE of the backend contract, never an authority. The
// backend's requirePermission() remains the sole enforcement point; this hook
// only mirrors it so the UI can honestly reflect what the server allows.
//
//   • Owners and admins hold ['*'] (authority derives from ownership/admin).
//   • Employees get the backend-resolved effectivePermissions from
//     /api/business-os/employees/me — the exact set requirePermission()
//     enforces (stored-set authoritative; r26/P0-6).
//   • status: 'resolved' (the set is known, possibly empty) or
//     'unavailable' (permission info could not be fetched — network/5xx).
//     Consumers must treat 'unavailable' as UNKNOWN, never as a refusal:
//     retain the last confirmed answer, if any, for that exact key.
//
// One answer for the whole portal: the set is a single react-query entry
// (one key per business and person), so however many components ask, the
// server is asked once. It is asked again only
//   • on focus, tab return, remount or reconnect for a stale answer
//     (one request per focus, not one per component), and
//   • when the server refuses something with a 403 that names a right
//     (apiCore signals it through permissionCache.js), so a mid-session role
//     downgrade converges the UI back to the server's truth.
// The server rate-limits; a request per component per focus was too many.
// =============================================================================

import { useCallback, useContext, useEffect } from 'react';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { request } from '@/lib/api';
import { invalidatePermissionCache, onPermissionsInvalidated } from '@/lib/permissionCache';

// A few older business-portal consumers used the pre-template dine-in names.
// Keep those call sites compatible while the backend enforces the canonical
// permission key from permissionTemplates.js.
const PERMISSION_ALIASES = {
  'dinein.manage': 'restaurant.dinein.manage',
  'dinein.view': 'restaurant.dinein.manage',
};

export const RIGHTS_KEY = 'business-rights';
const STALE_MS = 30_000;
const ALL = Object.freeze(['*']);
const NONE = Object.freeze([]);

/** The react-query key of one person's rights in one business. */
export const rightsKey = (bizId, userId) => [RIGHTS_KEY, bizId || 'none', userId];

async function fetchRights(bizId, userId) {
  const data = await request('/api/business-os/employees/me',
    bizId ? { headers: { 'x-azaman-business': bizId } } : {});

  // Definitive server answer: this account is not an active employee of any
  // business → no permissions.
  if (!data?.employee) return NONE;
  const emp = data.employee;
  if ((bizId && emp.businessProfileId != null && emp.businessProfileId !== bizId)
      || (emp.userId != null && emp.userId !== userId)
      || (emp.status != null && emp.status !== 'ACTIVE')) return NONE;
  // r26/P0-6: the backend returns effectivePermissions — the exact set
  // requirePermission() enforces. Prefer it; fall back to the stored set only
  // for older backend builds.
  const effective = emp.effectivePermissions || emp.permissions || [];
  // A job title is not proof of ownership. Only the authenticated owner
  // or a wildcard in the actual grant can open every permission-gated page.
  if (!Array.isArray(effective)) return NONE;
  const rights = effective.includes('*') ? ALL : effective;
  // A cashier may have authority at a single outlet, but no right to manage
  // orders for the business. Never add that broader permission to this set.
  return typeof emp.canUseTill === 'boolean' ? { rights, canUseTill: emp.canUseTill } : rights;
}

// Pages are always inside the app's QueryClientProvider; a component rendered
// on its own (a test, a harness) gets this client instead of a crash. A
// permission invalidation clears it, so nothing carries over between renders.
let fallbackClient = null;
const fallback = () => {
  if (!fallbackClient) fallbackClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return fallbackClient;
};
onPermissionsInvalidated(() => { fallbackClient?.removeQueries({ queryKey: [RIGHTS_KEY], type: 'inactive' }); });

// One focus listener and one invalidation listener per query client, however
// many components use the hook (counted, and removed with the last one).
const wired = new Map();
function useRefreshOncePerClient(client) {
  useEffect(() => {
    let entry = wired.get(client);
    if (!entry) {
      // A read begun before a refusal can still carry the revoked grant.
      // Cancel even an initial read and coalesce refusals in this turn into
      // one new request. React Query ignores a cancelled read's late result.
      let pending = false;
      const onRefused = async () => {
        if (pending) return;
        pending = true;
        await client.cancelQueries({ queryKey: [RIGHTS_KEY] });
        pending = false;
        await client.invalidateQueries({ queryKey: [RIGHTS_KEY] }, { cancelRefetch: false });
      };
      const onFocus = () => { client.refetchQueries({ queryKey: [RIGHTS_KEY], stale: true, type: 'active' }, { cancelRefetch: false }); };
      const onVisible = () => { if (document.visibilityState === 'visible') onFocus(); };
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
      const offRefused = onPermissionsInvalidated(onRefused);
      if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
      entry = {
        count: 0,
        off: () => {
          offRefused();
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
          if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus);
        },
      };
      wired.set(client, entry);
    }
    entry.count += 1;
    return () => {
      entry.count -= 1;
      if (entry.count === 0) {
        entry.off();
        wired.delete(client);
      }
    };
  }, [client]);
}

export function usePermission() {
  // Tests and partial providers may render without an AuthContext; a null
  // context is an unknown identity, not a crash.
  const { bizProfile, user, isAdmin } = useAuth() || {};
  const client = useContext(QueryClientContext) || fallback();
  const bizId = bizProfile?.id;
  const ownerLike = Boolean(isAdmin || (user?.id && bizProfile?.userId === user.id));

  // Employees do NOT own a BusinessProfile — GET /api/business/me 404s for
  // them, so bizProfile (and bizId) may be null on the employee path.
  // /api/business-os/employees/me resolves the business by employment, so
  // the request is not gated on a bizId.
  //
  // The key always names the PERSON as well as the business: staff are given
  // their employer's profile, so the business id alone is shared by everyone
  // who works there, and the owner's ['*'] must never be served to the next
  // person to sign in on the same till.
  const query = useQuery({
    queryKey: rightsKey(bizId, user?.id ?? null),
    queryFn: () => fetchRights(bizId, user.id),
    enabled: Boolean(user?.id) && !ownerLike,
    staleTime: STALE_MS,
    retry: false,
    refetchOnWindowFocus: false, // the one focus listener above decides
    refetchOnMount: true,        // reuse fresh rights, recheck stale grants
    refetchOnReconnect: true,
    // Never one person's or one business's rights while another's load (the
    // app's default keeps the previous answer on screen).
    placeholderData: () => undefined,
  }, client);
  useRefreshOncePerClient(client);

  const confirmed = query.data?.rights ?? query.data;
  const canUseTill = ownerLike ? true : query.data?.canUseTill;
  let permissions;
  let status;
  if (ownerLike) { permissions = ALL; status = 'resolved'; }
  else if (!user?.id) { permissions = NONE; status = 'unresolved'; }
  // UNKNOWN, not "no permissions": a failed fetch must never be presented
  // as a server refusal. A later failure also cannot
  // erase a previous refusal for the same worker and business.
  else if (query.isError) { permissions = confirmed || NONE; status = 'unavailable'; }
  else if (query.data && !query.isPlaceholderData) { permissions = confirmed; status = 'resolved'; }
  else { permissions = NONE; status = 'unresolved'; }

  // A list means any of the keys, as the backend's requirePermission([...]):
  // a broad key and the precise key for one job open the same surface.
  const hasPermission = useCallback((key, area) => {
    if (area === '/pos' && key === 'orders.manage' && canUseTill != null) return canUseTill;
    if (!key) return true;
    if (permissions.includes('*')) return true;
    const keys = Array.isArray(key) ? key : [key];
    return keys.some((k) => permissions.includes(PERMISSION_ALIASES[k] || k));
  }, [permissions, canUseTill]);

  const hasConfirmedRights = ownerLike || Boolean(user?.id && query.data && !query.isPlaceholderData);
  // Readers may keep the last confirmed answer. A sensitive editor can
  // pause while the server checks it, including a check paused offline.
  const checking = !ownerLike && query.fetchStatus !== 'idle';
  return { hasPermission, permissions, canUseTill, status, isOwner: ownerLike, hasConfirmedRights, checking };
}

export function useCan(key) {
  const { hasPermission } = usePermission();
  return hasPermission(key);
}

export { invalidatePermissionCache };
