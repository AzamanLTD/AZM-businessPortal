// The parts a storefront is built from, `blueprint.components`: stored beside
// `blueprint.presentation` and never inside it. Shop and Eat only. Optional:
// left out of a save the server keeps what it has, null clears it, and it
// needs a presentation. The rules are those of services/experienceBlueprintService.js.
//
//   { version: 1, header, banner, edge, body, type, categories, icons, cards, action }
//
// With components on they arrange the page; the presentation still gives the
// banner its words, the items their order and the accent its colour.
import { stableJson } from '@/lib/storefrontVersions';

export const ACTION_CORNERS = {
  classic: 'Layout default', soft: 'Soft', square: 'Squared', round: 'Rounded',
};
export const validActionCorners = value =>
  typeof value === 'string' && Object.hasOwn(ACTION_CORNERS, value);

export const localStudioPreview = () => import.meta.env.DEV &&
  import.meta.env.VITE_STUDIO_FLUTTER_PREVIEW === 'true' &&
  ['localhost', '127.0.0.1'].includes(window.location.hostname);
// Publish only after both the server and the customer app support the field.
export const canPublishCorners = () => import.meta.env.VITE_STUDIO_PRODUCT_CORNERS === 'true';

export function cornerProblem(draft, saved) {
  const corners = draft?.sections?.forms?.corners;
  if (corners === undefined) return null;
  if (!validActionCorners(corners)) return 'Choose a valid product button shape.';
  if (corners !== saved?.sections?.forms?.corners && !canPublishCorners()) {
    return 'Product button corners are in preview. Choose Layout default before saving.';
  }
  return null;
}
import { PALETTES, picksItems } from '@/lib/storefrontPresentation';

const part = (field, title, at, options, size = {}) => Object.freeze({ field, title, at, options: Object.freeze(options), size });
/** In the order of the presets below. `at` is the part of the phone a change shows, `size` what each choice measures. */
export const COMPONENTS = Object.freeze([
  part('header', 'Header', 'top', { compact: 'Compact', centered: 'Centred', split: 'Branch' }, { compact: '64 dp', centered: '64 dp', split: '64 dp' }),
  part('banner', 'Banner', 'top', { none: 'None', panorama: 'Wide', poster: 'Poster', collage: 'Collage' }, { none: 'Off', panorama: '176 dp', poster: '350 dp', collage: '200 dp' }),
  part('edge', 'Lower edge', 'top', { straight: 'Straight', round: 'Rounded', wave: 'Wave' }),
  part('body', 'Page colour', 'top', { paper: 'Paper', cream: 'Cream', midnight: 'Midnight' }),
  part('type', 'Section type', 'categories', { modern: 'Modern', editorial: 'Editorial', bold: 'Condensed' }, { modern: '23 sp', editorial: '25 sp', bold: '30 sp' }),
  part('categories', 'Categories', 'categories', { chips: 'Chips', photos: 'Photos', tiles: 'Tiles' }),
  part('icons', 'Header icons', 'top', { outline: 'Outline', solid: 'Solid', colour: 'Colour' }, { outline: '21 dp', solid: '21 dp', colour: '21 dp' }),
  part('cards', 'Product layout', 'cards', { rows: 'Rows', grid: 'Grid', shelf: 'Shelf' }, { rows: '82 × 82 dp', grid: '173 × 152 dp', shelf: '160 × 140 dp' }),
  part('action', 'Card action', 'cards', { circle: 'Circle', pill: 'Pill', bar: 'Price bar' }),
]);
const FIELDS = COMPONENTS.map(({ field }) => field);

const preset = (title, category, ...values) => Object.freeze({
  title, category,
  value: Object.freeze({ version: 1, ...Object.fromEntries(FIELDS.map((field, i) => [field, values[i]])) }),
});
const PRESETS = [
  preset('Grill house', 'FOOD_BEVERAGE', 'split', 'collage', 'round', 'cream', 'editorial', 'photos', 'outline', 'grid', 'bar'),
  preset('Night menu', 'FOOD_BEVERAGE', 'centered', 'poster', 'wave', 'midnight', 'bold', 'chips', 'solid', 'rows', 'pill'),
  preset('Quick lunch', 'FOOD_BEVERAGE', 'compact', 'panorama', 'straight', 'paper', 'modern', 'tiles', 'colour', 'shelf', 'circle'),
  preset('Fashion edit', 'RETAIL', 'centered', 'poster', 'round', 'paper', 'bold', 'chips', 'outline', 'grid', 'circle'),
  preset('Streetwear', 'RETAIL', 'compact', 'collage', 'straight', 'midnight', 'modern', 'tiles', 'colour', 'shelf', 'bar'),
];
export const presetsFor = (category) => PRESETS.filter((p) => p.category === category);
/** The ready combination these choices are, or null for the merchant's own mix. */
export const presetOf = (components, category) => presetsFor(category).find((p) => stableJson(p.value) === stableJson(components)) || null;
export const newComponents = (category) => ({ ...presetsFor(category)[0].value });

/** A whole set of choices this business can use. Anything else is not drawn. */
export function componentsFit(value, category) {
  return picksItems(category) && value?.version === 1 && Object.keys(value).length === FIELDS.length + 1
    && COMPONENTS.every(({ field, options }) => Object.keys(options).includes(value[field]));
}

const LETTERS = { header: 'h', banner: 'b', type: 't', categories: 'c', icons: 'i', cards: 'p', action: 'a' };
/** The picture of a choice, or null for the ones drawn from a colour or a shape. No banner has no picture, so b0 is the wide one. */
export function sampleOf(field, value) {
  if (!LETTERS[field] || value === 'none') return null;
  const at = Object.keys(COMPONENTS.find((c) => c.field === field).options).indexOf(value);
  return `/studio/components/${LETTERS[field]}${field === 'banner' ? at - 1 : at}.png`;
}

/**
 * The colour of buttons and the chosen category: always light enough for dark
 * words, so it reads on every page colour. A business with no brand colour
 * gets a standard one for its vertical.
 */
export function accentColour(palette, business, category) {
  // Match BusinessProfile.storefrontAccent before applying the same white wash as Flutter.
  const brand = [business?.brandAccentColor, business?.adAccentColor]
    .find(value => typeof value === 'string' && /^#[a-fA-F0-9]{6}$/.test(value));
  const tone = palette === 'brand' ? brand : PALETTES[palette]?.tone;
  if (!tone) return category === 'RETAIL' ? '#afd4ff' : '#ffcc57';
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(tone.slice(i, i + 2), 16) * 0.35 + 255 * 0.65).toString(16).padStart(2, '0')).join('')}`;
}

/** A save that named components, or cleared them, must come back saying so. */
export const componentsKept = (sent, saved) => (sent.sections === undefined
  || stableJson(sent.sections) === stableJson(saved.sections ?? null)) && (sent.components === undefined
  || stableJson(sent.components) === stableJson(saved.components ?? null));

/** [name, newer, mine] for each part that differs. With no layout on one side the layout itself is the difference. */
export function componentsDifferences(mine, newer) {
  if (!mine.presentation || !newer.presentation) return [];
  const [own, theirs] = [mine.components, newer.components];
  if (!own && !theirs) return [];
  const design = (components) => (components ? 'Built from components' : 'Ready-made layout');
  if (!own || !theirs) return [['Page design', design(theirs), design(own)]];
  const changes = COMPONENTS.filter(({ field }) => own[field] !== theirs[field])
    .map(({ field, title, options }) => [title, options[theirs[field]] || '—', options[own[field]] || '—']);
  if (stableJson(mine.sections ?? null) !== stableJson(newer.sections ?? null)) {
    const summary = s => s ? s.blocks.map(b => b.kind === 'feature' ? 'Item banner' : b.kind).join(', ') + ' · ' + s.flow + ' · ' + s.price + ' · ' + (s.paper || 'preset') + ' · ' + (s.accent || 'preset') : 'Preset';
    changes.push(['Store sections', summary(newer.sections), summary(mine.sections)]);
  }
  return changes;
}
