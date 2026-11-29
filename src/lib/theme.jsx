import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState,
} from 'react';
import { useAuth } from '@/lib/AuthContext';
import { getBusinessType } from '@/lib/businessTypes';
import {
  defaultLook, deriveLook, matchesPreset, normalizeComfort, normalizeLook,
} from '@/lib/look/looks';
import {
  clearStoredLook, readComfort, readStoredLook, writeComfort, writeStoredLook,
} from '@/lib/look/store';

const ThemeCtx = createContext(null);

const DARK_QUERY = '(prefers-color-scheme: dark)';
const deviceIsDark = () => {
  try { return !!window.matchMedia?.(DARK_QUERY).matches; } catch { return false; }
};

/** Puts a derived look on the document: variables, attributes, the dark class. */
export function applyLook(root, derived, { dark, motion }) {
  root.classList.toggle('dark', dark);
  Object.entries(derived.vars).forEach(([name, value]) => root.style.setProperty(name, value));
  Object.entries(derived.attrs).forEach(([name, value]) => root.setAttribute(name, value));
  root.setAttribute('data-motion', motion);
}

const businessOf = (profile) => ({
  key: profile?.id || profile?.bizId || null,
  type: getBusinessType(profile?.category || profile?.businessType || profile?.business_type || 'GENERAL'),
  // Not sent by the server yet. Read here so the day it is, every device of
  // the business follows it without a change to this file.
  served: profile?.businessMeta?.portalLook || null,
});

const lookFor = ({ key, type, served }) => {
  const fallback = normalizeLook(served, defaultLook(type));
  const stored = readStoredLook(key);
  return { look: stored ? normalizeLook(stored, fallback) : fallback, fallback, own: !!stored };
};

/**
 * The portal's look and the person's comfort, applied to the document.
 *
 * Mounted above the router so the sign-in page is dressed too. A business's
 * look follows the business: switching business (an admin looking in) swaps
 * it in the same render.
 */
export function ThemeProvider({ children }) {
  const profile = (useAuth() || {}).bizProfile || null;
  const business = useMemo(() => businessOf(profile), [profile]);

  const [held, setHeld] = useState(() => ({ key: business.key, ...lookFor(business) }));
  // A different business: take its look now, not after an effect, so one
  // business's colours are never painted around another's pages.
  if (held.key !== business.key) setHeld({ key: business.key, ...lookFor(business) });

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

  const setLook = useCallback((patch) => {
    setTrying(null);
    setHeld((h) => {
      // A look keeps a preset's name only while it is exactly that preset:
      // changing one thing by hand makes it the business's own.
      const next = normalizeLook({ ...h.look, ...patch }, h.fallback);
      const look = matchesPreset(next) ? next : { ...next, preset: null };
      writeStoredLook(h.key, look);
      return { ...h, look, own: true };
    });
  }, []);

  const resetLook = useCallback(() => {
    setTrying(null);
    setHeld((h) => {
      clearStoredLook(h.key);
      return { ...h, look: h.fallback, own: false };
    });
  }, []);

  /** Show a look without keeping it (a preset under the mouse). `null` puts the kept one back. */
  const tryLook = useCallback((look) => {
    setTrying(look ? normalizeLook(look, held.fallback) : null);
  }, [held.fallback]);

  const setComfort = useCallback((patch) => {
    setComfortState((c) => {
      const next = normalizeComfort({ ...c, ...patch });
      writeComfort(next);
      return next;
    });
  }, []);

  const toggle = useCallback(() => setComfort({ mode: dark ? 'light' : 'dark' }), [dark, setComfort]);
  const setVertical = useCallback(() => {}, []);

  const value = useMemo(() => ({
    theme: dark ? 'dark' : 'light',
    toggle,
    setVertical,
    look: held.look,
    isOwnLook: held.own,
    setLook,
    resetLook,
    tryLook,
    report: derived.report,
    comfort,
    setComfort,
  }), [dark, toggle, setVertical, held.look, held.own, setLook, resetLook, tryLook, derived.report, comfort, setComfort]);

  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

// A component drawn without the provider (a test, a harness) still gets a
// working answer: the document's own class, and switches that do nothing.
const noop = () => {};
const BARE = {
  toggle: noop, setVertical: noop, setLook: noop, resetLook: noop, tryLook: noop, setComfort: noop,
  look: defaultLook(), isOwnLook: false, report: deriveLook(defaultLook(), false).report,
  comfort: normalizeComfort(null),
};

export function useTheme() {
  const ctx = useContext(ThemeCtx);
  if (ctx) return ctx;
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return { ...BARE, theme: dark ? 'dark' : 'light' };
}
