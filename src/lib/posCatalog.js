/**
 * The till's catalogue: walking the server's pages, finding an item in it, and
 * keeping its stock right after a sale. No screen in it.
 *
 * GET /api/business/products (services/businessProductService.js listProducts)
 * answers { success, products, hasMore, nextCursor }, 50 products at most a
 * page, newest first. The server lets one person send 60 requests a minute to
 * everything (middleware/rateLimitMiddleware.js generalLimiter), sales
 * included, so a long catalogue is walked at a pace that leaves room to sell.
 */

import { withoutSold } from '@/lib/itemChoices';

// The scoped till endpoint returns a smaller product view than the owner's
// catalogue. Restore the fields used by the existing scanner and size picker.
export function outletProducts(send, branchId) {
  return async (params) => {
    const query = new URLSearchParams(branchId ? { ...params, branchId } : params);
    const page = await send('/api/business-os/pos/products?' + query);
    if (page?.success !== true || !Array.isArray(page.products)) throw new Error('Branch catalogue unavailable.');
    return {
      ...page,
      hasMore: page.nextCursor != null,
      products: page.products.map((row) => {
        if ((row.branch != null && !row.branch.id) || (branchId && (
          (row.branch != null && row.branch.id !== branchId)
          || (row.locationId != null && row.locationId !== branchId)))) {
          throw new Error('Branch catalogue mismatch.');
        }
        return {
          ...row,
          locationId: row.branch?.id ?? row.locationId ?? null,
          catalogSectionId: row.section?.id,
          imageUrls: row.imageUrl ? [row.imageUrl] : [],
          isAvailable: row.soldOut === false,
          sizeStock: row.countedGroup ? {
            group: row.countedGroup,
            left: Object.fromEntries(row.stockBySize.map(({ name, left }) => [name, left])),
          } : null,
        };
      }),
    };
  };
}

export const PAGE_SIZE = 50;
/** The pages asked for one after the other; from there on, one every PACE_MS. */
const QUICK_PAGES = 20;
const PACE_MS = 2_000;
/** 10,000 products: a bound on a walk that never ends, said on the screen if it is ever met. */
const MOST_PAGES = 200;
/** After a sale, a page of catalogue may be asked for again once in this long. */
const REFRESH_MS_A_PAGE = 6_000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Every active product, page after page, each once.
 *
 * `complete` is false when the end was not reached: a later page failed, or
 * the server said there was more without saying where. What did arrive can
 * still be sold. A first page that fails, or is not a product list, throws:
 * that is a failure, never an empty shop. So does losing the right to read.
 *
 * @param {(params: object) => Promise<any>} list
 * @param {{ onProgress?: (soFar: object) => void, signal?: AbortSignal, pause?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<{ products: object[], pages: number, complete: boolean }>}
 */
export async function loadCatalog(list, { onProgress, signal, pause = wait } = {}) {
  const byId = new Map();
  const asked = new Set();
  let cursor;
  let pages = 0;
  const soFar = (complete) => ({ products: [...byId.values()], pages, complete });
  while (pages < MOST_PAGES) {
    let answer;
    try {
      if (pages >= QUICK_PAGES) await pause(PACE_MS);
      signal?.throwIfAborted();
      answer = await list({ limit: PAGE_SIZE, isActive: 'true', ...(cursor ? { cursor } : {}) });
      if (answer?.success === false || !Array.isArray(answer?.products)
        || answer.products.some(p => typeof p?.id !== 'string' || !p.id.trim())
        || (answer.hasMore !== undefined && typeof answer.hasMore !== 'boolean')) throw new Error('The product list came back in a shape the till does not know.');
    } catch (err) {
      if (signal?.aborted || pages === 0 || err?.statusCode === 401 || err?.statusCode === 403) throw err;
      return soFar(false);
    }
    signal?.throwIfAborted();
    pages += 1;
    // A product saved while the pages are walked can come twice: it is one item.
    for (const product of answer.products) byId.set(product.id, product);
    if (!answer.hasMore) return soFar(true);
    if (typeof answer.nextCursor !== 'string' || !answer.nextCursor.trim() || answer.nextCursor.length > 200 || asked.has(answer.nextCursor)) return soFar(false);
    cursor = answer.nextCursor;
    asked.add(cursor);
    onProgress?.(soFar(false));
  }
  return soFar(false);
}

/** Text as it is compared: no case, no accents, and the Akan and Ewe letters a keyboard may lack as plain ones. */
const plain = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/ɔ/g, 'o').replace(/ɛ/g, 'e').replace(/ŋ/g, 'n').replace(/ɖ/g, 'd').replace(/ƒ/g, 'f').trim();
const code = (text) => String(text ?? '').trim().toLowerCase();

/** The products whose barcode or SKU is exactly this. A barcode is not unique on the server, so there can be several. */
export function findByCode(products, value) {
  const wanted = code(value);
  if (!wanted) return [];
  return products.filter((p) => code(p.barcode) === wanted || code(p.sku) === wanted);
}

/** Whether every word typed is in the product's name, in any order. */
export function nameMatches(product, text) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  const name = plain(product?.name);
  return words.length > 0 && words.every((word) => name.includes(word));
}

/**
 * The products a search finds, nearest first: the exact code, a name that
 * starts with the words, a name that has them all, then a part of a code (from
 * three characters, or a single digit would find half the shop).
 */
export function searchProducts(products, text) {
  const wanted = plain(text);
  if (!wanted) return products;
  const part = code(text);
  const ranks = [[], [], [], []];
  for (const product of products) {
    const codes = [code(product.sku), code(product.barcode)];
    if (codes.includes(part)) ranks[0].push(product);
    else if (plain(product.name).startsWith(wanted)) ranks[1].push(product);
    else if (nameMatches(product, text)) ranks[2].push(product);
    else if (part.length >= 3 && codes.some((c) => c.includes(part))) ranks[3].push(product);
  }
  return ranks.flat();
}

/** The catalogue with the units of a sale the server recorded taken off the stock it counts. */
export function takeSold(catalog, sold) {
  if (!catalog) return catalog;
  // Two sizes of one item are two lines of the sale.
  const lines = new Map();
  for (const line of sold) lines.set(line.id, [...(lines.get(line.id) || []), line]);
  return {
    ...catalog,
    products: catalog.products.map((p) => (lines.has(p.id) ? withoutSold(p, lines.get(p.id)) : p)),
  };
}

/**
 * Whether to ask for the catalogue again after a sale. A short one, always. A
 * long one only once it has some age: 20 pages after every sale would use up
 * the person's 60 requests a minute, and the next sale would be refused.
 */
export function refreshDue(catalog, ageMs) {
  if (!catalog || catalog.pages <= 2) return true;
  return ageMs >= catalog.pages * REFRESH_MS_A_PAGE;
}
