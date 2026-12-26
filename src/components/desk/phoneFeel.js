/**
 * What makes the portal behave as an application under a finger.
 *
 *   usePageSlide       a page comes in from the side it lies on, and goes back
 *                      the way it came
 *   usePullToRefresh   pulling down at the top of a page asks the server again
 *   usePassedTitle     the page's name moves up into the header once it has
 *                      been scrolled away
 *   useSheetPull       what opened from the foot of the screen can be pulled
 *                      down again
 *   useKeyboardRoom    how much of the screen the keyboard covers, for those
 *                      sheets to stand on (`--kb`)
 *
 * All of it is for a phone (`on`). Movement follows the person's own choice
 * (Appearance) and the device's: full slides, lite and still do not. Nothing a
 * page needs depends on any of it.
 */
import {
  useEffect, useLayoutEffect, useRef, useState,
} from 'react';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Whether pages may slide: the person's choice, and never against the device's. */
export function mayMove() {
  if (typeof document === 'undefined') return false;
  const asked = document.documentElement.getAttribute('data-motion');
  let less = false;
  try { less = !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches; } catch { /* no answer: it may move */ }
  return !less && (!asked || asked === 'full');
}

/**
 * Which way to go: 1 when what comes lies to the right (or deeper), -1 to the
 * left (or back). The browser's own Back and Forward say so by themselves;
 * between two tabs their places do; a page opened just now is always deeper.
 *
 * @param {{ key: string, path: string, step: number|null, order: string[] }} from
 * @param {{ key: string, path: string, step: number|null, order: string[] }} to
 * @param {boolean} walked   Back or Forward brought us here
 */
export function wayBetween(from, to, walked) {
  if (walked && from.step != null && to.step != null && from.step !== to.step) return to.step < from.step ? -1 : 1;
  if (from.key === to.key) return to.path.length < from.path.length && from.path.startsWith(to.path) ? -1 : 1;
  const was = to.order.indexOf(from.key);
  if (from.order.indexOf(to.key) < 0 || was < 0) return was < 0 ? -1 : 1;
  return to.order.indexOf(to.key) < was ? -1 : 1;
}

/** Where the router stands in the browser's history, when it says. */
const stepNow = () => { const at = window.history.state?.idx; return typeof at === 'number' ? at : null; };

/**
 * @param {{ desk: { current: HTMLElement|null }, on: boolean, activeKey: string, path: string, how: string, panes: Array<{ key: string }> }} at
 */
export function usePageSlide({ desk, on, activeKey, path, how, panes }) {
  const before = useRef(/** @type {any} */ (null));
  const running = useRef(/** @type {Animation[]} */ ([]));
  // On some phones a swipe from the edge has already moved the page.
  const alreadyShown = useRef(false);
  useEffect(() => {
    const onPop = (/** @type {any} */ e) => { alreadyShown.current = !!e.hasUAVisualTransition; };
    window.addEventListener('popstate', onPop, true);
    return () => window.removeEventListener('popstate', onPop, true);
  }, []);

  useLayoutEffect(() => {
    const from = before.current;
    const to = { key: activeKey, path, step: stepNow(), order: panes.map((p) => p.key) };
    before.current = to;
    const shown = alreadyShown.current;
    alreadyShown.current = false;
    if (!from || (from.key === to.key && from.path === to.path)) return;
    running.current.forEach((a) => a.cancel());
    running.current = [];
    // A page putting its own address in order is not going anywhere; stepping
    // back out of a part of itself is.
    const inside = from.path.startsWith(to.path) || to.path.startsWith(from.path);
    if (!on || shown || !mayMove() || (how === 'REPLACE' && from.key === to.key && !inside)) return;
    const way = wayBetween(from, to, how === 'POP');
    const find = (/** @type {string} */ key) => /** @type {HTMLElement|null} */ (Array.from(desk.current?.children || []).find((el) => el.getAttribute('data-key') === key) || null);
    const paper = find(to.key);
    if (!paper?.animate) return;
    /** @param {Element} el @param {Keyframe[]} frames @param {number} ms */
    const run = (el, frames, ms) => { running.current.push(el.animate(frames, { duration: ms, easing: EASE })); };

    if (from.key === to.key) {
      // The same page shows something else of its own (a list, then one of it).
      Array.from(paper.querySelector('.az-pane__scroll')?.children || []).forEach((el) => {
        run(el, [{ transform: `translateX(${way * 22}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 300);
      });
      return;
    }
    // The one on top moves the whole way; the one under it only a little.
    const left = find(from.key);
    const over = { zIndex: 2, visibility: 'visible' };
    const under = { zIndex: 1, visibility: 'visible' };
    run(paper, way > 0
      ? [{ ...over, transform: 'translateX(100%)' }, { ...over, transform: 'none' }]
      : [{ ...under, transform: 'translateX(-26%)' }, { ...under, transform: 'none' }], 340);
    if (left) {
      run(left, way > 0
        ? [{ ...under, transform: 'none' }, { ...under, transform: 'translateX(-26%)' }]
        : [{ ...over, transform: 'none' }, { ...over, transform: 'translateX(100%)' }], 340);
    }
    // `panes` is read at the moment the address moves; its order alone starts nothing.
  }, [activeKey, path]);
}

/** How far to pull before letting go asks the server, and how far the ring comes down for it. */
export const PULL_ENOUGH = 64;
/** The ring follows the finger less the further it goes. @param {number} dy */
export const pulled = (dy) => (dy <= 0 ? 0 : 96 * (1 - Math.exp(-dy / 120)));

/** Whether something between the finger and the page is itself scrolled down, or takes the finger for itself. */
function taken(/** @type {Element|null} */ el, /** @type {Element} */ page) {
  for (let at = el; at && at !== page; at = at.parentElement) {
    if (at.scrollTop > 0 || at.matches('input[type="range"], textarea, select, [data-no-pull], [role="slider"], [role="dialog"], canvas')) return true;
  }
  return false;
}

/**
 * @param {{ desk: { current: HTMLElement|null }, ring: { current: HTMLElement|null }, on: boolean, ask: () => Promise<boolean> }} at
 *   `ask` asks the server for everything on the page, and answers whether all of it came
 * @returns {'rest'|'busy'|'done'|'failed'}
 */
export function usePullToRefresh({ desk, ring, on, ask }) {
  const [state, setState] = useState(/** @type {'rest'|'busy'|'done'|'failed'} */ ('rest'));
  const latest = useRef({ ask, state });
  latest.current = { ask, state };

  useEffect(() => {
    const el = desk.current;
    if (!el || !on) return undefined;
    /** @type {null | { x: number, y: number, pulling: boolean, far: number }} */
    let held = null;
    const draw = (/** @type {number} */ px) => {
      const to = ring.current;
      if (!to) return;
      to.style.setProperty('--pull', `${px.toFixed(1)}px`);
      to.style.setProperty('--turn', String(Math.min(1, px / PULL_ENOUGH)));
      to.toggleAttribute('data-pulling', px > 0);
      to.toggleAttribute('data-enough', px >= PULL_ENOUGH);
    };
    const start = (/** @type {TouchEvent} */ e) => {
      held = null;
      if (e.touches.length !== 1 || latest.current.state === 'busy') return;
      const from = /** @type {Element} */ (e.target);
      const page = from.closest?.('.az-pane__scroll');
      if (!page || page.scrollTop > 0 || taken(from, page)) return;
      held = { x: e.touches[0].clientX, y: e.touches[0].clientY, pulling: false, far: 0 };
    };
    const move = (/** @type {TouchEvent} */ e) => {
      if (!held) return;
      const dx = e.touches[0].clientX - held.x;
      const dy = e.touches[0].clientY - held.y;
      if (!held.pulling) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (dy < Math.abs(dx) * 1.3) { held = null; return; }
        held.pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      const was = held.far;
      held.far = pulled(dy - 8);
      if (was < PULL_ENOUGH && held.far >= PULL_ENOUGH) { try { navigator.vibrate?.(8); } catch { /* not allowed here */ } }
      draw(held.far);
    };
    const end = () => {
      const enough = held?.pulling && held.far >= PULL_ENOUGH;
      held = null;
      draw(0);
      if (!enough) return;
      setState('busy');
      const least = new Promise((done) => { window.setTimeout(done, 500); });
      Promise.all([Promise.resolve(latest.current.ask()).catch(() => false), least])
        .then(([came]) => { setState(came ? 'done' : 'failed'); });
    };
    const drop = () => { held = null; draw(0); };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', drop);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', drop);
    };
  }, [on, desk, ring]);

  // How it went is said for a moment, then the ring goes.
  useEffect(() => {
    if (state !== 'done' && state !== 'failed') return undefined;
    const t = window.setTimeout(() => setState('rest'), state === 'done' ? 700 : 2400);
    return () => window.clearTimeout(t);
  }, [state]);
  return state;
}

/**
 * The name of the page in use, once its own heading is out of sight.
 * @param {{ desk: { current: HTMLElement|null }, on: boolean, activeKey: string, path: string }} at
 * @returns {string|null}
 */
export function usePassedTitle({ desk, on, activeKey, path }) {
  const [title, setTitle] = useState(/** @type {string|null} */ (null));
  useEffect(() => {
    setTitle(null);
    const el = desk.current;
    if (!el || !on) return undefined;
    let waiting = 0;
    const look = () => {
      waiting = 0;
      const page = el.querySelector('.az-pane[data-active="true"] .az-pane__scroll');
      const head = page?.querySelector('h1');
      if (!page || !head) { setTitle(null); return; }
      const box = head.getBoundingClientRect();
      const words = (head.textContent || '').trim();
      setTitle(box.height > 2 && box.bottom > page.getBoundingClientRect().top + 6 ? null : words || null);
    };
    const soon = () => { if (!waiting) waiting = window.requestAnimationFrame(look); };
    el.addEventListener('scroll', soon, true);
    const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(soon);
    watch?.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-in-part', 'data-active'] });
    soon();
    return () => { el.removeEventListener('scroll', soon, true); watch?.disconnect(); if (waiting) window.cancelAnimationFrame(waiting); };
  }, [desk, on, activeKey, path]);
  return title;
}

/** What opens from the foot of the screen on a phone (styles/phone.css). */
const SHEETS = '.f-modal, .f-dialog, .i-dialog, .az-dialog, .rw-pop__box, .f-dialog-root > [role="dialog"]';

/**
 * A sheet follows a finger that pulls it down from its top, and goes away when
 * let go far enough. It is put away with Escape, so a sheet that must not
 * close now (it is sending) stays, as it does for the keyboard.
 */
export function useSheetPull(on = true) {
  useEffect(() => {
    if (!on || typeof document === 'undefined') return undefined;
    /** @type {null | { sheet: HTMLElement, x: number, y: number, at: number, far: number, pulling: boolean }} */
    let held = null;
    const start = (/** @type {TouchEvent} */ e) => {
      held = null;
      const from = /** @type {Element} */ (e.target);
      const sheet = /** @type {HTMLElement|null} */ (from.closest?.(SHEETS));
      if (!sheet || e.touches.length !== 1 || !window.matchMedia?.('(max-width: 767px)')?.matches) return;
      if (sheet.scrollTop > 0 || taken(from, sheet)) return;
      held = { sheet, x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp, far: 0, pulling: false };
    };
    const move = (/** @type {TouchEvent} */ e) => {
      if (!held) return;
      const dx = e.touches[0].clientX - held.x;
      const dy = e.touches[0].clientY - held.y;
      if (!held.pulling) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (dy < Math.abs(dx) * 1.3) { held = null; return; }
        held.pulling = true;
        held.sheet.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      held.far = Math.max(0, dy - 8);
      held.sheet.style.translate = `0 ${held.far}px`;
    };
    const end = (/** @type {TouchEvent} */ e) => {
      const was = held;
      held = null;
      if (!was?.pulling) return;
      const { sheet, far } = was;
      const quick = far / Math.max(1, e.timeStamp - was.at) > 0.6;
      if (e.type === 'touchend' && (far > sheet.offsetHeight * 0.32 || (quick && far > 40))) {
        sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      }
      // Still here (it is sending, or it was not far enough): back to its place.
      window.setTimeout(() => {
        if (!sheet.isConnected) return;
        sheet.style.transition = 'translate 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        sheet.style.translate = '';
        window.setTimeout(() => { sheet.style.transition = ''; }, 240);
      }, 60);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
    };
  }, [on]);
}

/** Keeps `--kb`, the height of the keyboard over the page, on the document. */
export function useKeyboardRoom() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return undefined;
    const say = () => {
      const covered = view.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop));
      document.documentElement.style.setProperty('--kb', `${covered > 80 ? covered : 0}px`);
    };
    view.addEventListener('resize', say);
    view.addEventListener('scroll', say);
    return () => { view.removeEventListener('resize', say); view.removeEventListener('scroll', say); };
  }, []);
}
