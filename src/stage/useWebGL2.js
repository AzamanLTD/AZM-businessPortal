import { useState } from 'react';

export function detectWebGL2(win = typeof window === 'undefined' ? undefined : window) {
  if (!win?.document) return false;
  try {
    const canvas = win.document.createElement('canvas');
    return !!canvas.getContext('webgl2');
  } catch {
    return false;
  }
}

/** True when this browser can make a WebGL2 context. Checked once. */
export function useWebGL2() {
  const [ok] = useState(() => detectWebGL2());
  return ok;
}
