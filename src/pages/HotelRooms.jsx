/**
 * Rooms: the hotel's rooms, their status and rates.
 *
 * Built on what the server does today:
 *   - the rooms are GET .../hotel/rooms ({ rooms }); a room's nightly rates
 *     are `basePriceGhs` and `weekendPriceGhs`, in cedis (null when not set).
 *     A room made before cedi rates may still carry an older USDC rate
 *     (`basePriceUsdc`, 0 when never set): it is shown converted, marked "≈",
 *     until a cedi rate replaces it, and it is never edited here;
 *   - a room's status is changed on its own route; the server refuses OCCUPIED
 *     by hand (check-in, walk-in and room moves set it) and refuses AVAILABLE
 *     while a checked-in stay holds the room; the room's details are saved on
 *     another route that refuses a body carrying `status`;
 *   - adding one room takes number, floor, type, capacity, the cedi rate and
 *     amenities; bed set-up, the weekend cedi rate and notes are saved after,
 *     by Manage (an empty weekend rate is sent as null, which clears it);
 *   - a block keeps guests from booking the room for those dates (it does not
 *     change the room's status);
 *   - the rate calendar is { data: { roomTypes, calendar: [{ date, isWeekend,
 *     cells: { TYPE: { priceGhs, price, hasOverride, overrideNote, overrideId } } }] } }
 *     for the next 14 days, for people with the rates right. `priceGhs` is the
 *     night's cedi price by the booking rule (a custom night's own cedi
 *     price, else the weekend or base cedi rate), null when there is none; a
 *     custom night is saved with `priceGhs`.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, BedDouble, CheckCircle2, Layers, Plus, TrendingUp, Wrench } from 'lucide-react';

import { hotelOpsApi } from '@/lib/marketplaceApi';
import { toast } from '@/lib/toast';
import {
  Button, Card, CardBody, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag, Textarea,
} from '@/components/instrument';
import {
  AMENITIES, ROOM_STATUS, floorLabel, loadFailure, readRateCalendar, readRooms, roomStatus, roomTypeLabel, roomTypeOptions,
  settableStatuses, useRights, weekdayLabel, weekendJobsFor, nightRate, roomRate, ghsRateError,
} from '@/lib/hotelModel';
import { Cedi } from '@/lib/CediRate';

/** A bed set-up is free text, often typed in capitals ("1 QUEEN"): it is shown as words ("1 queen"). */
const bedWords = (text) => (text ? String(text).replace(/\b[A-Z][A-Z_]+\b/g, (word) => word.toLowerCase().replace(/_/g, ' ')) : null);

const blankRoom = { roomNumber: '', floor: '', roomType: 'STANDARD', capacity: '2', bedConfig: '', rate: '', weekendRate: '', amenities: [], notes: '' };
const ghsText = (value) => (value == null || value === '' ? '' : String(value));
const fromRoom = (room) => ({
  roomNumber: room.roomNumber, floor: room.floor == null ? '' : String(room.floor), roomType: room.roomType || 'STANDARD',
  capacity: String(room.capacity ?? 2), bedConfig: room.bedConfig || '', rate: ghsText(room.basePriceGhs),
  weekendRate: ghsText(room.weekendPriceGhs), amenities: room.amenities || [], notes: room.notes || '',
});

export default function HotelRooms() {
  const queryClient = useQueryClient();
  const { allowed, resolving } = useRights();
  const can = { view: allowed('hotel.rooms.view'), manage: allowed('hotel.rooms.manage'), rates: allowed('hotel.rates.manage') };

  const [tab, setTab] = useState('rooms');
  const [floorFilter, setFloorFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [blocking, setBlocking] = useState(false);
  const [rateCell, setRateCell] = useState(null);       // { roomType, date, cell }
  const [weekendOpen, setWeekendOpen] = useState(false);

  // ── What the server holds ────────────────────────────────────────────────
  const roomsQuery = useQuery({
    queryKey: ['hotelRooms'],
    queryFn: async () => readRooms(await hotelOpsApi.getRooms()),
    enabled: can.view && !resolving,
  });
  const rooms = roomsQuery.data || [];
  const calendarQuery = useQuery({
    queryKey: ['hotelRateCalendar'],
    queryFn: async () => readRateCalendar(await hotelOpsApi.getRateCalendar(14)),
    enabled: tab === 'rates' && can.rates && !resolving,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['hotelRooms'] });
    queryClient.invalidateQueries({ queryKey: ['hotelRack'] });
    queryClient.invalidateQueries({ queryKey: ['hotelFrontDesk'] });
  };
  const editing = rooms.find((r) => r.id === editingId) || null;

  // ── Filtered ─────────────────────────────────────────────────────────────
  const floors = useMemo(() => [...new Set(rooms.map((r) => r.floor ?? null))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity)), [rooms]);
  const types = useMemo(() => roomTypeOptions(rooms), [rooms]);
  const shown = rooms.filter((r) => (
    (floorFilter === '' || String(r.floor ?? 'none') === floorFilter)
    && (!typeFilter || r.roomType === typeFilter)
    && (!statusFilter || r.status === statusFilter)
  ));
  const count = (...statuses) => rooms.filter((r) => statuses.includes(r.status)).length;

  if (resolving) {
    return (
      <div>
        <PageHead title="Rooms" lede="The hotel's rooms, their status and their rates." />
        <div className="i-stack"><Skel className="h-24" /><Skel className="h-72" /></div>
      </div>
    );
  }

  const failure = roomsQuery.isError ? loadFailure(roomsQuery.error, { what: 'the rooms', right: 'the rooms right (View rooms)' }) : null;
  const loading = can.view && roomsQuery.isLoading;
  const failedFigures = roomsQuery.isError || !can.view;

  return (
    <div data-testid="hotel-rooms">
      <PageHead
        title="Rooms"
        lede="The hotel's rooms, their status and their rates."
        actions={can.manage && (
          <>
            <Button icon={Layers} onClick={() => setBulk(true)}>Add a range</Button>
            <Button variant="primary" icon={Plus} onClick={() => setAdding(true)} data-testid="add-room">Add a room</Button>
          </>
        )}
      >
        <Tabs value={tab} onValueChange={setTab} label="Rooms views"
          options={[{ value: 'rooms', label: 'Rooms' }, ...(can.rates ? [{ value: 'rates', label: 'Rate calendar' }] : [])]} />
      </PageHead>

      <div className="i-stack">
        {tab === 'rooms' && (
          <>
            {can.view && (
            <div className="i-stat-row">
              <StatCard label="Available" icon={CheckCircle2} tone="go" value={count('AVAILABLE')} loading={loading} failed={failedFigures} />
              <StatCard label="Occupied" icon={BedDouble} value={count('OCCUPIED')} loading={loading} failed={failedFigures} />
              <StatCard label="Needs cleaning" icon={AlertCircle} tone={count('DIRTY', 'CLEANING') > 0 ? 'hold' : undefined} value={count('DIRTY', 'CLEANING')} hint="dirty or being cleaned" loading={loading} failed={failedFigures} />
              <StatCard label="Out of service" icon={Wrench} tone={count('MAINTENANCE') > 0 ? 'stop' : undefined} value={count('MAINTENANCE')} loading={loading} failed={failedFigures} />
              <StatCard label="Reserved" icon={BedDouble} value={count('RESERVED')} loading={loading} failed={failedFigures} />
            </div>
            )}

            {!can.view ? (
              <Card><CardBody><Failed title="You do not have access to the rooms." body="It needs the rooms right (View rooms). Ask the owner to add it in Settings, under Team Access." /></CardBody></Card>
            ) : failure ? (
              <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={failure.refused ? undefined : () => roomsQuery.refetch()} /></CardBody></Card>
            ) : loading ? (
              <Skel className="h-72" />
            ) : rooms.length === 0 ? (
              <Card>
                <Empty icon={BedDouble} title="No rooms yet" body="Add the hotel's rooms, one at a time or a whole range, and they appear here."
                  action={can.manage ? <Button variant="primary" size="sm" icon={Plus} onClick={() => setAdding(true)}>Add a room</Button> : null} />
              </Card>
            ) : (
              <section className="i-section">
                <div className="i-toolbar">
                  <div style={{ width: 170 }}>
                    <Select label="Floor" value={floorFilter} onChange={(e) => setFloorFilter(e.target.value)}
                      options={[{ value: '', label: 'All floors' }, ...floors.map((f) => ({ value: String(f ?? 'none'), label: floorLabel(f) }))]} />
                  </div>
                  <div style={{ width: 170 }}>
                    <Select label="Room type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}
                      options={[{ value: '', label: 'All types' }, ...types]} />
                  </div>
                  <div style={{ width: 170 }}>
                    <Select label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
                      options={[{ value: '', label: 'All statuses' }, ...Object.entries(ROOM_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
                  </div>
                </div>
                <Card style={{ minWidth: 0 }}>
                  {shown.length === 0 ? (
                    <Empty icon={BedDouble} title="No rooms match" body="Change the floor, type or status above." />
                  ) : (
                    <div className="i-table-wrap">
                      <table className="i-table" style={{ minWidth: 720 }}>
                        <thead>
                          <tr><th>Room</th><th>Floor</th><th>Type</th><th>Beds</th><th data-numeric>Rate per night</th><th>Status</th><th /></tr>
                        </thead>
                        <tbody>
                          {shown.map((room) => {
                            const status = roomStatus(room.status);
                            return (
                              <tr key={room.id} data-testid="room-row">
                                <td><span className="i-strong">Room {room.roomNumber}</span></td>
                                <td>{floorLabel(room.floor)}</td>
                                <td>{roomTypeLabel(room.roomType)}</td>
                                <td>{bedWords(room.bedConfig) || '—'} · sleeps {room.capacity}</td>
                                <td data-numeric data-testid="room-rate"><RoomRate room={room} /></td>
                                <td><Tag tone={status.tone}>{status.label}</Tag></td>
                                <td style={{ textAlign: 'right' }}><Button size="sm" onClick={() => setEditingId(room.id)}>{can.manage ? 'Manage' : 'View'}</Button></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </section>
            )}
          </>
        )}

        {tab === 'rates' && (
          <RateCalendar
            query={calendarQuery} rooms={rooms} roomsReady={!!roomsQuery.data} onCell={(roomType, date, cell) => setRateCell({ roomType, date, cell })}
            onWeekend={() => setWeekendOpen(true)}
          />
        )}
      </div>

      <AddRoomDialog open={adding} onClose={() => setAdding(false)} types={types} onDone={() => { setAdding(false); refresh(); }} />
      <BulkDialog open={bulk} onClose={() => setBulk(false)} types={types} onDone={() => { setBulk(false); refresh(); }} />
      <RoomDialog room={editing} canManage={can.manage} types={types} onClose={() => { setEditingId(null); setBlocking(false); }} onChanged={refresh} onBlock={() => setBlocking(true)} />
      <BlockDialog room={blocking ? editing : null} onClose={() => setBlocking(false)} />
      <RateDialog cell={rateCell} onClose={() => setRateCell(null)} onChanged={() => queryClient.invalidateQueries({ queryKey: ['hotelRateCalendar'] })} />
      <WeekendDialog open={weekendOpen} onClose={() => setWeekendOpen(false)} calendar={calendarQuery.data}
        onChanged={() => queryClient.invalidateQueries({ queryKey: ['hotelRateCalendar'] })} />
    </div>
  );
}

// ── Rate calendar ────────────────────────────────────────────────────────────

function RateCalendar({ query, rooms, roomsReady, onCell, onWeekend }) {
  const failure = query.isError ? loadFailure(query.error, { what: 'the rate calendar', right: 'the rates right (Manage rate calendar)' }) : null;
  const data = query.data;
  return (
    <section className="i-section" aria-label="Rate calendar">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Rate calendar</h2>
          <p className="i-section__lede">The price per night in cedis for the next 14 days. Click a night to set a custom rate for that room type.</p>
        </div>
        {data && roomsReady && data.roomTypes.length > 0 && <Button icon={TrendingUp} onClick={onWeekend}>Set weekend nights</Button>}
      </div>
      {failure ? (
        <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={failure.refused ? undefined : () => query.refetch()} /></CardBody></Card>
      ) : query.isLoading || !data ? (
        <Skel className="h-72" />
      ) : data.roomTypes.length === 0 ? (
        <Card><Empty icon={BedDouble} title="No rooms to price" body="Rates are set per room type. Add rooms first and their types appear here." /></Card>
      ) : (
        <Card style={{ minWidth: 0 }}>
          <div className="i-table-wrap">
            <table className="i-table" style={{ minWidth: 980 }} data-testid="rate-calendar">
              <thead>
                <tr>
                  <th style={{ minWidth: 130 }}>Room type</th>
                  {data.calendar.map((d) => <th key={d.date} data-numeric style={d.isWeekend ? { color: 'var(--text)' } : undefined}>{weekdayLabel(d.date)}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.roomTypes.map((type) => (
                  <tr key={type}>
                    <td><span className="i-strong">{roomTypeLabel(type)}</span></td>
                    {data.calendar.map((d) => {
                      const cell = d.cells[type];
                      return (
                        <td key={d.date} data-numeric style={{ background: cell?.hasOverride ? 'var(--accent-soft)' : d.isWeekend ? 'var(--surface-sunk)' : undefined }}>
                          <button
                            type="button" onClick={() => onCell(type, d.date, cell)} title={cell?.overrideNote || undefined}
                            className="i-num"
                            style={{ background: 'none', border: 0, cursor: 'pointer', color: cell?.hasOverride ? 'var(--accent-ink)' : 'var(--text)', font: '500 14px/1.3 var(--font)', padding: '4px 2px' }}
                          >
                            <NightRate cell={cell} />
                            {cell?.hasOverride && <div style={{ font: '500 13px/1.3 var(--font)' }}>Custom</div>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </section>
  );
}

function RateDialog({ cell, onClose, onChanged }) {
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { if (cell) { setPrice(ghsText(cell.cell?.priceGhs)); setNote(cell.cell?.overrideNote || ''); } }, [cell]);
  const save = useMutation({
    mutationFn: () => hotelOpsApi.upsertRateOverride({ roomType: cell.roomType, date: cell.date, priceGhs: price.trim(), ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => { toast.go('Rate saved'); onChanged(); onClose(); },
    onError: (error) => toast.stop(error.message || 'The rate was not saved.'),
  });
  const remove = useMutation({
    mutationFn: () => hotelOpsApi.deleteRateOverride(cell.cell.overrideId),
    onSuccess: () => { toast.go('Back to the standard rate'); onChanged(); onClose(); },
    onError: (error) => toast.stop(error.message || 'The custom rate was not removed.'),
  });
  const problem = price.trim() === '' ? null : ghsRateError(price);
  const valid = price.trim() !== '' && !problem;
  return (
    <Dialog open={!!cell} onClose={onClose} title="Rate for one night" width={420}>
      {cell && (
        <form onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="i-small">{roomTypeLabel(cell.roomType)} · {weekdayLabel(cell.date)} ({cell.date})</p>
          <Input label="Price per night (GH₵)" inputMode="decimal" placeholder="e.g. 450.00" value={price} onChange={(e) => setPrice(e.target.value)} aria-invalid={!!problem} hint={problem || undefined} autoFocus />
          <Input label="Note" placeholder="e.g. event weekend" value={note} onChange={(e) => setNote(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
            {cell.cell?.overrideId ? <Button type="button" variant="ghost" busy={remove.isPending} onClick={() => remove.mutate()}>Back to standard</Button> : <span />}
            <div style={{ display: 'flex', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" busy={save.isPending} disabled={!valid}>Save rate</Button>
            </div>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function WeekendDialog({ open, onClose, calendar, onChanged }) {
  const types = calendar?.roomTypes || [];
  const [roomType, setRoomType] = useState('');
  const [price, setPrice] = useState('');
  useEffect(() => { if (open) { setRoomType(types[0] || ''); setPrice(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const problem = price.trim() === '' ? null : ghsRateError(price);
  const jobs = useMemo(() => (roomType && price.trim() && !problem ? weekendJobsFor(calendar, roomType, price.trim()) : []), [calendar, roomType, price, problem]);
  const run = useMutation({
    mutationFn: async () => {
      let done = 0; let refused = null;
      for (const job of jobs) {
        try { await hotelOpsApi.upsertRateOverride(job); done += 1; } catch (error) { refused = error; break; }
      }
      return { done, refused };
    },
    onSuccess: ({ done, refused }) => {
      onChanged();
      if (refused) toast.stop(`${done} weekend night${done === 1 ? '' : 's'} set, then it stopped`, { description: refused.message || 'The server refused the next one.' });
      else toast.go(`${done} weekend night${done === 1 ? '' : 's'} set`);
      onClose();
    },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Set weekend nights" width={440}>
      <form onSubmit={(e) => { e.preventDefault(); if (jobs.length) run.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Select label="Room type" value={roomType} onChange={(e) => setRoomType(e.target.value)} options={types.map((t) => ({ value: t, label: roomTypeLabel(t) }))} />
        <Input label="Price per night (GH₵)" inputMode="decimal" placeholder="e.g. 520.00" value={price} onChange={(e) => setPrice(e.target.value)} aria-invalid={!!problem} hint={problem || undefined} />
        <p className="i-text" data-testid="weekend-jobs">
          {jobs.length > 0
            ? `This sets ${jobs.length} Saturday and Sunday night${jobs.length === 1 ? '' : 's'} in the next 14 days to this price. Nights that already have a custom rate are left as they are.`
            : 'Type the price for Saturday and Sunday nights in the next 14 days. Nights that already have a custom rate are left as they are. For every weekend, set the room\'s weekend rate under Manage.'}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={run.isPending} disabled={jobs.length === 0}>Set the rates</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A room's nightly rate: its cedi rate, an older USDC rate converted ("≈"), or "Not set". */
function RoomRate({ room }) {
  const rate = roomRate(room);
  if (rate.base == null) return <span className="i-small">Not set</span>;
  return (
    <>
      <Cedi {...rate.base} />
      {rate.weekend && <span className="i-small"> · weekend <Cedi {...rate.weekend} /></span>}
      {rate.legacy && <div className="i-small">Set a cedi rate under Manage</div>}
    </>
  );
}

/** One night in the calendar: its cedi price, an older USDC price converted, or a dash. */
function NightRate({ cell }) {
  const rate = nightRate(cell);
  return rate ? <Cedi {...rate} /> : <span title="No price for this night">—</span>;
}

// ── Rooms ────────────────────────────────────────────────────────────────────

function AmenityPicker({ value, onChange, disabled }) {
  const known = [...AMENITIES, ...value.filter((a) => !AMENITIES.includes(a))];
  return (
    <div>
      <div className="i-caption" style={{ marginBottom: 8 }}>Amenities</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {known.map((a) => {
          const on = value.includes(a);
          return (
            <button
              key={a} type="button" aria-pressed={on} disabled={disabled}
              onClick={() => onChange(on ? value.filter((x) => x !== a) : [...value, a])}
              style={{
                display: 'inline-flex', alignItems: 'center', height: 32, padding: '0 12px', borderRadius: 'var(--rp)', cursor: disabled ? 'default' : 'pointer',
                font: '500 13px/1 var(--font)', transition: 'background-color var(--t-hover) var(--ease), border-color var(--t-hover) var(--ease)',
                border: `1px solid ${on ? 'var(--accent-soft)' : 'var(--line)'}`, background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
              }}
            >{a}</button>
          );
        })}
      </div>
    </div>
  );
}

function AddRoomDialog({ open, onClose, types, onDone }) {
  const [form, setForm] = useState(blankRoom);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm(blankRoom); onClose(); };
  const create = useMutation({
    // createRoom reads exactly these: number, floor, type, the cedi rate, capacity, amenities.
    mutationFn: () => hotelOpsApi.createRoom({
      roomNumber: form.roomNumber.trim(), floor: parseInt(form.floor, 10), roomType: form.roomType,
      basePriceGhs: form.rate.trim(), capacity: parseInt(form.capacity, 10) || 2, amenities: form.amenities,
    }),
    onSuccess: () => { toast.go(`Room ${form.roomNumber.trim()} added`); setForm(blankRoom); onDone(); },
    onError: (error) => toast.stop(`The room was not added: ${error.message || 'the server refused it'}`),
  });
  const rateProblem = form.rate.trim() === '' ? null : ghsRateError(form.rate);
  const valid = form.roomNumber.trim() && form.floor !== '' && form.rate.trim() !== '' && !rateProblem;
  return (
    <Dialog open={open} onClose={close} title="Add a room" width={500}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="Room number" placeholder="e.g. 101" value={form.roomNumber} onChange={set('roomNumber')} />
          <Input label="Floor" type="number" placeholder="e.g. 1" value={form.floor} onChange={set('floor')} />
          <Select label="Room type" value={form.roomType} onChange={set('roomType')} options={types} />
          <Input label="Sleeps" type="number" min={1} value={form.capacity} onChange={set('capacity')} />
        </div>
        <Input label="Price per night (GH₵)" inputMode="decimal" placeholder="e.g. 450.00" value={form.rate} onChange={set('rate')} aria-invalid={!!rateProblem} hint={rateProblem || undefined} />
        <AmenityPicker value={form.amenities} onChange={(amenities) => setForm((f) => ({ ...f, amenities }))} />
        <p className="i-small">Bed set-up, a weekend rate and notes can be added once the room exists, from Manage.</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending} disabled={!valid}>Add room</Button>
        </div>
      </form>
    </Dialog>
  );
}

function BulkDialog({ open, onClose, types, onDone }) {
  const blank = { startNumber: '', endNumber: '', roomType: 'STANDARD', floor: '', rate: '', capacity: '2' };
  const [form, setForm] = useState(blank);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm(blank); onClose(); };
  const total = Number(form.endNumber) - Number(form.startNumber) + 1;
  const create = useMutation({
    mutationFn: () => hotelOpsApi.bulkCreateRooms({
      startNumber: parseInt(form.startNumber, 10), endNumber: parseInt(form.endNumber, 10), roomType: form.roomType,
      floor: parseInt(form.floor, 10), basePriceGhs: form.rate.trim(), capacity: parseInt(form.capacity, 10) || 2,
    }),
    onSuccess: (answer) => {
      // The server skips numbers that already exist and says how many it made.
      const made = Number(answer?.data?.count);
      if (!Number.isFinite(made)) toast.stop('The server did not say how many rooms it added', { description: 'Check the room list.' });
      else if (made === 0) toast.stop('No rooms were added', { description: 'Every number in that range already exists.' });
      else toast.go(`${made} room${made === 1 ? '' : 's'} added${made < total ? `, ${total - made} already existed` : ''}`);
      setForm(blank); onDone();
    },
    onError: (error) => toast.stop(`The rooms were not added: ${error.message || 'the server refused them'}`),
  });
  const rateProblem = form.rate.trim() === '' ? null : ghsRateError(form.rate);
  const valid = form.startNumber !== '' && form.endNumber !== '' && total >= 1 && total <= 500 && form.floor !== '' && form.rate.trim() !== '' && !rateProblem;
  return (
    <Dialog open={open} onClose={close} title="Add a range of rooms" width={480}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="First number" type="number" placeholder="e.g. 101" value={form.startNumber} onChange={set('startNumber')} />
          <Input label="Last number" type="number" placeholder="e.g. 110" value={form.endNumber} onChange={set('endNumber')} />
          <Select label="Room type" value={form.roomType} onChange={set('roomType')} options={types} />
          <Input label="Floor" type="number" placeholder="e.g. 1" value={form.floor} onChange={set('floor')} />
          <Input label="Price per night (GH₵)" inputMode="decimal" placeholder="e.g. 450.00" value={form.rate} onChange={set('rate')} aria-invalid={!!rateProblem} hint={rateProblem || undefined} />
          <Input label="Sleeps" type="number" min={1} value={form.capacity} onChange={set('capacity')} />
        </div>
        <p className="i-small">Numbers that already exist are skipped. Up to 500 rooms at a time.</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending} disabled={!valid}>Add rooms</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RoomDialog({ room, canManage, types, onClose, onChanged, onBlock }) {
  const [form, setForm] = useState(blankRoom);
  useEffect(() => { if (room) setForm(fromRoom(room)); }, [room?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const status = useMutation({
    mutationFn: (next) => hotelOpsApi.updateRoomStatus(room.id, next),
    onSuccess: (_a, next) => { toast.go(`Room ${room.roomNumber} is now ${roomStatus(next).label.toLowerCase()}`); onChanged(); },
    onError: (error) => toast.stop(error.message || 'The status was not changed.'),
  });
  const save = useMutation({
    // updateRoom refuses a body that carries `status`; only the room's own details go.
    mutationFn: () => hotelOpsApi.updateRoom(room.id, {
      roomNumber: form.roomNumber.trim(), roomType: form.roomType, floor: form.floor === '' ? null : parseInt(form.floor, 10),
      capacity: parseInt(form.capacity, 10) || 2, bedConfig: form.bedConfig.trim() || null,
      // Cedi rates; an empty one is sent as null, which clears it on the server.
      basePriceGhs: form.rate.trim() || null, weekendPriceGhs: form.weekendRate.trim() || null,
      amenities: form.amenities, notes: form.notes.trim() || null,
    }),
    onSuccess: () => { toast.go(`Room ${form.roomNumber.trim()} saved`); onChanged(); onClose(); },
    onError: (error) => toast.stop(`The room was not saved: ${error.message || 'the server refused it'}`),
  });
  const rateProblem = form.rate.trim() === '' ? null : ghsRateError(form.rate);
  const weekendProblem = form.weekendRate.trim() === '' ? null : ghsRateError(form.weekendRate);
  const valid = form.roomNumber.trim() && !rateProblem && !weekendProblem;
  const current = room ? roomStatus(room.status) : null;

  return (
    <Dialog open={!!room} onClose={onClose} title={room ? `Room ${room.roomNumber}` : 'Room'} width={560}>
      {room && (
        <form onSubmit={(e) => { e.preventDefault(); if (canManage && valid) save.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="i-caption">Status</span><Tag tone={current.tone}>{current.label}</Tag>
            </div>
            {canManage ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {settableStatuses(room).filter((s) => s !== room.status).map((s) => (
                  <Button key={s} type="button" size="sm" disabled={status.isPending} onClick={() => status.mutate(s)}>{roomStatus(s).label}</Button>
                ))}
              </div>
            ) : null}
            {canManage && room.status === 'OCCUPIED' && <p className="i-small">A guest is in this room: check them out or move them from the front desk.</p>}
            {canManage && room.status !== 'OCCUPIED' && <p className="i-small">Occupied is set by check-in, a walk-in or a room move.</p>}
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Input label="Room number" value={form.roomNumber} onChange={set('roomNumber')} disabled={!canManage} />
            <Input label="Floor" type="number" value={form.floor} onChange={set('floor')} disabled={!canManage} />
            <Select label="Room type" value={form.roomType} onChange={set('roomType')} options={types} disabled={!canManage} />
            <Input label="Sleeps" type="number" min={1} value={form.capacity} onChange={set('capacity')} disabled={!canManage} />
            <Input label="Price per night (GH₵)" inputMode="decimal" value={form.rate} onChange={set('rate')} disabled={!canManage}
              aria-invalid={!!rateProblem} hint={rateProblem || (form.rate.trim() === '' ? 'Empty means guests cannot book this room in the app.' : undefined)} />
            <Input label="Saturday and Sunday nights (GH₵)" inputMode="decimal" value={form.weekendRate} onChange={set('weekendRate')} disabled={!canManage}
              aria-invalid={!!weekendProblem} hint={weekendProblem || 'Empty means the nightly price.'} />
          </div>
          <Input label="Bed set-up" placeholder="e.g. 1 king, 2 queen" value={form.bedConfig} onChange={set('bedConfig')} disabled={!canManage} />
          <AmenityPicker value={form.amenities} onChange={(amenities) => setForm((f) => ({ ...f, amenities }))} disabled={!canManage} />
          <Textarea label="Notes" value={form.notes} onChange={set('notes')} disabled={!canManage} />

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            {canManage ? <Button type="button" icon={Wrench} onClick={onBlock}>Block dates</Button> : <span />}
            <div style={{ display: 'flex', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={onClose}>{canManage ? 'Cancel' : 'Close'}</Button>
              {canManage && <Button type="submit" variant="primary" busy={save.isPending} disabled={!valid}>Save changes</Button>}
            </div>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function BlockDialog({ room, onClose }) {
  const [form, setForm] = useState({ startDate: '', endDate: '', reason: '' });
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm({ startDate: '', endDate: '', reason: '' }); onClose(); };
  const block = useMutation({
    mutationFn: () => hotelOpsApi.blockRoom(room.id, { startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim() }),
    onSuccess: () => { toast.go(`Room ${room.roomNumber} is blocked for those dates`); close(); },
    onError: (error) => toast.stop(`The block was not saved: ${error.message || 'the server refused it'}`),
  });
  const valid = form.startDate && form.endDate && form.endDate >= form.startDate && form.reason.trim();
  return (
    <Dialog open={!!room} onClose={close} title={room ? `Block room ${room.roomNumber}` : 'Block a room'} width={440}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) block.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="i-small">Guests cannot book this room for these dates. The room's status does not change, and a block cannot be listed or lifted here yet.</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="From" type="date" value={form.startDate} onChange={set('startDate')} />
          <Input label="To" type="date" value={form.endDate} onChange={set('endDate')} />
        </div>
        <Input label="Reason" placeholder="e.g. AC repair" value={form.reason} onChange={set('reason')} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={block.isPending} disabled={!valid}>Block the room</Button>
        </div>
      </form>
    </Dialog>
  );
}
