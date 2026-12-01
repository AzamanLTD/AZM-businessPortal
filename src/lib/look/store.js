/**
 * Where a look is kept.
 *
 * Today a business's look is kept on the device, per business. The server has
 * nowhere to hold it yet; when it does, it arrives on the business profile
 * (`businessMeta.portalLook`) and is used wherever the device holds nothing of
 * its own. Reading never throws: a private window or blocked storage gives the
 * default look, not a broken portal.
 */
import { DEFAULT_COMFORT, normalizeComfort } from './looks';

const lookKey = (bizKey) => `az-look:${bizKey || 'none'}`;
const COMFORT_KEY = 'az-comfort';
const LEGACY_DARK_KEY = 'az-dark-mode';

function read(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const readStoredLook = (bizKey) => read(lookKey(bizKey));
export const writeStoredLook = (bizKey, look) => write(lookKey(bizKey), look);
export const clearStoredLook = (bizKey) => write(lookKey(bizKey), null);

export function readComfort() {
  const stored = read(COMFORT_KEY);
  if (stored) return normalizeComfort(stored);
  // Before there was a comfort record there was one switch: dark or not.
  const legacy = read(LEGACY_DARK_KEY);
  return { ...DEFAULT_COMFORT, mode: legacy === true ? 'dark' : DEFAULT_COMFORT.mode };
}

export const writeComfort = (comfort) => write(COMFORT_KEY, normalizeComfort(comfort));
