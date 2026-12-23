import { describe, expect, it } from 'vitest';
import {
  FLOOR_H, MAX_PER_ROW, STATE_KEYS, allRooms, buildingOf, neighbourRoom, roomVisual, serverStatusOf, spokenRoom, stateCounts,
} from './stayTwinModel';

const room = (id, roomNumber, floor, status) => ({ id, roomNumber, floor, status });

describe('what a room shows', () => {
  it('dresses every status the server can send, and nothing else', () => {
    expect(roomVisual(room('a', '1', 1, 'AVAILABLE'))).toMatchObject({ key: 'vacant', label: 'Vacant', known: true, props: ['bed-made'] });
    expect(roomVisual(room('a', '1', 1, 'OCCUPIED')).props).toEqual(['bed-made', 'suitcase']);
    expect(roomVisual(room('a', '1', 1, 'RESERVED')).props).toEqual(['bed-made', 'welcome-card']);
    expect(roomVisual(room('a', '1', 1, 'DIRTY')).props).toEqual(['bed-unmade']);
    expect(roomVisual(room('a', '1', 1, 'CLEANING')).props).toEqual(['bed-unmade', 'cart']);
    expect(roomVisual(room('a', '1', 1, 'MAINTENANCE'))).toMatchObject({ key: 'maintenance', tone: 'stop', props: ['bed-made', 'toolbox'] });
    expect(STATE_KEYS).toHaveLength(6);
  });

  it('draws a status it does not know, or none, as a grey dash and never as vacant', () => {
    [room('a', '1', 1, 'WHO_KNOWS'), room('a', '1', 1, undefined), room('a', '1', 1, null), null].forEach((r) => {
      expect(roomVisual(r)).toEqual({ key: 'unknown', label: '—', tone: 'neutral', known: false, props: [] });
    });
    expect(spokenRoom(room('a', '101', 1, 'WHO_KNOWS'))).toBe('Room 101, status unknown');
    expect(spokenRoom(room('a', '101', 1, 'OCCUPIED'))).toBe('Room 101, occupied');
  });

  it('reports the server status as the server gave it, so a change is confirmed only when the server shows it', () => {
    expect(serverStatusOf(room('a', '1', 1, 'DIRTY'))).toBe('DIRTY');
    expect(serverStatusOf(room('a', '1', 1, null))).toBe('UNKNOWN');
    expect(serverStatusOf(undefined)).toBeUndefined();
  });

  it('counts rooms by state and counts the unreadable ones apart', () => {
    const c = stateCounts([room('a', '1', 1, 'AVAILABLE'), room('b', '2', 1, 'AVAILABLE'), room('c', '3', 1, 'NOPE'), room('d', '4', 1, 'DIRTY')]);
    expect(c).toMatchObject({ vacant: 2, dirty: 1, occupied: 0, unknown: 1 });
  });
});

describe('the building', () => {
  const rooms = [
    room('g', 'G01', null, 'AVAILABLE'), room('c', '201', 2, 'OCCUPIED'), room('a', '101', 1, 'AVAILABLE'),
    room('b', '110', 1, 'DIRTY'), room('d', '102', 1, 'AVAILABLE'), room('e', '301', 3, 'RESERVED'),
  ];
  const b = buildingOf(rooms);

  it('stacks the floors top first with rooms with no floor last', () => {
    expect(b.floors.map((f) => f.label)).toEqual(['Floor 3', 'Floor 2', 'Floor 1', 'No floor']);
    expect(b.floors.map((f) => f.key)).toEqual(['3', '2', '1', 'none']);
  });

  it('orders rooms by number as a person reads it (102 before 110)', () => {
    expect(b.floors[2].rooms.map((r) => r.number)).toEqual(['101', '102', '110']);
  });

  it('puts the lowest floor on the ground and each floor one storey higher', () => {
    expect(b.levelOf(b.floors.length - 1)).toBe(0);
    expect(b.levelOf(0)).toBeCloseTo((b.floors.length - 1) * FLOOR_H);
    expect(b.height).toBeCloseTo(4 * FLOOR_H);
  });

  it('centres rooms on the building and wraps a long floor', () => {
    const [x0] = b.spotOf(b.floors[2].rooms[0]);
    const [x2] = b.spotOf(b.floors[2].rooms[2]);
    expect(x0).toBeCloseTo(-x2);
    const long = buildingOf(Array.from({ length: 23 }, (_, i) => room(`r${i}`, String(100 + i), 1, 'AVAILABLE')));
    expect(long.perRow).toBe(MAX_PER_ROW);
    expect(long.floors[0].rows).toBe(3);
    expect(long.floors[0].rooms[MAX_PER_ROW]).toMatchObject({ col: 0, row: 1 });
  });

  it('shrinks a big building to fit the camera and never enlarges a small one', () => {
    expect(buildingOf([room('a', '1', 1, 'AVAILABLE')]).fitScale()).toBe(1);
    expect(buildingOf(Array.from({ length: 30 }, (_, i) => room(`r${i}`, String(i), i % 10, 'AVAILABLE'))).fitScale()).toBeLessThan(1);
  });

  it('handles a hotel with no rooms', () => {
    const empty = buildingOf([]);
    expect(empty.floors).toEqual([]);
    expect(allRooms(empty)).toEqual([]);
  });

  it('moves between rooms with the arrow keys, staying put at an edge', () => {
    expect(neighbourRoom(b, 'a', 'ArrowRight')).toBe('d');
    expect(neighbourRoom(b, 'a', 'ArrowLeft')).toBe('a');
    expect(neighbourRoom(b, 'a', 'ArrowUp')).toBe('c');     // floor 2, same place (its only room)
    expect(neighbourRoom(b, 'e', 'ArrowUp')).toBe('e');     // already the top floor
    expect(neighbourRoom(b, 'b', 'ArrowDown')).toBe('g');   // the floor below has one room: the last one
    expect(neighbourRoom(b, 'missing', 'ArrowLeft')).toBe('missing');
  });
});
