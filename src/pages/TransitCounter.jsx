/**
 * The station counter: an agent sells seats on the same seat map the app shows.
 *
 * What the server does (read, not guessed: AZM-backend routes/businessOSRoutes.js, "RIDE: THE
 * STATION COUNTER", services/transitCounterSaleService.js), all under transit.counter.sell:
 *   - GET  .../transit/counter/setup        { currency: 'GHS', sms: { available, adminSwitch, channelConnected } }
 *   - GET  .../transit/counter/trips?date=  { trips: [{ id, routeName, origin, destination, departureAt, status,
 *          availableSeats, capacity, fareGhs (string | null), sellable }] }: departures still on sale that day
 *   - GET  .../transit/counter/trips/:id/seats  { seats: [{ seatId, row, col, type, tier?, status:
 *          AVAILABLE | OCCUPIED | HELD | BLOCKED | SPACE, fareGhs, heldByYou?, holdExpiresAt? }] } (cedis only)
 *   - POST .../transit/counter/holds { tripId, seatIds }: hold while the buyer counts cash (one per agent per trip)
 *   - POST .../transit/counter/sales { tripId, seatIds, passengerNames, buyerName, buyerPhone, sendSms,
 *          expectedTotalGhs }: CASH. Answers { booking, ticket: { bookingRef, code, qr, ... }, sms: { status } }
 *   - POST .../transit/counter/wallet-holds { tripId, seatIds, azamanId }: held in the passenger's name;
 *          they pay from their own wallet in the app ({ hold, passenger: { azamanId, firstName } })
 * Refusals come back in the server's words with a code (SEATS_TAKEN, SEATS_HELD, PRICE_CHANGED, ...);
 * after one the seat map is read again, so the agent always picks from what is really free.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Banknote, Bus, Printer, Smartphone, Ticket, Wallet } from 'lucide-react';
import { transitOpsApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Input, PageHead, Skel, Switch, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Code, FormProblem, LoadFailed, NoRight, Notice, SeatButton, SeatGrid, SeatLegend, SpaceCell } from '@/components/transit/TransitBits';
import { clock, localDay, serverSaid, useRights, when } from '@/lib/transitView';
import { fmtGhs } from '@/lib/cedi';

const NO_PLACEHOLDER = () => undefined;
const PAIR = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' };
const CHIP = { maxWidth: '100%', height: 'auto', minHeight: 'var(--h-sm)', padding: '6px 14px', whiteSpace: 'normal', textAlign: 'left', lineHeight: 1.3 };
const CHOSEN = { ...CHIP, '--btn-bg': 'var(--accent-soft)', '--btn-hover': 'var(--accent-soft)', '--btn-line': 'var(--accent-ink)', '--btn-fg': 'var(--accent-ink)' };

const SMS_SAID = {
  QUEUED: 'The ticket is on its way by SMS.',
  OFF: 'SMS tickets are switched off for Azaman Ride. Print the ticket.',
  NOT_CONNECTED: 'Your SMS channel is not connected. Print the ticket.',
  NO_PHONE: 'No phone number was given. Print the ticket.',
  FAILED: 'The SMS could not be queued. Print the ticket.',
};

/** Cedis as the server sent them (a string like "150.00"), added up exactly in pesewas. */
export function totalGhs(seats, picked) {
  let pesewas = 0;
  for (const id of picked) {
    const s = seats.find((x) => x.seatId === id);
    const v = s && s.fareGhs != null ? Math.round(Number(s.fareGhs) * 100) : NaN;
    if (!Number.isFinite(v)) return null;
    pesewas += v;
  }
  return (pesewas / 100).toFixed(2);
}

/** How a seat looks at the counter, by what the server says it is. */
export function seatKind(seat, picked) {
  if (picked) return 'PICKED';
  switch (seat.status) {
    case 'OCCUPIED': return 'BOOKED';
    case 'HELD': return 'BLOCKED';
    case 'BLOCKED': return 'BLOCKED';
    default: return seat.tier === 'VIP' ? 'VIP' : 'STANDARD';
  }
}

export default function TransitCounter() {
  const { ready, can } = useRights();
  const mayAct = can('transit.counter.sell');
  const qc = useQueryClient();
  const [day, setDay] = useState(0);
  const [tripId, setTripId] = useState(null);
  const [picked, setPicked] = useState([]);
  const [mode, setMode] = useState('CASH');
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [names, setNames] = useState({});
  const [sendSms, setSendSms] = useState(false);
  const [azamanId, setAzamanId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [hold, setHold] = useState(null);
  const [sale, setSale] = useState(null);
  const [walletHold, setWalletHold] = useState(null);

  const date = localDay(day);
  const setupQ = useQuery({ queryKey: ['counter-setup'], queryFn: () => transitOpsApi.counterSetup(), enabled: ready && mayAct });
  const tripsQ = useQuery({ queryKey: ['counter-trips', date], queryFn: () => transitOpsApi.counterTrips(date), enabled: ready && mayAct });
  const seatsQ = useQuery({
    queryKey: ['counter-seats', tripId],
    queryFn: () => transitOpsApi.counterSeats(tripId),
    enabled: Boolean(tripId) && mayAct,
    placeholderData: NO_PLACEHOLDER,
    refetchInterval: 15000,
  });
  const trips = tripsQ.data?.trips || [];
  const trip = trips.find((t) => t.id === tripId) || null;
  const seats = seatsQ.data?.seats || [];
  const smsAvailable = Boolean(setupQ.data?.sms?.available);
  const total = useMemo(() => totalGhs(seats, picked), [seats, picked]);

  // A new trip, or a new day: nothing picked carries over.
  useEffect(() => { setPicked([]); setHold(null); setProblem(''); setNames({}); }, [tripId]);
  useEffect(() => { setTripId(null); }, [day]);

  if (!ready) return <Skel style={{ height: 240 }} />;
  if (!mayAct) return <NoRight what="the counter" right="Sell tickets at the counter" />;

  const reread = () => {
    qc.invalidateQueries({ queryKey: ['counter-seats', tripId] });
    qc.invalidateQueries({ queryKey: ['counter-trips', date] });
  };
  const toggle = (seatId) => {
    setProblem('');
    setPicked((p) => (p.includes(seatId) ? p.filter((x) => x !== seatId) : [...p, seatId]));
  };
  const refused = (err) => {
    setProblem(serverSaid(err, 'The server did not take that. Try again.'));
    if (['SEATS_TAKEN', 'SEATS_HELD', 'SEAT_MAP_CHANGED', 'TRIP_UNAVAILABLE', 'PRICE_CHANGED'].includes(err?.code)) {
      setPicked((p) => p.filter((id) => !(err.seats || []).includes(id)));
      reread();
    }
  };
  const holdSeats = async () => {
    setBusy(true); setProblem('');
    try {
      const out = await transitOpsApi.counterHold({ tripId, seatIds: picked });
      setHold(out.hold);
      toast.go(`Held for ${out.hold.minutes} minutes while the buyer pays.`);
      reread();
    } catch (err) { refused(err); } finally { setBusy(false); }
  };
  const sell = async () => {
    if (!buyerName.trim()) { setProblem("Enter the buyer's name."); return; }
    setBusy(true); setProblem('');
    try {
      const out = await transitOpsApi.counterSell({
        tripId, seatIds: picked, buyerName: buyerName.trim(), buyerPhone: buyerPhone.trim(),
        passengerNames: picked.map((id) => (names[id] || '').trim()), sendSms: smsAvailable && sendSms,
        expectedTotalGhs: total,
      });
      setSale(out);
      setPicked([]); setHold(null); setBuyerName(''); setBuyerPhone(''); setNames({}); setSendSms(false);
      reread();
    } catch (err) { refused(err); } finally { setBusy(false); }
  };
  const holdForPassenger = async () => {
    if (!azamanId.trim()) { setProblem("Enter the passenger's AZM-ID from their app."); return; }
    setBusy(true); setProblem('');
    try {
      const out = await transitOpsApi.counterWalletHold({ tripId, seatIds: picked, azamanId: azamanId.trim() });
      setWalletHold(out);
      setPicked([]); setAzamanId('');
      reread();
    } catch (err) { refused(err); } finally { setBusy(false); }
  };

  const cols = Math.max(1, ...seats.map((s) => s.col || 1));
  const free = seats.filter((s) => s.status === 'AVAILABLE').length;

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <PageHead
        title="Counter"
        lede="Sell seats at the station. The app sells from the same seat map, so a seat is never sold twice."
      >
        <Tabs value={day} onValueChange={setDay} options={[{ value: 0, label: 'Today' }, { value: 1, label: 'Tomorrow' }]} label="Day" />
      </PageHead>

      {tripsQ.isLoading ? <Skel style={{ height: 48 }} /> : tripsQ.isError ? <LoadFailed query={tripsQ} subject="the departures" /> : trips.length === 0 ? (
        <Card><Empty icon={Bus} title={day === 0 ? 'No departures left today' : 'No departures tomorrow'} body="Departures are made under Trips. Those still on sale show here." /></Card>
      ) : (
        <div role="list" aria-label="Departures" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {trips.map((t) => (
            <div key={t.id} role="listitem">
              <Button
                variant="ghost" size="sm" style={t.id === tripId ? CHOSEN : CHIP}
                aria-pressed={t.id === tripId} onClick={() => setTripId(t.id)}
              >
                {clock(t.departureAt)} · {t.origin} → {t.destination}
                {' · '}{t.sellable ? `${t.availableSeats} left · ${fmtGhs(t.fareGhs)}` : 'no cedi fare'}
              </Button>
            </div>
          ))}
        </div>
      )}

      {trip && !trip.sellable && (
        <Notice tone="hold" title="This departure has no cedi fare">Set a cedi fare on it under Trips before selling it here.</Notice>
      )}

      {trip && trip.sellable && (
        <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', alignItems: 'start' }}>
          <Card>
            <CardHead style={{ flexWrap: 'wrap' }}>
              <h3 className="i-h3">{trip.routeName || `${trip.origin} → ${trip.destination}`}</h3>
              <span className="i-small">Leaves {when(trip.departureAt)} · {free} seats free</span>
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 16 }}>
              {seatsQ.isLoading ? <Skel style={{ height: 240 }} /> : seatsQ.isError ? <LoadFailed query={seatsQ} subject="the seat map" inline /> : seats.length === 0 ? (
                <Empty icon={Bus} title="This coach has no seat map" body="Draw it under Fleet; then its seats can be sold." />
              ) : (
                <>
                  <SeatGrid
                    cells={seats}
                    cols={cols}
                    renderCell={(cell) => {
                      if (cell.status === 'SPACE') return <SpaceCell />;
                      const on = picked.includes(cell.seatId);
                      const open = cell.status === 'AVAILABLE' || cell.heldByYou;
                      const what = cell.status === 'OCCUPIED' ? 'sold' : cell.status === 'HELD' ? 'held by someone paying' : cell.status === 'BLOCKED' ? 'not for sale' : fmtGhs(cell.fareGhs);
                      return (
                        <SeatButton
                          cell={cell}
                          paint={seatKind(cell, on)}
                          onClick={open ? () => toggle(cell.seatId) : undefined}
                          disabled={!open}
                          title={`Seat ${cell.seatId}: ${what}`}
                        />
                      );
                    }}
                  />
                  <SeatLegend groups={[{ caption: 'Seats', items: [['STANDARD', 'Free'], ['PICKED', 'Picked'], ['BOOKED', 'Sold'], ['BLOCKED', 'Held or not for sale']] }]} />
                </>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHead style={{ flexWrap: 'wrap' }}>
              <h3 className="i-h3">{picked.length ? `Seat ${picked.join(', ')}` : 'Pick seats'}</h3>
              <span className="i-num" style={{ fontWeight: 600 }} data-testid="counter-total">{picked.length ? fmtGhs(total) : fmtGhs(0)}</span>
            </CardHead>
            <CardBody style={{ display: 'grid', gap: 16 }}>
              <Tabs
                value={mode}
                onValueChange={(v) => { setMode(v); setProblem(''); }}
                options={[{ value: 'CASH', label: 'Cash', icon: Banknote }, { value: 'WALLET', label: 'Azaman wallet', icon: Wallet }]}
                label="How the buyer pays"
              />
              {problem && <FormProblem>{problem}</FormProblem>}
              {mode === 'CASH' ? (
                <>
                  <div style={PAIR}>
                    <Input label="Buyer's name" value={buyerName} onChange={(e) => setBuyerName(e.target.value)} autoComplete="off" />
                    <Input label="Phone (optional)" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} inputMode="tel" placeholder="024 000 0000" />
                  </div>
                  {picked.length > 1 && (
                    <div style={PAIR}>
                      {picked.map((id) => (
                        <Input key={id} label={`Name on seat ${id} (optional)`} value={names[id] || ''} onChange={(e) => setNames((n) => ({ ...n, [id]: e.target.value }))} />
                      ))}
                    </div>
                  )}
                  {smsAvailable ? (
                    <label className="i-small" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Switch checked={sendSms} onChange={setSendSms} />
                      Also send the ticket by SMS
                    </label>
                  ) : (
                    <span className="i-small" style={{ color: 'var(--text-2)' }}>The ticket is printed. {setupQ.data?.sms?.adminSwitch ? 'Connect an SMS channel in Settings to send it by SMS too.' : ''}</span>
                  )}
                  {hold && <Notice tone="cool" icon={Ticket} title={`Seat ${hold.seatIds.join(', ')} held for you`}>Until {clock(hold.expiresAt)}. Nobody else can take them while the buyer pays.</Notice>}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
                    <Button variant="ghost" onClick={holdSeats} disabled={!picked.length || busy}>Hold while they pay</Button>
                    <Button onClick={sell} busy={busy} disabled={!picked.length || total == null}>
                      {picked.length ? `Cash received: ${fmtGhs(total)}` : 'Cash received'}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <span className="i-small" style={{ color: 'var(--text-2)' }}>
                    The seats are held in the passenger&apos;s name. They pay from their own wallet in the Azaman app and get their pass there. You never move their money.
                  </span>
                  <Input label="Passenger's AZM-ID" value={azamanId} onChange={(e) => setAzamanId(e.target.value)} placeholder="AZM-000000000" autoComplete="off" />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button icon={Smartphone} onClick={holdForPassenger} busy={busy} disabled={!picked.length}>Hold for them to pay in the app</Button>
                  </div>
                </>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      <TicketDialog sale={sale} onClose={() => setSale(null)} />
      <Dialog open={Boolean(walletHold)} onClose={() => setWalletHold(null)} title="Held for the passenger" width={420}>
        {walletHold && (
          <div style={{ display: 'grid', gap: 12 }}>
            <p className="i-text">
              Seat {walletHold.hold.seatIds.join(', ')} {walletHold.hold.seatIds.length > 1 ? 'are' : 'is'} held for {walletHold.passenger.firstName || 'the passenger'} (<Code>{walletHold.passenger.azamanId}</Code>) for {walletHold.hold.minutes} minutes.
            </p>
            <p className="i-small" style={{ color: 'var(--text-2)' }}>They have been told in the app. When they pay, the booking shows under Manifests as a counter sale.</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={() => setWalletHold(null)}>Done</Button></div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

/** The ticket, to print: the trip, the seats, the code and its QR, and whether an SMS went. */
export function TicketDialog({ sale, onClose }) {
  const t = sale?.ticket;
  return (
    <Dialog open={Boolean(t)} onClose={onClose} title="Ticket sold" width={420}>
      {t && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="counter-ticket" data-testid="counter-ticket" style={{ display: 'grid', gap: 10, padding: 16, border: '1px dashed var(--line-firm)', borderRadius: 'var(--r3)', background: 'var(--surface)' }}>
            <div className="i-caption">{t.businessName || 'Azaman Ride'}</div>
            <div className="i-h3">{t.origin} → {t.destination}</div>
            <div className="i-small">Leaves {when(t.departureAt)}</div>
            <div className="i-small">Seat {t.seats.map((s) => (s.passengerName ? `${s.seatId} (${s.passengerName})` : s.seatId)).join(', ')}</div>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ background: '#fff', padding: 8, borderRadius: 'var(--r2)', lineHeight: 0 }}>
                <QRCodeSVG value={t.qr} size={112} level="M" />
              </div>
              <div style={{ display: 'grid', gap: 4 }}>
                <span className="i-caption">Ticket code</span>
                <span className="i-code" style={{ fontSize: 22, letterSpacing: '0.12em', color: 'var(--text)' }}>{t.code}</span>
                <Code>{t.bookingRef}</Code>
                <span className="i-num" style={{ fontWeight: 600 }}>{fmtGhs(t.totalGhs)} · Cash</span>
              </div>
            </div>
            {t.buyerName && <div className="i-small">Sold to {t.buyerName}</div>}
          </div>
          {sale.sms && sale.sms.status !== 'NOT_ASKED' && (
            <Notice tone={sale.sms.status === 'QUEUED' ? 'go' : 'hold'}>{SMS_SAID[sale.sms.status] || 'The SMS was not sent. Print the ticket.'}</Notice>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={onClose}>Next buyer</Button>
            <Button icon={Printer} onClick={() => window.print()}>Print ticket</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
