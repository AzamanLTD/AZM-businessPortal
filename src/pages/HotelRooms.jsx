/**
 * Rooms: the hotel's rooms, their status and rates.
 *
 * Built on what the server does today:
 *   - the rooms are GET .../hotel/rooms ({ rooms }); a room's price is
 *     `basePriceGhs` (and `weekendPriceGhs`), cedis per night, null when none is set;
 *   - a room's status is changed on its own route; the server refuses OCCUPIED
 *     by hand (check-in, walk-in and room moves set it) and refuses AVAILABLE
 *     while a checked-in stay holds the room; the room's details are saved on
 *     another route that refuses a body carrying `status`;
 *   - adding one room takes number, floor, type, capacity, base price and
 *     amenities; bed set-up, weekend rate and notes are saved after, by Manage;
 *   - a block keeps guests from booking the room for those dates (it does not
 *     change the room's status);
 *   - whether the hotel has a weekend price and whether it sells rooms for the
 *     day are its own choices (tab "How you sell", GET .../hotel/settings); a
 *     room's weekend and day prices show only when they are on;
 *   - the rate calendar is { data: { roomTypes, calendar: [{ date, isWeekend,
 *     cells: { TYPE: { priceGhs, hasOverride, overrideNote, overrideId } } }] } }
 *     for the next 14 days, for people with the rates right.
 */
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, BedDouble, CheckCircle2, Layers, Plus, TrendingUp, Wrench } from '@/components/icons';

import { hotelOpsApi } from '@/lib/marketplaceApi';
import OutOfDate from '@/components/OutOfDate';
import SellingRooms, { useHotelSettings } from '@/components/hotel/SellingRooms';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { usePaneActive } from '@/lib/paneActive';
import { toast } from '@/lib/toast';
import {
  Button, Card, CardBody, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag, Textarea,
} from '@/components/instrument';
import { Do, Pair, Row, Rows, Says, Stands, Who } from '@/components/rows/Rows';
import {
  AMENITIES, ROOM_STATUS, cediAmount, floorLabel, loadFailure, readRateCalendar, readRooms, roomStatus, roomTypeLabel, roomTypeOptions,
  settableStatuses, useRights, weekdayLabel, weekendJobsFor,
} from '@/lib/hotelModel';
import { fmtGhs } from '@/lib/cedi';

// The building twin (flat plan, and the 3D scene behind its own switch) is its own chunk, loaded when the tab is opened.
const BuildingView = lazy(() => import('@/components/stay3d/BuildingView'));

/** A bed set-up is free text, often typed in capitals ("1 QUEEN"): it is shown as words ("1 queen"). */
const bedWords = (text) => (text ? String(text).replace(/\b[A-Z][A-Z_]+\b/g, (word) => word.toLowerCase().replace(/_/g, ' ')) : null);

const blankRoom = { roomNumber: '', floor: '', roomType: 'STANDARD', capacity: '2', bedConfig: '', basePrice: '', weekendPrice: '', dayPrice: '', amenities: [], notes: '' };
const fromRoom = (room) => ({
  roomNumber: room.roomNumber, floor: room.floor == null ? '' : String(room.floor), roomType: room.roomType || 'STANDARD',
  capacity: String(room.capacity ?? 2), bedConfig: room.bedConfig || '', basePrice: room.basePriceGhs == null ? '' : String(room.basePriceGhs),
  weekendPrice: room.weekendPriceGhs == null ? '' : String(room.weekendPriceGhs), dayPrice: room.dayPriceGhs == null ? '' : String(room.dayPriceGhs), amenities: room.amenities || [], notes: room.notes || '',
});

export default function HotelRooms() {
  const queryClient = useQueryClient();
  const inUse = usePaneActive();
  const { allowed, resolving } = useRights();
  const can = { view: allowed('hotel.rooms.view'), manage: allowed('hotel.rooms.manage'), rates: allowed('hotel.rates.manage'), choose: allowed(['hotel.rates.manage', 'settings.manage']) };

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
    ...ASK_NOW,
    queryKey: ['hotelRooms'],
    queryFn: async () => readRooms(await hotelOpsApi.getRooms()),
    enabled: can.view && !resolving,
    // The building is a live picture: while it is on screen the rooms are asked for again every 30 seconds.
    refetchInterval: tab === 'building' && inUse ? 30_000 : false,
  });
  const rooms = roomsQuery.data || [];
  const calendarQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['hotelRateCalendar'],
    queryFn: async () => readRateCalendar(await hotelOpsApi.getRateCalendar(14)),
    enabled: tab === 'rates' && can.rates && !resolving,
  });
  // The hotel's own choices. People who may not read them see every price a room has.
  const settingsQuery = useHotelSettings(!resolving && (can.choose || allowed('hotel.front_desk.manage')));
  const sells = {
    weekend: settingsQuery.data ? settingsQuery.data.weekendPriceOn : true,
    day: settingsQuery.data ? settingsQuery.data.dayStayOn : false,
  };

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

  const failure = isLost(roomsQuery) ? loadFailure(roomsQuery.error, { what: 'the rooms', right: 'the rooms right (View rooms)' }) : null;
  const loading = can.view && roomsQuery.isLoading;
  const failedFigures = Boolean(failure) || !can.view;

  // What stands in for the rooms when they cannot be shown (no right, failed, loading, none yet): the same on both tabs.
  const roomsGate = !can.view ? (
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
  ) : null;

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
          options={[{ value: 'rooms', label: 'Rooms' }, ...(can.view ? [{ value: 'building', label: 'Building' }] : []), ...(can.choose ? [{ value: 'selling', label: 'How you sell' }] : []), ...(can.rates ? [{ value: 'rates', label: 'Rate calendar' }] : [])]} />
      </PageHead>

      <div className="i-stack">
        {can.view && <OutOfDate query={roomsQuery} subject="The list of rooms" />}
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

            {roomsGate || (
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
                {shown.length === 0 ? (
                  <Card><Empty icon={BedDouble} title="No rooms match" body="Change the floor, type or status above." /></Card>
                ) : (
                  <Rows name="Rooms" dots={false} head={['Room', 'Rate per night', 'Beds', 'How it stands', '']}>
                    {shown.map((room) => {
                      const status = roomStatus(room.status);
                      const open = () => setEditingId(room.id);
                      const more = [
                        sells.weekend && room.weekendPriceGhs != null && `weekend ${fmtGhs(room.weekendPriceGhs)}`,
                        sells.day && room.dayPriceGhs != null && `day ${fmtGhs(room.dayPriceGhs)}`,
                      ].filter(Boolean).join(' · ');
                      return (
                        <Row key={room.id} testId="room-row" onOpen={open}>
                          <Who noFace name={`Room ${room.roomNumber}`} detail={<><span>{roomTypeLabel(room.roomType)}</span> · <span>{floorLabel(room.floor)}</span></>} />
                          <Pair figure main={fmtGhs(room.basePriceGhs)} sub={more || null} />
                          <Pair main={bedWords(room.bedConfig) || '—'} sub={`sleeps ${room.capacity}`} />
                          <Pair main={<Stands tone={status.tone} mark={status.mark}>{status.label}</Stands>} />
                          <Says><Do onClick={open}>{can.manage ? 'Manage' : 'View'}</Do></Says>
                        </Row>
                      );
                    })}
                  </Rows>
                )}
              </section>
            )}
          </>
        )}

        {tab === 'building' && (roomsGate || (
          <Suspense fallback={<Skel className="h-72" />}>
            <BuildingView rooms={rooms} canManage={can.manage} onOpenRoom={setEditingId} onChanged={refresh} />
          </Suspense>
        ))}

        {tab === 'selling' && (
          <SellingRooms query={settingsQuery} rooms={rooms} roomsReady={!!roomsQuery.data && !roomsQuery.isError} canPrice={can.rates} />
        )}

        {tab === 'rates' && (
          <RateCalendar weekendOn={sells.weekend}
            query={calendarQuery} rooms={rooms} roomsReady={!!roomsQuery.data && !roomsQuery.isError} onCell={(roomType, date, cell) => setRateCell({ roomType, date, cell })}
            onWeekend={() => setWeekendOpen(true)}
          />
        )}
      </div>

      <AddRoomDialog open={adding} onClose={() => setAdding(false)} types={types} sellsDay={sells.day} onDone={() => { setAdding(false); refresh(); }} />
      <BulkDialog open={bulk} onClose={() => setBulk(false)} types={types} onDone={() => { setBulk(false); refresh(); }} />
      <RoomDialog room={editing} canManage={can.manage} types={types} sells={sells} onClose={() => { setEditingId(null); setBlocking(false); }} onChanged={refresh} onBlock={() => setBlocking(true)} />
      <BlockDialog room={blocking ? editing : null} onClose={() => setBlocking(false)} />
      <RateDialog cell={rateCell} onClose={() => setRateCell(null)} onChanged={() => queryClient.invalidateQueries({ queryKey: ['hotelRateCalendar'] })} />
      <WeekendDialog blocked={roomsQuery.isError || calendarQuery.isError} open={weekendOpen} onClose={() => setWeekendOpen(false)} calendar={calendarQuery.data} rooms={rooms}
        onChanged={() => queryClient.invalidateQueries({ queryKey: ['hotelRateCalendar'] })} />
    </div>
  );
}

// ── Rate calendar ────────────────────────────────────────────────────────────

function RateCalendar({ weekendOn, query, rooms, roomsReady, onCell, onWeekend }) {
  const failure = isLost(query) ? loadFailure(query.error, { what: 'the rate calendar', right: 'the rates right (Manage rate calendar)' }) : null;
  const data = query.data;
  return (
    <section className="i-section" aria-label="Rate calendar">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Rate calendar</h2>
          <p className="i-section__lede">The price per night for the next 14 days. Click a night to set a custom rate for that room type.</p>
        </div>
        {data && roomsReady && weekendOn && <Button icon={TrendingUp} onClick={onWeekend} disabled={query.isError || weekendJobsFor(data, rooms).length === 0}>Weekends +20%</Button>}
      </div>
      <OutOfDate query={query} subject="The rate calendar">Weekend rates cannot be set in one go until it is read again.</OutOfDate>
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
                            {cell ? fmtGhs(cell.priceGhs) : '—'}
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
  useEffect(() => { if (cell) { setPrice(cell.cell?.priceGhs == null ? '' : String(cell.cell.priceGhs)); setNote(cell.cell?.overrideNote || ''); } }, [cell]);
  const save = useMutation({
    ...SEND_NOW,
    mutationFn: () => hotelOpsApi.upsertRateOverride({ roomType: cell.roomType, date: cell.date, priceGhs: cediAmount(price), ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => { toast.go('Rate saved'); onChanged(); onClose(); },
    onError: (error) => toast.stop(error.message || 'The rate was not saved.'),
  });
  const remove = useMutation({
    ...SEND_NOW,
    mutationFn: () => hotelOpsApi.deleteRateOverride(cell.cell.overrideId),
    onSuccess: () => { toast.go('Back to the standard rate'); onChanged(); onClose(); },
    onError: (error) => toast.stop(error.message || 'The custom rate was not removed.'),
  });
  const valid = cediAmount(price) !== null;
  return (
    <Dialog open={!!cell} onClose={onClose} title="Rate for one night" width={420}>
      {cell && (
        <form onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="i-small">{roomTypeLabel(cell.roomType)} · {weekdayLabel(cell.date)} ({cell.date})</p>
          <Input label="Price per night (GH₵)" type="number" step="0.01" min={0} value={price} onChange={(e) => setPrice(e.target.value)} autoFocus />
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

function WeekendDialog({ blocked, open, onClose, calendar, rooms, onChanged }) {
  const jobs = useMemo(() => weekendJobsFor(calendar, rooms), [calendar, rooms]);
  const run = useMutation({
    ...SEND_NOW,
    mutationFn: async () => {
      let done = 0; let refused = null;
      for (const job of jobs) {
        try { await hotelOpsApi.upsertRateOverride(job); done += 1; } catch (error) { refused = error; break; }
      }
      return { done, refused };
    },
    onSuccess: ({ done, refused }) => {
      onChanged();
      if (refused) toast.stop(`${done} weekend rate${done === 1 ? '' : 's'} set, then it stopped`, { description: refused.message || 'Azaman refused the next one.' });
      else toast.go(`${done} weekend rate${done === 1 ? '' : 's'} set`);
      onClose();
    },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Weekends +20%" width={440}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="i-text">
          This sets {jobs.length} weekend night{jobs.length === 1 ? '' : 's'} in the next 14 days to a rate 20% above each room type's base price.
          Nights that already have a custom rate are left as they are.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {blocked && <span role="alert">Refresh rooms and rates before saving.</span>}
          <Button variant="primary" busy={run.isPending} disabled={blocked || jobs.length === 0} onClick={() => run.mutate()}>Set the rates</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ── Rooms ────────────────────────────────────────────────────────────────────

function AmenityPicker({ value, onChange, disabled }) {
  // Preserve the original labels when a room was first set up on a phone.
  const known = [...new Set([...AMENITIES.map((label) => {
    const alias = { 'Own bathroom': 'Private bathroom', WiFi: 'Wi-Fi', AC: 'Air conditioner', Desk: 'Work desk' }[label];
    return alias && value.includes(alias) ? alias : label;
  }), ...value])];
  function toggle(label) {
    if (value.includes(label)) return onChange(value.filter((item) => item !== label));
    const bathroom = ['Own bathroom', 'Private bathroom', 'Shared bathroom'];
    const retained = bathroom.includes(label) ? value.filter((item) => !bathroom.includes(item)) : value;
    onChange([...retained, label]);
  }
  return (
    <div>
      <div className="i-caption" style={{ marginBottom: 8 }}>Amenities</div>
      <p className="i-caption">Choose what guests get with this room. Leave anything unconfirmed blank.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {known.map((a) => {
          const on = value.includes(a);
          return (
            <button
              key={a} type="button" aria-pressed={on} disabled={disabled}
              onClick={() => toggle(a)}
              style={{
                display: 'inline-flex', alignItems: 'center', minHeight: 48, padding: '0 12px', borderRadius: 'var(--rp)', cursor: disabled ? 'default' : 'pointer',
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

function AddRoomDialog({ open, onClose, types, sellsDay, onDone }) {
  const [form, setForm] = useState(blankRoom);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm(blankRoom); onClose(); };
  const create = useMutation({
    ...SEND_NOW,
    // createRoom reads these: number, floor, type, cedi base and day price, capacity, amenities.
    mutationFn: () => hotelOpsApi.createRoom({
      roomNumber: form.roomNumber.trim(), floor: parseInt(form.floor, 10), roomType: form.roomType,
      basePriceGhs: cediAmount(form.basePrice), ...(form.dayPrice === '' ? {} : { dayPriceGhs: cediAmount(form.dayPrice) }), capacity: parseInt(form.capacity, 10) || 2, amenities: form.amenities,
    }),
    onSuccess: () => { toast.go(`Room ${form.roomNumber.trim()} added`); setForm(blankRoom); onDone(); },
    onError: (error) => toast.stop(`The room was not added: ${error.message || 'Azaman refused it'}`),
  });
  const valid = form.roomNumber.trim() && form.floor !== '' && cediAmount(form.basePrice) !== null && (form.dayPrice === '' || cediAmount(form.dayPrice) !== null);
  return (
    <Dialog open={open} onClose={close} title="Add a room" width={500}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="Room number" placeholder="e.g. 101" value={form.roomNumber} onChange={set('roomNumber')} />
          <Input label="Floor" type="number" placeholder="e.g. 1" value={form.floor} onChange={set('floor')} />
          <Select label="Room type" value={form.roomType} onChange={set('roomType')} options={types} />
          <Input label="Sleeps" type="number" min={1} value={form.capacity} onChange={set('capacity')} />
        </div>
        <Input label="Base price per night (GH₵)" type="number" step="0.01" min={0} placeholder="450.00" value={form.basePrice} onChange={set('basePrice')} />
        {sellsDay && <Input label="Price for the day (GH₵)" type="number" step="0.01" min={0} value={form.dayPrice} onChange={set('dayPrice')} hint="Empty means this room is not sold for the day." />}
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
  const blank = { startNumber: '', endNumber: '', roomType: 'STANDARD', floor: '', basePrice: '', capacity: '2' };
  const [form, setForm] = useState(blank);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const close = () => { setForm(blank); onClose(); };
  const total = Number(form.endNumber) - Number(form.startNumber) + 1;
  const create = useMutation({
    ...SEND_NOW,
    mutationFn: () => hotelOpsApi.bulkCreateRooms({
      startNumber: parseInt(form.startNumber, 10), endNumber: parseInt(form.endNumber, 10), roomType: form.roomType,
      floor: parseInt(form.floor, 10), basePriceGhs: cediAmount(form.basePrice), capacity: parseInt(form.capacity, 10) || 2,
    }),
    onSuccess: (answer) => {
      // The server skips numbers that already exist and says how many it made.
      const made = Number(answer?.data?.count);
      if (!Number.isFinite(made)) toast.stop('Azaman did not say how many rooms it added', { description: 'Check the room list.' });
      else if (made === 0) toast.stop('No rooms were added', { description: 'Every number in that range already exists.' });
      else toast.go(`${made} room${made === 1 ? '' : 's'} added${made < total ? `, ${total - made} already existed` : ''}`);
      setForm(blank); onDone();
    },
    onError: (error) => toast.stop(`The rooms were not added: ${error.message || 'Azaman refused them'}`),
  });
  const valid = form.startNumber !== '' && form.endNumber !== '' && total >= 1 && total <= 500 && form.floor !== '' && cediAmount(form.basePrice) !== null;
  return (
    <Dialog open={open} onClose={close} title="Add a range of rooms" width={480}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="First number" type="number" placeholder="e.g. 101" value={form.startNumber} onChange={set('startNumber')} />
          <Input label="Last number" type="number" placeholder="e.g. 110" value={form.endNumber} onChange={set('endNumber')} />
          <Select label="Room type" value={form.roomType} onChange={set('roomType')} options={types} />
          <Input label="Floor" type="number" placeholder="e.g. 1" value={form.floor} onChange={set('floor')} />
          <Input label="Base price per night (GH₵)" type="number" step="0.01" min={0} placeholder="e.g. 450" value={form.basePrice} onChange={set('basePrice')} />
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

function RoomDialog({ room, canManage, types, sells, onClose, onChanged, onBlock }) {
  const [form, setForm] = useState(blankRoom);
  useEffect(() => { if (room) setForm(fromRoom(room)); }, [room?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const status = useMutation({
    ...SEND_NOW,
    mutationFn: (next) => hotelOpsApi.updateRoomStatus(room.id, next),
    onSuccess: (_a, next) => { toast.go(`Room ${room.roomNumber} is now marked "${roomStatus(next).label}"`); onChanged(); },
    onError: (error) => toast.stop(error.message || 'The status was not changed.'),
  });
  const save = useMutation({
    ...SEND_NOW,
    // updateRoom refuses a body that carries `status`; only the room's own details go.
    mutationFn: () => hotelOpsApi.updateRoom(room.id, {
      roomNumber: form.roomNumber.trim(), roomType: form.roomType, floor: form.floor === '' ? null : parseInt(form.floor, 10),
      capacity: parseInt(form.capacity, 10) || 2, bedConfig: form.bedConfig.trim() || null, basePriceGhs: form.basePrice === '' ? null : cediAmount(form.basePrice),
      weekendPriceGhs: form.weekendPrice === '' ? null : cediAmount(form.weekendPrice),
      // Only a hotel that sells the day sees the box; another one's kept price is left alone.
      ...(sells.day ? { dayPriceGhs: form.dayPrice === '' ? null : cediAmount(form.dayPrice) } : {}), amenities: form.amenities, notes: form.notes.trim() || null,
    }),
    onSuccess: () => { toast.go(`Room ${form.roomNumber.trim()} saved`); onChanged(); onClose(); },
    onError: (error) => toast.stop(`The room was not saved: ${error.message || 'Azaman refused it'}`),
  });
  const valid = form.roomNumber.trim() && (form.basePrice === '' || cediAmount(form.basePrice) !== null) && (form.weekendPrice === '' || cediAmount(form.weekendPrice) !== null) && (form.dayPrice === '' || cediAmount(form.dayPrice) !== null);
  const current = room ? roomStatus(room.status) : null;

  return (
    <Dialog open={!!room} onClose={onClose} title={room ? `Room ${room.roomNumber}` : 'Room'} width={560}>
      {room && (
        <form onSubmit={(e) => { e.preventDefault(); if (canManage && valid) save.mutate(); }} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="i-caption">Status</span><Tag tone={current.tone} mark={current.mark}>{current.label}</Tag>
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
            <Input label="Base price per night (GH₵)" type="number" step="0.01" min={0} value={form.basePrice} onChange={set('basePrice')} disabled={!canManage} />
            {sells.weekend && <Input label="Weekend price (GH₵)" type="number" step="0.01" min={0} value={form.weekendPrice} onChange={set('weekendPrice')} disabled={!canManage} hint="Empty means the base price." />}
            {sells.day && <Input label="Price for the day (GH₵)" type="number" step="0.01" min={0} value={form.dayPrice} onChange={set('dayPrice')} disabled={!canManage} hint="Empty means it is not sold for the day." />}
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
    ...SEND_NOW,
    mutationFn: () => hotelOpsApi.blockRoom(room.id, { startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim() }),
    onSuccess: () => { toast.go(`Room ${room.roomNumber} is blocked for those dates`); close(); },
    onError: (error) => toast.stop(`The block was not saved: ${error.message || 'Azaman refused it'}`),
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
