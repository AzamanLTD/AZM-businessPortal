// src/lib/safeUrl.js
// The one check for every link, image and window built from data the portal
// did not write itself (server answers, what a person typed). A URL is parsed
// with URL, never matched as text: "jav&#x09;ascript:", " JAVASCRIPT:" and
// relative paths are all refused.
//
//   safeUrl        links and new windows: absolute http: or https: only
//   safeImageUrl   <img>/<video> sources: http(s), plus inline image data
//                  (data:image/...) and local previews (blob:), which an
//                  image element shows but cannot run
//   openSafe       window.open for a safe link only, without an opener

const WEB = new Set(['http:', 'https:']);
const IMAGE_DATA = /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i;

/** The URL, normalised, when it is absolute http(s); otherwise null. */
export function safeUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  return WEB.has(url.protocol) ? url.href : null;
}

/** A source an image or video element may load, or null. */
export function safeImageUrl(value) {
  const web = safeUrl(value);
  if (web) return web;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (IMAGE_DATA.test(text)) return text;
  if (/^blob:/i.test(text)) {
    try {
      return new URL(text).protocol === 'blob:' ? text : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Opens a safe link in a new window with no way back to the portal; nothing for an unsafe one. */
export function openSafe(value) {
  const url = safeUrl(value);
  if (!url || typeof window === 'undefined') return null;
  return window.open(url, '_blank', 'noopener,noreferrer');
}
