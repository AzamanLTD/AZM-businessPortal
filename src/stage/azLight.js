/**
 * One Sun for the portal: the key light follows the Accra clock, the same way
 * the phone app does. Accra is on GMT all year, so UTC time is local time.
 *
 *   06:00  sun in the east, low
 *   12:00  sun overhead
 *   16:30  light starts turning warm; low in the west by 18:00
 *   18:45  cool blue night light
 *
 * Pure: give it a Date, get a direction (from the scene towards the light,
 * x = east, y = up, z = south), a colour and an intensity.
 */

const MIN = 60;

const NIGHT_COLOR = '#8fa8ff';
const DAY_COLOR = '#ffffff';
const AMBER_COLOR = '#ffb866';

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a, b, t) {
  const k = Math.min(1, Math.max(0, t));
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const ch = (x, y) => Math.round(x + (y - x) * k).toString(16).padStart(2, '0');
  return `#${ch(ar, br)}${ch(ag, bg)}${ch(ab, bb)}`;
}

/** Minutes after midnight in Accra (GMT) for a Date. */
export function accraMinutes(date) {
  return date.getUTCHours() * MIN + date.getUTCMinutes() + date.getUTCSeconds() / MIN;
}

const DAWN = 5 * MIN + 15; // 05:15 cool light starts to lift
const SUNRISE = 6 * MIN;
const SUNSET = 18 * MIN;
const WARM_FROM = 16 * MIN + 30; // 16:30
const WARM_PEAK = 17 * MIN + 30;
const NIGHT_FROM = 18 * MIN + 45; // 18:45

/**
 * @param {Date} utcDate
 * @returns {{ phase: 'night'|'dawn'|'day'|'warm'|'dusk', direction: [number, number, number], color: string, intensity: number }}
 */
export function lightForTime(utcDate) {
  const m = accraMinutes(utcDate);

  if (m < DAWN || m >= NIGHT_FROM) {
    return { phase: 'night', direction: [-0.303, 0.808, 0.505], color: NIGHT_COLOR, intensity: 0.25 };
  }

  // Sun path between 06:00 and 18:00: east (+x) at the start, overhead at noon,
  // west (-x) at the end. Kept slightly above the horizon so shadows never go flat.
  const t = Math.min(1, Math.max(0, (m - SUNRISE) / (SUNSET - SUNRISE)));
  const elevation = Math.max(0.18, Math.sin(Math.PI * t));
  const x = Math.cos(Math.PI * t);
  const z = 0.35; // a little to the south all day (Accra sits just north of the equator in sun terms)
  const len = Math.hypot(x, elevation, z);
  const direction = [round(x / len), round(elevation / len), round(z / len)];

  if (m < SUNRISE) {
    const k = (m - DAWN) / (SUNRISE - DAWN);
    return { phase: 'dawn', direction, color: mixHex(NIGHT_COLOR, DAY_COLOR, k), intensity: round(0.25 + 0.5 * k) };
  }
  if (m < WARM_FROM) {
    return { phase: 'day', direction, color: DAY_COLOR, intensity: 1 };
  }
  if (m < SUNSET) {
    const k = (m - WARM_FROM) / (WARM_PEAK - WARM_FROM);
    return { phase: 'warm', direction, color: mixHex(DAY_COLOR, AMBER_COLOR, k), intensity: round(1 - 0.25 * Math.min(1, k)) };
  }
  const k = (m - SUNSET) / (NIGHT_FROM - SUNSET);
  return { phase: 'dusk', direction, color: mixHex(AMBER_COLOR, NIGHT_COLOR, k), intensity: round(0.75 - 0.5 * k) };
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}
