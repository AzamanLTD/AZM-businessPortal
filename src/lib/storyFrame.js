// The colours of a product on a story, by the rules the app draws it with
// (AZM-frontend lib/widgets/stories/product/story_product_frame.dart), so the
// preview here is what people will see there.

// The app's own five verticals, for a business that never chose a colour.
const VERTICALS = { FOOD_BEVERAGE: '#E4572E', RETAIL: '#7B5CD6', HOSPITALITY: '#0E9AA7', LOGISTICS: '#2F9E5B' };
const PLAIN = '#4A4A4F';

const channels = (hex) => hex.slice(1).match(/../g).map((v) => parseInt(v, 16));
const darker = (hex, by) => `#${channels(hex).map((v) => Math.round(v * (1 - by)).toString(16).padStart(2, '0')).join('')}`;
const light = (hex) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722 + 0.05;
};

/** { ground, shop, ink }: behind the card, the card, and the words on it. */
export function storyTones(business) {
  const own = business?.brandAccentColor;
  let shop = /^#[0-9a-f]{6}$/i.test(own || '') ? own : VERTICALS[business?.category] ?? PLAIN;
  if (1.05 / light(shop) < 1.3) shop = darker(shop, 0.16); // a white shop on the white paper keeps two tones
  return { ground: darker(shop, 0.62), shop, ink: light(shop) / 0.05 > 1.05 / light(shop) ? '#000000' : '#ffffff' };
}
