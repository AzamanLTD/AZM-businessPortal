/**
 * "Build your place": the plain rules behind the guided set-up (plan V.7).
 * No React, no network. Everything here is a decision made from values the
 * server has already sent, or from what the person has typed so far.
 *
 * The rule the flow keeps: a step is "done" only when the server's own copy
 * says so (the profile, the locations list, the products list). What the
 * person has typed but the server has not confirmed is a draft.
 */
import { ONBOARDING_CATEGORIES } from '@/lib/onboardingCategories';
import { isTestingBusiness } from '@/lib/testingBusiness';

/** The five verticals, in the words a business owner uses. Values are the server's categories. */
const VERTICAL_WORDS = {
  FOOD_BEVERAGE: { short: 'Eat', scene: 'dining room', place: 'restaurant', things: 'dishes', blurb: 'Restaurants, cafes and chop bars' },
  RETAIL: { short: 'Shop', scene: 'shop wall', place: 'shop', things: 'products', blurb: 'Shops, markets and stores' },
  HOSPITALITY: { short: 'Stay', scene: 'plot', place: 'hotel', things: 'rooms', blurb: 'Hotels, guest houses and lodges' },
  LOGISTICS: { short: 'Ride', scene: 'yard', place: 'transport company', things: 'vehicles', blurb: 'Buses, trotros and transport' },
  FUEL: { short: 'Fuel', scene: 'forecourt', place: 'fuel station', things: 'products', blurb: 'Petrol and gas stations' },
};

export const VERTICALS = ONBOARDING_CATEGORIES.map((c) => ({ ...c, ...VERTICAL_WORDS[c.value] }));

// The saved category selects the records the owner can actually manage.
export function setupTool(category) {
  switch (category) {
    case 'HOSPITALITY': return {
      title: 'Your first room', label: 'Rooms saved', to: '/hotel-rooms', action: 'Open Rooms',
      help: 'Add a room number, room type and nightly rate. Check the room status before a guest arrives.',
    };
    case 'LOGISTICS': return {
      title: 'Your first vehicle', label: 'Vehicles saved', to: '/transit-fleet', action: 'Open Vehicles',
      help: 'Add a vehicle and its seat layout. Then open Trips to set up a route and departure.',
    };
    case 'FUEL': return {
      title: 'Station directions', label: 'Active stations with coordinates', to: '/locations', action: 'Open Locations',
      help: 'Check your station address, map pin and opening hours. Customers can get directions. Fuel purchases are unavailable.',
    };
    case 'FOOD_BEVERAGE': return {
      title: 'Your first dish', label: 'Dishes saved', to: '/products', action: 'Open Menu',
      help: 'Add a dish to a menu section, set its price and add a photo. Check availability before taking orders.',
    };
    default: return null;
  }
}

export function verticalFor(value) {
  return VERTICALS.find((v) => v.value === value) || null;
}

// ── Colour ────────────────────────────────────────────────────────────────
/** Where a new business starts: neutral ink. */
export const INK = '#1F2328';

export const COLOUR_CHOICES = [
  { value: INK, label: 'Ink' },
  { value: '#5B6168', label: 'Slate' },
  { value: '#1F5E4B', label: 'Forest' },
  { value: '#A4472B', label: 'Clay' },
  { value: '#2F4B8A', label: 'Indigo' },
  { value: '#8A6A1F', label: 'Brass' },
];

const HEX = /^#([0-9a-f]{6})$/i;

/** '#abc' or 'ABCDEF' or '#ABCDEF' become '#ABCDEF'; anything else is null. */
export function normalizeHex(input) {
  let s = String(input ?? '').trim();
  if (!s) return null;
  if (!s.startsWith('#')) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/i.test(s)) s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return HEX.test(s) ? s.toUpperCase() : null;
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** WCAG contrast ratio between two #RRGGBB colours, 1 to 21. */
export function contrastRatio(a, b) {
  const x = normalizeHex(a);
  const y = normalizeHex(b);
  if (!x || !y) return null;
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The sign's lettering on the chosen colour: whichever of white or near-black
 * reads better, and whether even that reaches the 4.5:1 that small text needs.
 */
export function readability(colour) {
  const hex = normalizeHex(colour);
  if (!hex) return null;
  const onWhite = contrastRatio(hex, '#FFFFFF');
  const onInk = contrastRatio(hex, '#111111');
  const text = onWhite >= onInk ? '#FFFFFF' : '#111111';
  const ratio = Math.max(onWhite, onInk);
  return { text, ratio, ok: ratio >= 4.5 };
}

// ── Opening hours ─────────────────────────────────────────────────────────
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_LABELS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

export const defaultHours = () => Object.fromEntries(DAYS.map((d) => [d, { open: '08:00', close: '22:00', closed: d === 'sun' }]));

/** The server's shape: { mon: '08:00-22:00', sun: 'closed' } (the same one the Locations page sends). */
export const serializeHours = (hours) => Object.fromEntries(DAYS.map((d) => [d, hours[d].closed ? 'closed' : `${hours[d].open}-${hours[d].close}`]));

/** Hours the server holds, in words. An unknown set is "—", never "closed". */
export function hoursSummary(raw) {
  if (!raw || typeof raw !== 'object') return '—';
  const open = DAYS.filter((d) => raw[d] && raw[d] !== 'closed').length;
  if (open === 0) return 'Closed all week';
  return open === 7 ? 'Open every day' : `Open ${open} day${open > 1 ? 's' : ''} a week`;
}

/** Every open day has an opening time before its closing time. */
export function hoursProblem(hours) {
  for (const d of DAYS) {
    const h = hours[d];
    if (!h.closed && !(h.open && h.close && h.open < h.close)) return `${DAY_LABELS[d]} must open before it closes.`;
  }
  return null;
}

// ── The first outlet ──────────────────────────────────────────────────────
/**
 * The body for POST /api/business/locations. Coordinates are sent only when the
 * person gave them: the server may still ask for them until it accepts an
 * outlet without GPS, and then it says so in its own words.
 */
export function outletBody({ label, address, city, region, phoneNumber, latitude, longitude, hours }) {
  const body = {
    label: String(label || '').trim(),
    address: String(address || '').trim(),
    city: String(city || '').trim(),
    region: String(region || '').trim(),
    country: 'GH',
    phoneNumber: String(phoneNumber || '').trim(),
    isPrimary: true,
    operatingHours: serializeHours(hours),
  };
  const lat = parseCoordinate(latitude, 90);
  const lng = parseCoordinate(longitude, 180);
  if (lat !== null && lng !== null) { body.latitude = lat; body.longitude = lng; }
  return body;
}

export function parseCoordinate(value, limit) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(String(value).trim());
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

/** What is wrong with the outlet fields before anything is sent, or null. */
export function outletProblem(f) {
  if (!String(f.label || '').trim()) return 'Give the outlet a name.';
  if (!String(f.address || '').trim()) return 'Enter the address.';
  const lat = String(f.latitude ?? '').trim();
  const lng = String(f.longitude ?? '').trim();
  if ((lat && !lng) || (!lat && lng)) return 'Give both the latitude and the longitude, or leave both empty.';
  if (lat && (parseCoordinate(lat, 90) === null || parseCoordinate(lng, 180) === null)) return 'The coordinates are not valid.';
  return hoursProblem(f.hours);
}

// ── What the server holds ─────────────────────────────────────────────────
const pick = (answer, ...keys) => {
  for (const k of keys) if (answer && answer[k] !== undefined) return answer[k];
  return undefined;
};

/** The profile out of any of the shapes the business routes answer with. */
export const profileOf = (answer) => pick(answer, 'business', 'businessProfile') ?? null;

/** The branches out of the list answer; undefined while it has not loaded. */
export const locationsOf = (answer) => (answer ? (Array.isArray(answer.locations) ? answer.locations : []) : undefined);

/** The items out of the list answer; undefined while it has not loaded. */
export const productsOf = (answer) => (answer ? (Array.isArray(answer.products) ? answer.products : []) : undefined);

const sameColour = (a, b) => normalizeHex(a) !== null && normalizeHex(a) === normalizeHex(b);

/**
 * What the server confirms, step by step. true = confirmed, false = not yet,
 * null = not known yet (nothing loaded). Never true from a draft.
 */
export function confirmedSteps({ profile, locations, products }) {
  const activeLocations = Array.isArray(locations) ? locations.filter((l) => l.isActive !== false) : null;
  const primary = activeLocations ? activeLocations[0] : null;
  return {
    kind: profile ? Boolean(profile.category && profile.category !== 'OTHER') : null,
    name: profile ? Boolean(profile.businessName) : null,
    logo: profile ? Boolean(profile.logoUrl) : null,
    colours: profile ? Boolean(normalizeHex(profile.adAccentColor)) : null,
    outlet: activeLocations ? activeLocations.length > 0 : null,
    hours: activeLocations ? Boolean(primary && primary.operatingHours && Object.keys(primary.operatingHours).length > 0) : null,
    items: Array.isArray(products) ? products.length > 0 : null,
  };
}

/** True when the server's profile already carries the colour that was asked for. */
export const colourConfirmed = (profile, asked) => sameColour(profile?.adAccentColor, asked);

// ── "What's left before you can go live" ──────────────────────────────────
/**
 * The list is built only from fields the server already sends:
 * the profile (name, category, logoUrl, phoneNumber, kybStatus, isVerified,
 * isSuspended, isPausedByOwner), the locations list and the products list.
 * A fact that has not loaded is 'unknown' and shows "—", never done.
 *
 * state: 'done' | 'todo' | 'unknown' | 'blocked'
 * group: 'orders' (stops real orders until it is clear) | 'place' (what makes the place worth visiting)
 */
export function goLiveChecklist({ profile, locations, products }) {
  const known = (v) => v !== undefined && v !== null;
  const confirmed = confirmedSteps({ profile, locations, products });
  const items = [];

  const kyb = profile ? String(profile.kybStatus || 'UNVERIFIED') : null;
  // One of Azaman's own testing businesses takes orders without verification.
  if (!isTestingBusiness(profile)) items.push({
    id: 'verified', group: 'orders', label: 'Your business is verified',
    state: !profile ? 'unknown' : profile.isVerified || kyb === 'VERIFIED' ? 'done' : 'todo',
    detail: !profile ? '—' : profile.isVerified || kyb === 'VERIFIED' ? 'Verified'
      : kyb === 'PENDING' ? 'Your documents are under review.'
        : kyb === 'REJECTED' ? 'Some documents were rejected. Send them again.' : 'Send your documents to start verification.',
    to: '/kyb',
  });
  items.push({
    id: 'not-suspended', group: 'orders', label: 'Your business is not suspended',
    state: !profile || !known(profile.isSuspended) ? 'unknown' : profile.isSuspended ? 'blocked' : 'done',
    detail: !profile || !known(profile.isSuspended) ? '—' : profile.isSuspended ? (profile.suspendReason || 'Azaman has suspended this business.') : 'Not suspended',
  });
  if (profile?.category !== 'FUEL') items.push({
    id: 'not-paused', group: 'orders', label: 'Orders are not paused',
    state: !profile || !known(profile.isPausedByOwner) ? 'unknown' : profile.isPausedByOwner ? 'todo' : 'done',
    detail: !profile || !known(profile.isPausedByOwner) ? '—' : profile.isPausedByOwner ? 'You paused new orders. Turn them back on in Settings.' : 'Orders enabled',
    to: '/settings',
  });

  const place = (id, label, value, doneText, todoText, to) => items.push({
    id, group: 'place', label,
    state: known(value) ? (value ? 'done' : 'todo') : 'unknown',
    detail: known(value) ? (value ? doneText : todoText) : '—',
    to,
  });
  place('logo', 'A logo', confirmed.logo, 'Logo saved', 'Add your logo', '/onboarding');
  place('outlet', 'A first outlet', confirmed.outlet, 'Outlet saved', 'Add where customers find you', '/locations');
  place('hours', 'Opening hours', confirmed.hours, 'Hours saved', 'Set your opening hours', '/locations');
  const tool = setupTool(profile?.category);
  if (tool) place('items', tool.title, confirmed.items, tool.label, tool.help, tool.to);
  else place('items', 'At least one item', confirmed.items, 'Product saved', 'Add what you sell, with its price', '/products');
  place('phone', 'A phone number customers can reach', profile ? Boolean(String(profile.phoneNumber || '').trim()) : null, 'Phone number saved', 'Add a phone number', '/settings');

  const open = items.filter((i) => i.state !== 'done');
  const readyForOrders = items.filter((i) => i.group === 'orders').every((i) => i.state === 'done');
  const readyOverall = items.every((i) => i.state === 'done');
  return { items, remaining: open.length, readyForOrders, readyOverall, anyUnknown: items.some((i) => i.state === 'unknown') };
}

// ── Steps ─────────────────────────────────────────────────────────────────
export const STEPS = [
  { id: 'kind', title: 'What kind of place?' },
  { id: 'name', title: 'Name and logo' },
  { id: 'colours', title: 'Colours' },
  { id: 'hours', title: 'Opening hours' },
  { id: 'outlet', title: 'Your first outlet' },
  { id: 'items', title: 'First items' },
  { id: 'golive', title: 'Before you go live' },
];

/** The step to open on: the first one the server has not confirmed, never past the checklist. */
export function firstOpenStep(confirmed) {
  // Hours are saved with the outlet, so they open together.
  const order = [['kind', 'kind'], ['name', 'name'], ['colours', 'colours'], ['hours', 'hours'], ['outlet', 'outlet'], ['items', 'items']];
  for (const [step, key] of order) if (confirmed[key] !== true) return step;
  return 'golive';
}
