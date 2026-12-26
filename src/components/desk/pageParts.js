/**
 * The parts of a page, for a phone.
 *
 * On a wide screen a page lays its sections one under the other. On a phone
 * that is a long way to scroll, so the page opens on boxes, one for each
 * section, and a box opens its section alone (./PartsBar.jsx).
 *
 * No page has to know. A part is what every page already marks as one: a
 * <section> with its own <h2>, or a card with a head that names it, the
 * outermost ones only. A page may name one itself (`data-part="Name"`), say
 * how it stands (`data-part-note`, `data-part-count`), keep something for the front alone
 * (`data-part-front`) or ask to be left whole (`data-parts="off"`).
 * Sections inside one form are never divided: they are sent together.
 *
 * Only an attribute is set on the page's own elements; nothing is moved or
 * removed, so what was typed in a part that is out of sight is still there.
 */

export const OUT = 'data-part-out';
/** On a heading whose words the bar already says. */
const SAID = 'data-part-said';
/** The name of what a page says before its first part, when that is a part of its own. */
export const SUMMARY = 'Summary';

/** The event a page sends from an element that must be seen (see `reveal`). */
const REVEAL = 'az-reveal';

const NOT_A_PART = '[data-parts="off"], form, [role="dialog"], details, article';
/** What stays whichever part is shown: notices, and what chooses for the whole page. */
const STAYS = '.i-page-head, .az-front, [role="alert"], [role="status"], [data-part-stays]';
/** What belongs to the front of the page and to no part of it: a board of figures. */
const ON_FRONT = '[data-part-front]';
const CONTROLS = 'input, select, textarea, [role="tablist"], [role="radiogroup"], .f-seg, .i-seg';
/** Something this low is no reason to scroll. */
const LOW = 96;
const ENOUGH = 560;
/** More cards than this are a list of things, not the sections of a page. */
const MOST_CARDS = 8;
const CARD_HEAD = '.i-card__head, .f-card__head';

const isCard = (el) => el.matches('.i-card, .f-card');
const headOf = (card) => Array.from(card.children).find((c) => c.matches(CARD_HEAD));

function headingOf(part) {
  // A card is named by its heading, or by the words its head begins with.
  if (isCard(part)) return headOf(part)?.querySelector('h2, h3, .f-card__title, :scope > span:first-child') || null;
  return Array.from(part.querySelectorAll('h2')).find((h) => h.closest('section') === part) || null;
}

const wordsOf = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();

/**
 * How a part stands, for its box: a bare number beside its name is a count;
 * other words there, or the line under the name, say it in words.
 * @param {HTMLElement} part
 */
function standingOf(part) {
  const heading = headingOf(part);
  const beside = Array.from(heading?.children || []).map(wordsOf).filter(Boolean);
  const count = part.dataset.partCount || beside.find((w) => /^\d[\d,.]*\+?$/.test(w)) || '';
  const said = part.dataset.partNote || beside.find((w) => w !== count);
  if (said) return { count, note: said };
  const head = heading?.closest('.i-section__head, .ov-panel__head, .i-card__head, .f-card__head, header') || heading?.parentElement;
  const lede = head && head !== part ? head.querySelector('p') : null;
  // The first sentence is enough for a box.
  return { count, note: wordsOf(lede).replace(/^(.{12,}?[.!?])\s.*$/, '$1') };
}

/** The words of a heading, without a count beside them. */
function nameOf(part) {
  if (part.dataset.part) return part.dataset.part;
  const heading = headingOf(part);
  if (!heading) return '';
  const own = Array.from(heading.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim();
  return (own || heading.textContent || '').replace(/\s+/g, ' ').trim();
}

/**
 * @param {HTMLElement} root  the page
 * @returns {Array<{ el: HTMLElement|null, name: string, count: string, note: string }>}  `el` is null for the summary
 */
export function partsOf(root) {
  const found = [];
  const cards = Array.from(root.querySelectorAll('.i-card, .f-card')).filter((c) => headOf(c));
  /** @type {any[]} */ (Array.from(root.querySelectorAll('section, [data-part], .i-card, .f-card'))).forEach((el) => {
    // What is on the page's front is seen there, and has no box of its own.
    if (el.closest(ON_FRONT) || found.some((p) => p.el.contains(el))) return;
    if (isCard(el) && !el.dataset.part && (cards.length > MOST_CARDS || !cards.includes(el))) return;
    const held = el.parentElement?.closest(NOT_A_PART) || (el.matches('[data-parts="off"]') ? el : null);
    if (held && root.contains(held)) return;
    const name = nameOf(el);
    if (name) found.push({ el, name, ...standingOf(el) });
  });
  // Figures and lists that stand before the first part and fill most of a
  // screen are a part of their own; less than that stays above the boxes.
  if (found.length && before(root, found) > ENOUGH) return [{ el: null, name: SUMMARY, count: '', note: 'The figures of this page' }, ...found];
  return found;
}

/** How tall is what the page shows outside its parts, its head left out. */
function before(root, parts) {
  let tall = 0;
  const walk = (el) => Array.from(el.children).forEach((child) => {
    if (parts.some((p) => p.el === child) || child.matches(STAYS) || child.matches(ON_FRONT)) return;
    if (parts.some((p) => child.contains(p.el))) walk(child);
    else {
      // Out of sight now, it is as tall as it was when it was last seen.
      if (child.offsetHeight) heights.set(child, child.offsetHeight);
      tall += heights.get(child) || 0;
    }
  });
  walk(root);
  return tall;
}
const heights = new WeakMap();

/** In place of a part's number: the page's own front, with none of its parts. */
export const FRONT = -1;

/** Show the part `at`, and put the others out of sight. `null` shows the page whole. */
export function showPart(root, parts, at) {
  root.querySelectorAll(`[${OUT}]`).forEach((el) => el.removeAttribute(OUT));
  root.querySelectorAll(`[${SAID}]`).forEach((el) => el.removeAttribute(SAID));
  if (at == null || (at !== FRONT && !parts[at])) return;
  const shown = at === FRONT ? null : parts[at].el;
  // On the front, what stands outside the parts shows, unless it is long
  // enough to be a part itself; and that part shows it and nothing else.
  const loose = parts[0]?.el === null ? at === 0 : at === FRONT;
  const heading = shown && headingOf(shown);
  // A count beside the words is not in the bar, so such a heading is kept.
  if (heading && !heading.children.length) heading.setAttribute(SAID, '');
  const stays = (el) => (el.matches(ON_FRONT) ? at === FRONT : loose || el.matches(STAYS) || !!el.querySelector(STAYS) || el.matches(CONTROLS) || !!el.querySelector(CONTROLS)
    || el.offsetHeight < LOW || /^(fixed|sticky)$/.test(getComputedStyle(el).position));
  const walk = (el) => {
    Array.from(el.children).forEach((child) => {
      if (child === shown) return;
      if (shown && child.contains(shown)) { walk(child); return; }
      const holds = parts.some((p) => p.el && (p.el === child || child.contains(p.el)));
      if (holds) {
        // Beside other parts there may be a notice or a filter for the whole page.
        // So may the page's own front, and what it says outside its parts.
        const only = parts.some((p) => p.el === child) || !(loose || child.querySelector(`${STAYS}, ${ON_FRONT}`));
        if (only) child.setAttribute(OUT, '');
        else walk(child);
      } else if (!stays(child)) child.setAttribute(OUT, '');
    });
  };
  walk(root);
}

/**
 * Bring an element into sight before scrolling to it: on a phone it may be in
 * a part that is not the one shown. Does nothing where the page is whole.
 * @param {Element|null|undefined} el
 */
export function reveal(el) {
  if (el?.closest?.(`[${OUT}]`)) el.dispatchEvent(new CustomEvent(REVEAL, { bubbles: true }));
  return el;
}

/** Hear `reveal` for a page. @param {HTMLElement} root @param {(el: Element) => void} act */
export function onReveal(root, act) {
  const hear = (/** @type {Event} */ e) => act(/** @type {Element} */ (e.target));
  root.addEventListener(REVEAL, hear);
  return () => root.removeEventListener(REVEAL, hear);
}

/**
 * "Refresh" is known by its picture alone: on a phone it goes beside the
 * page's name instead of taking a line of its own (styles/desk.css).
 * @param {HTMLElement} root
 */
export function tidyHead(root) {
  root.querySelectorAll('.i-page-head__actions button').forEach((button) => {
    if (button.hasAttribute('data-quiet') || (button.textContent || '').trim() !== 'Refresh' || !button.querySelector('svg')) return;
    button.setAttribute('data-quiet', '');
  });
}

const STATE = '.i-tag, .f-tag, .i-pill';
/** A figure that means nothing without its column's name; one with a unit beside it speaks for itself. */
const BARE = /^(—|[-+]?(GH₵|GHS|[$])?\s?[\d.,]+%?\s?[kKmM]?(\s?\/\s?\d+)?(\s?\(\d+\))?|yes|no|on|off|none)$/i;

/** What a cell is in the row a phone shows: 'title', 'state', 'pick', 'acts' or nothing in particular. */
function roleOf(cell, i, cells, head) {
  const words = wordsOf(cell);
  if (!words && cell.querySelector('input[type="checkbox"], input[type="radio"]')) return 'pick';
  const first = cells.findIndex((c) => wordsOf(c) || c.querySelector('img'));
  if (i === first) return 'title';
  if (/^(actions?|)$/i.test(head) && cell.querySelector('button, a')) return 'acts';
  if (cell.querySelectorAll('button, a').length > 1 || (!words && cell.querySelector('button, a'))) return 'acts';
  if (cell.querySelector(STATE) && words.length <= 28 && !cells.slice(0, i).some((c) => c.getAttribute('data-as') === 'state')) return 'state';
  return '';
}

const put = (el, name, value) => {
  if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};

/**
 * Say of each cell of a table what it is, so a phone can show a row in two or
 * three lines (styles/desk.css) with no column off the edge of the screen.
 * @param {HTMLElement} root
 */
export function nameCells(root) {
  root.querySelectorAll('table:not([data-rows])').forEach((table) => {
    const heads = Array.from(table.querySelectorAll('thead tr:last-child > *')).map(wordsOf);
    if (!heads.length) return;
    put(table, 'data-cards', '');
    table.querySelectorAll('tbody > tr').forEach((row) => {
      const cells = Array.from(row.children);
      if (cells.length !== heads.length) return;
      cells.forEach((cell, i) => {
        const role = roleOf(cell, i, cells, heads[i]);
        const words = wordsOf(cell);
        put(cell, 'data-th', heads[i]);
        put(cell, 'data-as', role || null);
        put(cell, 'data-lone', role === 'acts' && !words && cell.querySelectorAll('button, a').length === 1 ? '' : null);
        put(cell, 'data-say', !role && heads[i] && BARE.test(words) ? '' : null);
        put(cell, 'data-empty', !words && !cell.querySelector('img, svg, input, button') ? '' : null);
      });
    });
  });
}
