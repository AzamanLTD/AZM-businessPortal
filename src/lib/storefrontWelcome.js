import { contrast, parseHex, toHex } from '@/lib/look/color';
import { safeImageUrl } from '@/lib/safeUrl';

export const WELCOME_DEFAULTS = Object.freeze({ version: 1, template: 'signature', palette: 'brand', motion: 'settle' });
export const PLACEMENT_LABELS = { center: 'Centre', left: 'Left' };
export const validPlacement = (value) => value === undefined || value === 'center' || value === 'left';
export const WELCOME_FIELDS = [
  ['template', 'Entrance', { signature: 'Signature', curtain: 'Curtain' }],
  ['palette', 'Colors', { brand: 'Brand colors', logo: 'From the logo' }],
  ['motion', 'Logo motion', { settle: 'Settle', reveal: 'Reveal' }],
];

export function validWelcome(value, schemaVersion = 1) {
  return schemaVersion === 1 && value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 4 && Object.hasOwn(value, 'version') && value.version === 1
    && WELCOME_FIELDS.every(([key, , options]) => Object.hasOwn(value, key)
      && typeof value[key] === 'string' && Object.hasOwn(options, value[key]));
}

export function welcomeKept(sent, saved, previous) {
  // Compare against the last confirmed style when an older client omits the field.
  const intended = sent.welcome === undefined ? previous?.welcome : sent.welcome;
  if (intended == null) return saved?.welcome == null && saved?.welcomePlacement === undefined;
  const placement = sent.welcomePlacement ?? previous?.welcomePlacement ?? 'center';
  return validWelcome(saved?.welcome, saved?.schemaVersion)
    && validPlacement(saved.welcomePlacement) && (saved.welcomePlacement ?? 'center') === placement
    && WELCOME_FIELDS.every(([key]) => intended[key] === saved.welcome[key]);
}

export const PAPER = '#ffefda';
export function welcomeInk(business, logoTone) {
  const rgb = parseHex(logoTone) || parseHex(business.brandAccentColor)
    || parseHex(business.adAccentColor) || parseHex('#193b36');
  const channels = rgb.map((value) => Math.round(value * 255));
  for (let percent = 100; percent > 0; percent -= 1) {
    const ink = toHex(channels.map((value) => Math.round(value * percent / 100) / 255));
    if (contrast(ink, PAPER) >= 4.5) return ink;
  }
  return '#000000';
}

export function welcomeLogo(value, sample = false) {
  // Only the raster uploads issued by the business logo uploader. Flatten
  // animated formats too, so the Still preview never displays moving artwork.
  const url = safeImageUrl(value);
  const match = /^https:\/\/res\.cloudinary\.com\/([A-Za-z0-9_-]{1,64})\/image\/upload\/((?:v[0-9]{1,20}\/)?azaman\/business\/logos\/[A-Za-z0-9_-]{1,200}\.(?:png|webp|jpe?g|gif|heic|heif))$/.exec(url);
  if (!match || url !== value) return null;
  const transform = sample ? 'c_scale,w_32,h_32,f_png' : 'c_limit,w_212,h_212,f_png';
  return url.replace('/image/upload/', '/image/upload/' + transform + '/');
}

// Match the phone. Each edge gets one vote per scan line, skipping transparent
// margins and neutral pixels. Tied buckets keep their first encounter order.
export function edgeTone(pixels) {
  if (pixels?.length !== 32 * 32 * 4) return null;
  const groups = new Map();
  function vote(index, step) {
    for (let j = 0; j < 32; j += 1, index += step) {
      const offset = index * 4;
      const r = pixels[offset]; const g = pixels[offset + 1]; const b = pixels[offset + 2];
      const hi = Math.max(r, g, b); const lo = Math.min(r, g, b);
      if (pixels[offset + 3] < 192 || hi < 48 || lo > 224 || hi - lo < 32) continue;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const group = groups.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      group.count += 1;
      group.r += r;
      group.g += g;
      group.b += b;
      groups.set(key, group);
      break;
    }
  }
  for (let i = 0; i < 32; i += 1) {
    vote(i * 32, 1);
    vote(i * 32 + 31, -1);
    vote(i, 32);
    vote(31 * 32 + i, -32);
  }
  let best;
  for (const group of groups.values()) if (!best || group.count > best.count) best = group;
  return best ? toHex([best.r, best.g, best.b].map((sum) => Math.round(sum / best.count) / 255)) : null;
}

export function readLogoTone(image) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 32, 32);
    return edgeTone(context.getImageData(0, 0, 32, 32).data);
  } catch {
    return null;
  }
}
