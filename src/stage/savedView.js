/**
 * The saved 2D or 3D choice of a twin, per person and per twin. 2D until the
 * person chooses 3D; blocked storage (private mode) only means the choice
 * lasts for this visit. Kept free of React and three.js.
 */
const keyOf = (twin, userId) => `azaman.${twin}-view.${userId ?? 'anon'}`;

function safeStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readView(twin, userId, storage = safeStorage()) {
  try {
    return storage?.getItem(keyOf(twin, userId)) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

export function saveView(twin, userId, view, storage = safeStorage()) {
  try {
    storage?.setItem(keyOf(twin, userId), view === '3d' ? '3d' : '2d');
  } catch { /* the choice lasts for this visit only */ }
}
