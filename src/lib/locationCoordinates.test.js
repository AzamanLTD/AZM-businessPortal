import { describe, expect, it } from 'vitest';
import { coordinatesLabel, hasCoordinates, pastedPair, readCoordinates } from './locationCoordinates';

describe('readCoordinates', () => {
  it('accepts both empty as an online-only location, never as 0', () => {
    expect(readCoordinates('', '')).toEqual({ ok: true, coordinates: null });
    expect(readCoordinates('  ', null)).toEqual({ ok: true, coordinates: null });
    expect(readCoordinates(undefined, undefined)).toEqual({ ok: true, coordinates: null });
  });
  it('refuses one coordinate without the other, with a clear message', () => {
    const a = readCoordinates('5.6', '');
    const b = readCoordinates('', '-0.18');
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    expect(a.error).toMatch(/both the latitude and the longitude/);
  });
  it('reads a valid pair as numbers', () => {
    expect(readCoordinates('5.6037', '-0.1870')).toEqual({ ok: true, coordinates: { latitude: 5.6037, longitude: -0.187 } });
    expect(readCoordinates('0', '0').ok).toBe(true); // a typed zero is a number, not a missing value
  });
  it('keeps the range checks and refuses text that is not a number', () => {
    expect(readCoordinates('91', '0')).toEqual({ ok: false, error: 'The latitude must be between -90 and 90.' });
    expect(readCoordinates('-90.5', '0').ok).toBe(false);
    expect(readCoordinates('0', '180.1')).toEqual({ ok: false, error: 'The longitude must be between -180 and 180.' });
    expect(readCoordinates('abc', '1').ok).toBe(false);
    expect(readCoordinates('5.6abc', '1').ok).toBe(false);
    expect(readCoordinates('1', 'x').error).toMatch(/longitude must be a number/);
  });
});

describe('pastedPair', () => {
  it('reads the line Google Maps copies, and nothing that is only one number', () => {
    expect(pastedPair('5.6037, -0.1870')).toEqual({ latitude: '5.6037', longitude: '-0.1870' });
    expect(pastedPair(' (5.6037,-0.1870) ')).toEqual({ latitude: '5.6037', longitude: '-0.1870' });
    for (const text of ['5.6037', '', null, '5,', 'Osu, Accra', '5.6, 1, 2']) expect(pastedPair(text)).toBeNull();
  });
});

describe('hasCoordinates and coordinatesLabel', () => {
  it('treats null, blank and the 0,0 point as no coordinates', () => {
    for (const loc of [null, {}, { latitude: null, longitude: null }, { latitude: '', longitude: '' }, { latitude: 5.6, longitude: null }, { latitude: 0, longitude: 0 }, { latitude: '0', longitude: '0.0000000' }]) {
      expect(hasCoordinates(loc)).toBe(false);
      expect(coordinatesLabel(loc)).toBe('—');
    }
  });
  it('accepts numbers and the decimal strings the server sends', () => {
    expect(hasCoordinates({ latitude: '5.6037000', longitude: '-0.1870000' })).toBe(true);
    expect(hasCoordinates({ latitude: 0, longitude: -0.19 })).toBe(true);
    expect(coordinatesLabel({ latitude: '5.6037000', longitude: '-0.1870000' })).toBe('5.6037, -0.187');
  });
});
