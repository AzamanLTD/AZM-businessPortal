/**
 * Colour arithmetic for a business's own look.
 *
 * A business may pick any colour. Everything drawn from it (the text that sits
 * on it, the tint behind a selected row, the colour of a link) is worked out
 * here in OKLCH, where equal steps look equal, and checked against the WCAG
 * contrast ratio so no choice can make the portal unreadable.
 *
 * Pure functions, no DOM. Colours travel as '#rrggbb'.
 */

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/** '#abc' or '#aabbcc' (any case, '#' optional) to [r, g, b] in 0..1, or null. */
export function parseHex(hex) {
  if (typeof hex !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const s = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
}

export function toHex(rgb) {
  return `#${rgb.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A hex colour in canonical form ('#rrggbb', lower case), or null when it is not one. */
export function cleanHex(hex) {
  const rgb = parseHex(hex);
  return rgb ? toHex(rgb) : null;
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/**
 * sRGB (0..1) to OKLCH { l: 0..1, c: 0..~0.37, h: degrees }.
 * @param {number[]} rgb
 */
export function rgbToOklch(rgb) {
  const [r, g, b] = rgb;
  const lr = toLinear(r); const lg = toLinear(g); const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const c = Math.hypot(A, B);
  // A grey has no hue; 0 keeps the answer stable instead of an arbitrary angle.
  const h = c < 1e-4 ? 0 : (Math.atan2(B, A) * 180 / Math.PI + 360) % 360;
  return { l: L, c, h };
}

/** OKLCH to linear sRGB, unclamped: values outside 0..1 are outside what a screen shows. */
function oklchToLinear({ l, c, h }) {
  const rad = h * Math.PI / 180;
  const a = c * Math.cos(rad); const b = c * Math.sin(rad);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.7076147010 * s_,
  ];
}

const showable = (lin) => lin.every((v) => v >= -0.0005 && v <= 1.0005);

/**
 * OKLCH to a hex a screen can show. A colour too vivid for sRGB keeps its
 * lightness and hue and gives up only as much chroma as it must.
 */
export function oklchToHex(color) {
  const l = clamp01(color.l);
  const h = ((color.h % 360) + 360) % 360;
  let c = Math.max(0, color.c);
  let lin = oklchToLinear({ l, c, h });
  if (!showable(lin)) {
    let lo = 0; let hi = c;
    for (let i = 0; i < 22; i += 1) {
      const mid = (lo + hi) / 2;
      if (showable(oklchToLinear({ l, c: mid, h }))) lo = mid; else hi = mid;
    }
    c = lo;
    lin = oklchToLinear({ l, c, h });
  }
  return toHex(lin.map((v) => fromLinear(clamp01(v))));
}

export function hexToOklch(hex) {
  const rgb = parseHex(hex);
  return rgb ? rgbToOklch(rgb) : null;
}

/** WCAG relative luminance of a hex colour, 0 (black) to 1 (white). */
export function luminance(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours, 1 to 21. */
export function contrast(a, b) {
  const la = luminance(a); const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * The nearest colour to `hex`, same hue, that reaches `min` contrast against
 * `against`. It moves away from the background: darker on a light one, lighter
 * on a dark one. Returns the colour unchanged when it already passes.
 */
export function withContrast(hex, against, min = 4.5) {
  if (contrast(hex, against) >= min) return cleanHex(hex);
  const base = hexToOklch(hex);
  if (!base) return null;
  const darker = luminance(against) > 0.4;
  let best = cleanHex(hex);
  for (let step = 1; step <= 60; step += 1) {
    const l = base.l + (darker ? -1 : 1) * step * 0.012;
    if (l <= 0.02 || l >= 0.99) break;
    best = oklchToHex({ ...base, l });
    if (contrast(best, against) >= min) return best;
  }
  // Ran out of room at this chroma (a very pale tint on white, say): fall back
  // to ink or paper, which always pass.
  return darker ? '#14120f' : '#f7f5f2';
}

export const WHITE = '#ffffff';
export const INK = '#000000';

/**
 * What to write in on top of a fill: white when it reads (it looks cleaner on
 * a coloured button), ink otherwise. For any fill one of the two reaches
 * AA-large; `ratio` says how well the choice reads.
 */
export function textOn(fill) {
  const white = contrast(fill, WHITE);
  const ink = contrast(fill, INK);
  if (white >= 4.5 || white >= ink) return { text: WHITE, ratio: white };
  return { text: INK, ratio: ink };
}
