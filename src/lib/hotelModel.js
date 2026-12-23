/**
 * What the hotel pages (front desk, check-in, housekeeping, rooms, stay
 * terms) know about the server's answers, with no screen in it.
 *
 * Every reader here takes an answer as the server sends it and refuses one
 * that is not in that shape (it throws, so the page shows a failure), because
 * a reader that quietly falls back to "nothing" turns a change in the server
 * into a business with no guests:
 *
 *   GET .../hotel/front-desk     { success, overview: { date, arrivals, departures, inHouse, availableRooms,
 *                                   arrivalList, departureList, inHouseList } }  (each guest a Reservation
 *                                   with customer { username, email } and room { id, roomNumber, roomType, floor, status } | null)
 *   GET .../hotel/room-rack      { success, rack: [HotelRoom + reservation | null, isOccupied, guestName] }
 *   GET .../hotel/housekeeping   { success, board: { pending, inProgress, completed, inspected, failed } }
 *   GET .../hotel/rooms          { success, rooms: [HotelRoom] }
 *   GET .../hotel/rate-calendar  { data: { roomTypes, calendar: [{ date, isWeekend, cells: { TYPE: { priceGhs, hasOverride, overrideNote, overrideId } } }] } }
 *   GET /api/business-os/employees  { success, employees: [BusinessEmployee + user { id, username, email }] }
 *   GET /api/business/checkin/recent   a bare array of CHECKED_IN reservations (a few columns)
 *
 * Money is shown in cedis from the server's own cedi fields (a stay's
 * amountGhs and depositGhs, a room's basePriceGhs and weekendPriceGhs, a rate
 * night's priceGhs). Where the server sent none the page shows a dash: the
 * portal never converts a dollar figure.
 */
import { usePermission } from '@/hooks/usePermission';
import { isSentBack } from './housekeepingState';
import { businessRefusal } from './refusal';

export const DAY = 86_400_000;

// ── Rights ───────────────────────────────────────────────────────────────────

/**
 * What this person may do, as the server will judge it.
 *  - `resolving`: their rights are still being fetched (show loading, not "no access").
 *  - `allowed(keys)`: they hold one of the keys. When the rights could not be
 *    fetched they are unknown, not refused: let the server answer.
 */
export function useRights() {
  const { hasPermission, status, isOwner } = usePermission();
  return {
    resolving: status === 'unresolved' && isOwner !== true,
    allowed: (keys) => status === 'unavailable' || (status === 'unresolved' && isOwner === true) || hasPermission(keys),
  };
}

/** The server's own reservation rights (reservationController, businessRoutes). */
export const RESERVATION_READ = ['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'];
export const RESERVATION_WORK = ['reservations.manage', 'hotel.front_desk.manage'];

/** Why a read did not come back, in words: a refusal names the right, anything else is "just now". */
export function loadFailure(error, { what, right }) {
  const cap = what.charAt(0).toUpperCase() + what.slice(1);
  // Refused because of the business (not verified yet, suspended), not a right.
  const business = businessRefusal(error);
  if (business) return { title: business.title, body: business.body, refused: true };
  if (error?.statusCode === 403) {
    return { title: `You do not have access to ${what}.`, body: `It needs ${right}. Ask the owner to add it in Settings, under Team Access.`, refused: true };
  }
  return { title: `${cap} could not be loaded just now.`, body: undefined, refused: false };
}

// ── Money ────────────────────────────────────────────────────────────────────

/* Money is shown in cedis by the pages (fmtGhs from src/lib/cedi.js), from the server's cedi fields only. */

// ── Dates: a stay is whole UTC days ──────────────────────────────────────────

export const todayUtc = () => new Date().toISOString().split('T')[0];
export const addDays = (dateText, n) => new Date(Date.parse(`${dateText}T00:00:00Z`) + n * DAY).toISOString().split('T')[0];

const isMidnightUtc = (iso) => /T00:00:00(\.000)?Z$/.test(String(iso));
export const dayLabel = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—');
export const weekdayLabel = (dateText) => new Date(`${dateText}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
/** '30 Nov', or '30 Nov, 09:10' when the server recorded a time of day. */
export const whenLabel = (iso) => {
  if (!iso) return '—';
  if (isMidnightUtc(iso)) return dayLabel(iso);
  return `${dayLabel(iso)}, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

// ── Stays (a Reservation) ────────────────────────────────────────────────────

export const nightsOf = (stay) => Math.max(1, Math.round((new Date(stay.endDatetime) - new Date(stay.startDatetime)) / DAY));
export const stayLine = (stay) => `${dayLabel(stay.startDatetime)} to ${dayLabel(stay.endDatetime)} · ${nightsOf(stay)} night${nightsOf(stay) === 1 ? '' : 's'}`;
/** A stay paid in the Azaman app: its check-in is by the guest's QR or an ID check, never by hand. */
export const isPaidInApp = (stay) => stay?.metadata?.paidStay === true;
export const guestOf = (stay) => stay?.customer?.username || null;
export const roomOf = (stay) => stay?.room || null;
export const roomLine = (stay) => (stay?.room ? `Room ${stay.room.roomNumber} · ${roomTypeLabel(stay.room.roomType)}` : 'No room assigned');

// ── Rooms ────────────────────────────────────────────────────────────────────

export const ROOM_STATUS = {
  AVAILABLE: { label: 'Available', tone: 'go' },
  OCCUPIED: { label: 'Occupied', tone: 'cool' },
  RESERVED: { label: 'Reserved', tone: 'neutral' },
  DIRTY: { label: 'Dirty', tone: 'hold' },
  CLEANING: { label: 'Being cleaned', tone: 'hold' },
  MAINTENANCE: { label: 'Out of service', tone: 'stop' },
};
export const roomStatus = (status) => ROOM_STATUS[status] || { label: status ? String(status) : 'Unknown', tone: 'neutral' };

/** The five types the portal offers. The server keeps the type as free text, so others can exist. */
export const ROOM_TYPES = [
  { value: 'STANDARD', label: 'Standard' },
  { value: 'DELUXE', label: 'Deluxe' },
  { value: 'SUITE', label: 'Suite' },
  { value: 'EXECUTIVE', label: 'Executive' },
  { value: 'PRESIDENTIAL', label: 'Presidential' },
];
export const roomTypeLabel = (type) => {
  const known = ROOM_TYPES.find((t) => t.value === type);
  if (known) return known.label;
  return type ? String(type).toLowerCase().replace(/(^|[\s_-])\w/g, (m) => m.toUpperCase()).replace(/_/g, ' ') : 'Room';
};
/** Types to offer in a picker: the five, plus any other the hotel's rooms already use. */
export const roomTypeOptions = (rooms = []) => {
  const extra = [...new Set(rooms.map((r) => r.roomType).filter((t) => t && !ROOM_TYPES.some((k) => k.value === t)))];
  return [...ROOM_TYPES, ...extra.map((value) => ({ value, label: roomTypeLabel(value) }))];
};
export const floorLabel = (floor) => (floor == null ? 'No floor' : floor === 0 ? 'Ground floor' : `Floor ${floor}`);
export const AMENITIES = ['WiFi', 'AC', 'TV', 'Minibar', 'Ocean View', 'Balcony', 'Bathtub', 'Room Service', 'Coffee Maker', 'Desk'];

/**
 * The statuses the server lets a person set by hand (HotelOpsService.updateRoomStatus):
 * OCCUPIED is set only by check-in, walk-in and room moves, and a room held by a
 * checked-in stay cannot be marked AVAILABLE.
 */
export const settableStatuses = (room) => ['AVAILABLE', 'DIRTY', 'CLEANING', 'MAINTENANCE', 'RESERVED']
  .filter((s) => !(s === 'AVAILABLE' && room.currentReservationId));

/** A room that can take a walk-in or a moved guest today: the server needs status AVAILABLE; one with a stay due today is left out. */
export const isFreeToday = (room) => room.status === 'AVAILABLE' && !room.isOccupied;

// ── Readers: an answer in another shape is a failure ─────────────────────────

const shapeError = (what) => Object.assign(new Error(`The server's answer for ${what} was not in the expected shape.`), { statusCode: 502 });

export function readOverview(answer) {
  const o = answer && answer.overview;
  if (!o || typeof o !== 'object') throw shapeError('the front desk');
  const list = (v) => (Array.isArray(v) ? v : []);
  // A figure the server did not send stays null (the page draws a dash); a real 0 stays 0.
  const figure = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    date: o.date,
    arrivals: figure(o.arrivals), departures: figure(o.departures), inHouse: figure(o.inHouse),
    availableRooms: figure(o.availableRooms),
    arrivalList: list(o.arrivalList), departureList: list(o.departureList), inHouseList: list(o.inHouseList),
  };
}

export function readRack(answer) {
  if (!answer || !Array.isArray(answer.rack)) throw shapeError('the room rack');
  return answer.rack;
}

export function readRooms(answer) {
  if (!answer || !Array.isArray(answer.rooms)) throw shapeError('the rooms');
  return answer.rooms;
}

export function readEmployees(answer) {
  if (!answer || !Array.isArray(answer.employees)) throw shapeError('the team');
  return answer.employees;
}

export function readRecentCheckIns(answer) {
  if (!Array.isArray(answer)) throw shapeError('recent check-ins');
  return answer;
}

export function readRateCalendar(answer) {
  const d = answer && answer.data;
  if (!d || !Array.isArray(d.calendar) || !Array.isArray(d.roomTypes)) throw shapeError('the rate calendar');
  return d;
}

export function readTemplates(answer) {
  const t = answer && answer.templates;
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw shapeError('the checklist templates');
  return t;
}

/** Every task on the board, flat; each carries the status the server gave it. */
export function readBoard(answer) {
  const b = answer && answer.board;
  if (!b || typeof b !== 'object') throw shapeError('the housekeeping board');
  const tasks = [];
  ['pending', 'inProgress', 'completed', 'inspected', 'failed'].forEach((key) => {
    if (!Array.isArray(b[key])) throw shapeError('the housekeeping board');
    tasks.push(...b[key]);
  });
  return tasks;
}

// ── Housekeeping ─────────────────────────────────────────────────────────────

/**
 * Columns: cleans an inspector sent back first, then the order the work moves.
 * The keys are the server's statuses, but a sent-back clean is IN_PROGRESS
 * there (see isSentBack), so ask columnOf where a task belongs.
 */
export const TASK_COLUMNS = [
  { key: 'FAILED', label: 'Sent back', tone: 'stop' },
  { key: 'PENDING', label: 'To do', tone: 'neutral' },
  { key: 'IN_PROGRESS', label: 'In progress', tone: 'cool' },
  { key: 'COMPLETED', label: 'Done, to inspect', tone: 'hold' },
  { key: 'INSPECTED', label: 'Inspected', tone: 'go' },
];
/** The column a task is shown in; every task is in exactly one. */
export const columnOf = (task) => (isSentBack(task) ? 'FAILED' : task.status);

/** Target minutes for each kind of task (the portal's own working targets; the server has none). */
export const TASK_TYPES = {
  CHECKOUT_CLEAN: { label: 'Checkout clean', minutes: 45 },
  DAILY_REFRESH: { label: 'Daily refresh', minutes: 30 },
  DEEP_CLEAN: { label: 'Deep clean', minutes: 90 },
  INSPECTION: { label: 'Inspection', minutes: 20 },
  // Asked for by a guest in the app (services/stayRequestService): the task
  // carries the stay, and its description the guest's own words.
  GUEST_TOWELS: { label: 'Guest: fresh towels', minutes: 15, guest: true },
  GUEST_HOUSEKEEPING: { label: 'Guest: clean the room', minutes: 30, guest: true },
  GUEST_AMENITY: { label: 'Guest: something for the room', minutes: 20, guest: true },
  MAINTENANCE: { label: 'Repair', minutes: 60, guest: true },
};
/** The kinds staff create on the board themselves (guests ask for the others). */
export const STAFF_TASK_TYPES = Object.fromEntries(Object.entries(TASK_TYPES).filter(([, t]) => !t.guest));
export const taskTypeLabel = (type) => TASK_TYPES[type]?.label || roomTypeLabel(type);

/** 1 is urgent, 5 is normal (the column's own comment). */
export const priorityOf = (priority) => (priority <= 1 ? { label: 'Urgent', tone: 'stop' } : priority <= 4 ? { label: 'High', tone: 'hold' } : { label: 'Normal', tone: 'neutral' });

/** The list the server stores as `checklistItems`: [{ task, done }]. Plain strings are read too. */
export const checklistOf = (task) => (Array.isArray(task?.checklistItems) ? task.checklistItems : []).map((item) => (
  typeof item === 'string' ? { task: item, done: false } : { task: item?.task ?? item?.item ?? item?.name ?? '', done: item?.done === true }));

export function minutesOpen(task, now = Date.now()) {
  const from = task.startedAt || task.createdAt;
  if (!from) return null;
  return Math.max(0, Math.floor((now - new Date(from).getTime()) / 60_000));
}
/** Past its target and not yet done. */
export function isOverdue(task, now = Date.now()) {
  if (task.status !== 'PENDING' && task.status !== 'IN_PROGRESS') return false;
  const open = minutesOpen(task, now);
  const target = TASK_TYPES[task.taskType]?.minutes;
  return open != null && target != null && open > target;
}
export const openFor = (minutes) => (minutes == null ? '' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);

/** Housekeepers to offer: staff who can do the work (the server accepts HOUSEKEEPER, SUPERVISOR and MANAGER) and are on the books. */
export const ASSIGNABLE_ROLES = ['HOUSEKEEPER', 'SUPERVISOR', 'MANAGER'];
export const assignable = (employees = []) => employees.filter((e) => ASSIGNABLE_ROLES.includes(e.role) && e.status === 'ACTIVE');
export const employeeName = (e) => e?.user?.username || e?.title || 'Staff member';

// ── The room rack ────────────────────────────────────────────────────────────

export const RACK_KINDS = {
  free: { label: 'Free', tone: 'go' },
  occupied: { label: 'In house', tone: 'cool' },
  reserved: { label: 'Booked', tone: 'neutral' },
  dirty: { label: 'Dirty', tone: 'hold' },
  cleaning: { label: 'Cleaning', tone: 'hold' },
  out: { label: 'Out of service', tone: 'stop' },
};

/**
 * What one room is on one day. The server's rack answers for one date: the
 * room as it is now, and the one stay that touches that date. A stay that
 * starts at midnight the next day is not on this day (the server's query
 * counts it, so it is read strictly here). The room's own status is today's
 * state, so only today's column uses it.
 */
export function rackCell(room, dayStart, { today }) {
  const r = room.reservation;
  const start = r ? new Date(r.startDatetime).getTime() : NaN;
  const end = r ? new Date(r.endDatetime).getTime() : NaN;
  if (r && start < dayStart + DAY && end > dayStart) {
    return { kind: r.status === 'CHECKED_IN' ? 'occupied' : 'reserved', stay: r };
  }
  if (today) {
    if (room.status === 'DIRTY') return { kind: 'dirty', stay: null };
    if (room.status === 'CLEANING') return { kind: 'cleaning', stay: null };
    if (room.status === 'MAINTENANCE') return { kind: 'out', stay: null };
    if (room.status === 'OCCUPIED') return { kind: 'occupied', stay: null };
    if (room.status === 'RESERVED') return { kind: 'reserved', stay: null };
  }
  return { kind: 'free', stay: null };
}

// ── Walk-ins ─────────────────────────────────────────────────────────────────

/**
 * When a walk-in booked now ends. The server's createWalkIn starts the stay
 * at the moment of booking and ends it the same time of day `nights` days
 * later, not at a checkout hour.
 */
export const walkInEnd = (nights, now = Date.now()) => now + Math.max(1, parseInt(nights, 10) || 1) * DAY;

/**
 * Whether a walk-in of `nights` in `roomId`, booked at `now`, meets another
 * stay, read from the rack days starting today (`days[i]` is the rack for
 * today + i, or undefined while it is not loaded). The server refuses a
 * walk-in that overlaps any pending, confirmed or checked-in stay
 * (hotelRoomAvailability.findOverlappingStay: start < end and end > start),
 * so the same test is made here, on the stays' exact times.
 *
 * Returns one of:
 *   { state: 'clash', from, status, maxNights } the earliest stay met, and how
 *        many whole nights fit before it (0: the room is not free now);
 *   { state: 'beyond', checkedNights } no stay in the days the rack covers,
 *        but the stay runs past them (the server checks the rest);
 *   { state: 'unknown' } a day it runs through is not loaded yet;
 *   { state: 'clear' } no stay in any day it runs through.
 * A closure (room block) is not on the rack: the server answers for those.
 */
export function walkInClash(days, roomId, nights, now = Date.now()) {
  if (!roomId) return { state: 'clear' };
  const end = walkInEnd(nights, now);
  const firstDay = Date.parse(`${new Date(now).toISOString().split('T')[0]}T00:00:00Z`);
  let clash = null;
  let unknown = false;
  let beyond = false;
  for (let i = 0; firstDay + i * DAY < end; i += 1) {
    if (i >= days.length) { beyond = true; break; }
    const rack = days[i];
    if (!Array.isArray(rack)) { unknown = true; continue; }
    const stay = rack.find((r) => r.id === roomId)?.reservation;
    if (!stay) continue;
    const start = Date.parse(stay.startDatetime);
    const finish = Date.parse(stay.endDatetime);
    if (start < end && finish > now && (!clash || start < clash.from)) clash = { from: start, status: stay.status };
  }
  if (clash) return { state: 'clash', ...clash, maxNights: Math.max(0, Math.floor((clash.from - now) / DAY)) };
  if (unknown) return { state: 'unknown' };
  if (beyond) return { state: 'beyond', checkedNights: days.length };
  return { state: 'clear' };
}

// ── Rates ────────────────────────────────────────────────────────────────────

/**
 * A cedi amount typed into a rate box: more than 0 with at most two
 * decimals, as the server takes it. Returns the exact text to send, or null.
 */
export function cediAmount(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(t)) return null;
  return Number(t) > 0 ? t : null;
}

/**
 * The weekend nights with no custom rate, each with a cedi rate a fifth above
 * its room type's base cedi price. A room type with no cedi base price is left
 * out: nothing is worked out from a missing price.
 */
export function weekendJobsFor(calendar, rooms) {
  const jobs = [];
  (calendar?.roomTypes || []).forEach((roomType) => {
    const raw = rooms.find((r) => r.roomType === roomType && r.basePriceGhs != null && r.basePriceGhs !== '')?.basePriceGhs;
    const base = Number(raw);
    if (raw == null || !Number.isFinite(base) || base <= 0) return;
    const raised = (Math.round(base * 100 * 1.2) / 100).toFixed(2);
    (calendar.calendar || []).filter((d) => d.isWeekend && !d.cells[roomType]?.hasOverride).forEach((d) => {
      jobs.push({ roomType, date: d.date, priceGhs: raised });
    });
  });
  return jobs;
}
