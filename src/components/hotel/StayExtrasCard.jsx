/**
 * Late checkout and early check-in: the hotel's own prices and times, which
 * guests take in the Azaman app. What a guest takes goes on their room bill
 * (late checkout at once; early check-in when the bill opens at check-in).
 * Reading needs hotel.rates.manage or hotel.front_desk.manage; changing them
 * needs hotel.rates.manage. src/lib/stayExtrasModel.js has the server shapes.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock } from '@/components/icons';

import { request } from '@/lib/api';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { toast } from '@/lib/toast';
import { loadFailure } from '@/lib/hotelModel';
import { extrasBody, formOf, readExtras } from '@/lib/stayExtrasModel';
import { Button, Card, CardBody, CardHead, Failed, Input, Skel, Switch } from '@/components/instrument';

const PATH = '/api/business-os/hotel/stay-extras';
const GRID = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 };

function Offer({ title, timeLabel, form, setForm, disabled, testid }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid={testid}>
      <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 500, color: 'var(--text)' }}>
        <Switch checked={form.on} disabled={disabled} onChange={(on) => setForm((f) => ({ ...f, on }))} aria-label={`Offer ${title.toLowerCase()}`} />
        {title}
      </label>
      {form.on && (
        <div style={GRID}>
          <Input label="Price (GH₵)" inputMode="decimal" value={form.price} disabled={disabled}
            onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />
          <Input label={timeLabel} type="time" value={form.time} disabled={disabled}
            onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))} />
        </div>
      )}
    </div>
  );
}

export default function StayExtrasCard({ canRead, canEdit }) {
  const qc = useQueryClient();
  const query = useQuery({
    ...ASK_NOW,
    queryKey: ['stayExtras'],
    queryFn: async () => {
      const x = readExtras(await request(PATH));
      if (!x) throw Object.assign(new Error('The server did not send late checkout and early check-in in the expected shape.'), { statusCode: 502 });
      return x;
    },
    enabled: canRead,
  });
  const [late, setLate] = useState(formOf(null, '14:00'));
  const [early, setEarly] = useState(formOf(null, '10:00'));
  useEffect(() => {
    if (!query.data) return;
    setLate(formOf(query.data.lateCheckout, '14:00'));
    setEarly(formOf(query.data.earlyCheckIn, '10:00'));
  }, [query.data]);

  const check = useMemo(() => extrasBody({ late, early }), [late, early]);
  const save = useMutation({
    ...SEND_NOW,
    mutationFn: () => request(PATH, { method: 'PUT', body: JSON.stringify(check.body) }),
    onSuccess: (a) => {
      const x = readExtras(a);
      if (x) qc.setQueryData(['stayExtras'], x);
      else qc.invalidateQueries({ queryKey: ['stayExtras'] });
      toast.go('Saved. Guests see these in the app from now on.');
    },
    onError: (e) => toast.stop(e.message || 'Could not save.'),
  });

  const failure = isLost(query) ? loadFailure(query.error, { what: 'late checkout and early check-in', right: 'the rates or front desk right' }) : null;
  return (
    <Card>
      <CardHead>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Clock size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} /> Late checkout and early check-in
        </span>
      </CardHead>
      <CardBody>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 560 }} data-testid="stay-extras">
          <p className="i-text">Guests take these in the Azaman app at your price. It goes on their room bill, paid with the rest at checkout. Late checkout is refused when the next guest has the room that day; early check-in when the room is being turned round that morning.</p>
          {!canRead ? (
            <p className="i-small">Seeing these needs the rates or front desk right.</p>
          ) : query.isLoading ? <Skel className="h-24 w-full" /> : failure ? (
            <Failed inline title={failure.title} onRetry={failure.refused ? undefined : () => query.refetch()} />
          ) : (
            <>
              <OutOfDate query={query} subject="Late checkout and early check-in" />
              <Offer title="Late checkout" timeLabel="Until" form={late} setForm={setLate} disabled={!canEdit} testid="stay-extras-late" />
              <Offer title="Early check-in" timeLabel="From" form={early} setForm={setEarly} disabled={!canEdit} testid="stay-extras-early" />
              {check.error && <p className="i-small" role="alert" style={{ color: 'var(--stop)' }}>{check.error}</p>}
              {canEdit ? (
                <div><Button variant="primary" onClick={() => save.mutate()} busy={save.isPending} disabled={!check.body || query.isError}>{save.isPending ? 'Saving…' : 'Save'}</Button></div>
              ) : (
                <p className="i-small">Only someone with the rates right can change these.</p>
              )}
            </>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
