// How the chosen storefront layout is drawn, `blueprint.styling`: stored beside
// `blueprint.presentation` and never inside it, because the server refuses an
// unknown field there. Optional: left out of a save the server keeps what it
// has, null clears it, and a store with none keeps each layout's own details.
//
//   { version: 1, price, heading, label, photo }
//
// It moves what the business already has. It never changes a price, a unit or
// an hour. The rules here are those of services/experienceBlueprintService.js.
import { isPumpLayout } from '@/lib/storefrontPresentation';
import { stableJson } from '@/lib/storefrontVersions';

const PRICES = Object.freeze({ aligned: 'Aligned', below: 'Below', tag: 'Paper tag', overlay: 'Photo label' });
const HEADINGS = Object.freeze({ editorial: 'Editorial', clean: 'Clean', bold: 'Bold' });
const LABELS = Object.freeze({ plain: 'Plain', category: 'Category', numbered: 'Numbered' });
const PHOTOS = Object.freeze({ original: 'Original', soft: 'Soft edges', whole: 'Show whole item', hidden: 'Hide photos' });
const CHOICES = Object.freeze({ price: PRICES, heading: HEADINGS, label: LABELS, photo: PHOTOS });

const ON_PHOTO = ['tag', 'overlay'];
const TAKES_PRICE_ON_PHOTO = ['lookbook', 'drop', 'spotlight', 'boutique', 'dishbook', 'cafe'];
const IN_WORDS = ['tasting', 'departures', 'route', 'station', 'services', 'finder'];

/** What each kind of business calls the figure and the label it styles. */
const WORDS = {
  RETAIL: { price: 'Price', category: 'Section', hint: '' },
  FOOD_BEVERAGE: { price: 'Price', category: 'Section', hint: '' },
  HOSPITALITY: { price: 'Nightly rate', category: 'Room type', hint: 'The rate always says it is for one night.' },
  LOGISTICS: { price: 'Fare', category: 'Vehicle', hint: 'The fare stays with its departure.' },
  FUEL: { price: 'Hours', category: 'Area', hint: 'These are the opening hours you set. No pump price is shown.' },
};
const wordsFor = (category) => WORDS[category] || WORDS.RETAIL;

export const priceOnPhoto = (styling) => ON_PHOTO.includes(styling?.price);

const shopPhotos = ['lookbook', 'aisles', 'drop', 'catalogue', 'spotlight', 'boutique'];
const needsClearFrame = (photo) => photo === 'hidden' || photo === 'whole';

const allowed = (template) => ({
  price: Object.keys(PRICES).filter((v) => !ON_PHOTO.includes(v) || TAKES_PRICE_ON_PHOTO.includes(template)),
  heading: Object.keys(HEADINGS),
  label: Object.keys(LABELS),
  photo: IN_WORDS.includes(template) ? ['original'] : Object.keys(PHOTOS).filter(v => v !== 'whole' || shopPhotos.includes(template)),
});

/** The styling is one this template can draw. The pump layouts have no details to style. */
export function stylingFits(styling, template) {
  if (!styling || isPumpLayout(template) || styling.version !== 1 || Object.keys(styling).length !== 5) return false;
  const can = allowed(template);
  return Object.keys(CHOICES).every((field) => can[field].includes(styling[field]))
    && !(priceOnPhoto(styling) && needsClearFrame(styling.photo));
}

/** The same choices on another template; one it cannot draw becomes the plainest it can, and a pump layout has none. */
export function fitStyling(styling, template) {
  if (!styling) return styling;
  if (isPumpLayout(template)) return null;
  const can = allowed(template);
  const photo = can.photo.includes(styling.photo) ? styling.photo : 'original';
  const price = can.price.includes(styling.price) && !(priceOnPhoto(styling) && needsClearFrame(photo)) ? styling.price : 'aligned';
  return { ...styling, price, photo };
}

const START = {
  lookbook: ['below', 'editorial'], boutique: ['tag', 'editorial'], drop: ['tag', 'bold'], spotlight: ['aligned', 'editorial'],
  dishbook: ['below', 'editorial'], tasting: ['aligned', 'editorial', 'numbered'], cafe: ['overlay', 'editorial'],
  tower: ['aligned', 'clean'], villas: ['below', 'editorial'], retreat: ['below', 'editorial'],
};
/** Where a merchant starts when they first style a layout. A price goes on the photo only if there are photos. */
export function newStyling(template, items = []) {
  const [price, heading, label = 'plain'] = START[template] || ['aligned', 'clean'];
  const bare = items.length > 0 && !items.some((x) => x.images.length);
  return { version: 1, price: bare && (template === 'lookbook' || ON_PHOTO.includes(price)) ? 'aligned' : price, heading, label, photo: 'original' };
}

/**
 * The controls worth offering: [{ field, legend, options, hint }]. A choice that
 * would change nothing on this template, or with this business's own content, is
 * left out, unless it is the one already saved.
 */
export function stylingControls(styling, template, category, items) {
  const words = wordsFor(category);
  const can = allowed(template);
  const known = items.length > 0;
  const pictured = !known || items.some((x) => x.images.length);
  const labelled = !known || items.some((x) => x.kind);
  const dead = {
    price: (v) => ON_PHOTO.includes(v) && (needsClearFrame(styling.photo) || !pictured),
    label: (v) => v === 'category' && !labelled,
    photo: (v) => (v === 'soft' || v === 'whole') && !pictured,
  };
  const titles = { ...CHOICES, label: { ...LABELS, category: words.category } };
  const options = (field) => Object.fromEntries(can[field]
    .filter((v) => styling[field] === v || !dead[field]?.(v)).map((v) => [v, titles[field][v]]));
  let priceHint = words.hint;
  if (TAKES_PRICE_ON_PHOTO.includes(template)) {
    if (styling.photo === 'whole') priceHint = 'Prices stay off the photo so customers can see the entire item.';
    else if (styling.photo === 'hidden') priceHint = 'A paper tag or photo label needs a photo, so show photos to use one.';
    else if (priceOnPhoto(styling) && known && items.some((x) => !x.images.length)) priceHint = 'An item with no photo has its price under its name.';
  }
  return [
    { field: 'price', legend: words.price, options: options('price'), hint: priceHint },
    { field: 'heading', legend: 'Heading style', options: options('heading') },
    { field: 'label', legend: 'Item label', options: options('label') },
    { field: 'photo', legend: 'Photos', options: options('photo'), hint: styling.photo === 'hidden' ? 'An opened item still shows its photos when Gallery is on.' : '' },
  ].filter(({ options: list }) => Object.keys(list).length > 1);
}

/** Change one choice, keeping the whole one the server accepts. */
export const restyle = (styling, field, value, template) => fitStyling({ ...styling, [field]: value }, template);

/** A save that named a styling, or cleared it, must come back saying so. */
export const stylingKept = (sent, saved) => sent.styling === undefined
  || stableJson(sent.styling) === stableJson(saved.styling ?? null);

/** [name, newer, mine] for each part of the styling that differs. With no layout on one side the layout itself is the difference. */
export function stylingDifferences(mine, newer, category) {
  if (!mine.presentation || !newer.presentation) return [];
  const words = wordsFor(category);
  const names = { price: `${words.price} position`, heading: 'Heading style', label: 'Item label', photo: 'Photos' };
  const say = (styling, field) => {
    if (!styling) return 'The layout’s own';
    return field === 'label' && styling.label === 'category' ? words.category : CHOICES[field][styling[field]] || '—';
  };
  return Object.keys(CHOICES)
    .filter((field) => mine.styling?.[field] !== newer.styling?.[field])
    .map((field) => [names[field], say(newer.styling, field), say(mine.styling, field)]);
}
