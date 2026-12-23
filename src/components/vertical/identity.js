/**
 * Each vertical's colour in the portal, and what is drawn from it.
 *
 * Eat, Shop, Stay, Ride and Fuel keep the colours they have in the app. In the
 * portal they are a quiet thread, not a theme: they colour the hero picture
 * and one small mark, never a button, a link or a status. The business's own
 * look (src/lib/look) still decides the accent of the whole portal.
 *
 * Like the business's look, nothing is let through that cannot be read: the
 * colour as text (`--v-ink`) is moved just far enough to reach 4.5:1 on the
 * surfaces it sits on, in light and in dark, and what is written on the fill
 * (`--v-on`) is whichever of white and black reads. Pure functions, no DOM.
 */
import {
  cleanHex, contrast, hexToOklch, oklchToHex, textOn, withContrast,
} from '@/lib/look/color';

/** The app's own vertical colours (Eat, Shop, Stay, Ride, Fuel). */
export const VERTICAL_HUES = {
  eat: '#E4572E',
  shop: '#7B5CD6',
  stay: '#0E9AA7',
  ride: '#2F9E5B',
  fuel: '#E0A100',
};

/** The portal's own neutral surfaces, as hex, for the two modes (see instrument.css). */
const SURFACES = {
  light: { sheet: oklchToHex({ l: 1, c: 0, h: 75 }), sunk: oklchToHex({ l: 0.955, c: 0.003, h: 75 }) },
  dark: { sheet: oklchToHex({ l: 0.215, c: 0.004, h: 75 }), sunk: oklchToHex({ l: 0.255, c: 0.004, h: 75 }) },
};

/** The surfaces a vertical's text colour is judged on: the card and the sunk upper tone. */
export const surfacesFor = (dark) => SURFACES[dark ? 'dark' : 'light'];

/**
 * The variables a vertical contributes, for one mode.
 * @param {string} key  'eat' | 'shop' | 'stay' | 'ride' | 'fuel'
 * @param {boolean} dark
 * @returns {{ vars: Record<string,string>, report: { ink: string, soft: string, fill: string, inkOnSheet: number, inkOnSunk: number, inkOnSoft: number, on: string, onRatio: number } } | null}
 *   null for a business that is not one of the five verticals
 */
export function verticalTokens(key, dark) {
  const fill = cleanHex(VERTICAL_HUES[key]);
  if (!fill) return null;
  const brand = hexToOklch(fill);
  const { sheet, sunk } = surfacesFor(dark);
  const tone = (l, c) => oklchToHex({ l, c: Math.min(brand.c, c), h: brand.h });
  const soft = dark ? tone(0.3, 0.055) : tone(0.955, 0.04);
  const edge = dark ? tone(0.42, 0.09) : tone(0.87, 0.07);
  // Readable on the card, on the sunk tone and on its own tint.
  let ink = fill;
  [sheet, sunk, soft].forEach((ground) => { ink = withContrast(ink, ground, 4.5); });
  [sheet, sunk, soft].forEach((ground) => { ink = withContrast(ink, ground, 4.5); });
  const on = textOn(fill);
  return {
    vars: {
      '--v': fill,
      '--v-ink': ink,
      '--v-soft': soft,
      '--v-edge': edge,
      '--v-on': on.text,
    },
    report: {
      fill, ink, soft, on: on.text, onRatio: on.ratio,
      inkOnSheet: contrast(ink, sheet),
      inkOnSunk: contrast(ink, sunk),
      inkOnSoft: contrast(ink, soft),
    },
  };
}
