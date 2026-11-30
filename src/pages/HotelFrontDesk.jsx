/**
 * Front desk: who arrives, who is in the house, who leaves, and the room rack.
 *
 * Built on what the server does today:
 *   - the day's lists come from GET .../hotel/front-desk?date= (an `overview`);
 *     the rack from GET .../hotel/room-rack?date= (a `rack`), one date at a time;
 *   - a stay is checked in and out by PATCH /api/reservations/:id/checkin and
 *     /checkout, for the owner and staff only (an admin looking in is refused).
 *     A stay paid in the Azaman app is checked in by the guest's QR or an ID
 *     check on the Check-in page, never by hand;
 *   - checking out closes the stay. It does not mark the room dirty or make a
 *     cleaning task; that is said on the dialog, not promised;
 *   - a walk-in is booked for a guest with an Azaman account, whose id the
 *     check-in search gives from their AZM-ID.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { BedDouble, Calendar, LogIn, LogOut, Move, Plus, RefreshCw, Search } from 'lucide-react';

import { hotelOpsApi, reservations as reservationsApi, checkIn as checkInApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import { usePaneActive } from '@/lib/paneActive';
import { toast } from '@/lib/toast';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag, Textarea,
} from '@/components/instrument';
import {
  RACK_KINDS, RESERVATION_WORK, addDays, floorLabel, guestOf, isFreeToday, isPaidInApp, loadFailure,
  rackCell, readOverview, readRack, roomLine, roomTypeLabel, stayLine, todayUtc, usdc, useRights, weekdayLabel, whenLabel,
} from '@/lib/hotelModel';

const ROW = { display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px', borderTop: '1px solid var(--line)' };
const NAME = { font: '620 var(--t-md)/1.35 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' };
const SUB = { font: '400 var(--t-sm)/1.45 var(--font)', color: 'var(--text-3)' };
const TAGS = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' };
const ACTIONS = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };

const CELL_COLOUR = {
  free: ['var(--go-bg)', 'var(--go)', 'var(--go-edge)'],
  occupied: ['var(--cool-bg)', 'var(--cool)', 'var(--cool-edge)'],
  reserved: ['var(--accent-soft)', 'var(--accent-ink)', 'var(--accent-edge)'],
  dirty: ['var(--hold-bg)', 'var(--hold)', 'var(--hold-edge)'],
  cleaning: ['var(--hold-bg)', 'var(--hold)', 'var(--hold-edge)'],
  out: ['var(--stop-bg)', 'var(--stop)', 'var(--stop-edge)'],
};

export default function HotelFrontDesk() {
  const queryClient = useQueryClient();
  const { isAdminView } = useAuth() || {};
  const { allowed, resolving } = useRights();
  const inUse = usePaneActive();

  const [tab, setTab] = useState('today');
  const [date, setDate] = useState(todayUtc);
  const [walkInFor, setWalkInFor] = useState(null);     // null closed; '' or a room id when open
  const [moving, setMoving] = useState(null);           // the stay being moved
  const [leaving, setLeaving] = useState(null);         // the stay being checked out

  const can = {
    read: allowed(['hotel.front_desk.manage', 'hotel.guests.view']),
    rooms: allowed('hotel.rooms.view'),
    // PATCH .../checkin and .../checkout: reservations.manage or hotel.front_desk.manage, owner and staff only
    act: allowed(RESERVATION_WORK) && !isAdminView,
    move: allowed('hotel.front_desk.manage'),
    // a walk-in needs the front-desk right, and the guest's account id, which the check-in search gives to the owner and reservations.manage
    walkIn: allowed('hotel.front_desk.manage') && allowed('reservations.manage') && !isAdminView,
  };

  // ── What the server holds ────────────────────────────────────────────────
  const overviewQuery = useQuery({
    queryKey: ['hotelFrontDesk', date],
    queryFn: async () => readOverview(await hotelOpsApi.getFrontDesk({ date })),
    enabled: can.read && !resolving,
    refetchInterval: inUse ? 60_000 : false,
  });
  const overview = overviewQuery.data;

  // The rack answers for one date. The first date is always asked for (the
  // dialogs pick their rooms from it); the other six when the rack is open.
  const rackDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(date, i)), [date]);
  const racks = useQueries({
    queries: rackDates.map((d, i) => ({
      queryKey: ['hotelRack', d],
      queryFn: async () => readRack(await hotelOpsApi.getRoomRack({ date: d })),
      enabled: can.rooms && !resolving && (i === 0 || tab === 'rack'),
      staleTime: 20_000,
      refetchInterval: inUse && i === 0 ? 60_000 : false,
    })),
  });
  const firstRack = racks[0];
  const rooms = firstRack.data || [];
  const freeRooms = rooms.filter(isFreeToday);

  // The rack knows a stay by its reference; the day's lists know who it is.
  const guestNames = useMemo(() => {
    const names = {};
    if (overview) [...overview.arrivalList, ...overview.inHouseList, ...overview.departureList].forEach((s) => { if (guestOf(s)) names[s.id] = guestOf(s); });
    return names;
  }, [overview]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['hotelFrontDesk'] });
    queryClient.invalidateQueries({ queryKey: ['hotelRack'] });
    queryClient.invalidateQueries({ queryKey: ['hotelRooms'] });
  };

  // ── Changes ──────────────────────────────────────────────────────────────
  // Check-in and check-out are the owner's and staff's: the server refuses an
  // admin looking in, so the guard answers before the request is made.
  const legacyMutationRefused = () => {
    if (!isAdminView) return false;
    toast.stop('Legacy reservation mutations are owner-only; the server refused this action in admin view.');
    return true;
  };

  const checkInMutation = useMutation({
    mutationFn: (stay) => reservationsApi.checkIn(stay.id),
    onSuccess: (_a, stay) => { toast.go(`${guestOf(stay) || 'The guest'} is checked in`); refresh(); },
    onError: (error) => toast.stop(error.message || 'The check-in was refused.'),
  });
  const checkOutMutation = useMutation({
    mutationFn: (stay) => reservationsApi.checkOut(stay.id),
    onSuccess: (_a, stay) => { toast.go(`${guestOf(stay) || 'The guest'} is checked out`); setLeaving(null); refresh(); },
    onError: (error) => toast.stop(error.message || 'The check-out was refused.'),
  });
  const checkIn = (stay) => { if (!legacyMutationRefused()) checkInMutation.mutate(stay); };
  const checkOut = (stay) => { if (!legacyMutationRefused()) checkOutMutation.mutate(stay); };

  if (resolving) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHead title="Front desk" lede="Arrivals, guests in the house, departures and the room rack." />
        <Skel className="h-24" /><Skel className="h-72" />
      </div>
    );
  }

  const overviewFailure = overviewQuery.isError ? loadFailure(overviewQuery.error, { what: "today's front desk", right: 'the front desk right (Front desk operations or View guests)' }) : null;
  const rackFailure = racks.some((q) => q.isError)
    ? loadFailure(racks.find((q) => q.isError).error, { what: 'the room rack', right: 'the rooms right (View rooms)' }) : null;
  const rackLoading = racks.some((q, i) => (i === 0 || tab === 'rack') && q.isLoading);
  const isToday = date === todayUtc();

  const figures = overviewQuery.isError || overviewQuery.isLoading || !can.read ? null : overview;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="front-desk">
      <PageHead
        title="Front desk"
        lede="Arrivals, guests in the house, departures and the room rack."
        actions={(
          <>
            <Button size="sm" icon={RefreshCw} onClick={() => { refresh(); }} title="Refresh the desk">Refresh</Button>
            {can.walkIn && <Button variant="primary" size="sm" icon={Plus} onClick={() => setWalkInFor('')} data-testid="walk-in-open">Walk-in</Button>}
          </>
        )}
      >
        <Tabs value={tab} onValueChange={setTab} label="Front desk views" options={[{ value: 'today', label: 'Today' }, { value: 'rack', label: 'Room rack' }]} />
      </PageHead>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <div style={{ width: 190 }}>
          <Input label={tab === 'rack' ? 'Rack starts on' : 'Day'} type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        {!isToday && <Button variant="ghost" size="sm" onClick={() => setDate(todayUtc())}>Back to today</Button>}
      </div>

      {can.read && (
      <div className="i-stat-row">
        <StatCard label="Arrivals" icon={LogIn} value={figures?.arrivals} hint="expected on this day" loading={can.read && overviewQuery.isLoading} failed={overviewQuery.isError || !can.read} />
        <StatCard label="In the house" icon={BedDouble} value={figures?.inHouse} hint="checked in now" loading={can.read && overviewQuery.isLoading} failed={overviewQuery.isError || !can.read} />
        <StatCard label="Departures" icon={LogOut} value={figures?.departures} hint="due out on this day" loading={can.read && overviewQuery.isLoading} failed={overviewQuery.isError || !can.read} />
        <StatCard label="Rooms available" icon={Calendar} tone="go" value={figures?.availableRooms} hint="status Available now" loading={can.read && overviewQuery.isLoading} failed={overviewQuery.isError || !can.read} />
      </div>
      )}

      {tab === 'today' && (
        <TodayLists
          can={can} isAdminView={isAdminView} overview={overview} loading={overviewQuery.isLoading} failure={overviewFailure}
          noRight={!can.read} onRetry={() => overviewQuery.refetch()}
          busy={checkInMutation.isPending || checkOutMutation.isPending}
          onCheckIn={checkIn} onCheckOut={(stay) => setLeaving(stay)} onMove={(stay) => setMoving(stay)}
        />
      )}

      {tab === 'rack' && (
        <section className="i-section" aria-label="Room rack">
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">Room rack</h2>
              <p className="i-section__lede">Seven days from the day chosen. A room shows what is booked or happening on each day; today also shows the room's own status.</p>
            </div>
            <div style={TAGS}>{Object.entries(RACK_KINDS).map(([k, v]) => <Tag key={k} tone={v.tone}>{v.label}</Tag>)}</div>
          </div>
          {!can.rooms ? (
            <Card><CardBody><Failed title="You do not have access to the room rack." body="It needs the rooms right (View rooms). Ask the owner to add it in Settings, under Team Access." /></CardBody></Card>
          ) : rackFailure ? (
            <Card><CardBody><Failed title={rackFailure.title} body={rackFailure.body} onRetry={rackFailure.refused ? undefined : () => racks.forEach((q) => q.isError && q.refetch())} /></CardBody></Card>
          ) : rackLoading ? (
            <Skel className="h-72" />
          ) : rooms.length === 0 ? (
            <Card><Empty icon={BedDouble} title="No rooms yet" body="Add the hotel's rooms on the Rooms page and they appear here." action={<Link to="/hotel-rooms" className="i-btn i-btn--sm">Go to Rooms</Link>} /></Card>
          ) : (
            <Rack racks={racks} dates={rackDates} guestNames={guestNames} isToday={isToday} onBook={can.walkIn && isToday ? (room) => setWalkInFor(room.id) : null} />
          )}
        </section>
      )}

      <WalkInDialog
        open={walkInFor !== null} presetRoomId={walkInFor || ''} onClose={() => setWalkInFor(null)}
        rooms={freeRooms} roomsLoading={firstRack.isLoading} roomsUnavailable={!can.rooms || firstRack.isError}
        onBooked={() => { setWalkInFor(null); refresh(); }}
      />
      <MoveDialog
        stay={moving} onClose={() => setMoving(null)} rooms={freeRooms} roomsLoading={firstRack.isLoading} roomsUnavailable={!can.rooms || firstRack.isError}
        onMoved={() => { setMoving(null); refresh(); }}
      />
      <CheckOutDialog stay={leaving} busy={checkOutMutation.isPending} onClose={() => setLeaving(null)} onConfirm={() => checkOut(leaving)} />
    </div>
  );
}

// ── Today ────────────────────────────────────────────────────────────────────

function TodayLists({ can, isAdminView, overview, loading, failure, noRight, onRetry, busy, onCheckIn, onCheckOut, onMove }) {
  if (noRight) {
    return <Card><CardBody><Failed title="You do not have access to today's front desk." body="It needs the front desk right (Front desk operations or View guests). Ask the owner to add it in Settings, under Team Access." /></CardBody></Card>;
  }
  if (failure) {
    return <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={failure.refused ? undefined : onRetry} /></CardBody></Card>;
  }
  const stats = overview;
  return (
    <>
      {isAdminView && (
        <p style={{ ...SUB, margin: 0 }} data-testid="admin-front-desk-note">
          You are looking in as an admin. Checking guests in and out is for the owner and staff, so those buttons are off.
        </p>
      )}
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(min(310px, 100%), 1fr))', alignItems: 'start' }}>
        <GuestColumn title="Arrivals" icon={LogIn} count={stats?.arrivals} loading={loading} stays={stats?.arrivalList} empty={{ title: 'No arrivals', body: 'Nobody is expected on this day.' }}
          render={(stay) => <ArrivalRow key={stay.id} stay={stay} can={can} adminView={isAdminView} busy={busy} onCheckIn={onCheckIn} />} />
        <GuestColumn title="In the house" icon={BedDouble} count={stats?.inHouse} loading={loading} stays={stats?.inHouseList} empty={{ title: 'Nobody in the house', body: 'No guest is checked in right now.' }}
          render={(stay) => <HouseRow key={stay.id} stay={stay} can={can} adminView={isAdminView} onCheckOut={onCheckOut} onMove={onMove} />} />
        <GuestColumn title="Departures" icon={LogOut} count={stats?.departures} loading={loading} stays={stats?.departureList} empty={{ title: 'No departures', body: 'Nobody is due out on this day.' }}
          render={(stay) => <HouseRow key={stay.id} stay={stay} can={can} adminView={isAdminView} onCheckOut={onCheckOut} onMove={null} due />} />
      </div>
    </>
  );
}

function GuestColumn({ title, icon: Icon, count, loading, stays, empty, render }) {
  return (
    <Card flush>
      <CardHead style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, font: '620 var(--t-md)/1.3 var(--font)' }}><Icon size={15} /> {title}</span>
        {!loading && <Tag tone="neutral">{count ?? 0}</Tag>}
      </CardHead>
      {loading ? <div style={{ padding: 14 }}><Skel className="h-24" /></div>
        : (stays || []).length === 0 ? <Empty title={empty.title} body={empty.body} />
          : <div style={{ maxHeight: 560, overflowY: 'auto' }}>{stays.map(render)}</div>}
    </Card>
  );
}

function StayMoney({ stay }) {
  const deposit = Number(stay.depositUsdc);
  return (
    <span style={SUB}>
      Stay {usdc(stay.amountUsdc)}{deposit > 0 ? ` · deposit ${usdc(deposit)}` : ''}
    </span>
  );
}

function ArrivalRow({ stay, can, adminView, busy, onCheckIn }) {
  const paid = isPaidInApp(stay);
  const pending = stay.status === 'PENDING';
  return (
    <div style={ROW} data-testid="arrival-row">
      <div>
        <div style={NAME}>{guestOf(stay) || 'Guest'}</div>
        <div style={SUB}>{roomLine(stay)}</div>
        <div style={SUB}>{stayLine(stay)}</div>
      </div>
      <div style={TAGS}>
        {paid && <Tag tone="go">Paid in the app</Tag>}
        {pending && <Tag tone="hold">Awaiting confirmation</Tag>}
        <StayMoney stay={stay} />
      </div>
      {stay.customerNotes && <div style={SUB}>“{stay.customerNotes}”</div>}
      <div style={ACTIONS}>
        {pending ? (
          <span style={SUB}>Confirm this booking on Reservations before check-in.</span>
        ) : paid ? (
          <Link to="/checkin" className="i-btn i-btn--sm">Check in by QR or ID</Link>
        ) : (
          <Button size="sm" variant="primary" icon={LogIn} disabled={!can.act || busy} onClick={() => onCheckIn(stay)}
            title={adminView ? 'Checking in is for the owner and staff.' : undefined}>
            Check in
          </Button>
        )}
      </div>
    </div>
  );
}

function HouseRow({ stay, can, adminView, onCheckOut, onMove, due = false }) {
  const overdue = new Date(stay.endDatetime).getTime() < Date.parse(`${todayUtc()}T00:00:00Z`);
  return (
    <div style={ROW} data-testid={due ? 'departure-row' : 'house-row'}>
      <div>
        <div style={NAME}>{guestOf(stay) || 'Guest'}</div>
        <div style={SUB}>{roomLine(stay)}</div>
        <div style={SUB}>{stayLine(stay)}{stay.checkedInAt ? ` · in since ${whenLabel(stay.checkedInAt)}` : ' · arrival time not recorded'}</div>
      </div>
      <div style={TAGS}>
        {isPaidInApp(stay) && <Tag tone="go">Paid in the app</Tag>}
        {overdue && <Tag tone="stop">Past check-out day</Tag>}
        <StayMoney stay={stay} />
      </div>
      <div style={ACTIONS}>
        <Button size="sm" variant={due ? 'primary' : 'default'} icon={LogOut} disabled={!can.act} onClick={() => onCheckOut(stay)}
          title={adminView ? 'Checking out is for the owner and staff.' : undefined}>
          Check out
        </Button>
        {onMove && can.move && <Button size="sm" variant="ghost" icon={Move} onClick={() => onMove(stay)}>Move room</Button>}
      </div>
    </div>
  );
}

// ── The rack ─────────────────────────────────────────────────────────────────

function Rack({ racks, dates, guestNames, isToday, onBook }) {
  const rows = racks[0].data || [];
  const floors = [...new Set(rows.map((r) => r.floor ?? null))];
  return (
    <Card flush>
      <div style={{ overflowX: 'auto' }}>
        <table className="i-table" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th style={{ minWidth: 170 }}>Room</th>
              {dates.map((d, i) => <th key={d} style={{ textAlign: 'center' }}>{weekdayLabel(d)}{i === 0 && isToday ? ' (today)' : ''}</th>)}
            </tr>
          </thead>
          <tbody>
            {floors.map((floor) => (
              <FloorRows key={String(floor)} floor={floor} rooms={rows.filter((r) => (r.floor ?? null) === floor)}
                racks={racks} dates={dates} guestNames={guestNames} isToday={isToday} onBook={onBook} />
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function FloorRows({ floor, rooms, racks, dates, guestNames, isToday, onBook }) {
  return (
    <>
      <tr><td colSpan={dates.length + 1} style={{ background: 'var(--surface-sunk)', font: '640 var(--t-sm)/1.3 var(--font)', color: 'var(--text-2)' }}>{floorLabel(floor)}</td></tr>
      {rooms.map((room) => (
        <tr key={room.id}>
          <td>
            <div style={{ font: '620 var(--t-md)/1.3 var(--font)', color: 'var(--text)' }}>Room {room.roomNumber}</div>
            <div style={SUB}>{roomTypeLabel(room.roomType)}</div>
          </td>
          {dates.map((d, i) => {
            const there = racks[i].data?.find((r) => r.id === room.id);
            if (racks[i].isError || !there) return <td key={d} style={{ textAlign: 'center', color: 'var(--text-3)' }} title="Could not be loaded">?</td>;
            const cell = rackCell(there, Date.parse(`${d}T00:00:00Z`), { today: i === 0 && isToday });
            const [bg, ink, edge] = CELL_COLOUR[cell.kind];
            const who = cell.stay ? (guestNames[cell.stay.id] || cell.stay.reservationRef) : null;
            const bookable = onBook && i === 0 && cell.kind === 'free' && there.status === 'AVAILABLE';
            const label = RACK_KINDS[cell.kind].label;
            const title = [label, who, cell.stay ? stayLine(cell.stay) : null, cell.stay?.status === 'PENDING' ? 'awaiting confirmation' : null].filter(Boolean).join(' · ');
            return (
              <td key={d} style={{ textAlign: 'center', padding: 4 }}>
                <button
                  type="button" title={bookable ? `${title} · click to book a walk-in` : title} disabled={!bookable}
                  onClick={() => onBook(room)}
                  style={{
                    width: '100%', minHeight: 30, borderRadius: 'var(--r2)', border: `1px solid ${edge}`, background: bg, color: ink,
                    font: '600 var(--t-xs, 11px)/1.2 var(--font)', cursor: bookable ? 'pointer' : 'default', padding: '4px 6px',
                  }}
                >
                  {who && cell.kind !== 'free' ? who : label}
                </button>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

const roomOptions = (rooms, none) => [
  { value: '', label: none },
  ...rooms.map((r) => ({ value: r.id, label: `Room ${r.roomNumber} · ${roomTypeLabel(r.roomType)}${r.floor != null ? ` · floor ${r.floor}` : ''}` })),
];

function RoomsNote({ loading, unavailable, count }) {
  if (loading) return <p style={SUB}>Loading the rooms…</p>;
  if (unavailable) return <p style={{ ...SUB, color: 'var(--stop)' }}>The rooms could not be loaded, or you do not have the rooms right (View rooms). Without them a room cannot be chosen.</p>;
  if (count === 0) return <p style={SUB}>No room is free right now: a room must have the status Available and no stay due today.</p>;
  return null;
}

function WalkInDialog({ open, presetRoomId, onClose, rooms, roomsLoading, roomsUnavailable, onBooked }) {
  const [azamanId, setAzamanId] = useState('');
  const [guest, setGuest] = useState(null);
  const [lookupError, setLookupError] = useState(null);
  const [form, setForm] = useState({ roomId: '', nights: 1, deposit: '', phone: '', notes: '' });
  const roomId = form.roomId;
  useEffect(() => { if (open) setForm((f) => ({ ...f, roomId: presetRoomId })); }, [open, presetRoomId]);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const close = () => { setAzamanId(''); setGuest(null); setLookupError(null); setForm({ roomId: '', nights: 1, deposit: '', phone: '', notes: '' }); onClose(); };

  // The server books a walk-in for a user id; the front desk knows the AZM-ID, and the check-in search gives the id.
  const find = useMutation({
    mutationFn: () => checkInApi.searchByAzamanId(azamanId.trim()),
    onSuccess: (answer) => {
      const customer = answer && answer.customer;
      if (!customer || customer.id == null) { setGuest(null); setLookupError('The server did not say who this guest is.'); return; }
      setGuest(customer); setLookupError(null);
    },
    onError: (error) => { setGuest(null); setLookupError(error.message || 'No guest was found.'); },
  });
  const book = useMutation({
    mutationFn: () => hotelOpsApi.walkIn({
      customerId: guest.id, customerAzamanId: guest.azamanId, phone: form.phone.trim() || undefined, roomId,
      nights: Number(form.nights), depositUsdc: form.deposit === '' ? 0 : Number(form.deposit), notes: form.notes.trim() || undefined,
    }),
    onSuccess: () => { toast.go(`${guest.username || 'The guest'} is booked in`); close(); onBooked(); },
    onError: (error) => toast.stop(error.message || 'The walk-in could not be booked.'),
  });

  const ready = guest && roomId && Number(form.nights) >= 1 && (form.deposit === '' || Number(form.deposit) >= 0);
  return (
    <Dialog open={open} onClose={close} title="Walk-in booking" width={480}>
      <form onSubmit={(e) => { e.preventDefault(); if (ready) book.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ ...SUB, margin: 0 }}>The guest is checked in now. They need an Azaman account.</p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <Input label="Guest's AZM-ID" placeholder="AZM-000000123" value={azamanId} onChange={(e) => { setAzamanId(e.target.value); setGuest(null); }} />
          </div>
          <Button type="button" icon={Search} disabled={!azamanId.trim() || find.isPending} onClick={() => find.mutate()}>Find guest</Button>
        </div>
        {lookupError && <p role="alert" style={{ ...SUB, color: 'var(--stop)', margin: 0 }}>{lookupError}</p>}
        {guest && <p style={{ margin: 0, font: '620 var(--t-sm)/1.4 var(--font)', color: 'var(--go)' }} data-testid="walk-in-guest">{guest.username} · {guest.azamanId}</p>}
        <Select label="Room" value={roomId} onChange={set('roomId')} options={roomOptions(rooms, 'Choose a room')} />
        <RoomsNote loading={roomsLoading} unavailable={roomsUnavailable} count={rooms.length} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="Nights" type="number" min={1} value={form.nights} onChange={set('nights')} />
          <Input label="Deposit taken ($)" type="number" min={0} step="any" value={form.deposit} onChange={set('deposit')} hint="Leave empty for none." />
        </div>
        <Input label="Phone" placeholder="+233…" value={form.phone} onChange={set('phone')} />
        <Textarea label="Notes" placeholder="e.g. quiet room, extra towels" value={form.notes} onChange={set('notes')} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={book.isPending} disabled={!ready}>Book and check in</Button>
        </div>
      </form>
    </Dialog>
  );
}

function MoveDialog({ stay, onClose, rooms, roomsLoading, roomsUnavailable, onMoved }) {
  const [newRoomId, setNewRoomId] = useState('');
  const [reason, setReason] = useState('');
  const close = () => { setNewRoomId(''); setReason(''); onClose(); };
  const move = useMutation({
    mutationFn: () => hotelOpsApi.moveRoom(stay.id, { newRoomId, reason: reason.trim() }),
    onSuccess: () => { toast.go(`${guestOf(stay) || 'The guest'} is moved`); setNewRoomId(''); setReason(''); onMoved(); },
    onError: (error) => toast.stop(error.message || 'The move was refused.'),
  });
  const choices = rooms.filter((r) => r.id !== stay?.room?.id);
  return (
    <Dialog open={!!stay} onClose={close} title="Move to another room" width={440}>
      {stay && (
        <form onSubmit={(e) => { e.preventDefault(); if (newRoomId && reason.trim()) move.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ ...SUB, margin: 0 }}>
            <strong style={{ color: 'var(--text)' }}>{guestOf(stay) || 'Guest'}</strong> is in {stay.room ? `room ${stay.room.roomNumber}` : 'no room yet'}. The room they leave is marked dirty.
          </div>
          <Select label="New room" value={newRoomId} onChange={(e) => setNewRoomId(e.target.value)} options={roomOptions(choices, 'Choose a room')} />
          <RoomsNote loading={roomsLoading} unavailable={roomsUnavailable} count={choices.length} />
          <Input label="Reason" placeholder="e.g. AC fault, guest request" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" busy={move.isPending} disabled={!newRoomId || !reason.trim()}>Move guest</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function CheckOutDialog({ stay, busy, onClose, onConfirm }) {
  const deposit = Number(stay?.depositUsdc);
  return (
    <Dialog open={!!stay} onClose={onClose} title="Check out" width={440}>
      {stay && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, font: '400 var(--t-md)/1.5 var(--font)', color: 'var(--text-2)' }}>
            Check out <strong style={{ color: 'var(--text)' }}>{guestOf(stay) || 'the guest'}</strong> from {stay.room ? `room ${stay.room.roomNumber}` : 'their stay'}.
          </p>
          <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', font: '400 var(--t-sm)/1.4 var(--font)' }}>
            <dt style={{ color: 'var(--text-3)' }}>Stay</dt><dd style={{ margin: 0 }}>{stayLine(stay)}</dd>
            <dt style={{ color: 'var(--text-3)' }}>Stay price</dt><dd style={{ margin: 0 }}>{usdc(stay.amountUsdc)}</dd>
            {deposit > 0 && (<><dt style={{ color: 'var(--text-3)' }}>Deposit</dt><dd style={{ margin: 0 }}>{usdc(deposit)}</dd></>)}
            <dt style={{ color: 'var(--text-3)' }}>Payment</dt>
            <dd style={{ margin: 0 }}>{isPaidInApp(stay) ? 'Paid in the Azaman app.' : 'Not paid in the app: settle anything owed at the desk.'}</dd>
          </dl>
          <p style={{ ...SUB, margin: 0 }}>
            Checking out closes the stay. It does not mark the room dirty or give housekeeping a task yet: set the room from Rooms.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" icon={LogOut} busy={busy} onClick={onConfirm}>Check out</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
