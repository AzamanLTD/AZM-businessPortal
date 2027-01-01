/**
 * Live from paired phones (backend /api/devices, docs/live-events.md):
 *   device_scan    { businessProfileId, pairingId, label, kind: 'BARCODE'|'QR', value, staffName, at }
 *   device_paired  { pairing }   device_ended  { pairing }
 * The server sends these only to the portal user who showed the pairing code
 * (their own user_<id> room), so a page hears only its own phones.
 *
 * useDeviceScans(onScan): the open page receives what a paired phone scans.
 * The page decides what a scan means, under this user's own rights.
 */
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSocket } from '@/lib/socket';

export const PAIRINGS_KEY = ['devicePairings'];

export function useDeviceScans(onScan, { businessProfileId, enabled = true, onEnded } = {}) {
  const latest = useRef(onScan);
  latest.current = { onScan, businessProfileId, enabled, onEnded };
  const qc = useQueryClient();
  const socket = getSocket();
  useEffect(() => {
    if (!socket) return undefined;
    const scan = (payload, acknowledge) => {
      if (!payload || typeof payload.value !== 'string' || !payload.value.trim()) return;
      const target = latest.current;
      if (!target.enabled || document.hidden || typeof target.onScan !== 'function') return;
      // A user can have several businesses and tills open. A receipt confirms
      // arrival on the foreground page only, never a sale or a cart update.
      const scoped = Object.hasOwn(payload, 'businessProfileId');
      if (scoped || typeof acknowledge === 'function') {
        if (!target.businessProfileId || payload.businessProfileId !== target.businessProfileId
          || typeof payload.pairingId !== 'string' || !payload.pairingId.trim()
          || !['QR', 'BARCODE'].includes(payload.kind) || !document.hasFocus()) return;
      }
      if (target.onScan(payload) === false) return;
      if (typeof acknowledge === 'function') acknowledge({ received: true, pairingId: payload.pairingId });
    };
    const changed = () => qc.invalidateQueries({ queryKey: PAIRINGS_KEY });
    const ended = (event) => {
      if (event?.pairing?.id) latest.current.onEnded?.(event.pairing.id);
      changed();
    };
    socket.on('connect', changed);
    socket.on('device_scan', scan);
    socket.on('device_paired', changed);
    socket.on('device_ended', ended);
    return () => {
      socket.off('connect', changed);
      socket.off('device_scan', scan);
      socket.off('device_paired', changed);
      socket.off('device_ended', ended);
    };
  }, [socket, qc]);
}
