/**
 * How much room a till has on its sheet: 'narrow' (a phone: one column that
 * scrolls), 'mid' (a tablet, or a sheet beside others: the menu beside the
 * ticket) or 'wide' (a categories rail as well). Measured on the element
 * itself, because a sheet on the desk is narrower than the screen.
 *
 * Returns a ref to put on the till and the room it has. Where nothing can be
 * measured (no ResizeObserver, as in tests) it is 'mid'.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const ROOM = { mid: 600, wide: 1000 };

export function roomFor(width) {
  if (!(width > 0)) return 'mid';
  if (width < ROOM.mid) return 'narrow';
  return width < ROOM.wide ? 'mid' : 'wide';
}

export function useRoom() {
  const [room, setRoom] = useState('mid');
  const observer = useRef(null);
  const ref = useCallback((el) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setRoom(roomFor(el.getBoundingClientRect().width));
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, room];
}
