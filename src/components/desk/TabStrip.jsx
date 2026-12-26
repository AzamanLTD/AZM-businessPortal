/**
 * The open pages, as tabs along the top of the desk, at every size.
 *
 * Pressing a tab brings its page forward; the x (or the middle mouse button)
 * closes it. A tab can be dragged along the strip to change its place, and,
 * where there is room for two pages, dragged onto the left or right half of
 * the desk to lie beside the page in use. The button at the end of the strip
 * does the same without dragging.
 *
 * With a finger, moving along the strip scrolls it and moving across it takes
 * the tab along; the browser itself tells the two apart (`touch-action`).
 *
 * `upright` stands the same tabs in a column (./Workspace.jsx `left`).
 */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import {
  ArrowLeftRight, Columns2, Plus, X,
} from '@/components/icons';

import { useCommandPalette } from '@/lib/command';
import { pop, useDismiss } from './DeskTools';
import { AnimatePresence, m } from './motion';
import { usePageNames } from './usePageNames';

/** How far a pointer moves before a press becomes a drag. */
const SLOP = 7;

/** What a tab says about its page while the page is not on screen. */
function Figure({ tab, figure }) {
  if (!figure || figure.state === 'loading') return null;
  return (
    <span
      className="az-tab__figure i-num"
      data-state={figure.state}
      data-tone={figure.tone || undefined}
      data-testid={`tab-figure-${tab}`}
      aria-hidden
    >
      {figure.state === 'ready' ? figure.figure : '–'}
    </span>
  );
}

/**
 * Which tab stands under the pointer's place in the strip, as a position.
 * @param {HTMLElement} strip
 * @param {{ clientX: number, clientY: number }} point
 * @param {boolean} upright
 */
function placeAt(strip, point, upright) {
  const tabs = Array.from(strip.querySelectorAll('[data-tab]'));
  const at = tabs.findIndex((el) => {
    const box = el.getBoundingClientRect();
    return upright ? point.clientY < box.top + box.height / 2 : point.clientX < box.left + box.width / 2;
  });
  return at < 0 ? tabs.length : at;
}

/**
 * @param {object} props
 * @param {any[]} props.panes            the open pages, in order
 * @param {string} props.activeKey       the page in use
 * @param {string} props.homeKey         the page that never closes and stands first
 * @param {{ key: string, side: 'left'|'right' }|null} props.split  the page lying beside it
 * @param {boolean} props.roomForTwo     whether two pages fit
 * @param {Record<string, any>} props.figures
 * @param {Record<string, string|null>} [props.words]   what is open inside a page, for its tab to say
 * @param {{ current: HTMLElement|null }} props.deskRef  where a tab may be dropped
 * @param {boolean} [props.upright]
 * @param {(key: string) => void} props.onOpen
 * @param {(key: string) => void} props.onClose
 * @param {(key: string, to: number) => void} props.onMove
 * @param {(key: string, side: 'left'|'right') => void} props.onBeside
 * @param {() => void} props.onAlone
 * @param {(side: 'left'|'right'|null) => void} props.onAim   a dragged tab is over that half
 * @param {import('react').ReactNode} [props.children]        what stands at the end of the strip
 */
export function TabStrip({
  panes, activeKey, homeKey, split, roomForTwo, figures, words = {}, deskRef, upright = false,
  onOpen, onClose, onMove, onBeside, onAlone, onAim, children,
}) {
  const pageOf = usePageNames();
  const palette = useCommandPalette();
  const strip = useRef(null);
  const [drag, setDrag] = useState(null); // { key, x, y, to }
  const held = useRef(null);
  const justDragged = useRef(false);
  const latest = useRef(null);
  latest.current = { onMove, onBeside, onAim, roomForTwo, upright };

  // The tab in use is always in view, without moving anything but the strip.
  useLayoutEffect(() => {
    const el = strip.current;
    const on = el?.querySelector('[data-tab][data-on="true"]');
    if (!on) return;
    const left = on.offsetLeft - 24;
    const right = on.offsetLeft + on.offsetWidth + 24;
    if (left < el.scrollLeft) el.scrollTo?.({ left, behavior: 'auto' });
    else if (right > el.scrollLeft + el.clientWidth) el.scrollTo?.({ left: right - el.clientWidth, behavior: 'auto' });
  }, [activeKey, panes.length]);

  const stop = useCallback((drop) => {
    const was = held.current;
    held.current = null;
    setDrag(null);
    latest.current.onAim(null);
    if (!was?.moving) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);
    if (!drop) return;
    if (was.side) latest.current.onBeside(was.key, was.side);
    else if (was.to != null) latest.current.onMove(was.key, was.to);
  }, []);

  useEffect(() => {
    const onPointerMove = (e) => {
      const now = held.current;
      if (!now || e.pointerId !== now.id) return;
      if (!now.moving) {
        const dx = Math.abs(e.clientX - now.x);
        const dy = Math.abs(e.clientY - now.y);
        if (Math.max(dx, dy) < SLOP) return;
        // A finger along the strip is scrolling it.
        if (now.touch && ((latest.current.upright ? dy > dx : dx > dy) || !latest.current.roomForTwo)) { held.current = null; return; }
        now.moving = true;
      }
      const row = strip.current?.getBoundingClientRect();
      const desk = deskRef.current?.getBoundingClientRect();
      const overDesk = !!desk && latest.current.roomForTwo && e.clientY > desk.top && e.clientY < desk.bottom
        && e.clientX > desk.left && e.clientX < desk.right;
      now.side = overDesk ? (e.clientX < desk.left + desk.width / 2 ? 'left' : 'right') : null;
      const near = !!row && e.clientX > row.left - 24 && e.clientX < row.right + 24 && e.clientY > row.top - 24 && e.clientY < row.bottom + 24;
      now.to = !overDesk && near ? placeAt(strip.current, e, latest.current.upright) : null;
      latest.current.onAim(now.side);
      setDrag({ key: now.key, x: e.clientX, y: e.clientY, to: now.to });
    };
    const onPointerUp = (e) => { if (held.current && e.pointerId === held.current.id) stop(true); };
    const onPointerCancel = (e) => { if (held.current && e.pointerId === held.current.id) stop(false); };
    const onKey = (e) => { if (e.key === 'Escape' && held.current?.moving) { e.stopPropagation(); stop(false); } };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [deskRef, stop]);

  const dragged = drag ? pageOf(drag.key) : null;

  return (
    <div className="az-strip" data-upright={upright || undefined}>
      <nav className="az-tabs" aria-label="Open pages" data-testid="open-tabs" ref={strip} data-dragging={drag ? '' : undefined}>
        {panes.map((pane, at) => {
          const page = pageOf(pane.key);
          if (!page) return null;
          const on = pane.key === activeKey;
          const beside = roomForTwo && split?.key === pane.key;
          const figure = on ? null : figures[pane.key];
          const label = words[pane.key] || page.label;
          const said = `${label === page.label ? label : `${label}, ${page.label}`}${figure ? `. ${figure.line}` : ''}${beside ? '. Beside this page' : ''}`;
          return (
            <div
              key={pane.key}
              className="az-tab"
              data-tab={pane.key}
              data-on={on || undefined}
              data-beside={beside || undefined}
              data-held={drag?.key === pane.key || undefined}
              data-gap={drag && drag.to === at ? 'before' : drag && drag.to === panes.length && at === panes.length - 1 ? 'after' : undefined}
              onAuxClick={(e) => { if (e.button === 1 && pane.key !== homeKey) { e.preventDefault(); onClose(pane.key); } }}
              onPointerDown={(e) => {
                if (e.button !== 0 || /** @type {Element} */ (e.target).closest('.az-tab__close')) return;
                held.current = { id: e.pointerId, key: pane.key, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch', moving: false };
              }}
            >
              <button
                type="button"
                className="az-tab__open"
                data-testid={`tab-${pane.key}`}
                aria-label={said}
                aria-current={on ? 'page' : undefined}
                title={figure ? figure.line : undefined}
                onClick={() => { if (!justDragged.current) onOpen(pane.key); }}
              >
                <page.icon className="az-tab__icon" size={16} strokeWidth={1.75} aria-hidden />
                <span className="az-tab__title">{label}</span>
                <Figure tab={pane.key} figure={figure} />
              </button>
              {pane.key !== homeKey ? (
                <button type="button" className="az-tab__close" aria-label={`Close ${label}`} onClick={() => onClose(pane.key)}>
                  <X size={14} strokeWidth={2} aria-hidden />
                </button>
              ) : null}
            </div>
          );
        })}
        {palette ? (
          <button type="button" className="az-strip__btn az-strip__btn--icon" aria-label="Open another page" title="Open another page" onClick={() => palette.open()}>
            <Plus size={16} strokeWidth={1.75} aria-hidden />
          </button>
        ) : null}
      </nav>
      {children}
      {roomForTwo ? (
        <Beside panes={panes} activeKey={activeKey} split={split} onBeside={onBeside} onAlone={onAlone} />
      ) : null}
      {drag && dragged ? (
        <div className="az-tab-ghost" aria-hidden style={{ left: drag.x, top: drag.y }}>
          <dragged.icon size={16} strokeWidth={1.75} /> {dragged.label}
        </div>
      ) : null}
    </div>
  );
}

/** The button that puts another open page beside this one, for whoever does not drag. */
function Beside({ panes, activeKey, split, onBeside, onAlone }) {
  const pageOf = usePageNames();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const others = panes.filter((p) => p.key !== activeKey && p.key !== split?.key);
  const choose = (act) => () => { setOpen(false); act(); };
  return (
    <div ref={ref} className="az-strip__menu">
      <button
        type="button"
        className="az-strip__btn az-strip__btn--icon"
        aria-label="Two pages side by side"
        title="Two pages side by side"
        aria-expanded={open}
        data-on={split ? '' : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Columns2 size={16} strokeWidth={1.75} aria-hidden />
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="az-menu az-menu--end" {...pop}>
            {split ? (
              <div className="az-menu__group">
                <button type="button" className="az-menu__item" onClick={choose(() => onBeside(split.key, split.side === 'left' ? 'right' : 'left'))}>
                  <ArrowLeftRight size={17} strokeWidth={1.75} /> Change sides
                </button>
                <button type="button" className="az-menu__item" onClick={choose(onAlone)}>
                  <X size={17} strokeWidth={1.75} /> Back to one page
                </button>
              </div>
            ) : null}
            <p className="az-menu__label">Open beside this page</p>
            {others.length ? others.map((pane) => {
              const page = pageOf(pane.key);
              if (!page) return null;
              return (
                <button key={pane.key} type="button" className="az-menu__item" onClick={choose(() => onBeside(pane.key, split ? split.side : 'right'))}>
                  <page.icon size={17} strokeWidth={1.75} /> {page.label}
                </button>
              );
            }) : <p className="az-menu__note">Open another page first. You can also drag a tab to the left or right.</p>}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
