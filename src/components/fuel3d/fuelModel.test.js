import { describe, expect, it } from 'vitest';
import { agoText, forecourtCounts, forecourtOf, initialsOf, pumpState, pumpsFrom, tankLevel, tanksFrom } from './fuelModel';
import { sceneForecourt } from './fuelSupport';

const NOW = new Date('2026-12-15T12:00:00Z').getTime();
const minsAgo = (n) => new Date(NOW - n * 60000).toISOString();

describe('pumpState', () => {
  it('names the states the design note defines', () => {
    expect(pumpState('IDLE')).toMatchObject({ label: 'Idle', tone: 'idle', known: true });
    expect(pumpState('dispensing')).toMatchObject({ label: 'Pumping', tone: 'busy' });
    expect(pumpState('OFFLINE').tone).toBe('off');
    expect(pumpState('ISSUE').tone).toBe('issue');
  });
  it('never reads a missing or new state as idle', () => {
    for (const s of [undefined, null, '', 'SOMETHING_NEW', 4]) {
      expect(pumpState(s)).toMatchObject({ known: false, tone: 'unknown', label: 'State not known' });
    }
  });
});

describe('pumpsFrom', () => {
  it('is null for an answer that is not a pump list, so the page shows a failure', () => {
    expect(pumpsFrom(null)).toBeNull();
    expect(pumpsFrom({})).toBeNull();
    expect(pumpsFrom({ pumps: 'x' })).toBeNull();
  });
  it('is an empty list, not null, for a station with no pumps', () => {
    expect(pumpsFrom({ pumps: [] })).toEqual([]);
  });
  it('reads number, state and the attendant, sorted by number with unknown numbers last', () => {
    const pumps = pumpsFrom({ pumps: [
      { pumpId: 'c', state: 'IDLE' },
      { pumpId: 'b', number: 2, state: 'IDLE' },
      { pumpId: 'a', number: 1, state: 'DISPENSING', attendant: { name: 'Kofi Mensah' } },
    ] });
    expect(pumps.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(pumps[0]).toMatchObject({ name: 'Pump 1', attendant: 'KM', spoken: 'Pump 1, pumping, KM' });
    expect(pumps[2].name).toBe('Pump');
  });
  it('skips rows with no id and says an unknown state as unknown, never idle', () => {
    const pumps = pumpsFrom({ pumps: [null, 3, { number: 9 }, { pumpId: 'x', number: 3 }] });
    expect(pumps).toHaveLength(1);
    expect(pumps[0].state.known).toBe(false);
    expect(pumps[0].spoken).toBe('Pump 3, state not known');
  });
});

describe('initialsOf', () => {
  it('takes first and last initials, or two letters of one name, or nothing', () => {
    expect(initialsOf('Kofi Mensah')).toBe('KM');
    expect(initialsOf('Ama Serwaa Boateng')).toBe('AB');
    expect(initialsOf('Yaw')).toBe('YA');
    expect(initialsOf('  ')).toBeNull();
    expect(initialsOf(undefined)).toBeNull();
  });
});

describe('agoText', () => {
  it('says how long ago, and is null when it cannot', () => {
    expect(agoText(minsAgo(0), NOW)).toBe('just now');
    expect(agoText(minsAgo(14), NOW)).toBe('14 min ago');
    expect(agoText(minsAgo(180), NOW)).toBe('3 h ago');
    expect(agoText(minsAgo(60 * 49), NOW)).toBe('2 d ago');
    expect(agoText(null, NOW)).toBeNull();
    expect(agoText('not a date', NOW)).toBeNull();
    expect(agoText(minsAgo(-5), NOW)).toBeNull();
  });
});

describe('tankLevel', () => {
  const tank = { capacityL: 10000, lastDipL: 4000, lastDipAt: minsAgo(14), estimatedNowL: null, reorderLevelL: 2000 };
  it('uses the last dip, with its age, when there is no estimate', () => {
    expect(tankLevel(tank, NOW)).toMatchObject({ litres: 4000, basis: 'dip', fill: 0.4, low: false, reading: 'dip 14 min ago' });
  });
  it('prefers the server estimate and says it is one', () => {
    const l = tankLevel({ ...tank, estimatedNowL: 1500 }, NOW);
    expect(l).toMatchObject({ litres: 1500, basis: 'estimate', low: true });
    expect(l.reading).toBe('estimated from a dip 14 min ago');
  });
  it('has no level, no fill and no low flag when there is no reading; never an empty tank', () => {
    const l = tankLevel({ capacityL: 10000, lastDipL: null, estimatedNowL: null, reorderLevelL: 2000 }, NOW);
    expect(l).toMatchObject({ litres: null, fill: null, low: null, reading: null });
  });
  it('reads string decimals and ignores junk, and a real 0 is a real empty tank', () => {
    expect(tankLevel({ capacityL: '5000.000', lastDipL: '2500.000', lastDipAt: minsAgo(1) }, NOW).fill).toBe(0.5);
    expect(tankLevel({ capacityL: 'x', lastDipL: 'y' }, NOW).litres).toBeNull();
    expect(tankLevel({ capacityL: 5000, lastDipL: 0, lastDipAt: minsAgo(1) }, NOW)).toMatchObject({ litres: 0, fill: 0 });
  });
  it('has litres but no fill when the capacity is not known, and no low flag without a reorder level', () => {
    expect(tankLevel({ lastDipL: 900, lastDipAt: minsAgo(1) }, NOW)).toMatchObject({ litres: 900, fill: null, low: null });
  });
  it('trusts the server LOW state over its own comparison', () => {
    expect(tankLevel({ ...tank, state: 'LOW' }, NOW).low).toBe(true);
  });
});

describe('tanksFrom', () => {
  it('is null for an answer that is not a tank list', () => {
    expect(tanksFrom({ tanks: {} }, NOW)).toBeNull();
    expect(tanksFrom(undefined, NOW)).toBeNull();
  });
  it('says the level and when it was read, in litres, or a dash', () => {
    const [a, b] = tanksFrom({ tanks: [
      { tankId: 't1', label: 'Tank 1', grade: 'Diesel', capacityL: 10000, lastDipL: 4000, lastDipAt: minsAgo(14), reorderLevelL: 2000 },
      { tankId: 't2', label: 'Tank 2', grade: 'Petrol', capacityL: 10000 },
    ] }, NOW);
    expect(a.litresText).toMatch(/^4[,.\s]?000 L$/);
    expect(a.spoken).toContain('dip 14 min ago');
    expect(b.litresText).toBe('—');
    expect(b.spoken).toBe('Tank 2, Petrol, level not known');
  });
  it('shows days left only when the server sent it; the portal does not forecast', () => {
    const [a, b] = tanksFrom({ tanks: [
      { tankId: 'a', capacityL: 100, lastDipL: 50, daysLeft: 3.5 },
      { tankId: 'b', capacityL: 100, lastDipL: 50 },
    ] }, NOW);
    expect(a.daysLeft).toBe(3.5);
    expect(b.daysLeft).toBeNull();
  });
  it('names a tank with no label by its place', () => {
    expect(tanksFrom({ tanks: [{ tankId: 'a' }] }, NOW)[0].label).toBe('Tank 1');
  });
});

describe('forecourt layout and counts', () => {
  const pumps = pumpsFrom({ pumps: [
    { pumpId: 'a', number: 1, islandId: 'i1', state: 'IDLE' },
    { pumpId: 'b', number: 2, islandId: 'i1', state: 'DISPENSING' },
    { pumpId: 'c', number: 3, islandId: 'i2', state: 'OFFLINE' },
    { pumpId: 'd', number: 4, islandId: 'i2' },
    { pumpId: 'e', number: 5, islandId: 'i2', state: 'ISSUE' },
  ] });
  const tanks = tanksFrom({ tanks: [
    { tankId: 't1', capacityL: 100, lastDipL: 10, lastDipAt: minsAgo(1), reorderLevelL: 20 },
    { tankId: 't2', capacityL: 100 },
  ] }, NOW);
  it('groups pumps by island and names islands only when there is more than one', () => {
    const fc = forecourtOf({ pumps, tanks });
    expect(fc.islands.map((i) => [i.name, i.pumps.length])).toEqual([['Island 1', 2], ['Island 2', 3]]);
    expect(forecourtOf({ pumps: pumps.slice(0, 1), tanks }).islands[0].name).toBe('Pumps');
  });
  it('counts by what the server said, and a pump with no state apart from the rest', () => {
    expect(forecourtCounts({ pumps, tanks })).toEqual({ pumps: 5, busy: 1, offline: 1, issues: 1, unknownPumps: 1, lowTanks: 1, unknownTanks: 1 });
  });
  it('stands pumps in rows and tanks in a row below, inside the frame', () => {
    const scene = sceneForecourt(forecourtOf({ pumps, tanks }));
    expect(scene.islands).toHaveLength(2);
    expect(scene.islands[0].z).toBeLessThan(scene.islands[1].z);
    expect(scene.tanks[0].z).toBeGreaterThan(scene.islands[1].z);
    expect(scene.islands[1].pumps.map((p) => p.x)).toEqual([...scene.islands[1].pumps.map((p) => p.x)].sort((x, y) => x - y));
    expect(Math.abs(scene.islands[1].pumps[0].x)).toBeLessThan(scene.width / 2);
  });
  it('frames an empty forecourt', () => {
    expect(sceneForecourt(forecourtOf({ pumps: [], tanks: [] })).islands).toEqual([]);
  });
});
