// src/lib/refusal.js
// A refusal (HTTP 403), in words. The server refuses for one of three
// reasons, and each is said as what it is:
//
//   unverified  the business is not verified yet (middleware/kybGateMiddleware.js:
//               code KYB_REQUIRED). No right opens it: the business has to
//               finish verification, so it points there and names no right.
//   suspended   the business is suspended (the same gate: BUSINESS_SUSPENDED).
//   right       this person does not hold a right; the right is named.
//
// Every place a refusal is shown takes its words from refusalWords, so a
// business that is not verified is never told to ask the owner for a right.

/** Where a business finishes verification (owner only: src/lib/routeGates.js). */
export const VERIFICATION_PATH = '/kyb';

const statusOf = (error) => error?.statusCode ?? error?.status ?? null;

/** The server said no (403). */
export const isRefusal = (error) => statusOf(error) === 403;
/** Refused because the business is not verified yet. */
export const isUnverified = (error) => isRefusal(error) && error?.code === 'KYB_REQUIRED';
/** Refused because the business is suspended. */
export const isSuspended = (error) => isRefusal(error) && error?.code === 'BUSINESS_SUSPENDED';

/** A right or a list of rights, as words: "a or b or c". */
export const rightsText = (keys) => [].concat(keys || []).filter(Boolean).join(' or ');

/**
 * The words for a refusal, or null when `error` is not one.
 *
 *   kind   'unverified' | 'suspended' | 'right'
 *   title  a sentence that heads a notice
 *   line   one short sentence for a tile or a folded page
 *   body   what to do about it
 *   to     where to go about it (the verification page), or null
 *
 * @param {any} error  what the request threw
 * @param {{ right?: string|string[] }} [about]  the right(s) the server asks for
 */
export function refusalWords(error, { right } = {}) {
  if (!isRefusal(error)) return null;
  if (isUnverified(error)) {
    return {
      kind: 'unverified',
      title: 'The business is not verified yet.',
      line: 'Shown once the business is verified. Open verification to finish it.',
      body: 'This opens once Azaman has verified the business. The owner finishes it under Verification.',
      to: VERIFICATION_PATH,
    };
  }
  if (isSuspended(error)) {
    return {
      kind: 'suspended',
      title: 'The business is suspended.',
      line: 'The business is suspended. Contact Azaman support.',
      body: 'Nothing here opens while the business is suspended. Contact Azaman support.',
      to: null,
    };
  }
  const words = rightsText(right ?? error?.requiredPermission);
  return {
    kind: 'right',
    title: 'Not open to you.',
    line: words ? `Not open to you: it needs ${words}.` : 'Not open to you.',
    body: words
      ? `It needs ${words}. The owner can add it in Settings, under Team Access.`
      : (error?.message || 'The server did not allow it.'),
    to: null,
  };
}

/**
 * One sentence for a change that did not go through: a refusal about the
 * business (not verified, suspended) in these words, else the server's own
 * message, else `fallback`.
 */
export function refusalMessage(error, fallback) {
  const business = businessRefusal(error);
  if (business) return `${business.title} ${business.body}`;
  return error?.message || fallback;
}

/**
 * The words for a refusal that is about the business rather than a right
 * (not verified, suspended), or null. For places that name the right
 * themselves and only need to step aside for these.
 */
export function businessRefusal(error) {
  const words = refusalWords(error);
  return words && words.kind !== 'right' ? words : null;
}
