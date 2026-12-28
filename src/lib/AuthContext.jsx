import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { auth, business, request } from './api';
import { setAccessToken } from './apiCore';
import { connectSocket, joinUserRoom, disconnectSocket } from './socket';
import { ensureRealtimeQueryBridge } from './query-client';
import { queryClient } from './query-client';
import { isTestingBusiness } from './testingBusiness';
import { toast } from './toast';

function wireSocket(token, userId) {
  if (!token) return;
  const sock = connectSocket(token);
  // The realtime bridge is keyed by socket identity. Calling this after every
  // login/session restore makes logout -> login cycles safe when the singleton
  // socket instance has been replaced.
  ensureRealtimeQueryBridge();
  if (userId != null) {
    if (sock.connected) joinUserRoom(userId);
    else sock.once('connect', () => joinUserRoom(userId));
  }
}

const SELECTED_BIZ_KEY = 'admin_selected_biz';

/** A backup code opened this session: say what is left while they can act on it. */
function tellBackupCodeUsed(left) {
  const description = left > 3 ? `You have ${left} left.`
    : `${left === 0 ? 'You have none left.' : `You have only ${left} left.`} Make new ones in Settings, under Sign-in.`;
  (left > 3 ? toast.neutral : toast.stop)('You signed in with a backup code', { description });
}

/** The claims of an access token the server signed ({} for anything else). */
function tokenClaims(token) {
  const part = typeof token === 'string' ? token.split('.')[1] : null;
  if (!part) return {};
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const claims = JSON.parse(json);
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}

/**
 * Who signed in, from a login or session answer. The login answer's `user`
 * comes without the role and the username (the server builds it from a row
 * narrowed to the lockout fields); the access token it signs carries both,
 * and they are the very claims the server reads to honour an admin's choice
 * of business. The answer's own fields win where it sends them.
 */
export function identityOf(session) {
  const user = session?.user || {};
  const claims = tokenClaims(session?.accessToken);
  return {
    ...user,
    id: user.id ?? claims.id,
    username: user.username ?? claims.username,
    role: user.role ?? claims.role,
  };
}

/**
 * Controlled admin business-context transition.
 *
 * The invariant this function protects: the selected id, the persisted
 * `admin_selected_biz` (read by apiCore on EVERY request as
 * x-admin-business-id), the loaded profile, the visible context indicator and
 * the TanStack Query cache move TOGETHER, only after the target business is
 * confirmed loadable. The previous context stays fully consistent until then.
 *
 * Sequence:
 *   1. Refuse to run for a non-admin (client-side; the server re-validates
 *      the ADMIN role independently in middleware/adminBusinessScope.js).
 *   2. If business mutations are in flight, DEFER the switch: keep the old
 *      context active (consistent) and replay the switch once the last
 *      mutation settles — a switch never races an in-flight mutation.
 *   3. Raise the switching gate (full-page transition state — business pages
 *      unmount, so no business queries are mounted while the context moves).
 *   4. Cancel in-flight queries, then REMOVE all cached query data so no
 *      business A result can ever be presented under business B (late
 *      responses resolve against removed query objects, not new ones).
 *   5. Load the target profile through the ADMIN endpoint (no business scope
 *      needed — the header still targets the old business at this point).
 *   6. Commit atomically on success: persistence + selectedBusinessId +
 *      bizProfile together, with the server's word on whether this admin may
 *      change it (access.canChange: Azaman's own testing businesses only). On failure nothing is committed — the UI keeps
 *      displaying the (still true) old context and surfaces the error.
 *
 * Rapid successive switches are serialized by a sequence token: only the
 * latest transition may commit.
 */
export const AuthContext = createContext(null);

// Key-order-independent JSON, so two answers with the same content compare
// equal whatever order the server wrote their fields in.
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Whether two profile answers say the same thing (same business, same content). */
export function sameProfile(a, b) {
  if (a === b) return true;
  if (!a || !b || a.id !== b.id) return false;
  return stableJson(a) === stableJson(b);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [bizProfile, setBizProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminBusinesses, setAdminBusinesses] = useState([]);
  const [adminContactsHidden, setAdminContactsHidden] = useState(false);
  const [selectedBusinessId, setSelectedBusinessId] = useState(null);
  // Whether the server lets this admin work in the selected business as its
  // owner would. True only in one of Azaman's own testing businesses, and
  // only when the server's answer for that business said so.
  const [mayChangeSelected, setMayChangeSelected] = useState(false);
  // { targetId, targetName, waitingForMutations } while a transition is running.
  const [switching, setSwitching] = useState(null);
  // { message, targetName, fromName, kind: 'switch' | 'restore' } on failure.
  const [switchError, setSwitchError] = useState(null);
  // PENDING DASHBOARD ENTRY — the business id whose dashboard the operator
  // asked to enter by selecting it on the marketplace overview. It lives HERE,
  // in the auth transition contract, not in the marketplace page: the
  // switching gate unmounts every business page, so any in-page intent would
  // be lost the moment a switch starts. AppRoutes consumes it AFTER the
  // switch commits (selected id set AND switching cleared) — navigation is a
  // consequence of the switch SUCCEEDING, never of it starting or being
  // requested. Cleared on failure, supersede-safe (only the losing request's
  // failure path clears, and only when it is not superseded), and cleared by
  // clearPendingEntry() right after AppRoutes navigates.
  const [pendingEntry, setPendingEntry] = useState(null);
  // { fromName, toName } when the server began answering for another of the
  // person's businesses than the one on screen (see loadProfile).
  const [businessMoved, setBusinessMoved] = useState(null);

  const sessionSeq = useRef(0);
  const switchSeq = useRef(0);
  const isAdminRef = useRef(false);
  const mutationWatcher = useRef(null);
  const pendingSwitch = useRef(null);
  // The business on screen, read by loadProfile without waiting for a render.
  const shownBusiness = useRef(null);
  // Each profile read takes a number; only the latest read may apply its
  // answer, so an older answer arriving late never overwrites a newer one.
  const profileSeq = useRef(0);

  const nameOf = (list, id) => (list || []).find(b => b.id === id)?.businessName || 'the selected business';

  const clearBusinessCache = useCallback(async () => {
    // Cancel first: in-flight queries are marked cancelled so their results
    // are discarded. Then remove all cached data so no stale business-scoped
    // entry can repopulate a page under the next context. This runs while
    // the switching gate has business pages unmounted, so nothing refetches
    // against the old context after the clear.
    await queryClient.cancelQueries();
    queryClient.removeQueries();
  }, []);

  const runBusinessSwitch = useCallback(async (bizId, opts = {}) => {
    const targetName = opts.targetName || nameOf(adminBusinesses, bizId) || 'the selected business';
    const fromId = selectedBusinessId;
    const fromName = fromId ? nameOf(adminBusinesses, fromId) : null;
    const seq = ++switchSeq.current;

    // 1. Only a genuine server-confirmed ADMIN can move the admin context.
    //    A non-admin can never activate switching through storage or UI.
    if (!isAdminRef.current) {
      setSwitching(null);
      return { ok: false, refused: true };
    }

    // 2. Never race an in-flight business mutation: defer the switch until
    //    the last mutation settles, keeping the old context fully consistent.
    if (queryClient.isMutating() > 0) {
      pendingSwitch.current = { bizId, targetName };
      setSwitching({ targetId: bizId, targetName, waitingForMutations: true });
      if (!mutationWatcher.current) {
        mutationWatcher.current = queryClient.getMutationCache().subscribe(() => {
          if (pendingSwitch.current && queryClient.isMutating() === 0) {
            const { bizId: nextId, targetName: nextName } = pendingSwitch.current;
            pendingSwitch.current = null;
            if (mutationWatcher.current) { mutationWatcher.current(); mutationWatcher.current = null; }
            runBusinessSwitch(nextId, { targetName: nextName });
          }
        });
      }
      return { ok: false, deferred: true };
    }

    setSwitchError(null);
    setSwitching({ targetId: bizId, targetName, waitingForMutations: false });

    try {
      // 3+4. Gate pages off (React flush), then isolate the query cache.
      await new Promise(r => setTimeout(r, 0));
      if (switchSeq.current !== seq) return { ok: false, superseded: true };
      await clearBusinessCache();
      if (switchSeq.current !== seq) return { ok: false, superseded: true };

      // 5. Load the target profile through the admin listing endpoint — no
      //    business-scoped request is issued before the context commits.
      const data = await request(`/api/admin/marketplace-businesses/${bizId}`);
      if (switchSeq.current !== seq) return { ok: false, superseded: true };
      if (!data?.business) throw new Error('Business not found.');

      // 6. Atomic commit: persistence, selected id and profile move together.
      localStorage.setItem(SELECTED_BIZ_KEY, bizId);
      setSelectedBusinessId(bizId);
      setMayChangeSelected(isTestingBusiness(data.business) && data.access?.canChange === true);
      // A profile read still on its way belongs to the business just left.
      profileSeq.current++;
      shownBusiness.current = data.business;
      setBizProfile(data.business);
      setSwitching(null);
      return { ok: true };
    } catch (e) {
      if (switchSeq.current !== seq) return { ok: false, superseded: true };
      setSwitching(null);
      setPendingEntry(null);
      // Nothing was committed: the header, persisted id, selected id and
      // displayed profile all still describe the OLD context consistently.
      // Only when there was no prior context (fresh restore) do we drop the
      // persisted id so a dead selection can never linger in storage.
      if (!fromId) localStorage.removeItem(SELECTED_BIZ_KEY);
      setSwitchError({
        kind: opts.onRestore ? 'restore' : 'switch',
        targetName,
        fromName,
        message: e?.message || 'Failed to load business.',
      });
      return { ok: false, error: e };
    }
  }, [adminBusinesses, selectedBusinessId, clearBusinessCache, nameOf]);

  const selectBusiness = useCallback((bizId, opts = {}) => {
    if (bizId == null) {
      // Return to the marketplace overview: clear the context atomically.
      setPendingEntry(null);
      switchSeq.current++;
      pendingSwitch.current = null;
      if (mutationWatcher.current) { mutationWatcher.current(); mutationWatcher.current = null; }
      localStorage.removeItem(SELECTED_BIZ_KEY);
      setSelectedBusinessId(null);
      setMayChangeSelected(false);
      profileSeq.current++;
      shownBusiness.current = null;
      setBizProfile(null);
      setSwitching(null);
      setSwitchError(null);
      // Business pages unmount (App redirects to the marketplace overview),
      // but clear the cache too so no stale business data survives logout-like
      // transitions or a later re-select of a different business.
      queryClient.cancelQueries().then(() => queryClient.removeQueries());
      return Promise.resolve({ ok: true, cleared: true });
    }
    if (opts.enterAfterSwitch) setPendingEntry(bizId);
    return runBusinessSwitch(bizId, opts);
  }, [runBusinessSwitch]);

  const loadAdminBusinesses = useCallback(async () => {
    const session = sessionSeq.current;
    const adminData = await request('/api/admin/marketplace-businesses');
    if (session !== sessionSeq.current) return [];
    setAdminBusinesses(adminData.businesses || []);
    // An admin role without users.view is sent no owner contact details: the
    // list says so (contactsHidden) and leaves them out.
    setAdminContactsHidden(adminData.contactsHidden === true);
    return adminData.businesses || [];
  }, []);

  // The business an owner or member of staff works in is the server's to say:
  // GET /api/business/me answers with the one every other request acts for.
  // An owner of several businesses cannot choose it, and the server's choice
  // can change under them (it takes the first of their businesses the
  // database returns, and a write to a business changes that order). When
  // the answer names another business than the one on screen, everything
  // shown so far belongs to the old one: the cache is dropped, the new
  // business is taken, and the person is told, never left reading one
  // business's figures under another's name.
  //
  // The profile object is replaced only when the answer says something new:
  // the check below runs after every focus and every saved change, and pages
  // that seed a form from the profile must not see a "new" profile (and lose
  // what the person was typing) when nothing changed.
  const loadProfile = useCallback(async () => {
    const seq = ++profileSeq.current;
    const data = await business.me();
    if (seq !== profileSeq.current) return data; // a newer read owns the answer
    const answer = data.business || null;
    const was = shownBusiness.current;
    if (was && answer && was.id !== answer.id) {
      await queryClient.cancelQueries();
      queryClient.removeQueries();
      if (seq !== profileSeq.current) return data;
      setBusinessMoved({ fromName: was.businessName || 'your business', toName: answer.businessName || 'another business' });
    }
    const next = sameProfile(was, answer) ? was : answer;
    shownBusiness.current = next;
    setBizProfile((current) => (sameProfile(current, next) ? current : next));
    // An admin who renamed a testing business sees the new name in the list too.
    if (isAdminRef.current && next?.businessName) {
      setAdminBusinesses((list) => (list.some((b) => b.id === next.id && b.businessName !== next.businessName)
        ? list.map((b) => (b.id === next.id ? { ...b, businessName: next.businessName } : b))
        : list));
    }
    return data;
  }, []);

  // Check which business the server answers for after each change the
  // person makes and when they come back to the window, so a move is caught
  // at once rather than on the next sign-in. An admin chooses the business
  // (x-admin-business-id) and is not checked this way.
  useEffect(() => {
    if (!authed || isAdmin) return undefined;
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { loadProfile().catch(() => {}); }, 400);
    };
    const unsubscribe = queryClient.getMutationCache?.()?.subscribe?.((event) => {
      if (event?.type === 'updated' && event.action?.type === 'success') check();
    });
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(timer);
      if (typeof unsubscribe === 'function') unsubscribe();
      window.removeEventListener('focus', check);
    };
  }, [authed, isAdmin, loadProfile]);

  useEffect(() => {
    let cancelled = false;
    const attempt = sessionSeq.current;
    const stale = () => cancelled || attempt !== sessionSeq.current;
    const restore = async () => {
      try {
        const session = await auth.restore();
        if (stale()) return;
        setAccessToken(session.accessToken);
        const me = identityOf(session);
        setUser(me);
        isAdminRef.current = me.role?.toUpperCase() === 'ADMIN';
        localStorage.setItem('biz_user', JSON.stringify(me));
        setAuthed(true);
        wireSocket(session.accessToken, me?.id);
        if (me.role?.toUpperCase() === 'ADMIN') {
          setIsAdmin(true);
          try {
            const businesses = await loadAdminBusinesses();
            if (stale()) return;
            // Session restoration preserves an intentional selection — but
            // only if the saved business still exists and can be loaded.
            const savedBizId = localStorage.getItem(SELECTED_BIZ_KEY);
            if (savedBizId) {
              const exists = businesses.some(b => b.id === savedBizId);
              if (exists) {
                selectBusiness(savedBizId, { onRestore: true, targetName: nameOf(businesses, savedBizId) });
              } else {
                // Honest failure: the saved business is gone. Clear the dead
                // selection and land on the marketplace overview.
                localStorage.removeItem(SELECTED_BIZ_KEY);
                setSwitchError({
                  kind: 'restore',
                  targetName: null,
                  fromName: null,
                  message: 'Your previously selected business is no longer available.',
                });
              }
            }
          } catch (_) { /* admin listing failure is surfaced by the overview */ }
        } else {
          await loadProfile();
        }
      } catch (_) {
        if (!stale()) {
          setAccessToken(null);
          setAuthed(false);
          setUser(null);
          isAdminRef.current = false;
          localStorage.removeItem('biz_user');
        }
      } finally {
        if (!stale()) setLoading(false);
      }
    };
    restore();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadProfile, loadAdminBusinesses]);

  // What follows a sign-in, whichever way it was made.
  const enter = useCallback(async (data) => {
    const me = identityOf(data);
    sessionSeq.current++;
    setLoading(false);
    if (typeof data.backupCodesLeft === 'number') tellBackupCodeUsed(data.backupCodesLeft);
    localStorage.setItem('biz_user', JSON.stringify(me));
    setUser(me);
    setAuthed(true);
    isAdminRef.current = me.role?.toUpperCase() === 'ADMIN';
    wireSocket(data.accessToken, me?.id);

    if (me.role?.toUpperCase() === 'ADMIN') {
      setIsAdmin(true);
      // A fresh admin login ALWAYS starts from the marketplace overview —
      // no implicit first-business selection. Any prior selection is cleared
      // so the header, storage and UI agree that no business is in context.
      localStorage.removeItem(SELECTED_BIZ_KEY);
      setSelectedBusinessId(null);
      setMayChangeSelected(false);
      setBizProfile(null);
      setSwitchError(null);
      try {
        await loadAdminBusinesses();
      } catch (e) {
        console.error('Failed to load admin businesses:', e);
      }
    } else {
      await loadProfile();
    }
    return me;
  }, [loadProfile, loadAdminBusinesses]);

  // email, password, and the authenticator code when the server asked for it
  const login = useCallback(async (...credentials) => enter(await auth.login(...credentials)), [enter]);
  const loginWithProvider = useCallback(async (proof) => enter(await auth.sso(proof)), [enter]);

  const clearDesk = useCallback(() => {
    disconnectSocket();
    sessionSeq.current++;
    setLoading(false);
    // Logout clears the selected admin-business context completely: a
    // subsequent fresh login starts from the marketplace overview.
    switchSeq.current++;
    pendingSwitch.current = null;
    if (mutationWatcher.current) { mutationWatcher.current(); mutationWatcher.current = null; }
    setUser(null);
    profileSeq.current++;
    shownBusiness.current = null;
    setBusinessMoved(null);
    setBizProfile(null);
    setAuthed(false);
    setIsAdmin(false);
    isAdminRef.current = false;
    setAdminBusinesses([]);
    setAdminContactsHidden(false);
    setSelectedBusinessId(null);
    setMayChangeSelected(false);
    setSwitching(null);
    setSwitchError(null);
    setPendingEntry(null);
    queryClient.cancelQueries();
    queryClient.removeQueries();
    queryClient.getMutationCache()?.clear?.();
  }, []);

  useEffect(() => {
    // Other tabs share the cookie. Clear their in-memory data without
    // revoking again or removing a newer tab's saved business selection.
    const signedOutElsewhere = event => {
      if (event.storageArea !== localStorage || event.key !== 'biz_signed_out' || event.newValue !== '1') return;
      setAccessToken(null);
      clearDesk();
    };
    window.addEventListener('storage', signedOutElsewhere);
    return () => window.removeEventListener('storage', signedOutElsewhere);
  }, [clearDesk]);

  const logout = useCallback(async () => {
    const revocation = auth.logout();
    localStorage.removeItem('biz_user');
    localStorage.removeItem(SELECTED_BIZ_KEY);
    clearDesk();
    const attempt = sessionSeq.current;
    try {
      await revocation;
    } catch {
      if (attempt === sessionSeq.current) {
        toast.stop('Signed out on this device', {
          description: 'The server did not confirm sign-out. Check your connection before leaving a shared device.',
        });
      }
    }
  }, [clearDesk]);

  const refreshProfile = useCallback(() => loadProfile(), [loadProfile]);
  const clearBusinessMoved = useCallback(() => setBusinessMoved(null), []);
  const clearPendingEntry = useCallback(() => setPendingEntry(null), []);
  const clearSwitchError = useCallback(() => setSwitchError(null), []);

  // An admin working in one of Azaman's own testing businesses, as its owner
  // would. The server decides it and records who acted on every change.
  const actsAsOwner = isAdmin && !!selectedBusinessId && mayChangeSelected;
  // True while an admin is only looking in on a business. Consumers use this
  // for context indicators and contract gates.
  const isAdminView = isAdmin && !!selectedBusinessId && !actsAsOwner;
  // Owner status of the CURRENT context profile (false in admin view: the
  // scoped business belongs to someone else, and an admin may only look).
  const isOwner = actsAsOwner || (!!user && bizProfile != null && bizProfile.userId === user.id);

  return (
    <AuthContext.Provider value={{
      user, bizProfile, loading, authed, login, logout, refreshProfile,
      isAdmin, isAdminView, actsAsOwner, isOwner,
      adminBusinesses, adminContactsHidden, selectedBusinessId, selectBusiness, reloadAdminBusinesses: loadAdminBusinesses,
      switching, switchError, pendingEntry,
      businessMoved, clearBusinessMoved, clearPendingEntry, clearSwitchError,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() { return useContext(AuthContext); }
