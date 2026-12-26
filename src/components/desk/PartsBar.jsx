/**
 * On a phone, a long page opens on boxes: two beside each other, one for each
 * of its parts, with its picture, its colour, its name and how it stands. A
 * box opens its part alone, under a bar that leads back and to the others.
 * Back on the phone itself leads back to the boxes too.
 *
 * See ./pageParts.js for what a part is, ./partLooks.js for its picture and
 * colour. A page that is short, or has only one part, stays as it is.
 */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import { useNavigate, useNavigationType } from 'react-router-dom';
import { ArrowLeft } from '@/components/icons';
import {
  FRONT, nameCells, onReveal, partsOf, showPart, tidyHead,
} from './pageParts';
import { looksOf } from './partLooks';

/** A page this many screens long is worth dividing: sooner when it has several parts. */
const LONG = { two: 1.6, more: 1.15 };

const same = (a, b) => a.length === b.length && a.every((p, i) => p.name === b[i].name && p.count === b[i].count && p.note === b[i].note);

/**
 * What a page is divided into, and which part of it is shown.
 * @param {object} props
 * @param {{ current: HTMLElement|null }} props.pageRef  what scrolls, with the page in it
 * @param {boolean} props.on                             the desk is a phone's
 * @param {any} props.location                           the page's address
 */
export function usePageParts({ pageRef, on, location }) {
  const navigate = useNavigate();
  const how = useNavigationType();
  const [parts, setParts] = useState(/** @type {Array<{ name: string, count: string, note: string }>} */ ([]));
  const [chosen, setChosen] = useState(/** @type {string|null} */ (location.state?.part || null));
  const [divided, setDivided] = useState(false);
  const frontAt = useRef(0);
  // Somebody is at work in the whole page: it does not fold up under their hands.
  const atWork = useRef(false);

  // The address says which part is open, so the phone's own Back leads from a
  // part to the boxes. A filter the page itself writes into the address does
  // not close the part it stands in.
  const path = useRef(location.pathname);
  useEffect(() => {
    const moved = path.current !== location.pathname;
    path.current = location.pathname;
    if (moved) { setDivided(false); atWork.current = false; }
    if (location.state?.part) setChosen(location.state.part);
    else if (moved || how === 'POP') setChosen(null);
    // `how` belongs to the same step as the key.
  }, [location.key, location.pathname]);

  // The page's parts as they come (they are drawn as their figures arrive).
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return undefined;
    if (!on) { setParts((was) => (was.length ? [] : was)); return undefined; }
    let frame = 0;
    const look = () => {
      frame = 0;
      nameCells(page);
      tidyHead(page);
      const found = partsOf(page).map(({ name, count, note }) => ({ name, count, note }));
      setParts((was) => (same(was, found) ? was : found));
      // Once divided it stays so: the page is short because it is divided.
      const long = found.length > 2 ? LONG.more : LONG.two;
      if (found.length > 1 && !atWork.current && page.scrollHeight > page.clientHeight * long) setDivided(true);
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(look); };
    look();
    if (typeof MutationObserver === 'undefined') return undefined;
    const working = (/** @type {Event} */ e) => { if (/** @type {Element} */ (e.target).closest?.('button, a, input, select, textarea, label, summary')) atWork.current = true; };
    const watch = new MutationObserver(later);
    watch.observe(page, { childList: true, subtree: true, characterData: true });
    page.addEventListener('click', working, true);
    page.addEventListener('input', working, true);
    return () => {
      watch.disconnect();
      page.removeEventListener('click', working, true);
      page.removeEventListener('input', working, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [on, pageRef, location.pathname]);

  const show = on && divided && parts.length > 1;
  const at = show ? parts.findIndex((p) => p.name === chosen) : FRONT;

  useLayoutEffect(() => {
    const page = pageRef.current;
    if (page) showPart(page, partsOf(page), show ? at : null);
  }, [show, at, parts, pageRef]);

  // The boxes are where they were left; a part begins at its top.
  const last = useRef(at);
  useLayoutEffect(() => {
    if (last.current === at) return;
    last.current = at;
    pageRef.current?.scrollTo?.({ top: at === FRONT ? frontAt.current : 0, behavior: 'auto' });
  }, [at, pageRef]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || !show) return undefined;
    return onReveal(page, (el) => {
      const found = partsOf(page);
      const i = found.findIndex((p) => p.el?.contains(el));
      if (i < 0) return;
      // At once, so whoever asked can scroll to it in the same breath.
      showPart(page, found, i);
      last.current = i;
      setChosen(found[i].name);
    });
  }, [show, pageRef, parts]);

  const href = `${location.pathname}${location.search || ''}${location.hash || ''}`;
  const open = useCallback((name) => {
    if (at === FRONT) frontAt.current = pageRef.current?.scrollTop || 0;
    setChosen(name);
    // From one part to another is not a step of its own: Back leads to the boxes.
    navigate(href, { replace: at !== FRONT, state: { ...location.state, part: name } });
  }, [at, href, location.state, navigate, pageRef]);
  const back = useCallback(() => {
    setChosen(null);
    if (location.state?.part) navigate(href, { replace: true, state: { ...location.state, part: undefined } });
  }, [href, location.state, navigate]);

  return { show, parts, at, open, back };
}

/** Over an open part: the way back, and the names of them all. @param {ReturnType<typeof usePageParts>} props */
export function PartsBar({ show, parts, at, open, back }) {
  const names = useRef(/** @type {any} */ (null));
  const inPart = show && at !== FRONT;
  useLayoutEffect(() => {
    const el = names.current;
    const mark = /** @type {HTMLElement|null} */ (el?.querySelector('[aria-pressed="true"]'));
    if (el && mark) el.scrollTo?.({ left: mark.offsetLeft - (el.clientWidth - mark.offsetWidth) / 2, behavior: 'auto' });
  }, [at, inPart]);
  if (!inPart) return null;
  return (
    <div className="az-parts" role="group" aria-label="Parts of this page" data-testid="page-parts">
      <button type="button" className="az-parts__back" aria-label="Back to all parts" onClick={back}>
        <ArrowLeft size={20} strokeWidth={1.75} aria-hidden />
      </button>
      <div className="az-parts__names" ref={names}>
        {parts.map((part, i) => (
          <button key={`${part.name}:${i}`} type="button" className="az-parts__one" aria-pressed={i === at} onClick={() => { if (i !== at) open(part.name); }}>
            {part.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The boxes a long page opens on. @param {ReturnType<typeof usePageParts>} props */
export function PartsFront({ show, parts, at, open }) {
  if (!show || at !== FRONT) return null;
  const looks = looksOf(parts.map((p) => p.name));
  return (
    <div className="az-front" role="group" aria-label="Parts of this page" data-testid="page-front">
      {parts.map((part, i) => {
        const { Picture, tone } = looks[i];
        return (
          <button key={`${part.name}:${i}`} type="button" className="az-front__box" data-tone={tone} onClick={() => open(part.name)}>
            <span className="az-front__top">
              <span className="az-front__picture"><Picture size={19} strokeWidth={1.75} aria-hidden /></span>
              {part.count ? <span className="az-front__count">{part.count}</span> : null}
            </span>
            <span className="az-front__name">{part.name}</span>
            {part.note ? <span className="az-front__note">{part.note}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
