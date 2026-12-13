/**
 * Brand kit: read a palette from a logo, propose primary / accent / neutral,
 * and check that the proposal can be read.
 *
 * Pure functions, no DOM and no network. The logo is read on the owner's own
 * device (a canvas in the browser); nothing here sends a pixel anywhere. The
 * pixel buffer comes in as { data, width, height } (the shape of ImageData),
 * so the same code runs in the browser and in tests.
 *
 * Colour arithmetic (OKLCH, WCAG contrast) is the portal's own, in
 * src/lib/look/color.js. No colour library is added.
 */
import {
  cleanHex, contrast, hexToOklch, oklchToHex, textOn, withContrast,
} from '@/lib/look/color';

/** The paper text is read on, in the light and the dark portal and app. */
export const SURFACES = Object.freeze({ light: '#ffffff', dark: '#121212' });

/** WCAG AA for normal text. */
export const MIN_TEXT = 4.5;

/** Longest side the logo is shrunk to before it is read. */
export const SAMPLE_SIDE = 64;

const ALPHA_MIN = 128;
const BUCKET_BITS = 4;

const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/**
 * The colours that make up a picture, most telling first.
 *
 * Pixels are grouped into 4,096 buckets, then each bucket is scored by how many
 * pixels it holds and how colourful it is, so a logo with a large white field
 * and a small red mark reports the red first. Near white and near black are
 * kept (a logo can be black on white) but only after the colours.
 *
 * @param {{ data: ArrayLike<number>, width: number, height: number }} image
 * @returns {{ hex: string, share: number, chroma: number, lightness: number, hue: number }[]}
 *   share is the part of the visible pixels, 0..1. Empty when the picture has
 *   no visible pixel (a blank or fully transparent image): nothing is invented.
 */
export function extractPalette(image) {
  const data = image?.data;
  if (!data || !image.width || !image.height) return [];
  const buckets = new Map();
  let seen = 0;
  const shift = 8 - BUCKET_BITS;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < ALPHA_MIN) continue;
    seen += 1;
    const key = ((data[i] >> shift) << (BUCKET_BITS * 2)) | ((data[i + 1] >> shift) << BUCKET_BITS) | (data[i + 2] >> shift);
    const b = buckets.get(key);
    if (b) { b.n += 1; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2]; }
    else buckets.set(key, { n: 1, r: data[i], g: data[i + 1], b: data[i + 2] });
  }
  if (!seen) return [];

  const found = [];
  for (const b of buckets.values()) {
    const hex = cleanHex(`#${[b.r, b.g, b.b].map((v) => Math.round(v / b.n).toString(16).padStart(2, '0')).join('')}`);
    const ok = hexToOklch(hex);
    const share = b.n / seen;
    // Ink and paper only count when nothing more colourful asks for the place.
    const edge = ok.l > 0.96 || ok.l < 0.1 ? 0.15 : 1;
    found.push({ hex, share, chroma: ok.c, lightness: ok.l, hue: ok.h, score: share * (0.15 + ok.c * 6) * edge });
  }
  found.sort((x, y) => y.score - x.score);

  // Keep colours that are visibly different from one already kept, so a
  // gradient does not report six shades of one red.
  const kept = [];
  for (const c of found) {
    const near = kept.find((k) => Math.abs(k.lightness - c.lightness) < 0.08 && Math.abs(k.chroma - c.chroma) < 0.05 && (c.chroma < 0.03 || hueGap(k.hue, c.hue) < 25));
    if (near) { near.share += c.share; continue; }
    kept.push({ hex: c.hex, share: c.share, chroma: c.chroma, lightness: c.lightness, hue: c.hue });
    if (kept.length >= 8) break;
  }
  return kept;
}

const COLOURFUL = 0.06;

/**
 * A proposal from a palette: a primary, an accent and a neutral.
 *
 *   primary  the most telling colourful colour of the logo
 *   accent   the next colourful one that differs in hue; if the logo has only
 *            one colour, a lighter neighbour of the primary (marked derived)
 *   neutral  the darkest grey-ish colour of the logo for text; if the logo has
 *            none, a near-ink tinted with the primary's hue (marked derived)
 *
 * @returns {null | { primary: string, accent: string, neutral: string,
 *   derived: { accent: boolean, neutral: boolean } }}
 *   null when the picture gave no colourful colour at all (a black and white
 *   logo): the owner then picks the primary by hand.
 */
export function proposeBrand(palette) {
  const list = Array.isArray(palette) ? palette : [];
  const colourful = list.filter((c) => c.chroma >= COLOURFUL && c.lightness > 0.1 && c.lightness < 0.96);
  const primary = colourful[0];
  if (!primary) return null;
  const second = colourful.find((c) => c !== primary && hueGap(c.hue, primary.hue) >= 30);
  const accent = second
    ? second.hex
    : oklchToHex({ l: Math.min(0.85, primary.lightness + 0.18), c: primary.chroma, h: primary.hue + 25 });
  const greys = list.filter((c) => c.chroma < COLOURFUL && c.lightness < 0.5).sort((x, y) => x.lightness - y.lightness);
  const neutral = greys[0]
    ? greys[0].hex
    : oklchToHex({ l: 0.24, c: 0.02, h: primary.hue });
  return { primary: primary.hex, accent, neutral, derived: { accent: !second, neutral: !greys[0] } };
}

/**
 * Every text-on-surface pair of a brand, in the light and the dark mode.
 *
 * Each pair has a ratio, a pass/fail against 4.5:1, and, when it fails, a
 * `fix` in plain words with a `suggest` colour that does pass on that surface.
 *
 * @param {{ primary: string, accent: string, neutral: string }} brand
 * @returns {{ id: string, mode: 'light'|'dark', label: string, text: string, surface: string,
 *   ratio: number|null, pass: boolean|null, fix: string|null, suggest: string|null }[]}
 */
export function auditBrand(brand) {
  const rows = [];
  const push = (id, mode, label, text, surface, extra = {}) => {
    const t = cleanHex(text); const s = cleanHex(surface);
    if (!t || !s) {
      rows.push({ id: `${id}-${mode}`, mode, label, text: t, surface: s, ratio: null, pass: null, fix: null, suggest: null });
      return;
    }
    const ratio = contrast(t, s);
    const pass = ratio >= MIN_TEXT;
    const suggest = pass ? null : withContrast(t, s, MIN_TEXT);
    rows.push({
      id: `${id}-${mode}`, mode, label, text: t, surface: s, ratio, pass, suggest,
      fix: pass ? null : extra.fix?.({ ratio, suggest, mode }) ?? null,
    });
  };
  const where = (mode) => (mode === 'light' ? 'light screens' : 'dark screens');

  for (const mode of ['light', 'dark']) {
    const surface = SURFACES[mode];
    push('primary-text', mode, 'Primary colour as text or link', brand?.primary, surface, {
      fix: ({ ratio, suggest }) => `On ${where(mode)} the primary reads at ${ratio.toFixed(1)} to 1; it needs ${MIN_TEXT} to 1. Use ${suggest} for text and links there, and keep the primary for buttons and shapes.`,
    });
    push('accent-text', mode, 'Accent colour as text or link', brand?.accent, surface, {
      fix: ({ ratio, suggest }) => `On ${where(mode)} the accent reads at ${ratio.toFixed(1)} to 1; it needs ${MIN_TEXT} to 1. Use ${suggest} for text there, or keep the accent for icons and shapes only.`,
    });
    push('neutral-text', mode, 'Neutral colour as body text', brand?.neutral, surface, {
      fix: ({ ratio, suggest }) => `Body text in the neutral reads at ${ratio.toFixed(1)} to 1 on ${where(mode)}; it needs ${MIN_TEXT} to 1. Use ${suggest} for body text there.`,
    });
  }

  // The label on a primary button is chosen by the portal (white or black,
  // whichever reads better), so this pair is the same in both modes.
  const primary = cleanHex(brand?.primary);
  if (primary) {
    const { text, ratio } = textOn(primary);
    rows.push({
      id: 'primary-button-label', mode: 'light', label: 'Label on a primary button', text, surface: primary,
      ratio, pass: ratio >= MIN_TEXT, suggest: null,
      fix: ratio >= MIN_TEXT ? null : `The best label on this primary reads at ${ratio.toFixed(1)} to 1; it needs ${MIN_TEXT} to 1. Pick a lighter or a darker primary.`,
    });
  } else {
    rows.push({ id: 'primary-button-label', mode: 'light', label: 'Label on a primary button', text: null, surface: null, ratio: null, pass: null, fix: null, suggest: null });
  }
  return rows;
}

/**
 * Whether the primary may be saved as the business's colour.
 *
 * Refused only when the colour cannot be read as text on either a light or a
 * dark screen, or when no label reads on a button of it (a mid-tone grey is
 * both). A colour that reads on one side only is allowed: the checks show the
 * other side as flagged, with the shade to use there. Unknown (no colour yet)
 * is refused too: nothing is saved blind.
 *
 * @returns {{ ok: boolean, reason: string|null }}
 */
export function mayUsePrimary(brand) {
  const hex = cleanHex(brand?.primary);
  if (!hex) return { ok: false, reason: 'Pick a primary colour first.' };
  const rows = auditBrand({ ...brand, primary: hex });
  const light = rows.find((r) => r.id === 'primary-text-light');
  const dark = rows.find((r) => r.id === 'primary-text-dark');
  const label = rows.find((r) => r.id === 'primary-button-label');
  if (label && label.pass === false) {
    return { ok: false, reason: 'No white or black label reads on this colour. Pick a lighter or a darker one.' };
  }
  if (light.pass === false && dark.pass === false) {
    return { ok: false, reason: 'This colour cannot be read as text on a light or a dark screen. Pick a lighter or a darker one.' };
  }
  return { ok: true, reason: null };
}

/**
 * A readable shade of the primary for the owner to take: nearest to the
 * original that passes as text on the light screen if the dark one passes, and
 * the other way round. Null when there is nothing to fix.
 */
export function readablePrimary(primary) {
  const hex = cleanHex(primary);
  if (!hex) return null;
  const rows = auditBrand({ primary: hex, accent: hex, neutral: hex });
  const light = rows.find((r) => r.id === 'primary-text-light');
  const dark = rows.find((r) => r.id === 'primary-text-dark');
  if (light.pass && dark.pass) return null;
  if (!light.pass && dark.pass) return withContrast(hex, SURFACES.light, MIN_TEXT);
  if (light.pass && !dark.pass) return withContrast(hex, SURFACES.dark, MIN_TEXT);
  // Fails both: take the shade that is closest to the colour and reads on the
  // light screen, where most storefront text is read.
  return withContrast(hex, SURFACES.light, MIN_TEXT);
}

/**
 * Reads a File (a logo the owner chose) into pixels on a canvas, at most
 * SAMPLE_SIDE on the long side. Browser only. Rejects with a plain message
 * when the file is not a picture the browser can open.
 *
 * @param {File|Blob} file
 * @returns {Promise<{ data: Uint8ClampedArray, width: number, height: number }>}
 */
export async function readLogoPixels(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Choose a picture file (PNG, JPG, WebP or SVG).');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('That picture could not be opened.'));
      el.src = url;
    });
    const w = img.naturalWidth || img.width; const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('That picture has no size the browser can read (an SVG may need a width and height).');
    const scale = Math.min(1, SAMPLE_SIDE / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale)); const height = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser cannot read colours from a picture.');
    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    return { data, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
