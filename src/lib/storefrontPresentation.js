// The storefront layout a business chose, `blueprint.presentation`, as
// services/experienceBlueprintService.js stores it. The key is optional: left
// out of a save the server keeps what it has, null clears it, and anything
// else must be complete and valid or the whole save is refused.
//
//   { version: 1, template, palette, heading, selection, media, density, showDescription }
//
// `heading` empty means the layout's own heading (HEADINGS below). `selection`
// holds product ids for Eat and Shop only: those come first, in that order,
// and everything else follows, so choosing pieces never hides the others.
import { stableJson } from '@/lib/storefrontVersions';
import { toAmount, fmtGhs } from '@/lib/cedi';
import { asList, categoryLabel, isOutOfStock, sortedSections } from '@/lib/productsModel';
import { clean, dayOf, dialled, directionsTo, stationHours } from '@/lib/stationHours';
import { cleanHex, withContrast } from '@/lib/look/color';

const layout = (key, title, about, heading, pictures = true) => Object.freeze({ key, title, about, heading, pictures });

/** By the server's own category names. `pictures: false` lists in words; its pictures show once an item is open. */
export const LAYOUTS = Object.freeze({
  RETAIL: [
    layout('lookbook', 'Lookbook', 'A campaign cover opens into a shoppable story.', 'The new collection'),
    layout('drop', 'Drop', 'One launch, bold type and a horizontal release rail.', 'The drop'),
    layout('aisles', 'Aisles', 'Browse a department, then scan its shelves.', 'Shop by aisle'),
    layout('catalogue', 'Catalogue', 'Search first, then compare names and prices in rows.', 'All pieces'),
    layout('spotlight', 'Spotlight', 'Inspect one object at a time and switch with thumbnails.', 'In the spotlight'),
    layout('boutique', 'Boutique', 'Tap a price tag in a collection collage.', 'The style board'),
  ],
  FOOD_BEVERAGE: [
    layout('dishbook', 'Dishbook', 'One large dish and its description per page.', 'Kitchen picks'),
    layout('counter', 'Quick counter', 'A short menu with prices and fast access by section.', 'Order at the counter'),
    layout('tasting', 'Tasting menu', 'A printed menu with numbered dishes and quiet typography.', 'The menu', false),
    layout('combos', 'Pairings', 'Start with one dish, then see what goes beside it. Each keeps its own price.', 'Build a plate'),
    layout('cafe', 'Café', 'Pick a section and browse it like a pastry case.', 'At the café'),
    layout('market', 'Market stalls', 'Jump between stalls and browse their horizontal shelves.', 'The food hall'),
  ],
  HOSPITALITY: [
    layout('tower', 'By floor', 'Select a floor and inspect individual rooms.', 'Find your floor'),
    layout('villas', 'Independent stays', 'Compare stays side by side with nightly rates.', 'Pick your stay'),
    layout('retreat', 'Retreat', 'Lead with the setting, then explore one stay in detail.', 'A quieter place'),
  ],
  LOGISTICS: [
    layout('departures', 'Departure board', 'Compare times and fares for the next services.', 'Departures', false),
    layout('route', 'Route guide', 'Follow the route, then select a departure.', 'Plan your route', false),
    layout('fleet', 'Vehicle first', 'See the vehicle and compare available departures.', 'Meet your ride'),
  ],
  FUEL: [
    layout('pump_board', 'Pump board', 'Large number keys for the pump, then fuel and amount.', 'Which pump are you at?', false),
    layout('pump_ticket', 'Pump ticket', 'Pump number, fuel and amount on one quick page.', 'Your fuel request', false),
  ],
});

/** Layouts a business may still have saved. They are drawn and named as before, and never offered to one that has not. */
export const EARLIER_LAYOUTS = Object.freeze({
  FUEL: [
    layout('station', 'Station board', 'Lead with the hours and the location.', '', false),
    layout('services', 'Services', 'Start from what a customer needs, then find a station for it.', 'What do you need?', false),
    layout('finder', 'Find a branch', 'Choose an area and compare branch hours.', 'Choose your area', false),
  ],
});

export const PALETTES = Object.freeze({
  brand: { title: 'Your brand' },
  ink: { title: 'Ink', tone: '#202330', wash: '#e4e4eb' },
  clay: { title: 'Clay', tone: '#883619', wash: '#fae4cf' },
  forest: { title: 'Forest', tone: '#12483c', wash: '#dfede6' },
  plum: { title: 'Plum', tone: '#64234d', wash: '#f5e3ed' },
  ocean: { title: 'Ocean', tone: '#174c72', wash: '#e2edf5' },
});
export const MEDIA = Object.freeze({ square: 'Square', portrait: 'Portrait', landscape: 'Landscape' });
export const DENSITIES = Object.freeze({ airy: 'Airy', compact: 'Compact' });
export const HEADING_MAX = 60;
export const SELECTION_MAX = 12;

const key = (category) => String(category || '').trim().toUpperCase();
export const layoutsFor = (category) => LAYOUTS[key(category)] || [];
export const earlierLayoutOf = (category, template) => (EARLIER_LAYOUTS[key(category)] || []).find((l) => l.key === template) || null;
export const layoutOf = (category, template) => layoutsFor(category).find((l) => l.key === template) || earlierLayoutOf(category, template);
/** The Fuel layouts that take a pump request, with no items, photos or detail styling. */
export const isPumpLayout = (template) => ['pump_board', 'pump_ticket'].includes(template);
/** Only a shop's products and a restaurant's dishes can be put in an order. */
export const picksItems = (category) => ['RETAIL', 'FOOD_BEVERAGE'].includes(key(category));

export const newPresentation = (template) => ({
  version: 1, template, palette: isPumpLayout(template) ? 'forest' : 'brand', heading: '', selection: [],
  media: ['lookbook', 'boutique'].includes(template) ? 'portrait'
    : ['villas', 'retreat', 'fleet', 'tower'].includes(template) ? 'landscape' : 'square',
  density: ['counter', 'catalogue', 'aisles', 'departures'].includes(template) ? 'compact' : 'airy',
  showDescription: true,
});

// What the server refuses in a heading: control characters, line and paragraph
// separators, direction overrides and half an emoji.
const UNSAFE_HEADING = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/gu;
export const headingText = (value) => String(value).slice(0, HEADING_MAX).replace(UNSAFE_HEADING, '');

/** The business's own colour, dark enough for white words; null when it never chose one. */
export function brandTone(business) {
  const hex = cleanHex(business?.adAccentColor) || cleanHex(business?.brandAccentColor);
  return hex ? withContrast(hex, '#ffffff', 6) : null;
}
export function paletteColours(palette, business) {
  if (palette !== 'brand') return PALETTES[palette] || PALETTES.ink;
  const tone = brandTone(business);
  return tone ? { tone, wash: `color-mix(in srgb, ${tone} 13%, #ffffff)` } : PALETTES.ink;
}

// ── The settings as saved ───────────────────────────────────────────────────

const plain = (blueprint) => {
  if (!blueprint) return blueprint;
  const { presentation, styling, components, sections, ...rest } = blueprint;
  if (rest.welcome == null) delete rest.welcome;
  // The first welcome had a centred logo with no placement setting.
  if (rest.welcomePlacement === 'center') delete rest.welcomePlacement;
  // Styling and components belong to a layout: with none there is nothing to style or build.
  return { ...rest, ...(presentation ? { presentation, ...(styling ? { styling } : {}), ...(components ? { components, ...(sections ? { sections } : {}) } : {}) } : {}) };
};
/** Two saved settings are the same; a cleared layout and one never chosen are both "none". */
export const sameExperience = (a, b) => stableJson(plain(a)) === stableJson(plain(b));

/** What to send so that the server ends with `blueprint` over `stored`: leaving a layout, its styling or its components out would keep the stored one. */
export function experienceToSend(blueprint, stored) {
  const sent = { ...blueprint };
  if (sent.presentation === undefined && stored?.presentation) sent.presentation = null;
  if ((sent.styling && !sent.presentation) || (!sent.styling && stored?.styling)) sent.styling = null;
  if ((sent.components && !sent.presentation) || (!sent.components && stored?.components)) sent.components = null;
  if ((sent.sections && !sent.components) || (!sent.sections && stored?.sections)) sent.sections = null;
  return sent;
}

const FIELDS = [
  ['palette', 'Layout colour', (v) => PALETTES[v]?.title],
  ['heading', 'Layout heading', (v) => (v ? `“${v}”` : 'The layout’s own')],
  ['selection', 'First in the layout', (v, nameOf) => (v?.length ? v.map(nameOf).join(', ') : 'No choice')],
  ['media', 'Picture shape', (v) => MEDIA[v]],
  ['density', 'Spacing', (v) => DENSITIES[v]],
  ['showDescription', 'Descriptions', (v) => (v ? 'On' : 'Off')],
];

/** [name, newer, mine] for each part of the layout that differs. */
export function presentationDifferences(mine, newer, category, nameOf = (id) => id) {
  const titleOf = (p) => (p ? layoutOf(category, p.template)?.title || p.template : 'None');
  const rows = mine?.template === newer?.template ? [] : [['Storefront layout', titleOf(newer), titleOf(mine)]];
  if (!mine || !newer) return rows;
  for (const [field, name, words] of FIELDS) {
    if (stableJson(mine[field]) !== stableJson(newer[field])) rows.push([name, words(newer[field], nameOf) || '—', words(mine[field], nameOf) || '—']);
  }
  return rows;
}

// ── What the business has, as the layouts draw it ───────────────────────────
// Each item: { id, title, price, group, kind, note, description, facts, images, icon }.
// `kind` is what an item label calls it: its section, room type, vehicle or area.
// A figure the server did not send is a dash; nothing is made up.

const sentence = (value) => {
  const text = String(value || '').trim().replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const pictures = (value) => asList(value).filter((url) => typeof url === 'string' && url.trim());
const joined = (...parts) => parts.filter(Boolean).join(' · ');

/** `selection` first, in its order, then the rest as they were. Ids no longer sold are passed over. */
export function arrange(items, selection) {
  const chosen = (selection || []).map((id) => items.find((item) => item.id === id)).filter(Boolean);
  return [...chosen, ...items.filter((item) => !chosen.includes(item))];
}

// The preview follows the customer's option groups. The editor retains the
// merchant's base amount, even when every valid selection costs more.
function optionGroups(raw, variants) {
  let groups = raw;
  if (typeof raw === 'string') {
    try { groups = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(groups)) {
    if (!variants || !groups || typeof groups !== 'object') return [];
    groups = Object.entries(groups).map(([name, options]) => ({ name, options }));
  } else if (variants && groups.some(g => g && typeof g === 'object') &&
      groups.every(g => !Array.isArray(g?.options) && !Array.isArray(g?.values))) {
    groups = [{ name: 'Size', options: groups }];
  }
  return groups.map((group, i) => {
    const values = group?.options ?? group?.values;
    const options = (Array.isArray(values) ? values : []).map(value => ({
      name: String((typeof value === 'object' ? value?.name ?? value?.label ?? value?.value : value) ?? '').trim(),
      delta: value?.priceDeltaGhs, legacy: value?.priceDelta,
    })).filter(o => o.name);
    return {
      name: String(group?.name ?? group?.id ?? ((variants ? 'Variant ' : 'Options ') + (i + 1))).trim(),
      required: variants ? group?.required !== false : group?.required === true,
      limit: variants ? 1 : Math.max(1, Math.floor(toAmount(group?.maxSelection ?? group?.max) ?? 1)),
      options,
    };
  }).filter(g => g.name && g.options.length);
}

function pesewas(value) {
  if (!/^-?[0-9]+(?:[.][0-9]{1,2})?$/.test(String(value).trim())) return null;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function startingPrice(base, groups) {
  let total = pesewas(base);
  if (total === null || new Set(groups.map(g => g.name)).size !== groups.length) return null;
  for (const { options, required, limit } of groups) {
    if (new Set(options.map(o => o.name)).size !== options.length) return null;
    const deltas = options.map(o => o.delta != null ? pesewas(o.delta) : Number(o.legacy ?? 0) === 0 ? 0 : null);
    if (deltas.includes(null)) return null;
    deltas.sort((a, b) => a - b);
    for (const [i, delta] of deltas.slice(0, limit).entries()) {
      if (delta >= 0 && !(required && i === 0)) break;
      total += delta;
    }
  }
  return Number.isSafeInteger(total) && total > 0 ? total / 100 : null;
}

function cataloguePrice(product) {
  const amount = toAmount(product.priceGhs);
  if (amount === null || amount <= 0) return { price: '—' };
  const price = fmtGhs(amount);
  const groups = [...optionGroups(product.variants, true), ...optionGroups(product.modifierGroups, false)];
  if (!groups.length) return { price };
  const minimum = startingPrice(product.priceGhs, groups);
  return { price: 'Base ' + price, previewPrice: minimum === null ? 'Base ' + price : 'From ' + fmtGhs(minimum) };
}

/** Products a customer can see: on sale, or sold out and still shown. */
export function productItems(products, sections) {
  const order = sortedSections(sections).filter((s) => s.isActive !== false);
  const at = (p) => { const i = order.findIndex((s) => s.id === p.catalogSectionId); return i < 0 ? order.length : i; };
  return (products || [])
    .filter((p) => p?.id && p.isActive !== false && p.isAvailable !== false && !(isOutOfStock(p) && p.outOfStockDisplay === 'HIDE'))
    .map((p) => ({ p, place: at(p) }))
    .sort((a, b) => a.place - b.place)
    .map(({ p, place }) => ({
      id: p.id,
      title: p.name || 'Unnamed item',
      ...cataloguePrice(p),
      group: order[place]?.name || (order.length ? 'More' : ''),
      kind: order[place]?.name || categoryLabel(p.category),
      note: isOutOfStock(p) ? 'Sold out' : '',
      description: clean(p.description),
      facts: [
        p.preparationMins ? ['Preparation', `${p.preparationMins} min`] : null,
        Number.isInteger(p.calorieCount) && p.calorieCount >= 0 ? ['Calories', `${p.calorieCount} kcal`] : null,
      ].filter(Boolean),
      images: pictures(p.imageUrls ?? p.images),
    }));
}

export function roomItems(rooms) {
  const floorOf = (room) => (room.floor === null || room.floor === undefined || room.floor === '' ? 'Floor not set' : Number(room.floor) === 0 ? 'Ground floor' : `Floor ${room.floor}`);
  return (rooms || []).filter((room) => key(room?.status) !== 'OUT_OF_ORDER').map((room) => {
    const sleeps = room.capacity ? `Sleeps ${room.capacity}` : '';
    const beds = room.bedConfig ? sentence(room.bedConfig) : '';
    const rate = toAmount(room.basePriceGhs);
    return {
      id: room.id || room.roomNumber,
      title: `Room ${room.roomNumber || '—'}`,
      price: rate === null ? '—' : `${fmtGhs(rate)} / night`,
      group: floorOf(room),
      note: sentence(room.roomType),
      kind: sentence(room.roomType),
      description: joined(sleeps, beds),
      facts: [['Type', sentence(room.roomType) || '—'], ['Floor', String(room.floor ?? '—')], ...(asList(room.amenities).length ? [['Amenities', asList(room.amenities).map(sentence).join(', ')]] : [])],
      images: pictures(room.imageUrls ?? room.images),
    };
  });
}

const inGhana = (options) => { const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Accra', ...options }); return (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? f.format(d) : '—'; }; };
const clock = inGhana({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = inGhana({ weekday: 'short', day: 'numeric', month: 'short' });

export function welcomeSchedule(iso) {
  return iso ? { day: day(iso), time: clock(iso) } : {};
}

/** Departures still to come, soonest first. */
export function tripItems(trips, now = Date.now()) {
  return (trips || [])
    .filter((t) => (!t?.status || ['SCHEDULED', 'BOARDING', 'DELAYED'].includes(key(t.status))) && !(t.departureAt && new Date(t.departureAt).getTime() < now))
    .sort((a, b) => new Date(a.departureAt || 0) - new Date(b.departureAt || 0))
    .map((t) => {
      const vehicle = joined([t.vehicle?.make, t.vehicle?.model].filter(Boolean).join(' ')) || sentence(t.vehicle?.type || t.vehicleType) || '—';
      const seats = toAmount(t.availableSeats);
      return {
        id: t.id || t.tripId,
        title: `${t.origin || '—'} → ${t.destination || '—'}`,
        price: fmtGhs(t.fareGhs),
        group: t.destination || '—',
        origin: t.origin || '—', destination: t.destination || '—',
        time: clock(t.departureAt), arrives: t.arrivalAt ? clock(t.arrivalAt) : '', day: day(t.departureAt),
        vehicle,
        kind: sentence(t.vehicle?.type || t.vehicleType) || (vehicle === '—' ? '' : vehicle),
        note: key(t.status) === 'DELAYED' ? 'Delayed' : key(t.status) === 'BOARDING' ? 'Boarding' : '',
        description: joined(t.routeName, vehicle === '—' ? '' : vehicle),
        facts: [['Departs', `${day(t.departureAt)}, ${clock(t.departureAt)}`], ['Vehicle', vehicle], ['Seats left', seats === null ? '—' : String(seats)]],
        images: pictures(t.vehicle?.imageUrl ? [t.vehicle.imageUrl] : []),
      };
    });
}

/** `products` are listed under the station their own locationId names; one with no station is listed under none. */
export function stationItems(stations, products = [], date = dayOf()) {
  return (stations || []).map((s) => ({
    id: s.id,
    title: clean(s.label) || 'Station',
    price: stationHours(s, date),
    group: clean(s.city) || clean(s.region) || 'Area not set',
    kind: clean(s.city) || clean(s.region) || '',
    note: '',
    description: [s.address, s.city].map(clean).filter(Boolean).join(', '),
    facts: [['Hours today', stationHours(s, date)], ['Address', [s.address, s.city, s.region].map(clean).filter(Boolean).join(', ') || '—'], ['Phone', clean(s.phoneNumber) || '—']],
    images: pictures(s.galleryUrls),
    address: [s.address, s.city].map(clean).filter(Boolean).join(', ') || '—',
    directions: directionsTo(s),
    phone: dialled(s) ? clean(s.phoneNumber) : '',
    products: productItems((products || []).filter((p) => p?.locationId && p.locationId === s.id)),
  }));
}

export function layoutItems(category, { products, sections, rooms, trips, stations } = {}) {
  switch (key(category)) {
    case 'RETAIL': case 'FOOD_BEVERAGE': return productItems(products, sections);
    case 'HOSPITALITY': return roomItems(rooms);
    case 'LOGISTICS': return tripItems(trips);
    case 'FUEL': return stationItems(stations, products);
    default: return [];
  }
}
