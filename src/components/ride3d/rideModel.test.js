import { describe, expect, it } from 'vitest';
import { BOARD_LIMIT, boardCounts, placeOf, routeBoard, seatsOf, seatsText } from './rideModel';
import { sceneRoutes } from './rideSupport';

const NOW = new Date('2026-12-15T10:00:00').getTime();
const trip = (id, extra = {}) => ({
  id, routeName: 'Accra express', origin: 'Accra', destination: 'Kumasi', departureAt: '2026-12-15T14:00:00',
  status: 'SCHEDULED', vehicle: { make: 'Yutong', model: 'ZK6', licensePlate: `GR-${id}`, capacity: 40 }, _count: { seats: 10 }, ...extra,
});

describe('placeOf', () => {
  it('puts a trip that has not left at the start, known', () => {
    for (const status of ['SCHEDULED', 'BOARDING', 'DELAYED', 'ACTIVE']) expect(placeOf(trip('a', { status }), NOW)).toEqual({ at: 'start', known: true });
  });
  it('never invents a position for a trip on the road', () => {
    expect(placeOf(trip('a', { status: 'DEPARTED' }), NOW)).toEqual({ at: 'start', known: false, why: 'road' });
  });
  it('treats a status it does not know as not known, not as scheduled', () => {
    expect(placeOf(trip('a', { status: 'SOMETHING_NEW' }), NOW)).toEqual({ at: 'start', known: false, why: 'unknown' });
    expect(placeOf(trip('a', { status: undefined }), NOW).known).toBe(false);
  });
  it('shows an arrival only on the day it left; settled and cancelled trips are history', () => {
    expect(placeOf(trip('a', { status: 'ARRIVED' }), NOW)).toEqual({ at: 'end', known: true });
    expect(placeOf(trip('a', { status: 'ARRIVED', departureAt: '2026-12-10T08:00:00' }), NOW)).toBeNull();
    expect(placeOf(trip('a', { status: 'COMPLETED' }), NOW)).toBeNull();
    expect(placeOf(trip('a', { status: 'CANCELLED' }), NOW)).toBeNull();
  });
});

describe('seatsOf', () => {
  it('reads taken and capacity, and the fill only when both are known', () => {
    expect(seatsOf(trip('a'))).toEqual({ taken: 10, capacity: 40, fill: 0.25 });
  });
  it('keeps an unknown figure null, never 0', () => {
    expect(seatsOf(trip('a', { _count: undefined }))).toEqual({ taken: null, capacity: 40, fill: null });
    expect(seatsOf(trip('a', { vehicle: null }))).toEqual({ taken: 10, capacity: null, fill: null });
    expect(seatsOf(trip('a', { vehicle: { capacity: 0 }, _count: { seats: 'x' } }))).toEqual({ taken: null, capacity: null, fill: null });
  });
  it('writes seats with a dash for what is not known', () => {
    expect(seatsText({ taken: 10, capacity: 40 })).toBe('10 / 40');
    expect(seatsText({ taken: null, capacity: 40 })).toBe('— / 40');
    expect(seatsText({ taken: 3, capacity: null })).toBe('3 / —');
    expect(seatsText({ taken: null, capacity: null })).toBe('—');
  });
});

describe('routeBoard', () => {
  it('is null for an answer that is not a list, so the page shows a failure and not an empty board', () => {
    expect(routeBoard(null, NOW)).toBeNull();
    expect(routeBoard({ trips: [] }, NOW)).toBeNull();
  });
  it('groups trips by origin and destination, in departure order', () => {
    const board = routeBoard([
      trip('late', { departureAt: '2026-12-15T18:00:00' }),
      trip('early', { departureAt: '2026-12-15T07:00:00' }),
      trip('other', { origin: 'Accra', destination: 'Tamale' }),
    ], NOW);
    expect(board.lines.map((l) => l.name)).toEqual(['Accra to Kumasi', 'Accra to Tamale']);
    expect(board.lines[0].vehicles.map((v) => v.id)).toEqual(['early', 'late']);
    expect(board.history).toBe(0);
  });
  it('counts history apart and leaves it off the board', () => {
    const board = routeBoard([trip('a'), trip('b', { status: 'COMPLETED' }), trip('c', { status: 'CANCELLED' })], NOW);
    expect(board.shown).toBe(1);
    expect(board.history).toBe(2);
  });
  it('is an empty board, not null, for a list with nothing on it', () => {
    expect(routeBoard([], NOW)).toEqual({ lines: [], shown: 0, more: 0, history: 0 });
  });
  it('draws at most BOARD_LIMIT trips and says how many were left out', () => {
    const many = Array.from({ length: BOARD_LIMIT + 5 }, (_, i) => trip(`t${i}`, { departureAt: `2026-12-15T${String(10 + (i % 12)).padStart(2, '0')}:00:00` }));
    const board = routeBoard(many, NOW);
    expect(board.shown).toBe(BOARD_LIMIT);
    expect(board.more).toBe(5);
  });
  it('names a trip with no origin or destination from its route, or says it is not named', () => {
    const board = routeBoard([trip('a', { origin: '', destination: null }), trip('b', { origin: null, destination: null, routeName: '' })], NOW);
    expect(board.lines.map((l) => l.name).sort()).toEqual(['Accra express', 'Route not named']);
  });
  it('skips rows that are not trips', () => {
    expect(routeBoard([null, 4, 'x', trip('a')], NOW).shown).toBe(1);
  });
  it('says position and seats as unknown in the spoken sentence, never 0 or on time', () => {
    const board = routeBoard([trip('a', { status: 'DEPARTED', _count: undefined, departureAt: null })], NOW);
    const [v] = board.lines[0].vehicles;
    expect(v.known).toBe(false);
    expect(v.spoken).toContain('position not shared');
    expect(v.spoken).toContain('seats not known');
    expect(v.spoken).toContain('departure time not known');
    expect(v.spoken).not.toMatch(/\b0\b|on time/);
  });
  it('uses the plate, else the vehicle name, as the label', () => {
    const board = routeBoard([trip('a', { vehicle: { make: 'Toyota', model: 'Voxy', capacity: 7 } })], NOW);
    expect(board.lines[0].vehicles[0].label).toBe('Toyota Voxy');
  });
});

describe('boardCounts', () => {
  it('counts a vehicle on the road and one with an unknown status apart from those at a stop', () => {
    const board = routeBoard([trip('a'), trip('b', { status: 'DEPARTED' }), trip('c', { status: 'ARRIVED' }), trip('d', { status: 'WEIRD' })], NOW);
    expect(boardCounts(board)).toEqual({ atStart: 1, onRoad: 1, arrived: 1, unknown: 1 });
  });
});

describe('sceneRoutes', () => {
  it('queues start vehicles from the start post and end vehicles from the end post, never off the ribbon', () => {
    const board = routeBoard([trip('a'), trip('b', { departureAt: '2026-12-15T15:00:00' }), trip('c', { status: 'ARRIVED' })], NOW);
    const [line] = sceneRoutes(board).lines;
    const x = Object.fromEntries(line.vehicles.map((v) => [v.id, v.x]));
    expect(x.a).toBeLessThan(x.b);
    expect(x.a).toBeLessThan(0);
    expect(x.c).toBeGreaterThan(0);
  });
  it('keeps lines apart and frames them', () => {
    const board = routeBoard([trip('a'), trip('b', { destination: 'Tamale' }), trip('c', { destination: 'Cape Coast' })], NOW);
    const scene = sceneRoutes(board);
    const zs = scene.lines.map((l) => l.z);
    expect(new Set(zs).size).toBe(3);
    expect(scene.depth).toBeGreaterThan(zs[2] - zs[0]);
  });
  it('is a framed empty scene for no board', () => {
    expect(sceneRoutes(null).lines).toEqual([]);
  });
});
