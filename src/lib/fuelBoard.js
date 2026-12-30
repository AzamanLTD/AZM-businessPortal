/**
 * What fuel a station has and what it costs, as its own people said it.
 *
 * Backend (routes/businessOSFuelRoutes.js, right fuel.board.manage):
 *   GET    /api/business-os/fuel/stations
 *   PUT    /api/business-os/fuel/stations/:id/grades/:grade  { isAvailable?, priceGhs? }
 *   DELETE /api/business-os/fuel/stations/:id/grades/:grade
 *   POST   /api/business-os/fuel/stations/:id/still-right             { expectedBoard }
 *   PUT    /api/business-os/fuel/grades/:grade/price         { priceGhs }
 *
 * The word on stock and the price are two facts with two times. A word grows
 * old: after `freshHours` nobody knows, so it reads "Not confirmed". The server
 * decides that; it is worked out here again so an open page grows old too.
 */
import { request } from '@/lib/api';
import { workplaceRequest } from '@/lib/workplaceRequest';

export const FUEL_RIGHT = 'fuel.board.manage';
const DEFAULT_FRESH_HOURS = 12;
const MAX_PRICE = 200;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const validId = (id) => typeof id === 'string' && id.trim() !== '';
const validStation = (station) => validId(station?.id) && Array.isArray(station.board) &&
  station.board.every((l) => validId(l?.grade) && typeof l.isAvailable === 'boolean' &&
    (l.priceGhs === null || (typeof l.priceGhs === 'string' && readPrice(l.priceGhs).value)) &&
    (l.state === 'NOT_CONFIRMED' || l.state === (l.isAvailable ? 'AVAILABLE' : 'FINISHED'))) &&
  new Set(station.board.map(l => l.grade)).size === station.board.length;

function verify(condition) {
  if (!condition) throw Object.assign(new Error('Could not verify the update. Review the refreshed fuel board.'), {
    statusCode: 502, code: 'FUEL_UNVERIFIED',
  });
}

function snapshot(station) {
  verify(validStation(station) && station.board.length > 0);
  return station.board.map(({ grade, isAvailable, priceGhs }) => ({
    grade, isAvailable, priceGhs: priceGhs === null ? null : readPrice(priceGhs).value,
  }));
}

export function fuelBoardApiFor(businessId) {
  const send = workplaceRequest(request, businessId);
  const at = (station, grade) => `/api/business-os/fuel/stations/${encodeURIComponent(station)}/grades/${encodeURIComponent(grade)}`;
  const put = (path, body) => send(path, { method: 'PUT', body: JSON.stringify(body) });
  const save = async (station, grade, fields) => {
    const reply = fields ? await put(at(station, grade), fields) : await send(at(station, grade), { method: 'DELETE' });
    verify(reply?.success === true && reply.station?.id === station && validStation(reply.station));
    const line = reply.station.board.find(l => l.grade === grade);
    verify(fields ? line && Object.entries(fields).every(([key, value]) => line[key] === value) : !line);
    return reply;
  };
  return {
    read: async () => readFuelBoard(await send('/api/business-os/fuel/stations', { cache: 'no-store' })),
    say: (station, grade, isAvailable) => save(station, grade, { isAvailable }),
    add: (station, grade, priceGhs) => save(station, grade, priceGhs ? { isAvailable: true, priceGhs } : { isAvailable: true }),
    price: (station, grade, priceGhs) => save(station, grade, { priceGhs }),
    drop: (station, grade) => save(station, grade, null),
    stillRight: async (station) => {
      const expectedBoard = snapshot(station);
      const reply = await send(`/api/business-os/fuel/stations/${encodeURIComponent(station.id)}/still-right`, {
        method: 'POST', body: JSON.stringify({ expectedBoard }),
      });
      verify(reply?.success === true && reply.station?.id === station.id);
      const actual = snapshot(reply.station);
      verify(actual.length === expectedBoard.length && expectedBoard.every(expected => actual.some(l =>
        l.grade === expected.grade && l.isAvailable === expected.isAvailable && l.priceGhs === expected.priceGhs)));
      return reply;
    },
    priceEverywhere: async (grade, priceGhs, expectedStationIds) => {
      const reply = await put(`/api/business-os/fuel/grades/${encodeURIComponent(grade)}/price`, { priceGhs, expectedStationIds });
      verify(reply?.success === true && reply.changed === expectedStationIds.length &&
        Array.isArray(reply.stations) && reply.stations.every(validStation));
      const sellers = reply.stations.filter(s => s.board.some(l => l.grade === grade));
      verify(sellers.length === expectedStationIds.length && expectedStationIds.every(id =>
        sellers.some(s => s.id === id && s.board.some(l => l.grade === grade && l.priceGhs === priceGhs))));
      return reply;
    },
  };
}

/** The server's answer, or an error: an unreadable station is never an empty board. */
export function readFuelBoard(raw) {
  if (raw?.success !== true || !Array.isArray(raw.stations) || !Array.isArray(raw.grades) ||
      !raw.grades.every(g => validId(g?.id)) || !raw.stations.every(validStation) ||
      new Set(raw.stations.map(s => s.id)).size !== raw.stations.length) {
    throw Object.assign(new Error('The answer about the fuel board could not be read.'), { statusCode: 502 });
  }
  return {
    freshHours: Number(raw.freshHours) > 0 ? Number(raw.freshHours) : DEFAULT_FRESH_HOURS,
    everyStation: raw.everyStation === true,
    grades: raw.grades,
    stations: raw.stations,
  };
}

/** 'AVAILABLE', 'FINISHED' or 'NOT_CONFIRMED', at this minute. */
export function fuelState(line, freshHours, now) {
  const age = now - Date.parse(line.saidAt);
  if (!(age >= 0 && age <= freshHours * HOUR)) return 'NOT_CONFIRMED';
  return line.state;
}

/** How long ago, in words. Never in the future, whatever the clock here says. */
export function fuelAge(iso, now) {
  const past = now - Date.parse(iso);
  if (Number.isNaN(past)) return 'at an unknown time';
  if (past < MIN) return 'just now';
  if (past < HOUR) return `${Math.floor(past / MIN)} min ago`;
  if (past < DAY) return Math.floor(past / HOUR) === 1 ? '1 hour ago' : `${Math.floor(past / HOUR)} hours ago`;
  const days = Math.floor(past / DAY);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** The line under a fuel's name: the word, its age, and who said it. */
export function fuelWords(line, freshHours, now) {
  const state = fuelState(line, freshHours, now);
  const age = fuelAge(line.saidAt, now);
  if (state === 'NOT_CONFIRMED') {
    if (line.isAvailable === true) return `You had it, ${age}. Is that still so?`;
    if (line.isAvailable === false) return `It was finished, ${age}. Is that still so?`;
    return `Last word ${age}`;
  }
  return line.saidBy ? `Said ${age}, by ${line.saidBy}` : `Said ${age}`;
}

/** "15.5" is '15.50'. An error says what is wrong with it. */
export function readPrice(text) {
  const s = String(text ?? '').trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s) || Number(s) <= 0) return { error: 'Give the price in cedis, like 15.50.' };
  if (Number(s) > MAX_PRICE) return { error: `Check the price: it is more than GH₵ ${MAX_PRICE}.` };
  return { value: Number(s).toFixed(2) };
}

/** The stations that wait for a word: something old, or nothing said at all. */
export const waitsForWord = (station, freshHours, now) =>
  station.board.length === 0 || station.board.some((l) => fuelState(l, freshHours, now) === 'NOT_CONFIRMED');
