/**
 * Setting a new password without signing in.
 *
 *   GET  /api/auth/password-reset/options   what the server can send now
 *   POST /api/auth/password-reset           a link by email, or a code by text
 *   POST /api/auth/password-reset/confirm   the link's token or the code, and
 *                                           the new password
 *
 * The answer to asking is the same whether or not there is an account, so the
 * page repeats it and claims nothing more.
 */
import { request } from './apiCore';

const PATH = '/api/auth/password-reset';
const PLACE = 'business';
export const SUPPORT = 'support@azaman.me';

/** { email, text }: what can be sent. A server without the route can send neither. */
export async function resetOptions() {
  try {
    const answer = await request(`${PATH}/options?place=${PLACE}`);
    return { email: answer.email === true, text: answer.text === true };
  } catch (error) {
    if (error.statusCode === 404) return { email: false, text: false };
    throw error;
  }
}

const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });
export const askForReset = (body) => post(PATH, { ...body, place: PLACE });
export const confirmReset = (body) => post(`${PATH}/confirm`, body);

/** The secret of a reset link (after the #), or null. */
export const tokenIn = (hash) => /^#([A-Za-z0-9_-]{43})$/.exec(hash || '')?.[1] ?? null;
