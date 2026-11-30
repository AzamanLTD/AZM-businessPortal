/**
 * Stays & check-in — a hotel's terms for stays paid in the Azaman app.
 *
 * Backend (reservationController, stayPenaltyTerms, stayCheckInService):
 *   GET/PUT /api/reservations/policy/penalties  { lateCancelHours, lateCancelBps, noShowBps }
 *     GET answers { terms: { lateCancelHours, lateCancelBps, noShowBps },
 *       limits: { maxLateCancelBps, maxNoShowBps }, maxLateCancelHours }: the
 *       most any hotel may keep, set by Azaman (they change with the market).
 *   GET/PUT /api/reservations/policy/checkin    { allowIdCheck }  (GET answers { policy: { allowIdCheck } })
 * Changes apply to stays paid after saving; a stay already paid keeps the
 * terms it was paid under. Editing needs the owner or settings.manage. The
 * server gives these terms to the owner and staff only: an admin looking in is
 * answered "not found", so the page does not ask for them.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IdCard } from 'lucide-react';

import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { toast } from '@/lib/toast';
import { loadFailure, useRights } from '@/lib/hotelModel';
import { Button, Card, CardBody, CardHead, Failed, Input, PageHead, Skel, Switch } from '@/components/instrument';

const WINDOWS = [0, 12, 24, 48, 72, 168];
const windowLabel = (h) => (h === 0 ? 'No late fee' : h === 168 ? '7 days before check-in' : `${h} hours before check-in`);

// Percent typed by the hotel -> whole basis points, or null when not a valid share.
export function percentToBps(text) {
  const s = String(text ?? '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const bps = Math.round(Number(s) * 100);
  return bps >= 0 && bps <= 10000 ? bps : null;
}
export const bpsToPercent = (bps) => {
  const p = (Number(bps) || 0) / 100;
  return Number.isInteger(p) ? String(p) : p.toFixed(2);
};

const SUB = { font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-3)' };
const bad = (error) => Object.assign(error, { statusCode: error.statusCode ?? 502 });

export default function StayTerms() {
  const qc = useQueryClient();
  const { isAdminView } = useAuth() || {};
  const { allowed, resolving } = useRights();
  const canEdit = allowed('settings.manage') && !isAdminView;
  const asks = !isAdminView && !resolving;

  const penaltiesQuery = useQuery({
    queryKey: ['stayPenaltyTerms'],
    queryFn: async () => {
      const a = await request('/api/reservations/policy/penalties');
      if (!a?.terms || !a?.limits) throw bad(new Error('The server did not send the stay terms in the expected shape.'));
      return a;
    },
    enabled: asks,
  });
  const checkinQuery = useQuery({
    queryKey: ['stayCheckInPolicy'],
    queryFn: async () => {
      const a = await request('/api/reservations/policy/checkin');
      if (typeof a?.policy?.allowIdCheck !== 'boolean') throw bad(new Error('The server did not send the check-in setting in the expected shape.'));
      return a;
    },
    enabled: asks,
  });
  const penalties = penaltiesQuery.data;

  const [hours, setHours] = useState(0);
  const [late, setLate] = useState('0');
  const [noShow, setNoShow] = useState('0');
  useEffect(() => {
    if (!penalties?.terms) return;
    setHours(penalties.terms.lateCancelHours || 0);
    setLate(bpsToPercent(penalties.terms.lateCancelBps));
    setNoShow(bpsToPercent(penalties.terms.noShowBps));
  }, [penalties]);

  const limits = penalties?.limits;
  const lateBps = percentToBps(late);
  const noShowBps = percentToBps(noShow);
  const lateTooHigh = limits && lateBps != null && lateBps > limits.maxLateCancelBps;
  const noShowTooHigh = limits && noShowBps != null && noShowBps > limits.maxNoShowBps;
  // A late share only counts when a window is chosen; with none, only the no-show share is saved.
  const valid = !!limits && (hours === 0 || (lateBps != null && !lateTooHigh)) && noShowBps != null && !noShowTooHigh;

  const save = useMutation({
    mutationFn: () => request('/api/reservations/policy/penalties', {
      method: 'PUT',
      body: JSON.stringify({ lateCancelHours: hours, lateCancelBps: hours > 0 ? lateBps : 0, noShowBps }),
    }),
    onSuccess: () => {
      toast.go('Saved. Stays paid from now on carry these terms.');
      qc.invalidateQueries({ queryKey: ['stayPenaltyTerms'] });
    },
    onError: (e) => toast.stop(e.message || 'Could not save.'),
  });

  const idCheck = useMutation({
    mutationFn: (allowIdCheck) => request('/api/reservations/policy/checkin', { method: 'PUT', body: JSON.stringify({ allowIdCheck }) }),
    onSuccess: () => { toast.go('Saved.'); qc.invalidateQueries({ queryKey: ['stayCheckInPolicy'] }); },
    onError: (e) => toast.stop(e.message || 'Could not save.'),
  });

  const penaltiesFailure = penaltiesQuery.isError ? loadFailure(penaltiesQuery.error, { what: 'the stay terms', right: 'a place on the hotel\'s team' }) : null;
  const checkinFailure = checkinQuery.isError ? loadFailure(checkinQuery.error, { what: 'the check-in setting', right: 'a place on the hotel\'s team' }) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="stay-terms">
      <PageHead
        title="Stays & check-in"
        lede="Your terms for stays paid in the Azaman app. Guests see them before they pay, and a stay already paid keeps the terms it was paid under."
      />

      {isAdminView && (
        <Card><CardBody><Failed title="These terms are not available in admin view." body="The server gives a hotel's stay terms to its owner and staff only. Open the portal as the hotel to read or change them." /></CardBody></Card>
      )}

      {!isAdminView && (
        <>
          <Card>
            <CardHead><span className="i-h2">Cancellation and no-show</span></CardHead>
            <CardBody>
              {resolving || penaltiesQuery.isLoading ? <Skel className="h-32 w-full" /> : penaltiesFailure ? (
                <Failed inline title={penaltiesFailure.title} onRetry={penaltiesFailure.refused ? undefined : () => penaltiesQuery.refetch()} />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span className="i-label">A cancellation is late from</span>
                    <select className="i-input" style={{ cursor: 'pointer', appearance: 'auto' }} value={hours} disabled={!canEdit} onChange={(e) => setHours(Number(e.target.value))}>
                      {WINDOWS.map((h) => <option key={h} value={h}>{windowLabel(h)}</option>)}
                      {!WINDOWS.includes(hours) && <option value={hours}>{windowLabel(hours)}</option>}
                    </select>
                  </label>
                  {hours > 0 && (
                    <div>
                      <Input label="You keep on a late cancellation (% of the stay price)" value={late} onChange={(e) => setLate(e.target.value)} disabled={!canEdit} />
                      <p style={{ ...SUB, margin: '4px 0 0', color: lateTooHigh || lateBps == null ? 'var(--stop)' : undefined }}>
                        {lateBps == null ? 'Enter a percentage, for example 20.' : `At most ${bpsToPercent(limits.maxLateCancelBps)}%, set by Azaman.`}
                      </p>
                    </div>
                  )}
                  <div>
                    <Input label="You keep when a guest does not show (% of the stay price)" value={noShow} onChange={(e) => setNoShow(e.target.value)} disabled={!canEdit} />
                    <p style={{ ...SUB, margin: '4px 0 0', color: noShowTooHigh || noShowBps == null ? 'var(--stop)' : undefined }}>
                      {noShowBps == null ? 'Enter a percentage, for example 10.' : `At most ${bpsToPercent(limits.maxNoShowBps)}%, set by Azaman.`}
                    </p>
                  </div>
                  <p style={{ ...SUB, margin: 0 }}>The rest of the stay price goes back to the guest. The Azaman fee is not part of it.</p>
                  {canEdit ? (
                    <div><Button variant="primary" onClick={() => save.mutate()} busy={save.isPending} disabled={!valid}>{save.isPending ? 'Saving…' : 'Save terms'}</Button></div>
                  ) : (
                    <p style={{ ...SUB, margin: 0 }}>Only the owner or a manager with settings rights can change these.</p>
                  )}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHead><span className="i-h2" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><IdCard size={16} /> Check-in by ID</span></CardHead>
            <CardBody>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ ...SUB, margin: 0 }}>When a guest cannot show their QR, front desk can check a paid stay in by their photo ID and AZM-ID. The payment stays held until the guest confirms in their app, or 24 hours.</p>
                {resolving || checkinQuery.isLoading ? <Skel className="h-8 w-48" /> : checkinFailure ? (
                  <Failed inline title={checkinFailure.title} onRetry={checkinFailure.refused ? undefined : () => checkinQuery.refetch()} />
                ) : (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, font: '500 var(--t-md)/1.4 var(--font)', cursor: canEdit ? 'pointer' : 'default' }}>
                    <Switch
                      checked={checkinQuery.data.policy.allowIdCheck}
                      disabled={!canEdit || idCheck.isPending}
                      onChange={(next) => idCheck.mutate(next)}
                    />
                    Allow check-in by ID
                  </label>
                )}
              </div>
            </CardBody>
          </Card>
        </>
      )}
    </div>
  );
}
