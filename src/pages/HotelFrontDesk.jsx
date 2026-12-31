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
 *   - checking out closes the stay, marks the room as needing cleaning and gives
 *     housekeeping a checkout clean; it waits while the room bill is unpaid;
 *   - a walk-in is booked for a guest with an Azaman account, whose id the
 *     check-in search gives from their AZM-ID, or by name for a guest without
 *     one, who then pays at the desk;
 *   - a hotel that sells rooms for the day (GET .../hotel/settings) can let a
 *     room until its last hour today; one room can hold a day guest and a night
 *     guest on one date, and the rack shows both.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { BedDouble, Calendar, CheckCircle2, Info, LogIn, LogOut, Move, Plus, ReceiptText, RefreshCw, Search } from '@/components/icons';

import { hotelOpsApiFor, reservations as reservationsApi, checkIn as checkInApi } from '@/lib/marketplaceApi';
import { useAuth } from '@/lib/AuthContext';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isHeld, isLost } from '@/lib/liveRead';
import { usePaneActive } from '@/lib/paneActive';
import { toast } from '@/lib/toast';
import PresentNowPanel from '@/components/presence/PresentNowPanel';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag, Textarea,
} from '@/components/instrument';
import {
  RACK_KINDS, RESERVATION_WORK, addDays, cediAmount, dayWalkInOpen, floorLabel, freeForTheDay, guestOf, hoursLine, isDayStay, isFreeToday, isPaidInApp, loadFailure,
  rackCell, readOverview, readRack, roomLine, roomStatus, roomTypeLabel, stayLine, todayUtc, useRights, walkInClash, walkInEnd, weekdayLabel, whenLabel,
} from '@/lib/hotelModel';
import { groundOf, groundStyle } from '@/lib/ground';
import { fmtGhs } from '@/lib/cedi';
import RoomBillDialog from '@/components/hotel/RoomBillDialog';
import { useHotelSettings } from '@/components/hotel/SellingRooms';
import { isRoomBillOpen } from '@/lib/roomBillModel';

// A guest in one of the day's lists: who, where, when, then what can be done.
const ROW = { flexDirection: 'column', alignItems: 'stretch', gap: 10, padding: '14px 20px' };
const TAGS = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' };
const ACTIONS = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };

// The rack's cells say their state by their ground (lib/ground.js), and always in words too.
const CELL_GROUND = { free: 'free', occupied: 'taken', reserved: 'booked', dirty: 'work', cleaning: 'work', out: 'out' };
const cellGround = (kind) => groundOf(CELL_GROUND[kind]);

/** A code or an ID (AZM-ID, reference): the one place for the monospace face. */
const Code = ({ children }) => <span className="i-code" style={{ color: 'var(--text-2)' }}>{children}</span>;

export default function HotelFrontDesk() {
  const { isAdminView, bizProfile, user } = useAuth() || {};
  const { allowed, resolving } = useRights();
  const can = {
    read: allowed(['hotel.front_desk.manage', 'hotel.guests.view']),
    rooms: allowed('hotel.rooms.view'),
    // PATCH .../checkin and .../checkout: reservations.manage or hotel.front_desk.manage, owner and staff only
    act: allowed(RESERVATION_WORK) && !isAdminView,
    move: allowed('hotel.front_desk.manage'),
    walkIn: allowed('hotel.front_desk.manage') && !isAdminView,
    // a guest's account is found by the check-in search, which answers the owner and reservations.manage; without it a guest is booked by name
    findGuest: allowed('reservations.manage'),
    // The room bill (AzamanLTD/AZM-backend#474): each right on its own, so a
    // member of staff can be given only what their job needs.
    folio: {
      view: allowed('hotel.folio.view'),
      post: allowed('hotel.folio.post') && !isAdminView,
      settle: allowed('hotel.folio.settle') && !isAdminView,
    },
  };

  // Guest details and open folios must not follow the next staff member.
  const scope = JSON.stringify([bizProfile?.id, user?.id, isAdminView, resolving, can]);
  return <Desk key={scope} scope={scope} businessId={bizProfile?.id} can={can} resolving={resolving} isAdminView={isAdminView} />;
}

function Desk({ scope, businessId, can, resolving, isAdminView }) {
  const queryClient = useQueryClient();
  const hotelOpsApi = hotelOpsApiFor(businessId);
  const inUse = usePaneActive();

  const [tab, setTab] = useState('today');
  const [date, setDate] = useState(todayUtc);
  const [walkInFor, setWalkInFor] = useState(null);     // null closed; '' or a room id when open
  const [moving, setMoving] = useState(null);           // the stay being moved
  const [leaving, setLeaving] = useState(null);         // the stay being checked out
  const [billFor, setBillFor] = useState(null);         // the stay whose room bill is open
  const [qrOnly, setQrOnly] = useState(() => new Set()); // stays the server said are checked in by QR or ID only


  // ── What the server holds ────────────────────────────────────────────────
  const overviewQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelFrontDesk', date, scope],
    placeholderData: () => undefined,
    queryFn: async () => readOverview(await hotelOpsApi.getFrontDesk({ date })),
    enabled: can.read && !resolving,
    refetchInterval: inUse ? 60_000 : false,
  });
  const overview = can.read && !isLost(overviewQuery) ? overviewQuery.data : undefined;

  // The rack answers for one date. The first date is always asked for (the
  // dialogs pick their rooms from it); the other six when the rack is open.
  const rackDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(date, i)), [date]);
  const racks = useQueries({
    queries: rackDates.map((d, i) => ({
      ...ASK_NOW,
      queryKey: ['hotelRack', d, scope],
      placeholderData: () => undefined,
      queryFn: async () => readRack(await hotelOpsApi.getRoomRack({ date: d })),
      enabled: can.rooms && !resolving && (i === 0 || tab === 'rack'),
      staleTime: 20_000,
      refetchInterval: inUse && (i === 0 || tab === 'rack') ? 60_000 : false,
    })),
  });
  const firstRack = racks[0];
  const rooms = firstRack.data || [];

  // A walk-in and a room move happen now, whatever day the desk is looking
  // at: their rooms come from today's rack, and a walk-in's nights from the
  // week starting today. These share the cache with the rack above when the
  // desk is on today, so nothing is asked twice.
  const today = todayUtc();
  const isToday = date === today;
  const nowDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [today]);
  const nowRacks = useQueries({
    queries: nowDates.map((d, i) => ({
      ...ASK_NOW,
      queryKey: ['hotelRack', d, scope],
      placeholderData: () => undefined,
      queryFn: async () => readRack(await hotelOpsApi.getRoomRack({ date: d })),
      enabled: can.rooms && !resolving && (i === 0 || walkInFor !== null),
      staleTime: 20_000,
    })),
  });
  const nowRack = nowRacks[0];
  const freeRooms = (nowRack.data || []).filter(isFreeToday);
  // Whether this hotel lets rooms for the day, and between which hours.
  const settingsQuery = useHotelSettings(can.walkIn && !resolving);
  const settings = settingsQuery.data;
  const dayRooms = (nowRack.data || []).filter((room) => freeForTheDay(room, settings));
  const refreshRooms = () => queryClient.invalidateQueries({ queryKey: ['hotelRack'] });

  // The rack knows a stay by its reference; the day's lists know who it is.
  const guestNames = useMemo(() => {
    const names = {};
    if (overview) [...overview.expectedEarlierList, ...overview.arrivalList, ...overview.inHouseList, ...overview.departureList].forEach((s) => { if (guestOf(s)) names[s.id] = guestOf(s); });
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
    toast.stop('Only the owner and their team can change a booking here.');
    return true;
  };

  const checkInMutation = useMutation({
    ...SEND_NOW,
    mutationFn: (stay) => reservationsApi.checkIn(stay.id),
    onSuccess: (_a, stay) => { toast.go(`${guestOf(stay) || 'The guest'} is checked in`); refresh(); },
    onError: (error, stay) => {
      // The server's answer moves the desk on: a stay paid in the app goes
      // to the QR or ID check; a stay that changed under the desk (checked
      // in elsewhere, cancelled, no longer found) is read again.
      if (error?.code === 'QR_CHECKIN_REQUIRED') {
        setQrOnly((prev) => new Set(prev).add(stay.id));
        toast.stop('Check the guest in by their QR or an ID check.');
        return;
      }
      toast.stop(error.message || 'The check-in was refused.');
      if (error?.statusCode === 404 || error?.statusCode === 409) refresh();
    },
  });
  const checkOutMutation = useMutation({
    ...SEND_NOW,
    mutationFn: (stay) => reservationsApi.checkOut(stay.id),
    onSuccess: (_a, stay) => { toast.go(`${guestOf(stay) || 'The guest'} is checked out`); setLeaving(null); refresh(); },
    onError: (error, stay) => {
      // The server holds checkout while the room bill is unpaid: say so and
      // open the bill, so the desk can bring it or take cash.
      if (isRoomBillOpen(error)) {
        toast.stop('The room bill is not paid yet. Check the current bill and confirm settlement before checkout.');
        setLeaving(null);
        if (can.folio.view) setBillFor(stay);
        return;
      }
      toast.stop(error.message || 'The check-out was refused.');
      if (error?.statusCode === 404 || error?.statusCode === 409) { setLeaving(null); refresh(); }
    },
  });
  const checkIn = (stay) => { if (!legacyMutationRefused()) checkInMutation.mutate(stay); };
  const checkOut = (stay) => { if (!legacyMutationRefused()) checkOutMutation.mutate(stay); };

  const lostDesk = isLost(overviewQuery);
  useEffect(() => {
    if (lostDesk) {
      setWalkInFor(null);
      setMoving(null);
      setLeaving(null);
      setBillFor(null);
    }
  }, [lostDesk]);

  if (resolving) {
    return (
      <div>
        <PageHead title="Front desk" lede="Arrivals, guests in the house, departures and the room rack." />
        <div className="i-stack"><Skel className="h-24" /><Skel className="h-72" /></div>
      </div>
    );
  }

  const overviewFailure = isLost(overviewQuery) ? loadFailure(overviewQuery.error, { what: "today's front desk", right: 'the front desk right (Front desk operations or View guests)' }) : null;
  // The first day names the rooms: without it there is no rack. Another day that
  // could not be read is a column of "?", and the days that were read stay.
  const rackDenied = racks.find((q) => isLost(q) && q.error?.statusCode === 403);
  const rackFailure = isLost(firstRack) || rackDenied
    ? loadFailure((rackDenied || firstRack).error, { what: 'the room rack', right: 'the rooms right (View rooms)' }) : null;
  const rackLoading = racks.some((q, i) => (i === 0 || tab === 'rack') && q.isLoading);

  const daysMissing = racks.filter((q, i) => i > 0 && isLost(q));

  const figures = isLost(overviewQuery) || overviewQuery.isLoading || !can.read ? null : overview;

  return (
    <div data-testid="front-desk">
      <PageHead
        title="Front desk"
        lede="Arrivals, guests in the house, departures and the room rack."
        actions={(
          <>
            {(tab === 'rack' || overviewFailure?.refused || !overviewQuery.isError) && <Button style={{ minHeight: 48 }} icon={RefreshCw} onClick={() => { refresh(); }} title="Refresh the desk">Refresh</Button>}
            {can.walkIn && !lostDesk && <Button variant="primary" icon={Plus} onClick={() => setWalkInFor('')} data-testid="walk-in-open">Book a walk-in</Button>}
          </>
        )}
      >
        <Tabs value={tab} onValueChange={setTab} label="Front desk views" options={[{ value: 'today', label: 'Today' }, { value: 'rack', label: 'Room rack' }]} />
      </PageHead>

      <div className="i-stack">
        <div className="i-toolbar">
          <div style={{ width: 190 }}>
            <Input label={tab === 'rack' ? 'Rack starts on' : 'Day'} type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </div>
          {!isToday && <Button variant="ghost" onClick={() => setDate(todayUtc())}>Back to today</Button>}
        </div>

        {can.read && overviewFailure && (
          <Card><CardBody><Failed title={overviewFailure.title} body={overviewFailure.body}
            onRetry={overviewFailure.refused ? undefined : () => overviewQuery.refetch()} /></CardBody></Card>
        )}
        {can.read && <OutOfDate query={overviewQuery} subject="The front desk" />}
        {can.read && (
        <div className="i-stat-row">
          <StatCard label="Arrivals" icon={LogIn} value={figures?.arrivals ?? '—'} hint="expected on this day" loading={can.read && overviewQuery.isLoading} failed={isLost(overviewQuery) || !can.read} />
          <StatCard label="In the house" icon={BedDouble} value={figures?.inHouse ?? '—'} hint="checked in now" loading={can.read && overviewQuery.isLoading} failed={isLost(overviewQuery) || !can.read} />
          <StatCard label="Departures" icon={LogOut} value={figures?.departures ?? '—'} hint="due out on this day" loading={can.read && overviewQuery.isLoading} failed={isLost(overviewQuery) || !can.read} />
          <StatCard label="Rooms available" icon={Calendar} tone="go" value={figures?.availableRooms ?? '—'} hint="status Available now" loading={can.read && overviewQuery.isLoading} failed={isLost(overviewQuery) || !can.read} />
        </div>
        )}

        {tab === 'today' && !(can.read && overviewFailure) && (
          <TodayLists
            can={can} isAdminView={isAdminView} overview={overview} loading={overviewQuery.isLoading}
            noRight={!can.read}
            busy={checkInMutation.isPending || checkOutMutation.isPending}
            checkingIn={checkInMutation.isPending ? checkInMutation.variables?.id : null} qrOnly={qrOnly}
            onCheckIn={checkIn} onCheckOut={(stay) => setLeaving(stay)} onMove={(stay) => setMoving(stay)}
            onBill={can.folio.view ? (stay) => setBillFor(stay) : null}
          />
        )}

        {/* Who is in the building (Azaman Presence, presence.view): draws nothing for anyone else. */}
        {tab === 'today' && <PresentNowPanel title="In the building now" testId="desk-present-now" />}

        {tab === 'rack' && (
          <section className="i-section" aria-label="Room rack">
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">Room rack</h2>
                <p className="i-section__lede">Seven days from the day chosen. A room shows what is booked or happening on each day; today also shows the room's own status.</p>
              </div>
              <div style={{ ...TAGS, gap: '6px 14px' }} aria-label="What the grounds mean">
                {Object.entries(RACK_KINDS).filter(([k]) => k !== 'cleaning').map(([k, v]) => (
                  <span key={k} className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span aria-hidden style={{ width: 22, height: 16, flex: 'none', borderRadius: 5, ...groundStyle(CELL_GROUND[k]) }} />{k === 'dirty' ? 'Dirty or cleaning' : v.label}
                  </span>
                ))}
              </div>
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
              <>
                <OutOfDate query={racks} subject={racks.every(isHeld) ? 'The room rack' : 'Part of the room rack'} />
                {daysMissing.length > 0 && (
                  <Failed inline testId="rack-days-missing" onRetry={() => daysMissing.forEach((q) => q.refetch())}
                    title={`${daysMissing.length === 1 ? 'One day' : `${daysMissing.length} days`} could not be loaded just now, marked "?" below.`} />
                )}
                <Rack racks={racks} dates={rackDates} guestNames={guestNames} isToday={isToday} onBook={can.walkIn && !lostDesk && isToday && !firstRack.isError ? (room) => setWalkInFor(room.id) : null} />
              </>
            )}
          </section>
        )}
      </div>

      {!lostDesk && <>
      <WalkInDialog hotelOpsApi={hotelOpsApi}
        open={walkInFor !== null} presetRoomId={walkInFor || ''} onClose={() => setWalkInFor(null)}
        rooms={freeRooms} dayRooms={dayRooms} settings={settings} canFind={can.findGuest}
        roomsLoading={nowRack.isLoading} roomsUnavailable={!can.rooms || nowRack.isError}
        nightDays={nowRacks.map((q) => q.data)} onRetryRooms={can.rooms ? refreshRooms : null} onRoomsStale={refreshRooms}
        onBooked={refresh}
        onOpenBill={can.folio.view ? (stay) => { setWalkInFor(null); setBillFor(stay); } : null}
      />
      <MoveDialog key={moving?.id} businessId={businessId} hotelOpsApi={hotelOpsApi}
        stay={moving} onClose={() => setMoving(null)} rooms={freeRooms} roomsLoading={nowRack.isLoading} roomsUnavailable={!can.rooms || nowRack.isError}
        onRetryRooms={can.rooms ? refreshRooms : null} onRoomsStale={refreshRooms}
        onMoved={() => { setMoving(null); refresh(); }}
      />
      <CheckOutDialog stay={leaving} busy={checkOutMutation.isPending} onClose={() => setLeaving(null)} onConfirm={() => checkOut(leaving)} />
      <RoomBillDialog businessId={businessId} scope={scope} key={billFor?.id} stay={billFor} can={can.folio} guestName={billFor ? guestOf(billFor) : null} onClose={() => setBillFor(null)} onChanged={refresh} />
      </>}
    </div>
  );
}

// ── Today ────────────────────────────────────────────────────────────────────

function TodayLists({ can, isAdminView, overview, loading, noRight, busy, checkingIn, qrOnly, onCheckIn, onCheckOut, onMove, onBill }) {
  if (noRight) {
    return <Card><CardBody><Failed title="You do not have access to today's front desk." body="It needs the front desk right (Front desk operations or View guests). Ask the owner to add it in Settings, under Team Access." /></CardBody></Card>;
  }
  const stats = overview;
  return (
    <>
      {isAdminView && (
        <div className="i-banner i-banner--cool" data-testid="admin-front-desk-note">
          <Info size={16} strokeWidth={1.75} />
          <div className="i-banner__body">
            You are looking in as an admin. Checking guests in and out is for the owner and staff, so those buttons are off.
          </div>
        </div>
      )}
      <div className="i-grid-3">
        <GuestColumn title="Arrivals" icon={LogIn} count={stats?.arrivals} loading={loading} stays={stats ? [...stats.expectedEarlierList, ...stats.arrivalList] : undefined} empty={{ title: 'No arrivals', body: 'Nobody is expected on this day.' }}
          render={(stay) => <ArrivalRow key={stay.id} stay={stay} late={stats.expectedEarlierList.includes(stay)} can={can} adminView={isAdminView} busy={busy} checkingIn={checkingIn === stay.id} qrOnly={qrOnly.has(stay.id)} onCheckIn={onCheckIn} />} />
        <GuestColumn title="In the house" icon={BedDouble} count={stats?.inHouse} loading={loading} stays={stats?.inHouseList} empty={{ title: 'Nobody in the house', body: 'No guest is checked in right now.' }}
          render={(stay) => <HouseRow key={stay.id} stay={stay} can={can} adminView={isAdminView} onCheckOut={onCheckOut} onMove={onMove} onBill={onBill} />} />
        <GuestColumn title="Departures" icon={LogOut} count={stats?.departures} loading={loading} stays={stats?.departureList} empty={{ title: 'No departures', body: 'Nobody is due out on this day.' }}
          render={(stay) => <HouseRow key={stay.id} stay={stay} can={can} adminView={isAdminView} onCheckOut={onCheckOut} onMove={null} onBill={onBill} due />} />
      </div>
    </>
  );
}

function GuestColumn({ title, icon: Icon, count, loading, stays, empty, render }) {
  return (
    <Card>
      <CardHead>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Icon size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} /> {title}
        </span>
        {!loading && <span className="i-count">{count ?? '—'}</span>}
      </CardHead>
      {loading ? <div style={{ padding: 20 }}><Skel className="h-24" /></div>
        : (stays || []).length === 0 ? <Empty title={empty.title} body={empty.body} />
          : <div className="i-rows" style={{ maxHeight: 560, overflowY: 'auto' }}>{stays.map(render)}</div>}
    </Card>
  );
}

function StayMoney({ stay }) {
  const deposit = Number(stay.depositGhs);
  return (
    <span className="i-small i-num">
      Stay {fmtGhs(stay.amountGhs)}{deposit > 0 && <> · deposit {fmtGhs(stay.depositGhs)}</>}
    </span>
  );
}

function ArrivalRow({ stay, late, can, adminView, busy, checkingIn, qrOnly, onCheckIn }) {
  const needsQr = isPaidInApp(stay) || qrOnly;
  const pending = stay.status === 'PENDING';
  const readiness = stay.room && roomStatus(stay.room.status);
  return (
    <div className="i-row" style={ROW} data-testid="arrival-row">
      <div className="i-row__main">
        <div className="i-row__title">{guestOf(stay) || 'Guest'}</div>
        <div className="i-row__meta">{roomLine(stay)}</div>
        <div className="i-row__meta">{stayLine(stay)}</div>
      </div>
      <div style={TAGS}>
        {readiness && <Tag tone={readiness.tone}>Room now: {stay.room.status ? readiness.label : '\u2014'}</Tag>}
        {isPaidInApp(stay) && <Tag tone="go">Stay paid</Tag>}
        {pending && <Tag tone="hold">Awaiting confirmation</Tag>}
        {isDayStay(stay) && <Tag tone="cool">Day</Tag>}
        {late && <Tag tone="hold">Expected earlier</Tag>}
        <StayMoney stay={stay} />
      </div>
      {stay.customerNotes && <div className="i-small">“{stay.customerNotes}”</div>}
      <div style={ACTIONS}>
        {pending ? (
          <span className="i-small">Confirm this booking on Reservations before check-in.</span>
        ) : stay.room?.status && stay.room.status !== 'AVAILABLE' ? (
          <span className="i-small">Check-in opens when this room is available.</span>
        ) : needsQr ? (
          <Link to="/checkin" className="i-btn i-btn--sm">Check in by QR or ID</Link>
        ) : (
          <Button size="sm" icon={LogIn} busy={checkingIn} disabled={!can.act || busy} onClick={() => onCheckIn(stay)}
            title={adminView ? 'Checking in is for the owner and staff.' : undefined}>
            Check in
          </Button>
        )}
      </div>
    </div>
  );
}

function HouseRow({ stay, can, adminView, onCheckOut, onMove, onBill, due = false }) {
  // The server knows the hotel's check-out time and a day guest's last hour; without its word, the day is what is known.
  const overdue = typeof stay.lateDeparture === 'boolean' ? stay.lateDeparture : new Date(stay.endDatetime).getTime() < Date.parse(`${todayUtc()}T00:00:00Z`);
  return (
    <div className="i-row" style={ROW} data-testid={due ? 'departure-row' : 'house-row'}>
      <div className="i-row__main">
        <div className="i-row__title">{guestOf(stay) || 'Guest'}</div>
        <div className="i-row__meta">{roomLine(stay)}</div>
        <div className="i-row__meta">{stayLine(stay)}{stay.checkedInAt ? ` · in since ${whenLabel(stay.checkedInAt)}` : ' · arrival time not recorded'}</div>
      </div>
      <div style={TAGS}>
        {isPaidInApp(stay) && <Tag tone="go">Stay paid</Tag>}
        {isDayStay(stay) && <Tag tone="cool">Day</Tag>}
        {overdue && <Tag tone="stop">Late to leave</Tag>}
        <StayMoney stay={stay} />
      </div>
      <div style={ACTIONS}>
        <Button size="sm" icon={LogOut} disabled={!can.act} onClick={() => onCheckOut(stay)}
          title={adminView ? 'Checking out is for the owner and staff.' : undefined}>
          Check out
        </Button>
        {onMove && can.move && <Button size="sm" variant="ghost" icon={Move} onClick={() => onMove(stay)}>Move room</Button>}
        {onBill && <Button size="sm" variant="ghost" icon={ReceiptText} onClick={() => onBill(stay)} data-testid="room-bill-open">Room bill</Button>}
      </div>
    </div>
  );
}

// ── The rack ─────────────────────────────────────────────────────────────────

function Rack({ racks, dates, guestNames, isToday, onBook }) {
  const rows = racks[0].data || [];
  const floors = [...new Set(rows.map((r) => r.floor ?? null))];
  return (
    <Card style={{ minWidth: 0 }}>
      <div className="i-table-wrap">
        <table className="i-table" style={{ minWidth: 900, tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th style={{ width: 150 }}>Room</th>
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

// One line of a rack cell, cut short with an ellipsis (the cell's title holds the whole of it).
const CELL_LINE = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

function FloorRows({ floor, rooms, racks, dates, guestNames, isToday, onBook }) {
  return (
    <>
      <tr><td colSpan={dates.length + 1} className="i-caption" style={{ height: 36, background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>{floorLabel(floor)}</td></tr>
      {rooms.map((room) => (
        <tr key={room.id}>
          <td>
            <div className="i-strong">Room {room.roomNumber}</div>
            <div className="i-small">{roomTypeLabel(room.roomType)}</div>
          </td>
          {dates.map((d, i) => {
            const there = racks[i].data?.find((r) => r.id === room.id);
            if (isLost(racks[i]) || !there) return <td key={d} style={{ textAlign: 'center', color: 'var(--text-3)' }} title="Could not be loaded">?</td>;
            const cell = rackCell(there, Date.parse(`${d}T00:00:00Z`), { today: i === 0 && isToday });
            const ground = cellGround(cell.kind);
            const nameOf = (stay) => (stay ? guestNames[stay.id] || guestOf(stay) : null);
            const named = nameOf(cell.stay);
            const who = cell.stay ? (named || cell.stay.reservationRef) : null;
            const others = cell.others || [];
            const bookable = onBook && i === 0 && cell.kind === 'free' && there.status === 'AVAILABLE';
            const label = RACK_KINDS[cell.kind].label;
            const title = [label, who, cell.stay ? stayLine(cell.stay) : null, cell.stay?.status === 'PENDING' ? 'awaiting confirmation' : null,
              ...others.map((o) => `then ${nameOf(o.stay) || o.stay.reservationRef}, ${stayLine(o.stay)}`)].filter(Boolean).join(' · ');
            return (
              <td key={d} style={{ padding: 4 }}>
                <button
                  type="button" title={bookable ? `${title} · click to book a walk-in` : title} disabled={!bookable}
                  onClick={() => onBook(room)}
                  style={{
                    width: '100%', minHeight: 40, borderRadius: 'var(--r2)', border: `1px ${ground.line} ${ground.edge}`, background: ground.background, color: ground.color,
                    font: '500 13px/1.3 var(--font)', cursor: bookable ? 'pointer' : 'default', padding: '4px 8px', textAlign: 'left',
                  }}
                >
                  <span style={CELL_LINE}>{label}{cell.stay && isDayStay(cell.stay) ? ` · ${hoursLine(cell.stay)}` : ''}</span>
                  {who && cell.kind !== 'free' && (
                    <span style={{ ...CELL_LINE, fontWeight: 400, color: ground.soft }}>{named ? who : <span className="i-code">{who}</span>}</span>
                  )}
                  {others.map((o) => (
                    <span key={o.stay.id} data-testid="rack-also" style={{ ...CELL_LINE, fontWeight: 400, color: ground.soft, borderTop: `1px solid ${ground.edge}`, marginTop: 4, paddingTop: 4 }}>
                      {isDayStay(o.stay) ? hoursLine(o.stay) : isDayStay(cell.stay) ? 'Tonight' : 'Then'}: {nameOf(o.stay) || <span className="i-code">{o.stay.reservationRef}</span>}
                    </span>
                  ))}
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

function RoomsNote({ loading, unavailable, count, onRetry, forDay }) {
  if (loading) return <p className="i-small">Loading the rooms…</p>;
  if (unavailable) {
    return (
      <div className="i-small" style={{ color: 'var(--stop)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-testid="rooms-unavailable">
        <span>The rooms could not be loaded, or you do not have the rooms right (View rooms). Without them a room cannot be chosen.</span>
        {onRetry && <Button type="button" size="sm" variant="ghost" icon={RefreshCw} onClick={onRetry}>Try again</Button>}
      </div>
    );
  }
  if (count === 0 && forDay) return <p className="i-small">No room can be let for the day now: it must be Available, have a day price, and not be needed before the day ends.</p>;
  if (count === 0) return <p className="i-small">No room is free right now: a room must have the status Available and no stay due today.</p>;
  return null;
}

/** A refusal said inside the dialog, beside what it is about, as well as in a toast. */
const DialogError = ({ children, testId }) => (
  <p role="alert" className="i-small" style={{ color: 'var(--stop)' }} data-testid={testId}>{children}</p>
);

/** The day a guest leaves, with the hotel's check-out time when it has one: a night stay is kept by its dates. */
const checkOutLabel = (ms, settings) => {
  const day = new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return settings?.checkOutTime ? `${day}, ${settings.checkOutTime}` : day;
};
const untilLabel = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const BLANK_WALK_IN = { stay: 'NIGHT', name: '', roomId: '', nights: 1, deposit: '', phone: '', notes: '' };

/** What the nights ahead say about the room chosen, from the rack of the week starting today. */
function NightsNote({ clash, roomNumber, onFit }) {
  if (clash.state === 'clash') {
    const what = clash.status === 'PENDING' ? 'a booking awaiting confirmation' : clash.status === 'CHECKED_IN' ? 'a guest in the house' : 'a confirmed booking';
    return (
      <div role="alert" className="i-small" style={{ color: 'var(--stop)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-testid="walk-in-clash">
        <span>
          Room {roomNumber} {clash.until ? 'is let for the day,' : `has ${what}`} from {untilLabel(clash.from)}.{' '}
          {clash.maxNights === 0 && clash.until ? `A guest for the night can have it after ${new Date(clash.until).toISOString().slice(11, 16)}. Choose another room for now.` : clash.maxNights > 0
            ? `It is free for at most ${clash.maxNights} night${clash.maxNights === 1 ? '' : 's'} from now: choose fewer nights or another room.`
            : 'It is not free now: choose another room.'}
        </span>
        {clash.maxNights > 0 && onFit && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onFit(clash.maxNights)}>
            Book {clash.maxNights} night{clash.maxNights === 1 ? '' : 's'}
          </Button>
        )}
      </div>
    );
  }
  if (clash.state === 'unknown') return <p className="i-small">Checking the nights ahead on the rack…</p>;
  if (clash.state === 'beyond') return <p className="i-small">The rack shows this week only: Azaman checks the nights after it when you book.</p>;
  return null;
}

function WalkInDialog({ hotelOpsApi, open, presetRoomId, onClose, rooms: nightRooms, dayRooms, settings, canFind, roomsLoading, roomsUnavailable, nightDays, onRetryRooms, onRoomsStale, onBooked, onOpenBill }) {
  const [azamanId, setAzamanId] = useState('');
  const [guest, setGuest] = useState(null);
  const [lookupError, setLookupError] = useState(null);
  const [bookError, setBookError] = useState(null);
  const [booked, setBooked] = useState(null);          // the stay as the server confirmed it
  const [form, setForm] = useState(BLANK_WALK_IN);
  const roomId = form.roomId;
  // A guest with an Azaman account is found by AZM-ID; anyone else is booked by name.
  const [withAccount, setWithAccount] = useState(true);
  const byName = !canFind || !withAccount;
  const daySold = dayWalkInOpen(settings);
  const forDay = daySold && form.stay === 'DAY';
  const rooms = forDay ? dayRooms : nightRooms;
  useEffect(() => { if (open) setForm((f) => ({ ...f, roomId: presetRoomId })); }, [open, presetRoomId]);
  const set = (key) => (e) => { setBookError(null); setForm((f) => ({ ...f, [key]: e.target.value })); };

  // A room that stopped being free (taken by someone else, read again after
  // a refusal) is no longer a choice: clear it rather than send it.
  const chosen = rooms.find((r) => r.id === roomId) || null;
  useEffect(() => {
    if (open && !booked && roomId && !roomsLoading && !roomsUnavailable && !chosen) setForm((f) => ({ ...f, roomId: '' }));
  }, [open, booked, roomId, roomsLoading, roomsUnavailable, chosen]);

  const close = () => {
    setAzamanId(''); setGuest(null); setLookupError(null); setBookError(null); setBooked(null); setForm(BLANK_WALK_IN); setWithAccount(true); onClose();
  };

  // The server books a walk-in for a user id; the front desk knows the AZM-ID, and the check-in search gives the id.
  const find = useMutation({
    ...SEND_NOW,
    mutationFn: () => checkInApi.searchByAzamanId(azamanId.trim()),
    onSuccess: (answer) => {
      const customer = answer && answer.customer;
      if (!customer || customer.id == null) { setGuest(null); setLookupError('Azaman did not say who this guest is.'); return; }
      setGuest(customer); setLookupError(null);
    },
    onError: (error) => {
      setGuest(null);
      setLookupError(error?.statusCode === 404 ? `No Azaman account has the AZM-ID ${azamanId.trim()}. Check it with the guest.` : (error.message || 'No guest was found.'));
    },
  });
  const findGuest = () => { if (azamanId.trim() && !find.isPending) find.mutate(); };

  const nights = Number(form.nights);
  const nightsOk = Number.isInteger(nights) && nights >= 1;
  const clash = useMemo(
    () => (chosen && nightsOk && !forDay ? walkInClash(nightDays, chosen.id, nights) : { state: 'clear' }),
    [chosen, nightsOk, nights, nightDays, forDay],
  );

  const book = useMutation({
    ...SEND_NOW,
    mutationFn: () => hotelOpsApi.walkIn({
      ...(byName ? { guestName: form.name.trim(), guestPhone: form.phone.trim() || undefined }
        : { customerId: guest.id, customerAzamanId: guest.azamanId, phone: form.phone.trim() || undefined }),
      roomId, ...(forDay ? { stay: 'DAY' } : { nights }), ...(form.deposit === '' ? {} : { depositGhs: cediAmount(form.deposit) }), notes: form.notes.trim() || undefined,
    }),
    onSuccess: (answer) => {
      const stay = answer?.data;
      const who = byName ? form.name.trim() : guest.username;
      toast.go(`${who || 'The guest'} is booked in`);
      onBooked();
      // The server's own stay, with the room and guest the desk chose, for the next step.
      setBooked(stay && stay.id ? {
        ...stay,
        customer: stay.customer || { username: who },
        room: stay.room || (chosen ? { id: chosen.id, roomNumber: chosen.roomNumber, roomType: chosen.roomType, floor: chosen.floor, status: 'OCCUPIED' } : null),
      } : { id: null, customer: { username: who }, room: chosen });
    },
    onError: (error) => {
      const message = error.message || 'The walk-in could not be booked.';
      setBookError(message);
      toast.stop(message);
      // The room may have been taken or closed meanwhile: read the rooms again.
      onRoomsStale?.();
    },
  });

  if (booked) {
    const until = booked.endDatetime ? Date.parse(booked.endDatetime) : null;
    return (
      <Dialog open={open} onClose={close} title="Walk-in booked" width={480}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="walk-in-booked">
          <p className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={16} strokeWidth={1.75} style={{ color: 'var(--go)', flex: 'none' }} />
            <span><span className="i-strong">{guestOf(booked) || 'The guest'}</span> is checked in{booked.room ? ` to room ${booked.room.roomNumber}` : ''}.</span>
          </p>
          <dl className="i-kv">
            <dt>Reference</dt><dd>{booked.reservationRef ? <Code>{booked.reservationRef}</Code> : '—'}</dd>
            <dt>Until</dt><dd>{until ? (isDayStay(booked) ? untilLabel(until) : checkOutLabel(until, settings)) : '—'}</dd>
            <dt>Stay price</dt><dd className="i-num">{fmtGhs(booked.amountGhs)}</dd>
          </dl>
          <p className="i-small">Charges for the stay go on the room bill. It is paid before check-out.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={close}>Done</Button>
            {onOpenBill && booked.id && (
              <Button type="button" variant="primary" icon={ReceiptText} data-testid="walk-in-open-bill"
                onClick={() => { const stay = booked; close(); onOpenBill(stay); }}>
                Open the room bill
              </Button>
            )}
          </div>
        </div>
      </Dialog>
    );
  }

  const ready = (byName ? form.name.trim() : guest) && chosen && (forDay || nightsOk) && clash.state !== 'clash' && (form.deposit === '' || cediAmount(form.deposit) !== null);
  const endsAt = nightsOk ? walkInEnd(nights) : null;
  return (
    <Dialog open={open} onClose={close} title="Walk-in booking" width={480}>
      <form onSubmit={(e) => { e.preventDefault(); if (ready && !book.isPending) book.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="i-text">The guest is checked in now.{byName ? ' Without an Azaman account they pay at the desk.' : ''}</p>
        {daySold && (
          <Tabs label="How long" value={form.stay} onValueChange={(stay) => { setBookError(null); setForm((f) => ({ ...f, stay })); }}
            options={[{ value: 'NIGHT', label: 'For the night' }, { value: 'DAY', label: `For the day, until ${settings.dayStayUntil}` }]} />
        )}
        {canFind && (
          <Tabs label="The guest" value={withAccount ? 'account' : 'name'} onValueChange={(v) => { setBookError(null); setWithAccount(v === 'account'); }}
            options={[{ value: 'account', label: 'Has Azaman' }, { value: 'name', label: 'No account' }]} />
        )}
        {byName ? (
          <Input label="Guest's name" value={form.name} maxLength={100} onChange={set('name')} />
        ) : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <Input
              label="Guest's AZM-ID" placeholder="AZM-000000123" value={azamanId}
              onChange={(e) => { setAzamanId(e.target.value); setGuest(null); setLookupError(null); }}
              // Enter here finds the guest; it does not send the booking.
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); findGuest(); } }}
            />
          </div>
          <Button type="button" icon={Search} busy={find.isPending} disabled={!azamanId.trim()} onClick={findGuest}>Find guest</Button>
        </div>
        )}
        {!byName && lookupError && <DialogError testId="walk-in-lookup-error">{lookupError}</DialogError>}
        {!byName && guest && (
          <p className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8 }} data-testid="walk-in-guest">
            <CheckCircle2 size={16} strokeWidth={1.75} style={{ color: 'var(--go)', flex: 'none' }} />
            <span><span className="i-strong">{guest.username}</span> · <Code>{guest.azamanId}</Code></span>
          </p>
        )}
        <Select label="Room" value={roomId} onChange={set('roomId')} options={roomOptions(rooms, 'Choose a room')} />
        <RoomsNote loading={roomsLoading} unavailable={roomsUnavailable} count={rooms.length} onRetry={onRetryRooms} forDay={forDay} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          {forDay ? (
            <div className="i-field"><div className="i-caption">Price for the day</div><div className="i-strong i-num" data-testid="day-price">{chosen ? fmtGhs(chosen.dayPriceGhs) : '—'}</div></div>
          ) : (
            <Input label="Nights" type="number" min={1} step={1} value={form.nights} onChange={set('nights')}
              hint={endsAt ? `Until ${checkOutLabel(endsAt, settings)}` : 'A whole number of nights, 1 or more.'} />
          )}
          <Input label="Deposit taken (GH₵)" type="number" min={0} step="0.01" value={form.deposit} onChange={set('deposit')} hint="Leave empty for none." />
        </div>
        {chosen && nightsOk && !forDay && <NightsNote clash={clash} roomNumber={chosen.roomNumber} onFit={(n) => setForm((f) => ({ ...f, nights: n }))} />}
        <Input label="Phone" placeholder="+233…" value={form.phone} onChange={set('phone')} />
        <Textarea label="Notes" placeholder="e.g. quiet room, extra towels" value={form.notes} onChange={set('notes')} />
        {bookError && <DialogError testId="walk-in-error">{bookError}</DialogError>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={book.isPending} disabled={!ready}>Book and check in</Button>
        </div>
      </form>
    </Dialog>
  );
}

function MoveDialog({ businessId, hotelOpsApi, stay, onClose, rooms, roomsLoading, roomsUnavailable, onRetryRooms, onRoomsStale, onMoved }) {
  const [newRoomId, setNewRoomId] = useState('');
  const [reason, setReason] = useState('');
  const [moveError, setMoveError] = useState(null);
  const close = () => { setNewRoomId(''); setReason(''); setMoveError(null); onClose(); };
  const choices = rooms.filter((r) => r.id !== stay?.room?.id);
  const target = choices.find((r) => r.id === newRoomId) || null;
  // A room that stopped being free is no longer a choice.
  useEffect(() => {
    if (stay && newRoomId && !roomsLoading && !roomsUnavailable && !target) setNewRoomId('');
  }, [stay, newRoomId, roomsLoading, roomsUnavailable, target]);
  const move = useMutation({
    ...SEND_NOW,
    mutationFn: async () => {
      if (!businessId || !stay?.room?.id || stay.status !== 'CHECKED_IN') throw new Error('Check the current room before moving the guest.');
      const { data } = await hotelOpsApi.moveRoom(stay.id, {
        newRoomId, reason: reason.trim(), expectedRoomId: stay.room.id, expectedStatus: stay.status,
      }) || {};
      const saved = data?.reservation;
      if (data?.ok !== true || saved?.id !== stay.id || saved.businessProfileId !== businessId ||
          saved.status !== stay.status || saved.serviceItemId !== newRoomId) {
        throw Object.assign(new Error('Move unconfirmed. Check the room assignment before trying again.'), { code: 'BOOKING_CHANGED' });
      }
      return target.roomNumber;
    },
    onSuccess: (number) => {
      toast.go(`${guestOf(stay) || 'The guest'} is moved to room ${number}`);
      setNewRoomId(''); setReason(''); setMoveError(null); onMoved();
    },
    onError: (error) => {
      const message = error.message || 'The move was refused.';
      setMoveError(message);
      toast.stop(message);
      if (error.code === 'BOOKING_CHANGED') onMoved();
      else onRoomsStale?.();
    },
  });
  return (
    <Dialog open={!!stay} onClose={close} title="Move to another room" width={440}>
      {stay && (
        <form onSubmit={(e) => { e.preventDefault(); if (target && reason.trim() && !move.isPending) move.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="i-text">
            <strong className="i-strong">{guestOf(stay) || 'Guest'}</strong> is in {stay.room ? `room ${stay.room.roomNumber}` : 'no room yet'}. The room they leave is marked dirty.
          </div>
          <Select label="New room" value={newRoomId} onChange={(e) => { setMoveError(null); setNewRoomId(e.target.value); }} options={roomOptions(choices, 'Choose a room')} />
          <RoomsNote loading={roomsLoading} unavailable={roomsUnavailable} count={choices.length} onRetry={onRetryRooms} />
          <Input label="Reason" placeholder="e.g. AC fault, guest request" value={reason} onChange={(e) => setReason(e.target.value)} />
          {moveError && <DialogError testId="move-error">{moveError}</DialogError>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" busy={move.isPending} disabled={!target || !reason.trim()}>Move guest</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function CheckOutDialog({ stay, busy, onClose, onConfirm }) {
  const deposit = Number(stay?.depositGhs);
  return (
    <Dialog open={!!stay} onClose={onClose} title="Check out" width={440}>
      {stay && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="i-text">
            Check out <strong className="i-strong">{guestOf(stay) || 'the guest'}</strong> from {stay.room ? `room ${stay.room.roomNumber}` : 'their stay'}.
          </p>
          <dl className="i-kv">
            <dt>Stay</dt><dd>{stayLine(stay)}</dd>
            <dt>Stay price</dt><dd className="i-num">{fmtGhs(stay.amountGhs)}</dd>
            {deposit > 0 && (<><dt>Deposit</dt><dd className="i-num">{fmtGhs(stay.depositGhs)}</dd></>)}
            <dt>Payment</dt>
            <dd>{isPaidInApp(stay) ? 'Stay paid. Check room charges separately.' : 'Check the payment record and settle any balance at the desk.'}</dd>
          </dl>
          <p className="i-small">
            Checking out closes the stay, marks the room as needing cleaning and gives housekeeping a checkout clean.
            If the guest has an unpaid room bill, checkout waits until it is paid.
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
