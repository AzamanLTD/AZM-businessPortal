/**
 * Coordinates of a business location are optional: an online-only shop has
 * none. The server stores null for both, and the form sends nothing for them.
 */

const blank = (v) => v === null || v === undefined || String(v).trim() === '';

/** A usable number, or null for anything missing or not a finite number. */
const toNumber = (v) => {
  if (blank(v)) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};

/**
 * Whether a location row carries a real point. A missing value, a blank, or the
 * 0,0 point (which is what a missing pair turns into when something reads null
 * as zero) counts as no coordinates, so nothing is drawn or linked at the equator.
 */
export function hasCoordinates(loc) {
  const lat = toNumber(loc?.latitude);
  const lng = toNumber(loc?.longitude);
  if (lat === null || lng === null) return false;
  return !(lat === 0 && lng === 0);
}

/** The pair as text for a person to read, or "—" when the location has none. */
export function coordinatesLabel(loc) {
  if (!hasCoordinates(loc)) return '—';
  return `${toNumber(loc.latitude)}, ${toNumber(loc.longitude)}`;
}

/**
 * Google Maps copies a point as one line, "5.6037, -0.1870". Pasted into either
 * box it is the whole pair. Null for anything that is not a pair.
 */
export function pastedPair(text) {
  const m = /^\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/.exec(String(text ?? ''));
  return m ? { latitude: m[1], longitude: m[2] } : null;
}

/**
 * Reads the two form fields. Both blank is fine (online only). One without the
 * other, text that is not a number, or a value out of range is an error with a
 * message to show. Never returns 0 for a field that was left empty.
 *
 * @returns {{ ok: true, coordinates: { latitude: number, longitude: number } | null } | { ok: false, error: string }}
 */
export function readCoordinates(latText, lngText) {
  const noLat = blank(latText);
  const noLng = blank(lngText);
  if (noLat && noLng) return { ok: true, coordinates: null };
  if (noLat || noLng) return { ok: false, error: 'Enter both the latitude and the longitude, or leave both empty for an online-only location.' };
  const latitude = toNumber(latText);
  const longitude = toNumber(lngText);
  if (latitude === null) return { ok: false, error: 'The latitude must be a number, such as 5.6037.' };
  if (longitude === null) return { ok: false, error: 'The longitude must be a number, such as -0.1870.' };
  if (latitude < -90 || latitude > 90) return { ok: false, error: 'The latitude must be between -90 and 90.' };
  if (longitude < -180 || longitude > 180) return { ok: false, error: 'The longitude must be between -180 and 180.' };
  return { ok: true, coordinates: { latitude, longitude } };
}
