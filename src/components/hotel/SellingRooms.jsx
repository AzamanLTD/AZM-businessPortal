/**
 * How this hotel sells its rooms. Each hotel decides for itself:
 *
 *   - whether it has a weekend price, and which nights it calls the weekend;
 *   - whether it sells rooms for the day (the guest comes and leaves the same
 *     day) beside the night, and between which hours;
 *   - its check-in and check-out times;
 *   - what each kind of room costs for a night, a weekend night and the day.
 *
 * Nothing is on until the hotel turns it on, and guests see only what the
 * hotel sells. The server keeps the prices when a switch is turned off, so
 * turning it on again brings them back. It refuses to sell the day before the
 * hours are known, and its own words say what is missing.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { hotelOpsApi } from '@/lib/marketplaceApi';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { toast } from '@/lib/toast';
import { Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, Skel, Switch } from '@/components/instrument';
import { BedDouble } from '@/components/icons';
import { WEEK, cediAmount, dayAndNightFit, loadFailure, readHotelSettings, roomTypeLabel, typePrice } from '@/lib/hotelModel';
import { fmtGhs } from '@/lib/cedi';

const SETTINGS_KEY = ['hotelSettings'];

/** The hotel's own choices, shared by the Rooms page and the front desk. */
export function useHotelSettings(enabled) {
  return useQuery({
    ...ASK_NOW,
    queryKey: SETTINGS_KEY,
    queryFn: async () => readHotelSettings(await hotelOpsApi.settings()),
    enabled,
  });
}

const COLUMN = { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 620 };
const PAIR = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, maxWidth: 380 };
const KINDS = [
  { kind: 'NIGHT', field: 'basePriceGhs', label: 'A night', title: 'Price for a night' },
  { kind: 'WEEKEND', field: 'weekendPriceGhs', label: 'A weekend night', title: 'Price for a weekend night' },
  { kind: 'DAY', field: 'dayPriceGhs', label: 'The day', title: 'Price for the day' },
];

export default function SellingRooms({ query, rooms, roomsReady, canPrice }) {
  const client = useQueryClient();
  const settings = query.data;
  const [priceFor, setPriceFor] = useState(null);     // { roomType, kind }

  const save = useMutation({
    ...SEND_NOW,
    mutationFn: async ({ change }) => readHotelSettings(await hotelOpsApi.saveSettings(change)),
    onSuccess: (now, { said }) => {
      client.setQueryData(SETTINGS_KEY, now);
      client.invalidateQueries({ queryKey: ['hotelRateCalendar'] });
      toast.go(said);
    },
    onError: (error) => toast.stop(error.message || 'It was not saved.'),
  });

  if (query.isLoading || (!settings && !isLost(query))) return <Skel className="h-72" />;
  if (isLost(query)) {
    const failure = loadFailure(query.error, { what: 'how the hotel sells its rooms', right: 'the rates right (Manage rate calendar)' });
    return <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={failure.refused ? undefined : () => query.refetch()} /></CardBody></Card>;
  }

  const stale = query.isError;
  const send = (change, said) => save.mutate({ change, said });
  return (
    <div className="i-stack" data-testid="selling-rooms">
      <OutOfDate query={query} subject="How the hotel sells its rooms">Nothing can be changed until it is read again.</OutOfDate>
      <TimesCard settings={settings} busy={save.isPending || stale} onSave={send} />
      <WeekendCard settings={settings} busy={save.isPending || stale} onSave={send} />
      <DayCard settings={settings} busy={save.isPending || stale} onSave={send} />
      <PricesCard settings={settings} rooms={rooms} ready={roomsReady} canPrice={canPrice && !stale} onPrice={setPriceFor} />
      <PriceDialog price={priceFor} rooms={rooms} onClose={() => setPriceFor(null)}
        onDone={() => { client.invalidateQueries({ queryKey: ['hotelRooms'] }); client.invalidateQueries({ queryKey: ['hotelRack'] }); client.invalidateQueries({ queryKey: ['hotelRateCalendar'] }); }} />
    </div>
  );
}

// ── The hotel's choices ──────────────────────────────────────────────────────

function TimesCard({ settings, busy, onSave }) {
  const [inAt, setInAt] = useState('');
  const [outAt, setOutAt] = useState('');
  useEffect(() => { setInAt(settings.checkInTime || ''); setOutAt(settings.checkOutTime || ''); }, [settings.checkInTime, settings.checkOutTime]);
  const changed = inAt !== (settings.checkInTime || '') || outAt !== (settings.checkOutTime || '');
  return (
    <Card>
      <CardHead>Check-in and check-out</CardHead>
      <CardBody>
        <div style={COLUMN}>
          <p className="i-text">When a guest staying the night may come in, and when they leave on the last day.</p>
          <div style={PAIR}>
            <Input label="Check-in from" type="time" value={inAt} onChange={(e) => setInAt(e.target.value)} />
            <Input label="Check-out until" type="time" value={outAt} onChange={(e) => setOutAt(e.target.value)} />
          </div>
          {changed && (
            <div><Button variant="primary" size="sm" disabled={busy} onClick={() => onSave({ checkInTime: inAt || null, checkOutTime: outAt || null }, 'Times saved')}>Save the times</Button></div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

function SwitchLine({ on, busy, label, onChange, children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
      <div style={{ minWidth: 0 }}>
        <div className="i-strong">{label}</div>
        <p className="i-text" style={{ marginTop: 2 }}>{children}</p>
      </div>
      <Switch checked={on} disabled={busy} label={label} onChange={onChange} />
    </div>
  );
}

function WeekendCard({ settings, busy, onSave }) {
  const [nights, setNights] = useState(settings.weekendNights);
  useEffect(() => { setNights(settings.weekendNights); }, [settings.weekendNights]);
  const same = nights.length === settings.weekendNights.length && nights.every((n) => settings.weekendNights.includes(n));
  return (
    <Card data-testid="weekend-choice">
      <CardBody>
        <div style={COLUMN}>
          <SwitchLine on={settings.weekendPriceOn} busy={busy} label="Weekend nights have their own price"
            onChange={(next) => onSave({ weekendPriceOn: next }, next ? 'Weekend price is on' : 'Weekend price is off. The prices are kept.')}>
            {settings.weekendPriceOn ? 'These nights cost the weekend price of the room.' : 'Off: every night costs the same.'}
          </SwitchLine>
          {settings.weekendPriceOn && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Weekend nights">
                {WEEK.map((name, day) => {
                  const on = nights.includes(day);
                  return (
                    <Button key={name} type="button" size="sm" aria-pressed={on} variant={on ? 'primary' : undefined} disabled={busy}
                      aria-label={`${name} night`} onClick={() => setNights(on ? nights.filter((n) => n !== day) : [...nights, day])}>
                      {name.slice(0, 3)}
                    </Button>
                  );
                })}
              </div>
              {!same && (
                nights.length === 0
                  ? <p className="i-small" role="alert" style={{ color: 'var(--stop)' }}>Choose at least one night, or turn the weekend price off.</p>
                  : <div><Button variant="primary" size="sm" disabled={busy} onClick={() => onSave({ weekendNights: [...nights].sort((a, b) => a - b) }, 'Weekend nights saved')}>Save the nights</Button></div>
              )}
            </>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

function DayCard({ settings, busy, onSave }) {
  // Turning it on opens the hours first: the server sells no day without them.
  const [opening, setOpening] = useState(false);
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  useEffect(() => {
    setFrom(settings.dayStayFrom || ''); setUntil(settings.dayStayUntil || '');
    if (settings.dayStayOn) setOpening(false);
  }, [settings.dayStayFrom, settings.dayStayUntil, settings.dayStayOn]);
  const changed = from !== (settings.dayStayFrom || '') || until !== (settings.dayStayUntil || '');
  const backwards = Boolean(from && until && from >= until);
  const timesMissing = !settings.checkInTime || !settings.checkOutTime;
  const fit = dayAndNightFit({ ...settings, dayStayFrom: from, dayStayUntil: until });
  const showing = settings.dayStayOn || opening;
  return (
    <Card data-testid="day-choice">
      <CardBody>
        <div style={COLUMN}>
          <SwitchLine on={showing} busy={busy} label="Rooms can be taken for the day"
            onChange={(next) => {
              if (next) { setOpening(true); return; }
              setOpening(false);
              if (settings.dayStayOn) onSave({ dayStayOn: false }, 'Rooms are no longer sold for the day. The prices are kept.');
            }}>
            {settings.dayStayOn ? 'A guest can come and leave the same day, at the day price. The same room can be let again that night.'
              : 'Off: rooms are let for the night only.'}
          </SwitchLine>
          {showing && (
            <>
              <div style={PAIR}>
                <Input label="The day starts at" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
                <Input label="The day ends at" type="time" value={until} onChange={(e) => setUntil(e.target.value)} />
              </div>
              {backwards && <p className="i-small" role="alert" style={{ color: 'var(--stop)' }}>The day must end later than it starts.</p>}
              {!settings.dayStayOn && timesMissing && <p className="i-small">Save your check-in and check-out times above first.</p>}
              {!backwards && fit && (!fit.beforeNight || !fit.afterNight) && (
                <p className="i-small" data-testid="day-night-clash" style={{ color: 'var(--hold)' }}>
                  {!fit.beforeNight
                    ? `The day ends after your check-in time (${settings.checkInTime}), so a room let for the day cannot also be let that night.`
                    : `The day starts before your check-out time (${settings.checkOutTime}), so a room cannot be let for the day on the morning a guest leaves it.`}
                </p>
              )}
              {!settings.dayStayOn ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="primary" size="sm" disabled={busy || !from || !until || backwards || timesMissing}
                    onClick={() => onSave({ dayStayOn: true, dayStayFrom: from, dayStayUntil: until }, 'Rooms can now be taken for the day. Set the prices below.')}>
                    Start selling the day
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setOpening(false)}>Not now</Button>
                </div>
              ) : changed && (
                <div><Button variant="primary" size="sm" disabled={busy || !from || !until || backwards}
                  onClick={() => onSave({ dayStayFrom: from, dayStayUntil: until }, 'Hours saved. Bookings already made keep theirs.')}>Save the hours</Button></div>
              )}
            </>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

// ── What each kind of room costs ─────────────────────────────────────────────

function PricesCard({ settings, rooms, ready, canPrice, onPrice }) {
  const kinds = KINDS.filter((k) => k.kind === 'NIGHT' || (k.kind === 'WEEKEND' ? settings.weekendPriceOn : settings.dayStayOn));
  const types = [...new Set(rooms.map((r) => r.roomType))];
  return (
    <Card style={{ minWidth: 0 }}>
      <CardHead>Prices</CardHead>
      {!ready ? (
        <CardBody><p className="i-small">The prices show here once the rooms are loaded.</p></CardBody>
      ) : types.length === 0 ? (
        <Empty icon={BedDouble} title="No rooms to price" body="Add rooms first and their types appear here." />
      ) : (
        <div className="i-table-wrap">
          <table className="i-table" data-testid="type-prices" style={{ minWidth: 200 + kinds.length * 150 }}>
            <thead><tr><th>Room type</th>{kinds.map((k) => <th key={k.kind} data-numeric>{k.label}</th>)}</tr></thead>
            <tbody>
              {types.map((roomType) => (
                <tr key={roomType}>
                  <td><span className="i-strong">{roomTypeLabel(roomType)}</span></td>
                  {kinds.map((k) => {
                    const price = typePrice(rooms, roomType, k.field);
                    // A weekend night without its own price costs what a night does; a room without a day price is not sold for the day.
                    const words = price.mixed ? 'Differs by room' : price.value != null ? fmtGhs(price.value)
                      : k.kind === 'WEEKEND' ? 'As a night' : k.kind === 'DAY' ? 'Not sold' : '—';
                    return (
                      <td key={k.kind} data-numeric>
                        {canPrice ? (
                          <Button size="sm" variant="ghost" aria-label={`${roomTypeLabel(roomType)}, ${k.label.toLowerCase()}: ${words}. Change`} onClick={() => onPrice({ roomType, ...k, now: price })}>{words}</Button>
                        ) : words}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function PriceDialog({ price, rooms, onClose, onDone }) {
  const [text, setText] = useState('');
  useEffect(() => { if (price) setText(price.now.value == null ? '' : String(price.now.value)); }, [price]);
  const count = price ? rooms.filter((r) => r.roomType === price.roomType).length : 0;
  const save = useMutation({
    ...SEND_NOW,
    mutationFn: (clear) => hotelOpsApi.setRoomPrice({ kind: price.kind, roomType: price.roomType, ...(clear ? { clear: true } : { priceGhs: cediAmount(text) }) }),
    onSuccess: (answer) => {
      const changed = Number(answer?.data?.count);
      toast.go(Number.isFinite(changed) ? `Price saved for ${changed} room${changed === 1 ? '' : 's'}` : 'Price saved');
      onDone(); onClose();
    },
    onError: (error) => toast.stop(error.message || 'The price was not saved.'),
  });
  const valid = cediAmount(text) !== null;
  const canClear = price && price.kind !== 'NIGHT' && (price.now.mixed || price.now.value != null);
  return (
    <Dialog open={!!price} onClose={onClose} title={price?.title || 'Price'} width={420}>
      {price && (
        <form onSubmit={(e) => { e.preventDefault(); if (valid && !save.isPending) save.mutate(false); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="i-small">
            {roomTypeLabel(price.roomType)} · {count} room{count === 1 ? '' : 's'}.
            {price.now.mixed ? ' They have different prices now: this gives all of them the same one.' : ''}
          </p>
          <Input label="Price (GH₵)" type="number" step="0.01" min={0} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
            {canClear ? (
              <Button type="button" variant="ghost" busy={save.isPending} onClick={() => save.mutate(true)}>{price.kind === 'DAY' ? 'Do not sell for the day' : 'Same as a night'}</Button>
            ) : <span />}
            <div style={{ display: 'flex', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" busy={save.isPending} disabled={!valid}>Save price</Button>
            </div>
          </div>
        </form>
      )}
    </Dialog>
  );
}
