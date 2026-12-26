/**
 * What opens from a small button: under it on a wide page, from the foot of
 * the screen on a phone, where a finger reaches it (styles/rows.css).
 *
 * It is drawn on the body, so no list cuts it off. Escape, a press outside
 * and scrolling the page put it away, and the button has the focus again.
 */
import {
  useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;
const EDGE = 10;
const CAN = 'a[href], button:not([disabled]), input:not([disabled])';

/**
 * @param {object} props
 * @param {'menu'|'dialog'} props.kind
 * @param {string} props.name
 * @param {string} [props.title]                                  said over it on a phone
 * @param {'start'|'end'} [props.align]
 * @param {(props: any) => import('react').ReactNode} props.button
 * @param {(close: () => void) => import('react').ReactNode} props.children
 */
export function Pop({ kind, name, title, align = 'start', button, children }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(/** @type {{ x: number, y: number } | null} */ (null));
  const from = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const box = useRef(/** @type {HTMLDivElement | null} */ (null));
  const id = useId();

  const close = () => { setOpen(false); setAt(null); from.current?.focus({ preventScroll: true }); };

  useLayoutEffect(() => {
    if (!open || !box.current || !from.current) return;
    const b = from.current.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = box.current;
    const x = Math.max(EDGE, Math.min(align === 'end' ? b.right - w : b.left, window.innerWidth - w - EDGE));
    const under = b.bottom + GAP;
    setAt({ x, y: under + h > window.innerHeight - EDGE ? Math.max(EDGE, b.top - GAP - h) : under });
    const first = /** @type {HTMLElement | null} */ (box.current.querySelector(CAN));
    (first || box.current).focus({ preventScroll: true });
  }, [open, align]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (/** @type {Event} */ e) => { if (!box.current?.contains(/** @type {Node} */ (e.target))) { setOpen(false); setAt(null); } };
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => { window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away); };
  }, [open]);

  /** @param {import('react').KeyboardEvent} e */
  const keys = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const all = /** @type {HTMLElement[]} */ (Array.from(box.current?.querySelectorAll(CAN) || []));
    const now = all.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const last = all.length - 1;
    let to = -1;
    if (kind === 'menu') {
      if (e.key === 'Tab') { e.preventDefault(); close(); return; }
      to = { ArrowDown: now >= last ? 0 : now + 1, ArrowUp: now <= 0 ? last : now - 1, Home: 0, End: last }[e.key] ?? -1;
    } else if (e.key === 'Tab' && ((e.shiftKey && now <= 0) || (!e.shiftKey && now === last))) to = e.shiftKey ? last : 0;
    if (to >= 0) { e.preventDefault(); all[to]?.focus(); }
  };

  return (
    <>
      {button({
        ref: from, 'aria-haspopup': kind, 'aria-expanded': open, 'aria-controls': open ? id : undefined,
        onClick: () => (open ? close() : setOpen(true)),
      })}
      {open ? createPortal(
        // What is pressed in here is not a press on the row the button is in.
        <div className="rw-pop" onClick={(e) => e.stopPropagation()} onKeyDown={keys}>
          <div className="rw-pop__away" onClick={close} aria-hidden />
          <div
            ref={box} id={id} role={kind} aria-label={name} tabIndex={-1} className="rw-pop__box" data-kind={kind}
            style={at ? { left: at.x, top: at.y } : { visibility: 'hidden' }}
          >
            {title ? <p className="rw-pop__title" aria-hidden>{title}</p> : null}
            {children(close)}
          </div>
        </div>, document.body,
      ) : null}
    </>
  );
}
