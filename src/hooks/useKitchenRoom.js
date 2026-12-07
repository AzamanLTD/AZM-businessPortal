/**
 * The kitchen room on the server's socket: joined while a screen that shows
 * kitchen tickets is open, joined again after every reconnect (rooms do not
 * survive one), left when the screen closes.
 *
 *   join_business_kitchen { locationId? }   ack({ ok: true, rooms }) or ack({ ok: false, code })
 *   leave_business_kitchen { locationId? }
 *
 * `live` is true only while the socket is connected AND the server said yes to
 * the join. Screens poll as a fallback whenever it is false.
 *
 * `onEvent(name, payload)` hears every kitchen event for the room. It is read
 * through a ref, so a new function on each render does not rejoin the room.
 */
import { useEffect, useRef, useState } from 'react';
import { getSocket } from '@/lib/socket';

export const KITCHEN_EVENTS = [
  'kds_new_order',
  'kds_order_updated',
  'kds_pass_ready',
  'kds_hold_changed',
  'kitchen_settings_changed',
  'menu_item_availability',
];

const ACK_TIMEOUT_MS = 8000;

// Two screens can show the kitchen at once (the desk keeps panes side by side).
// The room belongs to the socket, not the screen: it is left only when the
// last screen in it closes.
const holders = new Map();

export function useKitchenRoom({ enabled = true, locationId = null, onEvent } = {}) {
  const [live, setLive] = useState(false);
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    const socket = getSocket();
    if (!enabled || !socket) { setLive(false); return undefined; }
    let gone = false;
    const room = locationId ? { locationId } : {};
    const key = locationId || '*';
    holders.set(key, (holders.get(key) || 0) + 1);

    const join = () => {
      const answered = (ack) => { if (!gone) setLive(Boolean(socket.connected && ack?.ok)); };
      if (typeof socket.timeout === 'function') {
        socket.timeout(ACK_TIMEOUT_MS).emit('join_business_kitchen', room, (err, ack) => answered(err ? null : ack));
      } else {
        socket.emit('join_business_kitchen', room, answered);
      }
    };
    const onConnect = () => join();
    const onDisconnect = () => { if (!gone) setLive(false); };
    const listeners = KITCHEN_EVENTS.map((name) => {
      const listen = (payload) => handler.current?.(name, payload);
      socket.on(name, listen);
      return [name, listen];
    });

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    if (socket.connected) join(); else setLive(false);

    return () => {
      gone = true;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      for (const [name, listen] of listeners) socket.off(name, listen);
      const left = (holders.get(key) || 1) - 1;
      if (left > 0) holders.set(key, left); else holders.delete(key);
      if (left <= 0 && socket.connected) socket.emit('leave_business_kitchen', room, () => {});
    };
  }, [enabled, locationId]);

  return { live };
}
