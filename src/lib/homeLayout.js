/**
 * Which home page this person sees: the new "today" page, or the classic
 * dashboard it replaces. The classic one stays reachable for one release so
 * the new page can be rolled back without a deploy.
 *
 *   ?home=classic or ?home=today   a choice from the address; it is remembered
 *   azaman_home_layout             what was remembered in this browser
 *   VITE_HOME_LAYOUT               the build's default ("classic" turns the new page off for everyone)
 *
 * Anything else is the new page.
 */
export const HOME_LAYOUT_KEY = 'azaman_home_layout';
export const HOME_LAYOUTS = ['today', 'classic'];

const valid = (value) => (HOME_LAYOUTS.includes(value) ? value : null);

/**
 * @param {{ search?: string, stored?: string|null, env?: string|null }} where
 * @returns {{ layout: 'today'|'classic', remember: 'today'|'classic'|null }}
 *   `remember` is a choice made in the address that is worth keeping.
 */
export function chooseHomeLayout({ search = '', stored = null, env = null } = {}) {
  let asked = null;
  try { asked = valid(new URLSearchParams(search).get('home')); } catch { /* not a query string */ }
  if (asked) return { layout: asked, remember: asked };
  return { layout: valid(stored) || valid(env) || 'today', remember: null };
}

/** Reads the browser and keeps an address choice. */
export function readHomeLayout(search = '') {
  let storage = null;
  try { storage = window.localStorage; } catch { /* blocked */ }
  let stored = null;
  try { stored = storage?.getItem(HOME_LAYOUT_KEY) ?? null; } catch { /* blocked */ }
  let env = null;
  try { env = import.meta.env?.VITE_HOME_LAYOUT ?? null; } catch { /* no env */ }
  const { layout, remember } = chooseHomeLayout({ search, stored, env });
  if (remember) {
    try { storage?.setItem(HOME_LAYOUT_KEY, remember); } catch { /* the choice lasts this visit */ }
  }
  return layout;
}
