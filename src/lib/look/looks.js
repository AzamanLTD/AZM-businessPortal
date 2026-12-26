/**
 * A business's look, and what is drawn from it.
 *
 * Two things are kept apart:
 *
 *   the look      belongs to the business: its colour and the paper tone.
 *                 (A look saved before also names a rail, a corner shape, a
 *                 backdrop and a woven band; they are kept as they were, so
 *                 nothing saved is lost, and no longer change what is drawn.)
 *   the comfort   belongs to the person at this screen: light or dark, how
 *                 much moves, whether the side bar shows page names.
 *
 * `deriveLook` turns a look into the CSS variables the stylesheet reads. It is
 * the only place a business's colour becomes tokens, and it never lets a
 * choice through that cannot be read (see ./color.js).
 */
import {
  cleanHex, contrast, hexToOklch, oklchToHex, textOn, withContrast,
} from './color';
import { HOUSE_LOOK, LOOK_FOR_TYPE } from './house';

export const PAPERS = {
  warm: { label: 'Warm', hue: 75, tint: 1 },
  cool: { label: 'Cool', hue: 250, tint: 1.5 },
  stone: { label: 'Stone', hue: 75, tint: 0 },
  // Takes its hue from the business's colour.
  tinted: { label: 'Tinted', hue: null, tint: 2.6 },
};
export const RAILS = { ink: 'Ink', tint: 'Tinted', paper: 'Paper' };
export const SHAPES = { crisp: 'Crisp', soft: 'Soft', round: 'Round' };
export const BACKDROPS = { plain: 'Plain', glow: 'Glow', weave: 'Weave', grain: 'Grain' };
export const MODES = { light: 'Light', dark: 'Dark', auto: 'Device' };
// Full and Lite move; Calm is the Still tier (nothing moves). The same three
// tiers as the visual quality in the app (src/stage/tier.js).
export const MOTIONS = { full: 'Full', lite: 'Lite', calm: 'Calm' };
/** Where the open pages stand on a wide screen; on a phone they are always at the top. */
export const TABS_AT = { top: 'At the top', left: 'At the left' };

/** The visual tier a movement choice stands for: Full, Lite or Still. */
export const tierOfMotion = (motion) => (motion === 'calm' ? 'still' : motion === 'lite' ? 'lite' : 'full');

/** Ready-made looks. A business starts from one and changes what it likes. */
export const PRESETS = [
  { id: 'harmattan', name: 'Harmattan', note: 'Burnt orange, warm paper', accent: '#d9622b', paper: 'warm', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'atlantic', name: 'Atlantic', note: 'Deep blue, cool paper', accent: '#1f5fd0', paper: 'cool', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'kakum', name: 'Kakum', note: 'Forest green, warm paper', accent: '#1e8a5b', paper: 'warm', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'hibiscus', name: 'Hibiscus', note: 'Sobolo red, warm paper', accent: '#c8245c', paper: 'warm', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'gold-coast', name: 'Gold Coast', note: 'Gold, warm paper', accent: '#e0a100', paper: 'warm', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'indigo', name: 'Indigo', note: 'Blue-violet, cool paper', accent: '#4b3fd6', paper: 'cool', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'lagoon', name: 'Lagoon', note: 'Teal, cool paper', accent: '#0f9b8e', paper: 'cool', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'cocoa', name: 'Cocoa', note: 'Roasted brown, tinted paper', accent: '#8a4b2a', paper: 'tinted', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'azaman', name: 'Azaman', note: 'The house violet, cool paper', accent: '#6c4fd1', paper: 'cool', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
  { id: 'ink', name: 'Ink', note: 'Black and white, stone paper', accent: '#1a1815', paper: 'stone', rail: 'ink', shape: 'soft', backdrop: 'plain', weave: false },
];

/**
 * @typedef {object} Look
 * @property {string|null} preset   the ready-made look this is, while it is exactly that one
 * @property {string} accent        '#rrggbb'
 * @property {string} paper
 * @property {string} rail
 * @property {string} shape
 * @property {string} backdrop
 * @property {boolean} weave
 */

/** @param {any} preset @returns {Look} */
const strip = ({ id, name, note, ...look }) => ({ ...look, preset: id });

/** @returns {Look|null} */
export function presetLook(id) {
  const found = PRESETS.find((p) => p.id === id);
  return found ? strip(found) : null;
}

/**
 * Where a portal starts before anyone has chosen (see ./house.js).
 * @param {string} [kind]
 * @returns {Look}
 */
export function defaultLook(kind) {
  return presetLook(LOOK_FOR_TYPE[kind] || HOUSE_LOOK) || presetLook('ink');
}

export const DEFAULT_COMFORT = { mode: 'light', motion: 'full', sidenav: 'open', tabs: 'top' };

const oneOf = (value, table, fallback) => (Object.prototype.hasOwnProperty.call(table, value) ? value : fallback);

/**
 * Whatever was stored (this device, or one day the server) made safe: every
 * field is either a value this version understands or the fallback's.
 * @param {any} raw
 * @param {Look} [fallback]
 * @returns {Look}
 */
export function normalizeLook(raw, fallback = defaultLook()) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    preset: typeof r.preset === 'string' && PRESETS.some((p) => p.id === r.preset) ? r.preset : (r.accent ? null : fallback.preset ?? null),
    accent: cleanHex(r.accent) || fallback.accent,
    paper: oneOf(r.paper, PAPERS, fallback.paper),
    rail: oneOf(r.rail, RAILS, fallback.rail),
    shape: oneOf(r.shape, SHAPES, fallback.shape),
    backdrop: oneOf(r.backdrop, BACKDROPS, fallback.backdrop),
    weave: typeof r.weave === 'boolean' ? r.weave : fallback.weave,
  };
}

export function normalizeComfort(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: oneOf(r.mode, MODES, DEFAULT_COMFORT.mode),
    motion: oneOf(r.motion, MOTIONS, DEFAULT_COMFORT.motion),
    sidenav: r.sidenav === 'collapsed' ? 'collapsed' : 'open',
    tabs: oneOf(r.tabs, TABS_AT, DEFAULT_COMFORT.tabs),
  };
}

/** True when a look is one of the ready-made ones: its colour and its paper. */
export function matchesPreset(look) {
  const p = presetLook(look.preset);
  return !!p && ['accent', 'paper'].every((k) => p[k] === look[k]);
}

const GREY = 0.03; // below this chroma a colour reads as grey

/**
 * A look, as the variables the stylesheet reads.
 *
 * @param {Look} look
 * @param {boolean} dark
 * @returns {{ vars: Record<string,string>, attrs: Record<string,string>, report: object }}
 */
export function deriveLook(look, dark) {
  const brand = hexToOklch(look.accent) || hexToOklch('#1a1815');
  const grey = brand.c < GREY;
  const paper = PAPERS[look.paper] || PAPERS.warm;
  const paperHue = paper.hue ?? (grey ? 75 : brand.h);
  const paperTint = grey && paper.hue == null ? 0 : paper.tint;

  // The surfaces text and fills are judged against: the one that leaves the
  // least room in each mode (the sunk well in light, the raised sheet in dark).
  const worst = oklchToHex(dark
    ? { l: 0.216, c: 0.007 * paperTint, h: paperHue }
    : { l: 0.951, c: 0.004 * paperTint, h: paperHue });

  // The fill is the business's colour, exactly, unless it would vanish: a
  // bright yellow stays the yellow it is (black is written on it, and a
  // button has an edge). Only a colour that is all but the surface itself is
  // moved: near-white on paper, near-black on slate.
  let fill = cleanHex(look.accent);
  if (dark) {
    if (grey) fill = brand.l < 0.6 ? '#f2f0ed' : fill;
    else if (contrast(fill, worst) < 1.5) fill = oklchToHex({ ...brand, l: Math.max(brand.l, 0.62) });
  } else if (contrast(fill, worst) < 1.12) {
    fill = grey ? '#1a1815' : oklchToHex({ ...brand, l: 0.62 });
  }
  const shown = hexToOklch(fill);
  const on = textOn(fill);

  const tone = (l, c) => oklchToHex({ l, c: grey ? 0 : Math.min(brand.c, c), h: brand.h });
  const soft = dark ? tone(0.27, 0.06) : tone(0.955, 0.04);
  const beside = (turn) => (grey
    ? oklchToHex({ l: Math.min(0.9, Math.max(0.2, shown.l + turn / 200)), c: 0, h: 0 })
    : oklchToHex({ l: dark ? Math.min(0.78, Math.max(0.6, shown.l)) : Math.min(0.7, Math.max(0.5, shown.l)), c: shown.c * 0.9, h: shown.h + turn }));

  return {
    vars: {
      '--accent': fill,
      '--accent-text': on.text,
      // The colour as text or an icon on a surface: readable, same hue.
      // Readable on the surfaces and on its own tint (a selected row).
      '--accent-ink': withContrast(withContrast(fill, worst, 4.5), soft, 4.5),
      '--accent-soft': soft,
      '--accent-edge': dark ? tone(0.42, 0.09) : tone(0.86, 0.08),
      '--accent-2': beside(42),
      '--accent-3': beside(-34),
      '--acc-h': String(Math.round(grey ? paperHue : brand.h)),
      '--acc-c': grey ? '0' : String(Math.round(Math.min(brand.c, 0.2) * 1000) / 1000),
      '--n-h': String(Math.round(paperHue)),
      '--n-c': String(paperTint),
    },
    // Nothing but colour and paper changes what is drawn.
    attrs: {},
    report: {
      fill,
      // The surface the colour was judged against, as text.
      ground: worst,
      // The colour was moved so it stays visible in this mode.
      adjusted: fill !== cleanHex(look.accent),
      text: on.text,
      textRatio: Math.round(on.ratio * 10) / 10,
    },
  };
}
