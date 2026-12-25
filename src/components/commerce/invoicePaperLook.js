/**
 * How an invoice's paper is coloured, and the shape of its torn edge. Shared by
 * the paper on screen (InvoicePaper.jsx) and the printed copy (lib/invoicePdf.js).
 */
import { cleanHex, textOn, withContrast } from '@/lib/look/color';

/** The sheet itself: lit by day, dimmed at night so it does not glare. */
export const PAPER = { light: '#fbf8f1', dark: '#d8d2c5' };
/** Ink, for a shop that has not chosen a colour. */
export const PLAIN = '#1d1f22';

/**
 * `shop` is the shop's colour as it chose it (a fill), `on` what is written on
 * it, and `ink` the nearest shade of it that can be read on the paper.
 */
export function paperColours(accent, dark = false) {
  const shop = cleanHex(accent) || PLAIN;
  return { shop, on: textOn(shop).text, ink: withContrast(shop, dark ? PAPER.dark : PAPER.light, 4.5) };
}

/** The colour the server sent with the invoice, or the shop's own when an older server sends none. */
export const shopColour = (invoice, business) => cleanHex(invoice?.businessProfile?.accentColor)
  || cleanHex(business?.brandAccentColor) || cleanHex(business?.adAccentColor) || null;

// The slip has been torn off a paid invoice. The teeth are fixed, not random:
// the same invoice always looks the same.
const TEETH = 44;
export const TORN_EDGE = `polygon(0% 0%, 100% 0%, ${Array.from({ length: TEETH + 1 }, (_, k) => {
  const i = TEETH - k;
  const x = ((i * 7919) % 13) / 13;
  return `${((i / TEETH) * 100).toFixed(2)}% calc(100% - ${(i % 2 ? 1 + x * 4 : 5 + x * 5).toFixed(1)}px)`;
}).join(', ')})`;

/** The stamp the server's status calls for. Nothing else ever stamps an invoice. */
export const stampFor = (status) => ({ PAID: 'PAID', VOIDED: 'VOID' }[status] || null);

/** "GH₵ 1,250.00" under a column already headed GH₵ (an approximate figure keeps its ≈). */
export const bareCedi = (text) => String(text).replace(/GH₵\s?/, '');
