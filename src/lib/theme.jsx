import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { MotionConfig } from 'motion/react';
import { useAuth } from '@/lib/AuthContext';
import { businessOS } from '@/lib/api';
import { businessTypeOf } from '@/lib/capabilities';
import {
  defaultLook, deriveLook, matchesPreset, normalizeComfort, normalizeLook, tierOfMotion,
} from '@/lib/look/looks';
import { readComfort, writeComfort } from '@/lib/look/store';
import { writeOverride } from '@/stage/tier';

const ThemeCtx = createContext(null);

const DARK_QUERY = '(prefers-color-scheme: dark)';
const deviceIsDark = () => {
  try { return !!window.matchMedia?.(DARK_QUERY).matches; } catch { return false; }
};

/** How long a change rests before it is saved: a colour dragged across the picker is one save. */
const SAVE_AFTER_MS = 700;

/** Puts a derived look on the document: variables, attributes, the dark class. */
export function applyLook(root, derived, { dark, motion }) {
  root.classList.toggle('dark', dark);
  Object.entries(derived.vars).forEach(([name, value]) => root.style.setProperty(name, value));
  Object.entries(derived.attrs).forEach(([name, value]) => root.setAttribute(name, value));
  root.setAttribute('data-motion', motion);
  // The phone's own bar over the page, in the colour of the header under it.
  const paper = getComputedStyle(root).getPropertyValue('--surface').trim();
  if (paper) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', paper);
}

/**
 * The business's look as the server keeps it (businessMeta.portalLook, sent
 * with GET /api/business/me to the owner and to staff), or where the business
 * starts: the colour of its trade.
 */
const businessOf = (profile) => {
  const starting = defaultLook(businessTypeOf(profile));
  const raw = profile?.businessMeta?.portalLook;
  const saved = raw && typeof raw === 'object' ? normalizeLook(raw, starting) : null;
  return { key: profile?.id || profile?.bizId || null, starting, saved };
};

const signatureOf = (look) => (look ? JSON.stringify(look) : null);

const heldFor = (business) => ({
  key: business.key,
  look: business.saved || business.starting,
  starting: business.starting,
  saved: business.saved,
  // What the profile said when this was taken from it: a new answer from the
  // server is taken again, but a save or a reset made here is not undone by
  // a profile that has not been fetched again yet.
  servedSig: signatureOf(business.saved),
  dirty: false,
});

// apiCore's errors carry the status as statusCode and the server's words as the message.
const reasonOf = (err) => (err?.statusCode === 404
  ? 'The server does not keep looks yet.'
  : err?.message || 'The server did not answer.');

/**
 * The portal's look and the person's comfort, applied to the document.
 *
 * The look belongs to the business and is kept on the server, so every device
 * of everyone who works there sees it. A change shows at once and is saved a
 * moment later; `saving` says whether it was. Light or dark, movement and the
 * pinned menu are each person's own, kept on their device.
 *
 * Mounted above the router so the sign-in page is dressed too.
 */
export function ThemeProvider({ children }) {
  const auth = useAuth() || {};
  const profile = auth.bizProfile || null;
  const refreshProfile = auth.refreshProfile;
  const business = useMemo(() => businessOf(profile), [profile]);

  const [held, setHeld] = useState(() => heldFor(business));
  const [saving, setSaving] = useState({ state: 'idle', message: null });
  // Another business (an admin switching), or the server's look changed
  // (another device saved one): take it now, unless this screen holds a
  // change of its own that is not saved yet.
  const servedSignature = signatureOf(business.saved);
  if (held.key !== business.key) {
    setHeld(heldFor(business));
    setSaving({ state: 'idle', message: null });
  } else if (servedSignature !== held.servedSig && !held.dirty) {
    setHeld(heldFor(business));
  }

  const [trying, setTrying] = useState(null);
  const [comfort, setComfortState] = useState(readComfort);
  const [deviceDark, setDeviceDark] = useState(deviceIsDark);

  useEffect(() => {
    let media;
    try { media = window.matchMedia?.(DARK_QUERY); } catch { media = null; }
    if (!media?.addEventListener) return undefined;
    const onChange = (e) => setDeviceDark(e.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const dark = comfort.mode === 'dark' || (comfort.mode === 'auto' && deviceDark);
  const shown = trying || held.look;
  const derived = useMemo(() => deriveLook(shown, dark), [shown, dark]);

  useLayoutEffect(() => {
    applyLook(document.documentElement, derived, { dark, motion: comfort.motion });
  }, [derived, dark, comfort.motion]);

  // ── Saving ──
  const timer = useRef(0);
  const attempt = useRef(0);
  const keyRef = useRef(held.key);
  keyRef.current = held.key;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Another business on screen: a change still waiting to be saved was made
  // for the one before, so it is dropped, never saved for this one.
  useEffect(() => {
    window.clearTimeout(timer.current);
    attempt.current += 1;
  }, [held.key]);

  // `forKey` is the business the change was made for; the save goes ahead
  // only while that business is still the one on screen (the server saves
  // for whichever business the request is acting for).
  const save = useCallback(async (look, forKey = keyRef.current) => {
    if (forKey !== keyRef.current) return;
    const mine = ++attempt.current;
    setSaving({ state: 'saving', message: null });
    try {
      const answer = await businessOS.savePortalLook(look);
      if (mine !== attempt.current || forKey !== keyRef.current) return;
      const kept = normalizeLook(answer?.look || look, look);
      setHeld((h) => (h.key === forKey ? { ...h, saved: kept, dirty: JSON.stringify(h.look) !== JSON.stringify(kept) } : h));
      setSaving({ state: 'saved', message: null });
      refreshProfile?.();
    } catch (err) {
      if (mine !== attempt.current || forKey !== keyRef.current) return;
      setSaving({ state: 'failed', message: reasonOf(err) });
    }
  }, [refreshProfile]);

  // What is held right now, read synchronously so quick changes compose.
  const heldRef = useRef(held);
  heldRef.current = held;

  const setLook = useCallback((patch) => {
    setTrying(null);
    const h = heldRef.current;
    // A look keeps a preset's name only while it is exactly that preset:
    // changing one thing by hand makes it the business's own.
    const merged = normalizeLook({ ...h.look, ...patch }, h.starting);
    const next = matchesPreset(merged) ? merged : { ...merged, preset: null };
    heldRef.current = { ...h, look: next, dirty: true };
    setHeld((current) => (current.key === h.key ? { ...current, look: next, dirty: true } : current));
    setSaving({ state: 'pending', message: null });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(next, h.key), SAVE_AFTER_MS);
  }, [save]);

  /** Save again what is on the screen (after a failure). */
  const retrySave = useCallback(() => {
    window.clearTimeout(timer.current);
    save(held.look);
  }, [save, held.look]);

  /** Put back the look the server has, dropping a change that was not saved. */
  const revertLook = useCallback(() => {
    window.clearTimeout(timer.current);
    attempt.current += 1;
    setHeld((h) => ({ ...h, look: h.saved || h.starting, dirty: false }));
    setSaving({ state: 'idle', message: null });
  }, []);

  /** Go back to where the business started: the server forgets its look. */
  const resetLook = useCallback(async () => {
    window.clearTimeout(timer.current);
    const mine = ++attempt.current;
    const forKey = keyRef.current;
    setTrying(null);
    setSaving({ state: 'saving', message: null });
    try {
      await businessOS.clearPortalLook();
      if (mine !== attempt.current || forKey !== keyRef.current) return;
      setHeld((h) => ({ ...h, look: h.starting, saved: null, dirty: false }));
      setSaving({ state: 'saved', message: null });
      refreshProfile?.();
    } catch (err) {
      if (mine !== attempt.current || forKey !== keyRef.current) return;
      setSaving({ state: 'failed', message: reasonOf(err) });
    }
  }, [refreshProfile]);

  /** Show a look without keeping it (a preset under the mouse). `null` puts the kept one back. */
  const tryLook = useCallback((look) => {
    setTrying(look ? normalizeLook(look, held.starting) : null);
  }, [held.starting]);

  const setComfort = useCallback((patch) => {
    setComfortState((c) => {
      const next = normalizeComfort({ ...c, ...patch });
      writeComfort(next);
      return next;
    });
    // Movement is the visual tier of the stage and the pages: Lite and Still are
    // kept as the person's choice; Full hands back to the device (which may
    // still measure Lite on a weak one, and is Still under reduced motion).
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'motion')) {
      try {
        const tier = tierOfMotion(normalizeComfort({ motion: patch.motion }).motion);
        writeOverride(window.localStorage, tier === 'full' ? null : tier);
      } catch { /* storage blocked: the choice lasts this visit */ }
    }
  }, []);

  const toggle = useCallback(() => setComfort({ mode: dark ? 'light' : 'dark' }), [dark, setComfort]);
  const setVertical = useCallback(() => {}, []);

  const value = useMemo(() => ({
    theme: dark ? 'dark' : 'light',
    toggle,
    setVertical,
    look: held.look,
    // The business has a look of its own (saved, or being changed here).
    isOwnLook: !!held.saved || held.dirty,
    unsaved: held.dirty,
    saving,
    setLook,
    retrySave,
    revertLook,
    resetLook,
    tryLook,
    report: derived.report,
    comfort,
    setComfort,
  }), [dark, toggle, setVertical, held.look, held.saved, held.dirty, saving, setLook, retrySave, revertLook, resetLook, tryLook, derived.report, comfort, setComfort]);

  return (
    <ThemeCtx.Provider value={value}>
      <MotionConfig reducedMotion={comfort.motion === 'calm' ? 'always' : 'user'}>{children}</MotionConfig>
    </ThemeCtx.Provider>
  );
}

// A component drawn without the provider (a test, a harness) still gets a
// working answer: the document's own class, and switches that do nothing.
const noop = () => {};
const BARE = {
  toggle: noop, setVertical: noop, setLook: noop, resetLook: noop, retrySave: noop, revertLook: noop,
  tryLook: noop, setComfort: noop, look: defaultLook(), isOwnLook: false, unsaved: false,
  saving: { state: 'idle', message: null }, report: deriveLook(defaultLook(), false).report,
  comfort: normalizeComfort(null),
};

export function useTheme() {
  const ctx = useContext(ThemeCtx);
  if (ctx) return ctx;
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return { ...BARE, theme: dark ? 'dark' : 'light' };
}
