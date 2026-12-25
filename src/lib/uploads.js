/**
 * Pictures go up through our own server (POST /api/business/upload/image),
 * signed in like every other request. It checks who is asking and what the
 * file is, and answers the address to save.
 *
 * `kind` says what the picture is of; the server asks for the right of the
 * page that saves it. A verification paper is kept privately: what comes back
 * is a name to send with the papers, and opens nothing by itself.
 */
import { request } from './apiCore';

export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const KINDS = ['products', 'logos', 'kyb', 'vehicles', 'rooms', 'branches', 'adverts', 'showcase'];
// A phone picture over a slow line takes longer than an ordinary request.
const UPLOAD_TIMEOUT_MS = 120_000;

/** Why this file cannot be sent, or null when it can. */
export function validateImageFile(file) {
  if (!file) return 'No file selected.';
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) return 'Only JPEG, PNG, and WebP images are supported.';
  if (file.size > MAX_IMAGE_BYTES) return 'Image must be under 5MB.';
  return null;
}

/** Sends one picture and answers the address (for a paper: the name) to save. */
export async function uploadPicture(file, kind = 'products') {
  if (!KINDS.includes(kind)) throw new Error(`Unknown kind of picture: ${kind}`);
  const invalid = validateImageFile(file);
  if (invalid) throw new Error(invalid);
  const body = new FormData();
  body.append('file', file);
  let answer;
  try {
    answer = await request(`/api/business/upload/image?folder=${kind}`, { method: 'POST', body, timeoutMs: UPLOAD_TIMEOUT_MS });
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('The upload took too long. Check your connection and try again.');
    throw err;
  }
  if (typeof answer?.url !== 'string' || !answer.url) throw new Error('The picture could not be uploaded.');
  return answer.url;
}
