/**
 * Rings a board's new orders until somebody looks.
 *
 * `rows` is what the server says is new right now ([{ id, at, label }]), or
 * undefined while it is not known: a failed read is never taken as "nothing new".
 * `complete` waits for every list a board reads before its first look.
 * An order rings the moment it is first known here, then again every twelve
 * seconds, slowing to every thirty, until "Got it" is pressed or the order
 * moves on. The clock belongs to the open board: a folded one rings once for
 * what a live message tells it, and picks the order up again when it is opened.
 */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { getOrderSound, ringNewOrder, subscribeOrderSound } from '@/lib/orderSound';
import { beginBoard, markSeen, readSeen, seenKey, subscribeSeen, unseenOf } from '@/lib/newOrders';

export const RING_EVERY = 12_000;
export const RING_SLOWER = 30_000;
export const RINGS_BEFORE_SLOWER = 10;

const NONE = [];

export function useNewOrderAlert({ board, businessId, rows, more = false, complete = true, active = true }) {
  const key = businessId ? seenKey(board, businessId) : null;
  const record = useSyncExternalStore(subscribeSeen, () => (key ? readSeen(key) : null));
  const sound = useSyncExternalStore(subscribeOrderSound, getOrderSound);
  const heard = useRef({ key: null, ids: new Set() });
  if (heard.current.key !== key) heard.current = { key, ids: new Set() };

  const known = Boolean(key) && rows !== undefined;
  const begins = known && complete && !record;
  useEffect(() => { if (begins) beginBoard(key, rows, { more }); }, [begins, key, rows, more]);

  const fresh = useMemo(() => (known ? unseenOf(rows, record) : NONE), [known, rows, record]);
  const waiting = active && fresh.length > 0;

  // One not heard here yet rings now.
  useEffect(() => {
    if (!active) return;
    const unheard = fresh.filter((row) => !heard.current.ids.has(row.id));
    if (unheard.length === 0) return;
    unheard.forEach((row) => heard.current.ids.add(row.id));
    ringNewOrder();
  }, [fresh, active]);

  // Then gently, until somebody looks. Sound coming back starts it again.
  const audible = sound.status === 'on';
  const wasAudible = useRef(audible);
  useEffect(() => {
    const cameBack = audible && !wasAudible.current;
    wasAudible.current = audible;
    if (!waiting || !audible) return undefined;
    if (cameBack) ringNewOrder();
    let rung = 0;
    let timer;
    const next = () => {
      timer = setTimeout(() => { ringNewOrder(); rung += 1; next(); }, rung < RINGS_BEFORE_SLOWER ? RING_EVERY : RING_SLOWER);
    };
    next();
    return () => clearTimeout(timer);
  }, [waiting, audible, key]);

  /** A live message came before the list did. */
  const announce = useCallback((id) => {
    if (!key || !id || heard.current.ids.has(id) || readSeen(key)?.ids.includes(id)) return;
    heard.current.ids.add(id);
    ringNewOrder();
  }, [key]);

  const onBoard = useRef(NONE);
  onBoard.current = known ? rows.map((row) => row.id) : NONE;
  /** Somebody has looked: at these, or at every one shown. */
  const see = useCallback((ids) => { if (key) markSeen(key, ids, onBoard.current); }, [key]);
  const gotIt = useCallback(() => see(fresh.map((row) => row.id)), [see, fresh]);
  const newIds = useMemo(() => new Set(fresh.map((row) => row.id)), [fresh]);

  return { fresh, newIds, announce, see, gotIt, sound };
}
