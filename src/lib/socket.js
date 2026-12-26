/**
 * Azaman Business Portal — socket.io singleton.
 *
 * One connection per session, mirroring the backend's auth model: the JWT is
 * passed in the handshake (`auth.token`), which the server verifies in its
 * `io.use()` middleware (server.js) and then auto-joins `user_<id>`. We still
 * emit `join_user_room` for parity/safety — the server validates it against the
 * JWT, so it is a no-op if it doesn't match.
 *
 * The connected socket is also published on `window.__azSocket` so the existing
 * a component that listens for the optional `biz_notification`
 * nudge) goes live the moment auth completes — no prop drilling required.
 */
import { io } from 'socket.io-client';

const BACKEND_URL = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://azm-backend-9o0b.onrender.com' : 'http://localhost:3000');

let socket = null;

export function connectSocket(token) {
  if (socket?.connected) return socket;
  // If a stale (disconnected) instance lingers, tear it down first.
  if (socket) disconnectSocket();

  socket = io(BACKEND_URL, {
    transports: ['polling', 'websocket'],
    auth: { token },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
  });

  socket.on('connect', () => console.log('[Socket] Connected:', socket.id));
  socket.on('disconnect', (reason) => console.log('[Socket] Disconnected:', reason));
  socket.on('connect_error', (err) => console.warn('[Socket] Error:', err.message));

  // Publish for components that opportunistically listen (none at present).
  if (typeof window !== 'undefined') window.__azSocket = socket;

  return socket;
}

/**
 * Replace the JWT used by the current Socket.IO handshake.
 * Socket.IO only sends `auth.token` during the connection handshake, so a
 * silently refreshed HTTP token must trigger a fresh handshake too. Otherwise
 * REST calls recover while realtime authorization remains stuck on an expired
 * credential.
 */
export function updateSocketToken(token) {
  if (!token || !socket) return;
  socket.auth = { ...(socket.auth || {}), token };
  if (socket.connected) {
    socket.disconnect().connect();
  }
}

export function joinUserRoom(userId) {
  if (userId == null) return;
  socket?.emit('join_user_room', { userId });
}

/**
 * The store's orders room: new store orders (`shop_order_new`) and step
 * changes (`shop_order_updated`). The server decides the room from the
 * signed-in person's own business and their orders rights; the answer comes
 * back through the ack ({ ok, rooms } or { ok: false, code }).
 */
export function joinBusinessOrders(ack) {
  if (!socket) return false;
  // An administrator names the business they have open; the server decides.
  const opened = localStorage.getItem('admin_selected_biz');
  socket.emit('join_business_orders', opened ? { businessProfileId: opened } : {}, typeof ack === 'function' ? ack : () => {});
  return true;
}

export function leaveBusinessOrders() {
  socket?.emit('leave_business_orders', {});
}

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  if (typeof window !== 'undefined') window.__azSocket = null;
}
