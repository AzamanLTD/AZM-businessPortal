/**
 * Paired phones: a staff phone as this portal's companion for a shift.
 *
 * Backend /api/devices (devices.manage):
 *   POST /pairings { label }  → { pairing: { id, label, status: 'PENDING', expiresAt }, qr }
 *   GET  /pairings            → { pairings: [{ id, label, status, deviceName, staffName, endsAt, lastScanAt, scanCount, expiresAt }] }
 *   POST /pairings/:id/end    → { pairing }
 * The code is shown once and lasts two minutes. A staff member of this
 * business scans it in the Azaman app (Work → Pair with the portal). While
 * paired, what the phone scans arrives in the page open here: the till adds
 * the item whose barcode it is. Live: device_paired / device_ended / device_scan.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Smartphone } from '@/components/icons';

import { useAuth } from '@/lib/AuthContext';
import { request } from '@/lib/api';
import { toast } from '@/lib/toast';
import { failureText, useRight } from '@/lib/restaurantModel';
import { PAIRINGS_KEY, useDeviceScans } from '@/hooks/useDeviceScans';
import { Button, Card, CardBody, CardHead, Empty, Failed, Input, PageHead, Skel } from '@/components/instrument';

const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');

/** Whole seconds left until `iso`, never negative. */
export function secondsLeft(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.max(0, Math.round((t - now) / 1000)) : 0;
}

function Countdown({ until, onDone }) {
  const [left, setLeft] = useState(() => secondsLeft(until));
  useEffect(() => {
    const id = setInterval(() => {
      const s = secondsLeft(until);
      setLeft(s);
      if (s === 0) { clearInterval(id); onDone?.(); }
    }, 1000);
    return () => clearInterval(id);
  }, [until, onDone]);
  return <span data-testid="pair-countdown">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>;
}

export default function PairedPhones() {
  const { bizProfile, user, isAdminView } = useAuth() || {};
  const scope = [bizProfile?.id, user?.id, isAdminView];
  return <PairingSession key={JSON.stringify(scope)} businessProfileId={bizProfile?.id} userId={user?.id} isAdminView={isAdminView} />;
}

function PairingSession({ businessProfileId, userId, isAdminView }) {
  const qc = useQueryClient();
  const right = useRight('devices.manage');
  const [label, setLabel] = useState('Front counter');
  const [code, setCode] = useState(null); // { pairing, qr }
  const [lastScan, setLastScan] = useState(null);

  const list = useQuery({
    queryKey: [...PAIRINGS_KEY, businessProfileId, userId, isAdminView],
    queryFn: async () => {
      const a = await request('/api/devices/pairings');
      if (!Array.isArray(a?.pairings)) throw Object.assign(new Error('Azaman did not send the paired phones.'), { statusCode: 502 });
      return a.pairings;
    },
    enabled: right.ask,
    refetchInterval: code ? 5000 : false,
  });

  const paired = (id) => list.data?.some((p) => p.id === id && p.status === 'PAIRED');
  const clearScan = (id) => setLastScan((scan) => scan?.pairingId === id ? null : scan);
  useDeviceScans((scan) => {
    if (scan.pairingId && !paired(scan.pairingId)) return false;
    setLastScan(scan);
  }, {
    businessProfileId,
    enabled: right.can && !isAdminView && list.isSuccess,
    onEnded: clearScan,
  });

  useEffect(() => {
    if (lastScan?.pairingId && (!list.isSuccess || !paired(lastScan.pairingId))) setLastScan(null);
  }, [list.data, list.isSuccess, lastScan]);

  // The code is replaced by the phone once it is claimed.
  const claimed = code && list.data?.find((p) => p.id === code.pairing.id && p.status === 'PAIRED');
  useEffect(() => {
    if (claimed) {
      toast.go(`${claimed.staffName || 'A phone'} is paired${claimed.deviceName ? ` on ${claimed.deviceName}` : ''}.`);
      setCode(null);
    }
  }, [claimed]);

  const start = useMutation({
    mutationFn: () => request('/api/devices/pairings', { method: 'POST', body: JSON.stringify({ label: label.trim() || 'Portal' }) }),
    onSuccess: (a) => { setCode(a); qc.invalidateQueries({ queryKey: PAIRINGS_KEY }); },
    onError: (e) => toast.stop(e?.message || 'A code could not be made just now. Try again.'),
  });
  const end = useMutation({
    mutationFn: (id) => request(`/api/devices/pairings/${id}/end`, { method: 'POST', body: '{}' }),
    onSuccess: (a, id) => {
      if (!a?.success || a.pairing?.status !== 'ENDED' || a.pairing.id !== id) {
        qc.invalidateQueries({ queryKey: PAIRINGS_KEY });
        toast.stop('Check the paired phones before trying again.');
        return;
      }
      clearScan(id);
      if (code?.pairing.id === id) setCode(null);
      qc.invalidateQueries({ queryKey: PAIRINGS_KEY });
      toast.go('Ended');
    },
    onError: (e) => toast.stop(e?.message || 'It was not ended. Try again.'),
  });

  if (right.denied) {
    return (
      <div>
        <PageHead title="Paired phones" />
        <Empty icon={Smartphone} title="You do not have the right to pair phones." body="Ask the owner for “Pair staff phones to the portal”." />
      </div>
    );
  }

  const live = (list.data || []).filter((p) => p.status === 'PAIRED');

  return (
    <div>
      <PageHead
        title="Paired phones"
        lede="A staff phone becomes this portal's scanner for a shift. What it scans arrives in the page you have open: the till adds the item whose barcode it is."
      />
      <Card>
        <CardHead>Pair a phone</CardHead>
        <CardBody>
          {code ? (
            <div data-testid="pair-code" style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ background: '#fff', padding: 12, borderRadius: 16 }}>
                <QRCodeSVG value={code.qr} size={184} level="M" />
              </div>
              <div style={{ maxWidth: 340 }}>
                <p><strong>{code.pairing.label}</strong></p>
                <ol style={{ paddingLeft: 18, lineHeight: 1.6 }}>
                  <li>On the staff member's phone, open Azaman, then Work.</li>
                  <li>Tap “Pair with the portal” and scan this code.</li>
                </ol>
                <p>The code works once and ends in <Countdown until={code.pairing.expiresAt} onDone={() => setCode(null)} />.</p>
                <Button variant="ghost" onClick={() => end.mutate(code.pairing.id)}>Cancel the code</Button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
              <label style={{ minWidth: 240 }}>
                <span>Name this portal</span>
                <Input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} aria-label="Name this portal" />
              </label>
              <Button variant="primary" onClick={() => start.mutate()} busy={start.isPending}>Show a pairing code</Button>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHead>Paired now</CardHead>
        <CardBody>
          {list.isLoading ? <Skel h={60} /> : list.isError ? (
            <Failed {...failureText(list.error, 'paired phones')} onRetry={() => list.refetch()} />
          ) : live.length === 0 ? (
            <Empty icon={Smartphone} title="No phone is paired." body="Show a code above and scan it from the Azaman app." />
          ) : (
            <ul data-testid="paired-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {live.map((p) => (
                <li key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 0' }}>
                  <Smartphone size={18} aria-hidden />
                  <div style={{ flex: 1 }}>
                    <div><strong>{p.staffName || 'Staff'}</strong>{p.deviceName ? ` · ${p.deviceName}` : ''} · {p.label}</div>
                    <div style={{ opacity: 0.7, fontSize: 13 }}>
                      Until {time(p.endsAt)} · {p.scanCount === 1 ? '1 scan' : `${p.scanCount} scans`}{p.lastScanAt ? `, last at ${time(p.lastScanAt)}` : ''}
                    </div>
                  </div>
                  <Button variant="ghost" onClick={() => end.mutate(p.id)} aria-label={`End ${p.staffName || 'this phone'}`}>End</Button>
                </li>
              ))}
            </ul>
          )}
          {lastScan && list.isSuccess && right.can && (
            <p data-testid="last-scan" style={{ marginTop: 12 }}>
              Last scan from {lastScan.staffName || 'a phone'}: <code>{lastScan.value}</code>
            </p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
