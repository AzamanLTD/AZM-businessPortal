/**
 * Visual tier for the portal: 'full' | 'lite' | 'still'.
 * Mirrors the app's AzTier. Pure decision here; the hook reads the browser.
 */

export const TIER_OVERRIDE_KEY = 'azaman_visual_tier_override';
export const TIERS = ['full', 'lite', 'still'];
const RANK = { still: 0, lite: 1, full: 2 };

/**
 * @param {{reducedMotion?: boolean, cores?: number, memory?: number, webgl2?: boolean, override?: string|null}} s
 */
export function computeTier({ reducedMotion = false, cores, memory, webgl2 = true, override = null } = {}) {
  // Hard limits no override can lift: no WebGL2, or the person asked for no motion.
  if (!webgl2 || reducedMotion) return 'still';

  const weak = (Number.isFinite(cores) && cores <= 2) || (Number.isFinite(memory) && memory <= 2);
  const measured = weak ? 'lite' : 'full';

  if (override && TIERS.includes(override)) return override;
  return measured;
}

/** Can this tier ever be raised by the person? Used to hide a "Full" choice that cannot work. */
export function maxTierFor({ reducedMotion = false, webgl2 = true } = {}) {
  return !webgl2 || reducedMotion ? 'still' : 'full';
}

export function clampToMax(tier, max) {
  return RANK[tier] > RANK[max] ? max : tier;
}

export function readOverride(storage) {
  try {
    const v = storage?.getItem(TIER_OVERRIDE_KEY);
    return TIERS.includes(v) ? v : null;
  } catch {
    return null;
  }
}

export const TIER_CHANGED_EVENT = 'az-tier-changed';

export function writeOverride(storage, tier) {
  try {
    if (!tier) storage?.removeItem(TIER_OVERRIDE_KEY);
    else if (TIERS.includes(tier)) storage?.setItem(TIER_OVERRIDE_KEY, tier);
  } catch { /* storage blocked: the choice just lasts this visit */ }
  // The storage event only reaches other windows: tell this one's own pages.
  try { window.dispatchEvent(new Event(TIER_CHANGED_EVENT)); } catch { /* no window */ }
}
