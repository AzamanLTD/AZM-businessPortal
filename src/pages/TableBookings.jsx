/**
 * Table bookings: who comes to eat today or on a day to come, and what is done
 * with each booking. A restaurant's page; a hotel's stays are Reservations.
 *
 * The rows, the rights and every step are the server's (src/lib/tableBookings.js
 * names each route). Seating a party opens the bill of their table, so the
 * counter and the floor plan show it at once. The guest is told by the server
 * when a booking is confirmed or cancelled; one written down for somebody
 * without Azaman has nobody to tell, and the page says to call them.
 */
import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Ban, CalendarCheck, Check, ChevronLeft, ChevronRight, Plus, UserCheck, X } from '@/components/icons';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tag, Textarea,
} from '@/components/instrument';
import { locations as locationsApi } from '@/lib/api';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import { failureText, tableState, useRight } from '@/lib/restaurantModel';
import {
  addDays, bookingFigures, bookingState, bookingSteps, clock, dayName, ghanaDay, guestOf, isDay, tableBookings as api,
  TABLE_BOOKINGS_READ, TABLE_BOOKINGS_WRITE, waitingDays,
} from '@/lib/tableBookings';
import { toast } from '@/lib/toast';

const LEDE = 'Who has booked a table, and what to do when they come.';
const FOOT = { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' };
const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
const listOf = (error) => failureText(error, 'the bookings');

/** After confirming or cancelling: whether the guest heard it from Azaman, or has to be called. */
const told = (booking, guestTold, did) => (guestTold
  ? `${did} ${guestOf(booking)} has been told.`
  : `${did} ${guestOf(booking)} has no Azaman account to tell${booking.phone ? `: call ${booking.phone}` : ''}.`);

function Booking({ booking, now, branch, may, busy, onStep, canServe }) {
  const navigate = useNavigate();
  const state = bookingState(booking, now);
  const steps = may ? bookingSteps(booking, now) : [];
  const step = (name) => ({ busy: busy === name, disabled: Boolean(busy), onClick: () => onStep(name, booking) });
  return (
    <div className="i-row" data-testid={`booking-${booking.id}`} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <div className="i-num" style={{ flex: 'none', width: 58, font: '600 17px/1.35 var(--font)' }}>{clock(booking.startsAt)}</div>
      <div className="i-row__main" style={{ flex: '1 1 220px' }}>
        <div className="i-row__title" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '4px 12px' }}>
          <span>{guestOf(booking)} · {people(booking.partySize)}</span><Tag tone={state.tone} mark={state.mark}>{state.label}</Tag>
        </div>
        <div className="i-row__meta">
          {[booking.table?.label || 'No table yet', branch, booking.ref].filter(Boolean).join(' · ')}
          {booking.phone && <> · <a href={`tel:${booking.phone.replace(/[^\d+]/g, '')}`} style={{ color: 'inherit' }}>{booking.phone}</a></>}
        </div>
        {booking.note && <div className="i-row__meta" style={{ color: 'var(--text-2)' }}>“{booking.note}”</div>}
      </div>
      <div className="i-row__end" style={{ flexWrap: 'wrap' }}>
        {steps.includes('confirm') && <Button size="sm" icon={Check} {...step('confirm')}>Confirm</Button>}
        {steps.includes('arrive') && <Button size="sm" variant="primary" icon={UserCheck} {...step('arrive')}>They are here</Button>}
        {steps.includes('noShow') && <Button size="sm" variant="ghost" {...step('noShow')}>Did not come</Button>}
        {steps.includes('cancel') && <Button size="sm" variant="ghost" iconOnly icon={X} aria-label={`Cancel the booking of ${guestOf(booking)}`} {...step('cancel')} />}
        {state.key === 'HERE' && canServe && <Button size="sm" onClick={() => navigate('/dine-in')}>Open the counter</Button>}
      </div>
    </div>
  );
}

/** Their table still has a bill on it: another free one, from the floor plan when this person may read it. */
function SeatElsewhere({ booking, why, onClose, onSeat, pending }) {
  const floor = useRight('restaurant.tables.manage');
  const [tableId, setTableId] = useState('');
  const tablesQ = useQuery({
    queryKey: ['restaurant-tables', booking.locationId || ''],
    queryFn: () => restaurantOpsApi.getTables({ locationId: booking.locationId || undefined }),
    enabled: floor.ask,
  });
  const free = (tablesQ.data?.tables || []).filter((t) => tableState(t).group === 'free' && t.id !== booking.table?.id);
  return (
    <Dialog open onClose={onClose} title={`Another table for ${guestOf(booking)}?`} width={420}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (tableId && !pending) onSeat(tableId); }}>
        <p className="i-text" style={{ margin: 0 }}>{why}</p>
        {floor.denied ? (
          <p className="i-muted" style={{ margin: 0 }}>Ask whoever runs the floor to free it, then seat them.</p>
        ) : tablesQ.isError ? (
          <Failed inline title={failureText(tablesQ.error, 'the tables').title} onRetry={() => tablesQ.refetch()} />
        ) : (
          <Select
            label="Free table" value={tableId} onChange={(e) => setTableId(e.target.value)} disabled={tablesQ.isLoading}
            options={[
              { value: '', label: tablesQ.isLoading ? 'Loading…' : free.length ? 'Choose a table' : 'No table is free' },
              ...free.map((t) => ({ value: t.id, label: t.metadata?.seats ? `${t.label} (${t.metadata.seats} seats)` : t.label })),
            ]}
          />
        )}
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          {!floor.denied && <Button type="submit" variant="primary" disabled={!tableId} busy={pending}>Seat them there</Button>}
        </div>
      </form>
    </Dialog>
  );
}

/** A booking taken at the door or by phone: when, how many, then who. */
function TakeBooking({ bizId, branches, start, onClose, onTaken }) {
  const today = ghanaDay();
  const [date, setDate] = useState(start < today ? today : start);
  const [size, setSize] = useState('2');
  const [time, setTime] = useState('');
  const [locationId, setLocationId] = useState(branches[0]?.id || '');
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const partySize = Number(size);
  const sized = Number.isInteger(partySize) && partySize > 0;
  const slotsQ = useQuery({
    queryKey: ['table-bookings', 'slots', bizId, date, partySize, locationId],
    queryFn: () => api.slots({ bizId, date, partySize, locationId }),
    enabled: Boolean(bizId) && isDay(date) && date >= today && sized,
    retry: false,
  });
  const free = (slotsQ.data?.slots || []).filter((s) => s.available);
  const take = useMutation({
    mutationFn: () => api.take({
      startsAt: `${date}T${time}:00.000Z`, partySize, guestName: guestName.trim(),
      ...(phone.trim() ? { phone: phone.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(locationId ? { locationId } : {}),
    }),
    onSuccess: ({ booking }) => onTaken(booking),
  });
  const ready = isDay(date) && date >= today && sized && /^\d{2}:\d{2}$/.test(time) && Boolean(guestName.trim());
  return (
    <Dialog open onClose={onClose} title="Take a booking" width={480}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (ready && !take.isPending) take.mutate(); }}>
        {branches.length > 1 && (
          <Select label="Branch" value={locationId} onChange={(e) => setLocationId(e.target.value)} options={branches.map((b) => ({ value: b.id, label: b.label || 'Branch' }))} />
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12 }}>
          <Input label="Day" type="date" min={today} value={date} onChange={(e) => { setDate(e.target.value); setTime(''); }} />
          <Input label="People" type="number" min="1" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value)} />
          <Input label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        {slotsQ.isLoading && <Skel h={32} />}
        {free.length > 0 && (
          <div role="group" aria-label="Times with a free table" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 118, overflowY: 'auto' }}>
            {free.map((s) => {
              const at = clock(s.startsAt);
              return <Button key={s.startsAt} type="button" size="sm" variant={time === at ? 'primary' : 'default'} aria-pressed={time === at} onClick={() => setTime(at)}>{at}</Button>;
            })}
          </div>
        )}
        {slotsQ.isSuccess && free.length === 0 && (
          <p className="i-small" style={{ margin: 0 }}>
            {slotsQ.data.tooLarge ? `No table seats ${people(partySize)}. The largest seats ${slotsQ.data.largestTable}.` : 'No time inside your opening hours has a free table that day. You can still type a time.'}
          </p>
        )}
        <Input label="Whose booking is it?" value={guestName} maxLength={100} onChange={(e) => setGuestName(e.target.value)} />
        <Input label="Phone" type="tel" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
        <Textarea label="Note" rows={2} maxLength={300} placeholder="A birthday, a high chair" value={note} onChange={(e) => setNote(e.target.value)} />
        {take.isError && <p role="alert" style={{ margin: 0, color: 'var(--stop)', font: '500 13px/1.45 var(--font)' }}>{take.error?.message || 'The booking was not taken.'}</p>}
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          <Button type="submit" variant="primary" disabled={!ready} busy={take.isPending}>Take the booking</Button>
        </div>
      </form>
    </Dialog>
  );
}

function CancelBooking({ booking, pending, problem, onClose, onCancel }) {
  return (
    <Dialog open onClose={onClose} title={`Cancel the booking of ${guestOf(booking)}?`} width={420}>
      <div style={{ display: 'grid', gap: 14 }}>
        <p className="i-text" style={{ margin: 0 }}>
          {dayName(ghanaDay(Date.parse(booking.startsAt)))} at {clock(booking.startsAt)}, {people(booking.partySize)}. {booking.customer ? 'Azaman tells them.' : 'They have no Azaman account, so call them yourself.'}
        </p>
        {problem && <p role="alert" style={{ margin: 0, color: 'var(--stop)', font: '500 13px/1.45 var(--font)' }}>{problem}</p>}
        <div style={FOOT}>
          <Button variant="ghost" onClick={onClose}>Keep it</Button>
          <Button variant="danger" busy={pending} onClick={onCancel}>Cancel the booking</Button>
        </div>
      </div>
    </Dialog>
  );
}

export default function TableBookings() {
  const qc = useQueryClient();
  const { bizProfile, isAdminView } = useAuth();
  const [params, setParams] = useSearchParams();
  const read = useRight(...TABLE_BOOKINGS_READ);
  const write = useRight(...TABLE_BOOKINGS_WRITE);
  const serve = useRight('restaurant.dinein.manage');
  const may = write.can && !isAdminView;

  const today = ghanaDay();
  const date = isDay(params.get('date')) ? params.get('date') : today;
  const [locationId, setLocationId] = useState('');
  const [taking, setTaking] = useState(params.get('new') === 'true');
  const [calling, setCalling] = useState(null);       // the booking about to be cancelled
  const [moving, setMoving] = useState(null);         // { booking, why }: their table is not free
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, []);

  const go = (day) => setParams(day === today ? {} : { date: day }, { replace: true });
  // The branches are the owner's list: without the right to read it the page shows every branch together.
  const branchesQ = useQuery({ queryKey: ['locations'], queryFn: () => locationsApi.list(), enabled: read.ask && !isAdminView, retry: false });
  const branches = (branchesQ.data?.locations || []).filter((l) => l.isActive !== false);
  const branchName = (id) => (branches.length > 1 ? branches.find((b) => b.id === id)?.label : null);

  const q = useQuery({
    queryKey: ['table-bookings', 'day', date, locationId],
    queryFn: () => api.day({ date, locationId }),
    enabled: read.ask,
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['table-bookings'] });
    qc.invalidateQueries({ queryKey: ['home-figures', 'reservations'] });
    qc.invalidateQueries({ queryKey: ['restaurant-tables'] });
  };

  const step = useMutation({
    mutationFn: ({ name, booking, tableId }) => (name === 'arrive' ? api.arrive(booking.id, tableId) : api[name](booking.id)),
    onSuccess: (res, { name, booking }) => {
      setCalling(null);
      setMoving(null);
      if (name === 'confirm') toast.go(told(booking, res.guestTold, 'Confirmed.'));
      else if (name === 'cancel') toast.go(told(booking, res.guestTold, 'Cancelled.'));
      else if (name === 'arrive') toast.go(`${guestOf(booking)} ${res.booking?.table?.label ? `sits at ${res.booking.table.label}` : 'is here'}. Their bill is open.`);
      else toast.go('Marked: did not come. The table is free for others.');
      refresh();
    },
    onError: (err, { name, booking }) => {
      if (name === 'arrive' && err.code === 'TABLE_NOT_CLEARED') { setMoving({ booking, why: err.message }); return; }
      if (name !== 'cancel') toast.stop(err.message || 'That did not go through.');
      // Somebody else changed it first: show how it stands now.
      if (err.statusCode === 409 || err.statusCode === 404) refresh();
    },
  });
  const onStep = (name, booking) => { if (name === 'cancel') { step.reset(); setCalling(booking); } else step.mutate({ name, booking }); };

  if (read.denied) {
    return (
      <div data-testid="table-bookings">
        <PageHead title="Table bookings" lede={LEDE} />
        <Empty icon={Ban} title="You do not have access to the bookings" body="Seeing them needs the right to see bookings or to run the floor. Ask the owner to give it to you." />
      </div>
    );
  }

  const stale = q.isPlaceholderData;
  const answer = stale ? null : q.data;
  const figures = bookingFigures(answer, now);
  const unreadable = Boolean(answer) && !figures;
  const failed = q.isError || unreadable;
  const loading = read.pending || q.isLoading || stale;
  const rows = figures ? answer.bookings : [];
  const elsewhere = waitingDays(answer, now).filter((d) => d.date !== date);
  const past = date < today;

  return (
    <div data-testid="table-bookings">
      <PageHead
        title="Table bookings"
        lede={LEDE}
        actions={(
          <>
            {branches.length > 1 && (
              <Select aria-label="Branch" value={locationId} onChange={(e) => setLocationId(e.target.value)}
                options={[{ value: '', label: 'All branches' }, ...branches.map((b) => ({ value: b.id, label: b.label || 'Branch' }))]} />
            )}
            {may && <Button variant="primary" icon={Plus} onClick={() => setTaking(true)}>Take a booking</Button>}
          </>
        )}
      />

      <div className="i-stack">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" iconOnly icon={ChevronLeft} aria-label="The day before" onClick={() => go(addDays(date, -1))} />
          <Button size="sm" iconOnly icon={ChevronRight} aria-label="The day after" onClick={() => go(addDays(date, 1))} />
          <Input aria-label="Day" type="date" value={date} style={{ width: 160 }} onChange={(e) => { if (isDay(e.target.value)) go(e.target.value); }} />
          {date !== today && <Button size="sm" onClick={() => go(today)}>Today</Button>}
          {elsewhere.length > 0 && (
            <div role="group" aria-label="Days with bookings to confirm" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginLeft: 'auto' }}>
              <span className="i-small">To confirm</span>
              {elsewhere.slice(0, 5).map((d) => (
                <Button key={d.date} size="sm" onClick={() => go(d.date)}>{dayName(d.date, today)} · <span className="i-num">{d.count}</span></Button>
              ))}
            </div>
          )}
        </div>

        <div className="i-stat-row">
          <StatCard label={past ? 'Never answered' : 'To come'} value={figures?.toCome} hint={figures && people(figures.people)} loading={loading} failed={failed} />
          <StatCard label="To confirm" value={figures?.toConfirm} tone={figures?.toConfirm > 0 ? 'hold' : 'neutral'} hint="Waiting for your yes" loading={loading} failed={failed} />
          <StatCard label="Here" value={figures?.here} tone={figures?.here > 0 ? 'go' : 'neutral'} hint="Came and sat down" loading={loading} failed={failed} />
          <StatCard label="Did not come" value={figures?.missed} hint="Their table was freed" loading={loading} failed={failed} />
        </div>

        <Card>
          <CardHead><div>{dayName(date, today)}</div></CardHead>
          <CardBody>
            {loading ? (
              <div style={{ display: 'grid', gap: 12 }}><Skel h={44} /><Skel h={44} /><Skel h={44} /></div>
            ) : failed ? (
              <Failed inline title={q.isError ? listOf(q.error).title : 'The bookings could not be read.'} onRetry={() => q.refetch()} />
            ) : rows.length === 0 ? (
              <Empty icon={CalendarCheck} title={past ? 'Nobody had booked' : 'Nobody has booked'}
                body={past ? undefined : 'Bookings made in the app and the ones you write down show here, by time.'} />
            ) : (
              <div className="i-rows">
                {rows.map((b) => (
                  <Booking key={b.id} booking={b} now={now} branch={branchName(b.locationId)} may={may} canServe={serve.can}
                    busy={step.isPending && step.variables?.booking.id === b.id ? step.variables.name : null} onStep={onStep} />
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {taking && may && (
        <TakeBooking bizId={bizProfile?.id} branches={branches} start={date} onClose={() => setTaking(false)}
          onTaken={(b) => {
            setTaking(false);
            toast.go(`Booked: ${guestOf(b)}, ${clock(b.startsAt)}${b.table?.label ? `, ${b.table.label}` : ''}.`);
            refresh();
            go(ghanaDay(Date.parse(b.startsAt)));
          }} />
      )}
      {calling && (
        <CancelBooking booking={calling} pending={step.isPending} problem={step.isError && step.variables?.name === 'cancel' ? step.error.message : null}
          onClose={() => setCalling(null)} onCancel={() => step.mutate({ name: 'cancel', booking: calling })} />
      )}
      {moving && (
        <SeatElsewhere booking={moving.booking} why={moving.why} pending={step.isPending} onClose={() => setMoving(null)}
          onSeat={(tableId) => step.mutate({ name: 'arrive', booking: moving.booking, tableId })} />
      )}
    </div>
  );
}
