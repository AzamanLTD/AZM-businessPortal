/**
 * Counter: walk-in tickets at the station, sold for cash on the same seat map
 * and the same seat rows as the app, so a seat is never sold twice.
 *
 * What the server does (read, not guessed: AZM-backend routes/businessOSRoutes.js
 * "RIDE: THE STATION COUNTER", services/transitCounterSaleService.js; the
 * requests are in lib/transitCounterApi.js):
 *   - every route needs 'transit.counter.sell'; the business is the caller's own
 *   - the day's departures still on sale; a trip with no cedi fare is not sellable
 *   - the seat map with taken, held and free seats and each seat's cedi fare
 *   - a cash sale is CONFIRMED at once and answers the printable ticket (reference,
 *     six-letter code, QR) and what happened to the SMS. The total the buyer was told
 *     is sent, and the server refuses (PRICE_CHANGED) rather than sell at another price
 *   - the sale takes no idempotency key: a request that got no answer may still have
 *     sold the seats, so the page says "not known" and checks before selling again
 *     (the passenger list with 'transit.manifests.view', otherwise the seat map)
 *   - a ticket is read again by its booking for a reprint, and sent by SMS again
 * The wallet hold is not offered: the counter moves no wallet money (as in the app).
 * An admin looking in may not sell: the seller recorded would be the admin.
 *
 * On a phone the same sale is taken one step to a screen (departure, seats, buyer and
 * cash) and tickets are found on a screen of their own: components/transit/PhoneCounter.jsx.
 */
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Banknote, Bus, RefreshCw, Search, Ticket } from '@/components/icons';
import {
  Button, Card, CardBody, Dialog, Empty, Input, PageHead, Select, Skel, Switch, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { useAuth } from '@/lib/AuthContext';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { Coach, CoachLegend, PhoneStep, tripLine, usePhone } from '@/components/transit/PhoneCounter';
import CounterTicket from '@/components/transit/CounterTicket';
import {
  Code, ConfirmDialog, FormProblem, LoadFailed, NoRight, Notice, SeatButton, SeatGrid, SeatLegend, SpaceCell,
} from '@/components/transit/TransitBits';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isHeld, isLost } from '@/lib/liveRead';
import { clock, ghs, serverSaid, toNum, tripStatus, useRights, when } from '@/lib/transitView';
import { counterApi } from '@/lib/transitCounterApi';
import {
  STALE_SEAT_CODES, counterSales, dayKey, findSale, gridCols, isPickable, matchTrips, pesewasText, readTicket, toPesewas,
  saleOutcome, smsText, totalPesewas,
} from '@/lib/transitCounterModel';

const LEGEND = [{ caption: 'Seats', items: [['FREE', 'Free'], ['CHOSEN', 'Chosen'], ['BOOKED', 'Sold'], ['BLOCKED', 'Held or blocked']] }];
const COLUMNS = { display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', alignItems: 'start' };
const FORM = { display: 'grid', gap: 14 };
const BLANK_BUYER = { name: '', phone: '', sms: false };

const shape = (answer, key, what) => {
  if (!answer || !Array.isArray(answer[key])) throw new Error(`The server answered ${what} in a shape this page does not know.`);
  return answer;
};

export default function TransitCounter() {
  const qc = useQueryClient();
  const { isAdminView } = useAuth();
  const { ready, can } = useRights();
  const maySell = can('transit.counter.sell');
  const mayManifest = can('transit.manifests.view');
  const live = ready && maySell && !isAdminView;

  const [date, setDate] = useState(() => dayKey());
  const [find, setFind] = useState('');
  const [tripId, setTripId] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [buyer, setBuyer] = useState(BLANK_BUYER);
  const [problem, setProblem] = useState('');
  const retrySale = useRef(null);
  const [asking, setAsking] = useState(false);       // the "take the cash first" step
  const [unknown, setUnknown] = useState(null);      // a sale with no answer: { tripId, seats, buyerName, note? }
  const [shown, setShown] = useState(null);          // { ticket, smsLine, justSold }
  const [sold, setSold] = useState([]);              // tickets sold from this page, newest first
  const [ticketFind, setTicketFind] = useState('');
  const phone = usePhone();
  const [step, setStep] = useState('trips');         // on a phone: 'trips' | 'seats' | 'buyer' | 'find'
  const [findTripId, setFindTripId] = useState(null); // on a phone: whose tickets are looked through, apart from the sale

  const setupQ = useQuery({ ...ASK_NOW, queryKey: ['counter-setup'], queryFn: counterApi.setup, enabled: live });
  const smsReady = setupQ.data?.sms?.available === true;

  const tripsQ = useQuery({
    ...ASK_NOW,
    queryKey: ['counter-trips', date],
    queryFn: async () => shape(await counterApi.trips(date), 'trips', 'the day\'s departures').trips,
    enabled: live && /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const trips = isLost(tripsQ) ? [] : tripsQ.data || [];
  const trip = trips.find((t) => t.id === tripId) || null;

  const seatsQ = useQuery({
    ...ASK_NOW,
    queryKey: ['counter-seats', tripId],
    queryFn: async () => shape(await counterApi.seats(tripId), 'seats', 'the seat map'),
    enabled: live && Boolean(tripId),
    staleTime: 0,
    refetchInterval: 30000,
  });
  const seats = isLost(seatsQ) ? [] : seatsQ.data?.seats || [];
  const saleBlocked = tripsQ.isError || seatsQ.isError;
  const held = isHeld(tripsQ) || isHeld(seatsQ);
  const seatById = new Map(seats.map((s) => [s.seatId, s]));
  // A seat chosen and then sold or held by someone else (the map is read again) drops out, and says so.
  const lost = seatsQ.data ? chosen.filter((id) => !isPickable(seatById.get(id))) : [];
  const picked = chosen.filter((id) => !lost.includes(id));
  const total = picked.length ? totalPesewas(seats, picked) : null;

  // Looking for a ticket on a phone never changes the departure being sold.
  const listTripId = phone && step === 'find' ? findTripId ?? tripId : tripId;
  const listTrip = trips.find((t) => t.id === listTripId) || null;
  const manifestQ = useQuery({
    ...ASK_NOW,
    queryKey: ['counter-manifest', listTripId],
    queryFn: () => counterApi.manifest(listTripId).then((r) => r?.manifest || null),
    enabled: live && Boolean(listTripId) && mayManifest,
  });
  const tripSales = counterSales(manifestQ.data);

  const refreshSeats = () => {
    qc.invalidateQueries({ queryKey: ['counter-seats', tripId] });
    qc.invalidateQueries({ queryKey: ['counter-trips'] });
    qc.invalidateQueries({ queryKey: ['counter-manifest', tripId] });
  };

  const pickTrip = (t) => {
    if (unknown) return;
    setTripId(t.id);
    setChosen([]);
    setProblem('');
  };
  const changeDay = (e) => {
    setDate(e.target.value);
    setFindTripId(null);
    if (!unknown) { setTripId(null); setChosen([]); }
  };
  const toggleSeat = (id) => {
    setProblem('');
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  };

  const showTicket = (rawTicket, sms, justSold = false) => {
    const t = readTicket(rawTicket);
    if (!t) { toast.stop('The server sent the ticket in a shape this page does not know.'); return; }
    setShown({ ticket: t, smsLine: smsText(sms), justSold });
  };
  const remember = (t) => setSold((list) => [{ bookingId: t.bookingId, bookingRef: t.bookingRef, buyerName: t.buyerName, seats: t.seats.map((s) => s.seatId), origin: t.origin, destination: t.destination }, ...list.filter((x) => x.bookingId !== t.bookingId)]);

  const loadTicket = useMutation({
    ...SEND_NOW,
    mutationFn: (bookingId) => counterApi.ticket(bookingId),
    onSuccess: (answer, bookingId) => {
      if (answer?.success !== true || answer?.ticket?.bookingId !== bookingId) {
        toast.stop('The ticket could not be confirmed. Read it again.');
        return;
      }
      showTicket(answer?.ticket, null);
      const t = readTicket(answer?.ticket);
      if (t) remember(t);
    },
    onError: (e) => toast.stop(serverSaid(e, 'The ticket could not be loaded.')),
  });

  const sell = useMutation({
    ...SEND_NOW,
    mutationFn: (body) => counterApi.sell(body),
    onSuccess: (answer, body) => {
      setAsking(false);
      const t = readTicket(answer?.ticket);
      const booking = answer?.booking;
      if (answer?.success !== true || booking?.status !== 'CONFIRMED'
          || !t || t.status !== 'CONFIRMED' || t.bookingId !== booking.id || t.bookingRef !== booking.bookingRef
          || toPesewas(t.totalGhs) !== toPesewas(body.expectedTotalGhs)
          || JSON.stringify(t.seats.map((s) => s.seatId).sort()) !== JSON.stringify([...body.seatIds].sort())) {
        setUnknown({ tripId: body.tripId, seats: body.seatIds, buyerName: body.buyerName });
        refreshSeats();
        return;
      }
      remember(t);
      showTicket(answer.ticket, answer.sms, true);
      setChosen([]);
      setBuyer(BLANK_BUYER);
      setStep('seats');
      refreshSeats();
    },
    onError: (e, body) => {
      setAsking(false);
      if (saleOutcome(e) === 'refused') {
        setProblem(serverSaid(e, 'The sale was refused.'));
        if (STALE_SEAT_CODES.includes(e?.code)) refreshSeats();
        return;
      }
      setUnknown({ tripId: body.tripId, seats: body.seatIds, buyerName: body.buyerName });
      refreshSeats();
    },
  });

  // After a sale with no answer: was it sold? The passenger list says for certain; without it,
  // the seat map can still say "not sold" (the seats are all free again).
  const check = useMutation({
    ...SEND_NOW,
    mutationFn: async (u) => {
      if (mayManifest) {
        const m = await counterApi.manifest(u.tripId);
        const found = findSale(m?.manifest, { seats: u.seats, buyerName: u.buyerName });
        if (found) return { found };
      }
      const s = await counterApi.seats(u.tripId);
      const map = new Map((s?.seats || []).map((x) => [x.seatId, x]));
      const allFree = u.seats.every((id) => isPickable(map.get(id)));
      return { allFree };
    },
    onSuccess: (out, u) => {
      refreshSeats();
      if (out.found) {
        setUnknown(null);
        toast.go('The sale did go through');
        loadTicket.mutate(out.found.id);
        setChosen([]);
        setBuyer(BLANK_BUYER);
        setStep('seats');
        return;
      }
      if (out.allFree) {
        setUnknown(null);
        toast.neutral('No sale was recorded. You can sell these seats now.');
        return;
      }
      setUnknown({ ...u, note: mayManifest
        ? 'No sale for this buyer and these seats is on the passenger list, but some of the seats now show as taken. Check with the buyer before taking cash again.'
        : 'Some of these seats now show as taken, so the sale may have gone through. Ask someone who can see the passenger list to check before taking cash again.' });
    },
    onError: (e) => toast.stop(serverSaid(e, 'The check could not be made. Try again.')),
  });

  const resend = useMutation({
    ...SEND_NOW,
    mutationFn: (bookingId) => counterApi.resendSms(bookingId),
    onSuccess: (answer) => setShown((s) => (s ? { ...s, smsLine: smsText(answer?.sms) || 'The server did not say what happened to the SMS.' } : s)),
    onError: (e) => toast.stop(serverSaid(e, 'The SMS could not be sent.')),
  });

  const askToSell = (e) => {
    e.preventDefault();
    setProblem('');
    if (saleBlocked) return;
    if (!trip) { setProblem('Choose the departure first.'); return; }
    if (!picked.length) { setProblem('Pick at least one free seat.'); return; }
    if (total === null) { setProblem('A chosen seat has no cedi fare, so it cannot be sold here.'); return; }
    if (!buyer.name.trim()) { setProblem("Enter the buyer's name: it is printed on the ticket."); return; }
    if (buyer.sms && !buyer.phone.trim()) { setProblem('Enter a phone number to send the ticket by SMS.'); return; }
    setAsking({ tripId: trip.id, seats: picked.join(','), total });
  };
  const doSell = () => {
    if (sell.isPending) return;
    if (saleBlocked) {
      setAsking(false);
      setProblem('The seats could not be read again just now. Read them again before taking the cash.');
      return;
    }
    if (!trip || trip.id !== asking.tripId || picked.join(',') !== asking.seats || total !== asking.total) {
      setAsking(false);
      setProblem('The seats or fare changed. Check the new total with the buyer before selling.');
      return;
    }
    sell.mutate({
      tripId: trip.id,
      seatIds: picked,
      buyerName: buyer.name.trim(),
      ...(buyer.phone.trim() ? { buyerPhone: buyer.phone.trim() } : {}),
      ...(smsReady && buyer.sms ? { sendSms: true } : {}),
      expectedTotalGhs: pesewasText(total),
    });
  };

  // ── what is shown ───────────────────────────────────────────────────────
  if (isAdminView) {
    return (
      <div>
        <PageHead title="Ticket counter" lede="Walk-in tickets sold for cash at the station." />
        <OwnerOnlyRefusal label="Selling at the counter" testId="counter-owner-only" />
      </div>
    );
  }

  const seatWord = (cell, on) => (on ? 'chosen' : isPickable(cell) ? `free, ${ghs(cell.fareGhs)}` : cell.status === 'OCCUPIED' ? 'sold' : cell.status === 'HELD' ? 'held by someone paying' : 'blocked');
  const staleMark = (style) => (
    <OutOfDate retryRef={retrySale} query={[tripsQ, seatsQ]} subject={isHeld(seatsQ) ? (isHeld(tripsQ) ? 'Departures and seats' : 'The seat map') : 'Departures'} style={style}>
      {trip && (isHeld(seatsQ) ? 'Selling waits until the seats are read again.' : 'Refresh departures before taking cash.')}
    </OutOfDate>
  );
  const lostNotice = () => lost.length > 0 && (
    <Notice tone="hold" icon={AlertTriangle} role="status">
      Seat{lost.length > 1 ? 's' : ''} {lost.join(', ')} {lost.length > 1 ? 'were' : 'was'} just taken and {lost.length > 1 ? 'are' : 'is'} no longer chosen.
    </Notice>
  );

  // What stands in place of the departures, or null when there are some to show.
  const noTrips = () => {
    if (!ready) return <Skel style={{ height: 180 }} />;
    if (isLost(tripsQ)) return <Card><LoadFailed query={tripsQ} subject="the day's departures" unavailable /></Card>;
    if (tripsQ.isLoading) return <Skel style={{ height: 180 }} />;
    if (trips.length === 0) return <Card><Empty icon={Bus} title="Nothing on sale that day" body="Departures that have not left yet, and are not cancelled, are listed here." /></Card>;
    return null;
  };

  const tripList = () => {
    const instead = noTrips();
    if (instead) return instead;
    const shownTrips = matchTrips(trips, find);
    return (
      <Card>
        {staleMark({ margin: 12 })}
        <div role="list" aria-label="Departures" data-testid="counter-trips">
          {shownTrips.length === 0 && <p className="i-small" style={{ margin: 0, padding: '14px 20px' }}>No departure matches "{find.trim()}".</p>}
          {shownTrips.map((t) => {
            const on = t.id === tripId;
            const status = tripStatus(t.status);
            const left = toNum(t.availableSeats);
            const cap = toNum(t.capacity);
            return (
              <div role="listitem" key={t.id} style={{ borderBottom: '1px solid var(--line)' }}>
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={Boolean(unknown) && !on}
                  onClick={() => pickTrip(t)}
                  style={{
                    display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, width: '100%', minHeight: 48, padding: '12px 20px', textAlign: 'left',
                    background: on ? 'var(--surface-sunk)' : 'transparent', border: 0, cursor: 'pointer', color: 'inherit', font: 'inherit',
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span className="i-strong" style={{ display: 'block' }}>{when(t.departureAt)} · {t.origin} to {t.destination}</span>
                    <span className="i-small" style={{ display: 'block' }}>
                      {t.routeName || 'Unnamed route'}{t.vehicle?.licensePlate ? ` · ${t.vehicle.licensePlate}` : ''} · {left ?? '—'}{cap ? ` of ${cap}` : ''} seats left
                    </span>
                  </span>
                  <span style={{ display: 'grid', justifyItems: 'end', gap: 4 }}>
                    <span className="i-num">{t.sellable ? ghs(t.fareGhs) : '—'}</span>
                    {t.sellable ? <Tag tone={status.tone}>{status.label}</Tag> : <Tag tone="hold">No cedi fare</Tag>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </Card>
    );
  };

  // What stands in place of the seat map, or null when there are seats to show.
  const noSeats = () => {
    if (!trip) return <Card><Empty icon={Ticket} title="Choose a departure" body="Choose a trip to see available seats and fares." /></Card>;
    if (!trip.sellable) return <Notice tone="hold" icon={AlertTriangle} title="This trip has no cedi fare">Set a cedi fare on the trip before selling it at the counter.</Notice>;
    if (isLost(seatsQ)) return <Card><LoadFailed query={seatsQ} subject="the seat map" /></Card>;
    if (seatsQ.isLoading) return <Skel style={{ height: 260 }} />;
    if (!seats.some((s) => s.status !== 'SPACE')) return <Card><Empty icon={Ticket} title="This coach has no seat map" body="Draw its seats under Vehicles before selling seats here." /></Card>;
    return null;
  };

  const seatMap = () => {
    const instead = noSeats();
    if (instead) return instead;
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <SeatLegend groups={LEGEND} />
          {!held && <Button style={{ minHeight: 48 }} size="sm" variant="ghost" icon={RefreshCw} busy={seatsQ.isFetching} onClick={refreshSeats}>Read the seats again</Button>}
        </div>
        <SeatGrid size={48}
          cells={seats}
          cols={gridCols(seats)}
          renderCell={(cell) => {
            if (cell.status === 'SPACE') return <SpaceCell />;
            const on = picked.includes(cell.seatId);
            const free = isPickable(cell);
            const word = seatWord(cell, on);
            return (
              <SeatButton size={48} pressed={on}
                cell={cell}
                paint={on ? 'CHOSEN' : free ? 'FREE' : cell.status === 'OCCUPIED' ? 'BOOKED' : 'BLOCKED'}
                title={`Seat ${cell.seatId}: ${word}`}
                disabled={!free || Boolean(unknown)}
                onClick={free && !unknown ? () => toggleSeat(cell.seatId) : undefined}
              />
            );
          }}
        />
        <p className="i-small" style={{ margin: 0 }} data-testid="counter-seats-left">
          {toNum(seatsQ.data?.availableCount) ?? '—'} of {toNum(seatsQ.data?.totalSeats) ?? '—'} seats free, as the server counts them.
        </p>
        {lostNotice()}
      </div>
    );
  };

  const buyerFields = () => (
    <>
      <Input label="Buyer's name" placeholder="Ama Mensah" maxLength={120} value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} />
      <Input label="Phone (optional)" type="tel" inputMode="tel" placeholder="024 123 4567" maxLength={32} value={buyer.phone} onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })} />
      {smsReady && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Switch checked={buyer.sms} onChange={(v) => setBuyer({ ...buyer, sms: v })} label="Send the ticket by SMS" />
          <span className="i-text">Send the ticket by SMS</span>
        </div>
      )}
    </>
  );

  const saleForm = () => (
    <form onSubmit={askToSell} style={FORM} data-testid="counter-sale">
      {problem && <FormProblem>{problem}</FormProblem>}
      <div className="i-text" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <span>{picked.length ? `Seat${picked.length > 1 ? 's' : ''} ${picked.join(', ')}` : 'No seats chosen'}</span>
        <span className="i-num i-strong" data-testid="counter-total">{total === null ? '—' : ghs(pesewasText(total))}</span>
      </div>
      {buyerFields()}
      <Button type="submit" style={{ minHeight: 48 }} variant="primary" icon={Banknote} disabled={!trip || !picked.length || total === null || Boolean(unknown) || saleBlocked} busy={sell.isPending}>
        {total === null ? 'Sell for cash' : `Sell for ${ghs(pesewasText(total))} cash`}
      </Button>
    </form>
  );

  const unknownPanel = () => unknown && (
    <Notice tone="stop" icon={AlertTriangle} role="alert" title="Not known whether the sale went through">
      <p style={{ margin: '4px 0 8px' }}>
        The server did not answer the sale of seat{unknown.seats.length > 1 ? 's' : ''} {unknown.seats.join(', ')} to {unknown.buyerName}.
        It may have been sold. Do not take cash again or sell these seats until this is checked.
      </p>
      {unknown.note && <p style={{ margin: '0 0 8px' }} data-testid="counter-unknown-note">{unknown.note}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Button size="sm" variant="primary" busy={check.isPending} onClick={() => check.mutate(unknown)}>
          {mayManifest ? 'Check the passenger list' : 'Check the seats'}
        </Button>
      </div>
    </Notice>
  );

  const ticketLookup = () => {
    const q = ticketFind.trim().toLowerCase();
    const match = (x) => !q || [x.bookingRef, x.buyerName].some((v) => String(v || '').toLowerCase().includes(q));
    const fromTrip = tripSales.filter(match);
    const fromHere = sold.filter(match);
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <Input label="Reference or buyer" icon={Search} placeholder="TRN-1A2B3C4D" value={ticketFind} onChange={(e) => setTicketFind(e.target.value)} />
        <div>
          <div className="i-caption" style={{ marginBottom: 6 }}>Sold from this page</div>
          {fromHere.length === 0
            ? <p className="i-small" style={{ margin: 0 }}>{sold.length ? 'None match.' : 'Nothing sold from this page yet.'}</p>
            : <TicketRows rows={fromHere.map((x) => ({ id: x.bookingId, ref: x.bookingRef, who: x.buyerName, seats: x.seats, note: `${x.origin || '—'} to ${x.destination || '—'}` }))} busy={loadTicket.isPending} onOpen={(id) => loadTicket.mutate(id)} />}
        </div>
        <div>
          <div className="i-caption" style={{ marginBottom: 6 }}>Counter tickets on the chosen departure</div>
          {listTrip && mayManifest && <OutOfDate query={manifestQ} subject="The passenger list" />}
          {!listTrip ? <p className="i-small" style={{ margin: 0 }}>Choose a departure to see its counter tickets.</p>
            : !mayManifest ? <p className="i-small" style={{ margin: 0 }}>Seeing every ticket on a trip needs "transit.manifests.view".</p>
              : isLost(manifestQ) ? <LoadFailed query={manifestQ} subject="the passenger list" inline />
                : manifestQ.isLoading ? <Skel style={{ height: 60 }} />
                  : fromTrip.length === 0 ? <p className="i-small" style={{ margin: 0 }}>{tripSales.length ? 'None match.' : 'No counter tickets on this departure yet.'}</p>
                    : <TicketRows rows={fromTrip.map((p) => ({ id: p.id, ref: p.bookingRef, who: p.buyerName, seats: (p.seats || []).map((s) => s.seatId), note: p.status === 'IN_PROGRESS' ? 'Boarded' : String(p.status || '').toLowerCase() }))} busy={loadTicket.isPending} onOpen={(id) => loadTicket.mutate(id)} />}
        </div>
      </div>
    );
  };

  // ── one step to a screen, on a phone ────────────────────────────────────
  const phoneTrips = () => {
    const instead = noTrips();
    const shownTrips = instead ? [] : matchTrips(trips, find);
    return (
      <PhoneStep
        name="trips"
        title="Departures"
        foot={(
          <>
            <span className="pc__sum"><small>Already sold?</small><b>Tickets</b></span>
            <Button variant="outline" icon={Search} onClick={() => { setFindTripId(null); setStep('find'); }}>Find ticket</Button>
          </>
        )}
      >
        {unknownPanel()}
        {staleMark()}
        {step !== 'trips' && !instead && (
          <Notice tone="hold" icon={AlertTriangle} role="status">The chosen departure is not on this day's list any more. Choose a departure again.</Notice>
        )}
        <div className="pc-find">
          <Input label="Day" type="date" value={date} onChange={changeDay} />
          <Input label="Find a departure" type="search" placeholder="Route or plate" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        {instead || (
          <div className="pc-trips" role="list" aria-label="Departures" data-testid="counter-trips">
            {shownTrips.length === 0 && <p className="i-small">No departure matches "{find.trim()}".</p>}
            {shownTrips.map((t) => {
              const status = tripStatus(t.status);
              const cap = toNum(t.capacity);
              return (
                <div role="listitem" key={t.id}>
                  <button
                    type="button"
                    className="pc-trip"
                    disabled={Boolean(unknown) && t.id !== tripId}
                    // Coming back to the same departure keeps the seats already chosen.
                    onClick={() => { if (t.id !== tripId) pickTrip(t); setStep('seats'); }}
                  >
                    <span className="pc-trip__time">{clock(t.departureAt)}</span>
                    <span style={{ minWidth: 0 }}>
                      <span className="pc-trip__to">{t.origin} to {t.destination}</span>
                      <span className="pc-trip__more">
                        {t.vehicle?.licensePlate ? `${t.vehicle.licensePlate} · ` : ''}{toNum(t.availableSeats) ?? '—'}{cap ? ` of ${cap}` : ''} seats left
                      </span>
                    </span>
                    <span className="pc-trip__fare">
                      {t.sellable ? ghs(t.fareGhs) : '—'}
                      {t.sellable ? <Tag tone={status.tone}>{status.label}</Tag> : <Tag tone="hold">No cedi fare</Tag>}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </PhoneStep>
    );
  };

  const changeTrip = <button type="button" className="pc__change" aria-label="Change departure" onClick={() => setStep('trips')}>Change</button>;
  const seatCount = picked.length > 3 ? `${picked.length} seats` : picked.length ? `Seat${picked.length > 1 ? 's' : ''} ${picked.join(', ')}` : 'Choose seats';

  const phoneSeats = () => {
    const instead = noSeats();
    return (
      <PhoneStep
        name="seats"
        band
        title={`${trip.origin} to ${trip.destination}`}
        lede={tripLine(trip)}
        onBack={() => setStep('trips')}
        backLabel="Back to departures"
        action={changeTrip}
        foot={!instead && (
          <>
            <span className="pc__sum" aria-live="polite">
              <small>{seatCount}</small>
              <b data-testid="counter-total">{total === null ? '—' : ghs(pesewasText(total))}</b>
            </span>
            <Button className="pc__go" disabled={!picked.length || total === null} onClick={() => setStep('buyer')}>Continue</Button>
          </>
        )}
      >
        {unknownPanel()}
        {staleMark()}
        {instead || (
          <>
            {lostNotice()}
            <div className="pc-key">
              <CoachLegend />
              {!held && <Button iconOnly variant="ghost" icon={RefreshCw} aria-label="Read the seats again" style={{ width: 48 }} busy={seatsQ.isFetching} onClick={refreshSeats} />}
            </div>
            <Coach
              key={trip.id}
              cells={seats}
              locked={Boolean(unknown)}
              onToggle={toggleSeat}
              look={(cell) => {
                const on = picked.includes(cell.seatId);
                return { kind: on ? 'chosen' : isPickable(cell) ? 'free' : cell.status === 'OCCUPIED' ? 'sold' : 'held', word: seatWord(cell, on) };
              }}
            />
            <p className="pc-note" data-testid="counter-seats-left">
              {toNum(seatsQ.data?.availableCount) ?? '—'} of {toNum(seatsQ.data?.totalSeats) ?? '—'} seats free. Seats are not kept until sold.
            </p>
          </>
        )}
      </PhoneStep>
    );
  };

  const phoneBuyer = () => (
    <PhoneStep
      name="buyer"
      band
      title={`${trip.origin} to ${trip.destination}`}
      lede={tripLine(trip)}
      onBack={() => setStep('seats')}
      backLabel="Back to seats"
      action={changeTrip}
      foot={(
        <Button type="submit" form="counter-buyer" className="pc__go pc__go--wide" icon={Banknote} disabled={!picked.length || total === null || Boolean(unknown) || saleBlocked} busy={sell.isPending}>
          {total === null ? 'Sell for cash' : `Sell for ${ghs(pesewasText(total))} cash`}
        </Button>
      )}
    >
      {unknownPanel()}
      {staleMark()}
      {problem && <FormProblem>{problem}</FormProblem>}
      {lostNotice()}
      <div className="pc-bill">
        <span>{picked.length ? `Seat${picked.length > 1 ? 's' : ''} ${picked.join(', ')}` : 'No seats chosen'}</span>
        <span data-testid="counter-total">{total === null ? '—' : ghs(pesewasText(total))}</span>
      </div>
      <form id="counter-buyer" onSubmit={askToSell} style={FORM} data-testid="counter-sale">{buyerFields()}</form>
    </PhoneStep>
  );

  const phoneFind = () => (
    <PhoneStep name="find" title="Find a ticket" onBack={() => setStep('trips')} backLabel="Back to departures">
      {unknownPanel()}
      {trips.length > 0 && (
        <Select label="Departure" value={listTrip?.id || ''} onChange={(e) => setFindTripId(e.target.value)}>
          <option value="" disabled>Choose a departure</option>
          {trips.map((t) => <option key={t.id} value={t.id}>{clock(t.departureAt)} {t.origin} to {t.destination}</option>)}
        </Select>
      )}
      {ticketLookup()}
    </PhoneStep>
  );

  // A departure that is gone from the list cannot be sold: the person is back at the departures.
  const phoneScreen = () => {
    if (step === 'find') return phoneFind();
    if (step === 'trips' || !trip) return phoneTrips();
    if (step === 'buyer' && !noSeats()) return phoneBuyer();
    return phoneSeats();
  };

  const onPhone = phone && ready && maySell;

  return (
    <div>
      {!onPhone && <PageHead title="Counter" lede="Choose a departure, sell seats for cash or reprint a ticket." />}

      {onPhone ? phoneScreen() : !ready ? <Skel style={{ height: 240 }} /> : !maySell ? <NoRight what="the counter" right="transit.counter.sell" /> : (
        <>
          {unknownPanel()}
          <div style={{ ...COLUMNS, marginTop: unknown ? 16 : 0 }}>
            <section className="i-section">
              <div className="i-section__head">
                <div>
                  <h2 className="i-h2">1. Departure</h2>
                  <p className="i-section__lede">Departures still on sale that day.</p>
                </div>
              </div>
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', marginBottom: 12 }}>
                <Input label="Day" type="date" value={date} onChange={changeDay} />
                <Input label="Find a departure" icon={Search} placeholder="Route or plate" value={find} onChange={(e) => setFind(e.target.value)} />
              </div>
              {tripList()}
            </section>

            <section className="i-section">
              <div className="i-section__head">
                <div>
                  <h2 className="i-h2">2. Seats and buyer</h2>
                  <p className="i-section__lede">{trip ? `${trip.origin} to ${trip.destination}, ${when(trip.departureAt)}` : 'Pick the seats the buyer pays for.'}</p>
                </div>
              </div>
              <div style={{ display: 'grid', gap: 20 }}>
                {seatMap()}
                {trip?.sellable && <Card><CardBody>{saleForm()}</CardBody></Card>}
              </div>
            </section>
          </div>

          <section className="i-section" style={{ marginTop: 32 }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">Find a ticket</h2>
                <p className="i-section__lede">Open a ticket sold here to reprint it or send it again.</p>
              </div>
            </div>
            <Card><CardBody>{ticketLookup()}</CardBody></Card>
          </section>
        </>
      )}

      <ConfirmDialog
        open={Boolean(asking)}
        disabled={saleBlocked || !trip}
        title={saleBlocked || !trip ? 'Do not take cash' : 'Take the cash first'}
        confirmLabel={total === null ? 'Sell' : `I have ${ghs(pesewasText(total))}: sell`}
        cancelLabel={saleBlocked || !trip ? 'Go back' : 'Not yet'}
        busy={sell.isPending}
        onClose={() => {
          setAsking(false);
          if (held) {
            retrySale.current?.focus();
            retrySale.current?.scrollIntoView?.({ block: 'center' });
          }
        }}
        onConfirm={doSell}
      >
        <p style={{ margin: 0 }}>
          <span className="i-strong">{buyer.name.trim()}</span> pays <span className="i-strong">{total === null ? '—' : ghs(pesewasText(total))}</span> cash for
          seat{picked.length > 1 ? 's' : ''} {picked.join(', ')} on {trip ? `${trip.origin} to ${trip.destination}, ${when(trip.departureAt)}` : '—'}.
        </p>
        {saleBlocked || !trip
          ? <p role="alert">The departure or seats may have changed. Read them again before taking the cash.</p>
          : <p style={{ margin: 0 }}>The sale is recorded at once and the seats are taken off the app.</p>}
      </ConfirmDialog>

      <Dialog containFocus open={Boolean(shown)} onClose={() => setShown(null)} title={shown?.justSold ? 'Sold: the ticket' : 'Ticket'} width={560}>
        {shown && (
          <CounterTicket
            onDone={() => setShown(null)}
            ticket={shown.ticket}
            smsLine={shown.smsLine}
            maySms={smsReady && shown.ticket.paidBy === 'CASH' && Boolean(shown.ticket.code)}
            smsBusy={resend.isPending}
            onSms={() => resend.mutate(shown.ticket.bookingId)}
          />
        )}
      </Dialog>
    </div>
  );
}

function TicketRows({ rows, busy, onOpen }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
      {rows.map((r) => (
        <li key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ minWidth: 0 }}>
            <Code>{r.ref || '—'}</Code> <span className="i-text">{r.who || '—'}</span>
            <span className="i-small"> · seat{r.seats.length === 1 ? '' : 's'} {r.seats.join(', ') || '—'} · {r.note}</span>
          </span>
          <Button size="sm" variant="ghost" icon={Ticket} disabled={busy} onClick={() => onOpen(r.id)} aria-label={`Open ticket ${r.ref}`}>Open</Button>
        </li>
      ))}
    </ul>
  );
}
