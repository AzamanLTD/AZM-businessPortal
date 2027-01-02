/**
 * Stays and check-in — a hotel's terms for stays paid in the Azaman app.
 *
 * Backend (reservationController, stayPenaltyTerms, stayCheckInService):
 *   GET/PUT /api/reservations/policy/penalties  { lateCancelHours, lateCancelBps, noShowBps }
 *     GET answers { terms: { lateCancelHours, lateCancelBps, noShowBps },
 *       limits: { maxLateCancelBps, maxNoShowBps }, maxLateCancelHours }: the
 *       most any hotel may keep, set by Azaman (they change with the market).
 *   GET/PUT /api/reservations/policy/checkin    { allowIdCheck }  (GET answers { policy: { allowIdCheck } })
 *   GET/PUT /api/business-os/hotel/stay-extras  late checkout and early check-in at the
 *     hotel's prices (components/hotel/StayExtrasCard, lib/stayExtrasModel)
 * Changes apply to stays paid after saving; a stay already paid keeps the
 * terms it was paid under. Editing needs the owner or settings.manage. The
 * server gives these terms to the owner and staff only: an admin looking in is
 * answered "not found", so the page does not ask for them.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IdCard } from '@/components/icons';

import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { toast } from '@/lib/toast';
import { loadFailure, useRights } from '@/lib/hotelModel';
import { Button, Card, CardBody, CardHead, Failed, Input, PageHead, Select, Skel, Switch } from '@/components/instrument';
import StayVenueCard from '@/components/hotel/StayVenueCard';
import StayExtrasCard from '@/components/hotel/StayExtrasCard';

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

const bad = (error) => Object.assign(error, { statusCode: error.statusCode ?? 502 });

export default function StayTerms() {
  const qc = useQueryClient();
  const { isAdminView } = useAuth() || {};
  const { allowed, resolving } = useRights();
  const canEdit = allowed('settings.manage') && !isAdminView;
  const asks = !isAdminView && !resolving;

  const penaltiesQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['stayPenaltyTerms'],
    queryFn: async () => {
      const a = await request('/api/reservations/policy/penalties');
      if (!a?.terms || !a?.limits) throw bad(new Error('The answer about the stay terms could not be read.'));
      return a;
    },
    enabled: asks,
  });
  const checkinQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['stayCheckInPolicy'],
    queryFn: async () => {
      const a = await request('/api/reservations/policy/checkin');
      if (typeof a?.policy?.allowIdCheck !== 'boolean') throw bad(new Error('The answer about the check-in setting could not be read.'));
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
    ...SEND_NOW,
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
    ...SEND_NOW,
    mutationFn: (allowIdCheck) => request('/api/reservations/policy/checkin', { method: 'PUT', body: JSON.stringify({ allowIdCheck }) }),
    onSuccess: () => { toast.go('Saved.'); qc.invalidateQueries({ queryKey: ['stayCheckInPolicy'] }); },
    onError: (e) => toast.stop(e.message || 'Could not save.'),
  });

  const penaltiesFailure = isLost(penaltiesQuery) ? loadFailure(penaltiesQuery.error, { what: 'the stay terms', right: 'a place on the hotel\'s team' }) : null;
  const checkinFailure = isLost(checkinQuery) ? loadFailure(checkinQuery.error, { what: 'the check-in setting', right: 'a place on the hotel\'s team' }) : null;

  return (
    <div data-testid="stay-terms">
      <PageHead
        title="Stays and check-in"
        lede="Your terms for stays paid in the Azaman app. Guests see them before they pay, and a stay already paid keeps the terms it was paid under."
      />

      <div className="i-stack">
        {isAdminView && (
          <Card><CardBody><Failed title="These terms are not available in admin view." body="Azaman gives a hotel's stay terms to its owner and staff only. Open the portal as the hotel to read or change them." /></CardBody></Card>
        )}

        {!isAdminView && (
          <>
            <Card>
              <CardHead>Cancellation and no-show</CardHead>
              <CardBody>
                {resolving || penaltiesQuery.isLoading ? <Skel className="h-32 w-full" /> : penaltiesFailure ? (
                  <Failed inline title={penaltiesFailure.title} onRetry={penaltiesFailure.refused ? undefined : () => penaltiesQuery.refetch()} />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 560 }}>
                    <OutOfDate query={penaltiesQuery} subject="The stay terms" />
                    <Select
                      label="A cancellation is late from"
                      value={hours}
                      disabled={!canEdit}
                      onChange={(e) => setHours(Number(e.target.value))}
                      options={[...WINDOWS, ...(WINDOWS.includes(hours) ? [] : [hours])].map((h) => ({ value: h, label: windowLabel(h) }))}
                    />
                    {hours > 0 && (
                      <div className="i-field">
                        <Input label="You keep on a late cancellation (% of the stay price)" value={late} onChange={(e) => setLate(e.target.value)} disabled={!canEdit} />
                        <p className="i-small" style={{ color: lateTooHigh || lateBps == null ? 'var(--stop)' : undefined }}>
                          {lateBps == null ? 'Enter a percentage, for example 20.' : `At most ${bpsToPercent(limits.maxLateCancelBps)}%, set by Azaman.`}
                        </p>
                      </div>
                    )}
                    <div className="i-field">
                      <Input label="You keep when a guest does not show (% of the stay price)" value={noShow} onChange={(e) => setNoShow(e.target.value)} disabled={!canEdit} />
                      <p className="i-small" style={{ color: noShowTooHigh || noShowBps == null ? 'var(--stop)' : undefined }}>
                        {noShowBps == null ? 'Enter a percentage, for example 10.' : `At most ${bpsToPercent(limits.maxNoShowBps)}%, set by Azaman.`}
                      </p>
                    </div>
                    <p className="i-text">The rest of the stay price goes back to the guest. The Azaman fee is not part of it.</p>
                    {canEdit ? (
                      <div><Button variant="primary" onClick={() => save.mutate()} busy={save.isPending} disabled={!valid || penaltiesQuery.isError}>{save.isPending ? 'Saving…' : 'Save terms'}</Button></div>
                    ) : (
                      <p className="i-small">Only the owner or a manager with settings rights can change these.</p>
                    )}
                  </div>
                )}
              </CardBody>
            </Card>

            <StayVenueCard />

            <StayExtrasCard
              canRead={!resolving && allowed(['hotel.rates.manage', 'hotel.front_desk.manage'])}
              canEdit={!resolving && allowed('hotel.rates.manage')}
            />

            <Card>
              <CardHead>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <IdCard size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} /> Check-in by ID
                </span>
              </CardHead>
              <CardBody>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 560 }}>
                  <p className="i-text">When a guest cannot show their QR, front desk can check a paid stay in by their photo ID and AZM-ID. The payment stays held until the guest confirms in their app, or 24 hours.</p>
                  <OutOfDate query={checkinQuery} subject="The check-in setting" />
                  {resolving || checkinQuery.isLoading ? <Skel className="h-8 w-48" /> : checkinFailure ? (
                    <Failed inline title={checkinFailure.title} onRetry={checkinFailure.refused ? undefined : () => checkinQuery.refetch()} />
                  ) : (
                    <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 500, color: 'var(--text)', cursor: canEdit ? 'pointer' : 'default' }}>
                      <Switch
                        checked={checkinQuery.data.policy.allowIdCheck}
                        disabled={!canEdit || checkinQuery.isError || idCheck.isPending}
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
    </div>
  );
}
