/**
 * The hotel building twin, as plain data: what each room shows, which floor it
 * is on, and where it stands. No three.js here, so the flat plan, the page and
 * the tests never load the 3D code.
 *
 * Everything comes from the rooms the server sent (GET .../hotel/rooms). A room
 * whose status this portal does not know (or that has none) is unknown: a grey
 * "—", nothing on its bed, never read as vacant.
 *
 * Scene units are metres, x to the right and z towards the viewer, with the
 * origin at the middle of the building.
 */
import { floorLabel } from '@/lib/hotelModel';

export const UNKNOWN_LABEL = '—';

/**
 * What is in the room for each status the server can report (plan V.4):
 * a made bed (clean and vacant), a suitcase (a guest is in), a welcome card
 * (a booking is held), an unmade bed (dirty), a cleaning cart, a toolbox
 * (out of order). Only statuses the server really sent are dressed.
 */
const STATES = {
  AVAILABLE: { key: 'vacant', label: 'Vacant', tone: 'go', props: ['bed-made'] },
  OCCUPIED: { key: 'occupied', label: 'Occupied', tone: 'cool', props: ['bed-made', 'suitcase'] },
  RESERVED: { key: 'reserved', label: 'Reserved', tone: 'neutral', props: ['bed-made', 'welcome-card'] },
  DIRTY: { key: 'dirty', label: 'Dirty', tone: 'hold', props: ['bed-unmade'] },
  CLEANING: { key: 'cleaning', label: 'To be cleaned', tone: 'hold', props: ['bed-unmade', 'cart'] },
  MAINTENANCE: { key: 'maintenance', label: 'Out of service', tone: 'stop', props: ['bed-made', 'toolbox'] },
};

export const STATE_KEYS = Object.values(STATES).map((s) => s.key);

/** { key, label, tone, known, props } for a room row from the server. */
export function roomVisual(room) {
  const state = room ? STATES[room.status] : null;
  if (!state) return { key: 'unknown', label: UNKNOWN_LABEL, tone: 'neutral', known: false, props: [] };
  return { ...state, known: true };
}

/** The word a screen reader hears for a room: "Room 101, vacant". */
export const spokenRoom = (room, visual = roomVisual(room)) => `Room ${room.roomNumber}, ${visual.known ? visual.label.toLowerCase() : 'status unknown'}`;

/**
 * What the server reports for a room, in the shape TwinStateFrame compares.
 * A room with no status is 'UNKNOWN' (drawn as unknown), not "still loading".
 */
export const serverStatusOf = (room) => (room ? room.status ?? 'UNKNOWN' : undefined);

/** How many rooms are in each state, plus how many the portal could not read. */
export function stateCounts(rooms) {
  const counts = Object.fromEntries(STATE_KEYS.map((k) => [k, 0]));
  counts.unknown = 0;
  rooms.forEach((r) => { counts[roomVisual(r).key] += 1; });
  return counts;
}

/* ---------- The building ---------- */

export const ROOM_W = 1.6;
export const ROOM_D = 1.6;
export const ROOM_GAP = 0.25;
export const FLOOR_H = 1.5;
export const MAX_PER_ROW = 10;

const NO_FLOOR = 'none';
export const floorKeyOf = (room) => (room.floor == null ? NO_FLOOR : String(room.floor));
const byNumber = (a, b) => String(a.roomNumber).localeCompare(String(b.roomNumber), 'en', { numeric: true });

/**
 * The floors, top floor first, each with its rooms in room-number order and the
 * place of each room on the floor (column and row; a long floor wraps after
 * MAX_PER_ROW). Rooms with no floor sit in a last group, "No floor".
 */
export function buildingOf(rooms) {
  const groups = new Map();
  rooms.forEach((room) => {
    const key = floorKeyOf(room);
    if (!groups.has(key)) groups.set(key, { key, floor: room.floor ?? null, rooms: [] });
    groups.get(key).rooms.push(room);
  });
  const floors = [...groups.values()].sort((a, b) => {
    if (a.floor == null) return 1;
    if (b.floor == null) return -1;
    return b.floor - a.floor;
  });
  const widest = Math.max(1, ...floors.map((f) => f.rooms.length));
  const perRow = Math.min(MAX_PER_ROW, widest);
  floors.forEach((f) => {
    f.label = floorLabel(f.floor);
    f.rooms = f.rooms.slice().sort(byNumber).map((room, i) => ({ id: room.id, number: room.roomNumber, room, col: i % perRow, row: Math.floor(i / perRow) }));
    f.rows = Math.max(1, Math.ceil(f.rooms.length / perRow));
  });
  const rows = Math.max(1, ...floors.map((f) => f.rows));
  const pitchX = ROOM_W + ROOM_GAP;
  const pitchZ = ROOM_D + ROOM_GAP;
  const width = perRow * pitchX;
  const depth = rows * pitchZ;
  const height = Math.max(1, floors.length) * FLOOR_H;
  return {
    floors, perRow, rows, width, depth, height,
    /** Where a room stands on its floor, in metres from the middle of the building. */
    spotOf: (placed) => [(placed.col - (perRow - 1) / 2) * pitchX, (placed.row - (rows - 1) / 2) * pitchZ],
    /** Height of a floor's slab: the lowest floor is at the ground. */
    levelOf: (index) => (floors.length - 1 - index) * FLOOR_H,
    /** How much to shrink the whole building so the fixed camera frames it. */
    fitScale: (planOnly = false) => (planOnly
      ? Math.min(1, 9 / width, 6.5 / depth)
      : Math.min(1, 7 / height, 7 / width, 7 / depth)),
  };
}

/** Every room, floor by floor, top to bottom. */
export const allRooms = (building) => building.floors.flatMap((f) => f.rooms);

/**
 * Which room the arrow keys move to (the flat plan's keyboard way round).
 * Left and right walk along the floor; up and down go to the same place on the
 * floor above or below (the last room when that floor is shorter).
 */
export function neighbourRoom(building, id, key) {
  const fi = building.floors.findIndex((f) => f.rooms.some((r) => r.id === id));
  if (fi < 0) return id;
  const floor = building.floors[fi];
  const ri = floor.rooms.findIndex((r) => r.id === id);
  if (key === 'ArrowLeft') return floor.rooms[Math.max(0, ri - 1)].id;
  if (key === 'ArrowRight') return floor.rooms[Math.min(floor.rooms.length - 1, ri + 1)].id;
  const other = building.floors[fi + (key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0)];
  if (!other || other === floor) return id;
  return other.rooms[Math.min(other.rooms.length - 1, ri)].id;
}
