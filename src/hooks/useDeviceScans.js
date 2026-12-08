/**
 * Live from paired phones (backend /api/devices, docs/live-events.md):
 *   device_scan    { pairingId, label, kind: 'BARCODE'|'QR', value, staffName, at }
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

export function useDeviceScans(onScan) {
  const latest = useRef(onScan);
  latest.current = onScan;
  const qc = useQueryClient();
  const socket = getSocket();
  useEffect(() => {
    if (!socket) return undefined;
    const scan = (payload) => {
      if (!payload || typeof payload.value !== 'string' || !payload.value) return;
      latest.current?.(payload);
    };
    const changed = () => qc.invalidateQueries({ queryKey: PAIRINGS_KEY });
    socket.on('device_scan', scan);
    socket.on('device_paired', changed);
    socket.on('device_ended', changed);
    return () => {
      socket.off('device_scan', scan);
      socket.off('device_paired', changed);
      socket.off('device_ended', changed);
    };
  }, [socket, qc]);
}
