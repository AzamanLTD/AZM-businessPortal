/**
 * Keeps the customer's phone showing the till's cart.
 *
 *   const live = useLiveBasket(cart, businessId);
 *   live.basket      the open basket (ASKING or LIVE), or null
 *   live.behind      the last change has not reached the phone
 *   live.left        { by: 'CUSTOMER'|'TIME'|null, name, asked } after somebody is off it
 *   live.connect(code, branch) -> null, or the refusal to show
 *   live.letGo()     the cashier takes the customer off
 *   live.forSale() the basket and branch to settle with POST /pos/order
 *   live.sold()      the sale took the basket: forget it here
 *
 * One change is on its way at a time and what was overtaken meanwhile is never
 * sent. Nothing here can stop a sale: a phone that is lost, slow or gone only
 * changes what this says about the phone.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSocket } from '@/lib/socket';
import { isPresenceCode, nearbyUnavailable, saleItems, tillLiveFor } from '@/lib/tillLive';

const RETRY_MS = 2500;
/** The least wait before asking whether a basket's time is up: this device's clock may be fast. */
const LEAST_WAIT_MS = 5000;
const RANK = { ASKING: 0, LIVE: 1, DONE: 2, CLOSED: 2 };
/** Another try with the same basket can work: no answer, a busy server, or a change that crossed another. */
const worthRetrying = (err) => !err?.statusCode || err.statusCode >= 500 || [408, 429].includes(err.statusCode) || err.code === 'TRY_AGAIN';

export function useLiveBasket(cart, businessId, outletId) {
  const tillLive = useMemo(() => tillLiveFor(businessId), [businessId]);
  const [basket, setBasket] = useState(null);
  const [behind, setBehind] = useState(false);
  const [left, setLeft] = useState(null);
  const [connecting, setConnecting] = useState(false);
  // The open basket: { id, status, name, count, sent, sending, timer }. A new one is a new object.
  const open = useRef(null);
  const now = useMemo(() => { const items = saleItems(cart); return { items, key: JSON.stringify(items) }; }, [cart]);
  const latest = useRef(now);
  latest.current = now;

  const forget = useCallback(() => {
    if (open.current) clearTimeout(open.current.timer);
    open.current = null;
    setBasket(null); setBehind(false);
  }, []);

  /** What the server says of the basket. An older word than the one held changes nothing. */
  const take = useCallback((mine, said) => {
    if (open.current !== mine || !said || said.id !== mine.id || !(RANK[said.status] >= RANK[mine.status])) return;
    if (said.status === 'DONE') { forget(); return; }
    if (said.status === 'CLOSED') {
      forget();
      if (said.closedBy !== 'SHOP') setLeft({ by: said.closedBy ?? null, name: mine.name, asked: mine.status === 'ASKING' });
      return;
    }
    if (mine.locationId && said.locationId !== mine.locationId) return;
    if (mine.branch && said.connectedBy !== 'PRESENCE') return;
    mine.status = said.status;
    const customer = said.status === 'LIVE' ? said.customer : null;
    mine.name = customer?.name ?? null;
    setBasket({ ...said, customer, branch: mine.branch });
  }, [forget]);

  const read = useCallback(async () => {
    const mine = open.current;
    if (!mine) return;
    try {
      take(mine, (await mine.api.read(mine.id)).basket);
    } catch (err) {
      if (err?.statusCode === 404) take(mine, { id: mine.id, status: 'CLOSED', closedBy: null });
    }
  }, [take]);

  const push = useCallback(async () => {
    const mine = open.current;
    if (!mine || mine.sending) return;
    clearTimeout(mine.timer);
    mine.sending = true;
    try {
      while (open.current === mine && mine.sent !== latest.current.key) {
        const { items, key } = latest.current;
        mine.count += 1;
        try {
          const { basket: said, stale } = await mine.api.change(mine.id, items, mine.count);
          mine.count = Math.max(mine.count, said?.revision ?? 0);
          if (stale) { take(mine, said); continue; }
          mine.sent = key;
          if (open.current === mine) setBehind(false);
          take(mine, said);
        } catch (err) {
          if (open.current !== mine) return;
          if (err?.code === 'BASKET_CLOSED' || err?.statusCode === 404) {
            await read();
            // It is closed whether or not that answer came.
            take(mine, { id: mine.id, status: 'CLOSED', closedBy: null });
            return;
          }
          setBehind(true);
          if (worthRetrying(err)) { mine.timer = setTimeout(push, RETRY_MS); return; }
          // Refused as it is (an item that cannot be sold): only another change can help, and the sale says why.
          mine.sent = key;
        }
      }
    } finally {
      mine.sending = false;
    }
  }, [read, take]);

  useEffect(() => { push(); }, [now.key, push]);

  // A cancelled request may still return after a sale or a change of till.
  const busy = useRef(null);
  const cancelConnect = useCallback(() => {
    busy.current = null;
    setConnecting(false);
  }, []);
  const connect = useCallback(async (input, branch) => {
    if (busy.current) return;
    const code = String(input).trim();
    const nearby = isPresenceCode(code);
    if (nearby && !branch?.id) return 'Choose the branch for this sale.';
    if (nearby && outletId && branch.id !== outletId) return 'Check the branch for this sale.';
    const locationId = outletId || branch?.id;
    const attempt = {};
    busy.current = attempt;
    setConnecting(true);
    try {
      const { success, basket: said } = await tillLive.connect(code, locationId);
      const cancelled = busy.current !== attempt;
      if (cancelled || success !== true || !said?.id || !['ASKING', 'LIVE'].includes(said.status)
          || (locationId && said.locationId !== locationId)
          || (nearby && (said.status !== 'ASKING' || said.connectedBy !== 'PRESENCE'))) {
        if (said?.id && open.current?.id !== said.id) tillLive.letGo(said.id).catch(() => {});
        return cancelled ? undefined : nearby ? nearbyUnavailable : 'The phone could not be connected. Try again.';
      }
      const before = open.current;
      if (before && before.id !== said.id) before.api.letGo(before.id).catch(() => {});
      forget(); setLeft(null);
      open.current = { api: tillLive, id: said.id, status: said.status, locationId, branch: nearby ? branch : null, count: said.revision ?? 0, sent: null, sending: false, timer: null };
      take(open.current, said);
      // The server holds changes privately during ASKING so the customer sees
      // the latest cart immediately on approval, even if the till is offline.
      push();
      return null;
    } catch (err) {
      if (busy.current !== attempt) return;
      if (nearby && err?.code === 'NEARBY_UNAVAILABLE') return nearbyUnavailable;
      return err?.statusCode ? err.message : 'The phone could not be connected just now. Try again.';
    } finally {
      if (busy.current === attempt) cancelConnect();
    }
  }, [forget, push, take, cancelConnect, tillLive, outletId]);

  const letGo = useCallback(() => {
    cancelConnect();
    const mine = open.current;
    if (!mine) return;
    forget();
    mine.api.letGo(mine.id).catch(() => {});
  }, [forget, cancelConnect]);

  // The customer says yes, or "Not mine", on their own phone. What was said while the line was down is read again.
  const socket = getSocket();
  useEffect(() => {
    if (!socket) return undefined;
    const said = (payload) => { if (open.current) take(open.current, payload?.basket); };
    const again = () => { read(); push(); };
    socket.on('till_customer_changed', said);
    socket.on('connect', again);
    return () => { socket.off('till_customer_changed', said); socket.off('connect', again); };
  }, [socket, take, read, push]);

  // A question nobody answered, or a basket left alone, closes by itself on the server.
  useEffect(() => {
    if (!basket?.expiresAt) return undefined;
    const timer = setTimeout(read, Math.max(LEAST_WAIT_MS, new Date(basket.expiresAt).getTime() - Date.now() + 500));
    return () => clearTimeout(timer);
  }, [basket, read]);

  // The cart goes with the page, so the customer is let go with it.
  useEffect(() => {
    window.addEventListener('pagehide', letGo);
    return () => { window.removeEventListener('pagehide', letGo); letGo(); };
  }, [letGo]);

  return {
    basket, behind, left, connecting, connect, cancelConnect, letGo,
    sold: useCallback(() => { cancelConnect(); forget(); }, [cancelConnect, forget]),
    seen: useCallback(() => setLeft(null), []),
    // The server closes any unanswered request atomically with the sale.
    forSale: useCallback(() => ({ liveBasketId: open.current?.id, locationId: open.current?.locationId }), []),
  };
}
