/**
 * The floor twin's colours, taken from the portal's own tokens so it follows
 * the paper tone, the dark theme and the business's accent. Nothing here is a
 * fixed brown: two tones (the sunk floor, the raised furniture) and ink.
 * Kept free of three.js.
 */
import { useEffect, useMemo, useState } from 'react';

/** The computed colour of a CSS value (custom properties and all), as the browser resolves it. */
function computedColor(css) {
  const probe = document.createElement('span');
  probe.style.color = css;
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

/**
 * A CSS colour (oklch, custom properties and all) as an rgb() string three.js can read.
 * Many tokens are translucent in the dark theme (white at 16%): a mesh is opaque, so the
 * colour is laid over the portal's sunk ground first, the way the page shows it, instead of
 * being read as solid white.
 */
export function resolveColor(css, fallback) {
  try {
    const value = computedColor(css);
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!ctx || !value) return fallback;
    const ground = computedColor('var(--surface-sunk)');
    ctx.fillStyle = ground || '#ffffff';
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  } catch {
    return fallback;
  }
}

/** Changes whenever the portal's theme does (the dark class, or the business's colours). */
export function useThemeVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const watch = new MutationObserver(() => setVersion((v) => v + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => watch.disconnect();
  }, []);
  return version;
}

/** Token name, and the colour to use where no browser can resolve it (tests, old browsers). */
const TOKENS = {
  floor: ['var(--line-firm)', '#d4d2cf', '#3d3c3a'],
  wall: ['var(--text-3)', '#7b7975', '#555350'],
  top: ['var(--surface)', '#ffffff', '#33322f'],
  frame: ['var(--text-3)', '#7b7975', '#a09d98'],
  chair: ['var(--text-2)', '#5f5d59', '#c7c4be'],
  seat: ['var(--accent-soft)', '#ecebe9', '#444240'],
  plate: ['var(--surface-raise)', '#fbfaf8', '#4a4846'],
  glass: ['var(--cool-bg)', '#eaf0f9', '#4d6a94'],
  paper: ['var(--surface-sunk)', '#e9e8e6', '#5a5855'],
  unknown: ['var(--line)', '#e3e1de', '#4b4a47'],
  selected: ['var(--accent-ink)', '#222222', '#f2f2f0'],
  grid: ['var(--text-3)', '#7b7975', '#a09d98'],
  go: ['var(--go)', '#1e7a4c', '#5cc98f'],
  stop: ['var(--stop)', '#b42318', '#f2867a'],
};

export function readPalette() {
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const out = { dark };
  Object.entries(TOKENS).forEach(([name, [css, light, night]]) => { out[name] = resolveColor(css, dark ? night : light); });
  return out;
}

/** The palette, read again when the theme changes. */
export function useFloorPalette() {
  const version = useThemeVersion();
  // version is the trigger: the tokens are read again when the theme changes.
  return useMemo(() => readPalette(), [version]); // eslint-disable-line react-hooks/exhaustive-deps
}
