import { describe, it, expect } from 'vitest';
import { parseHexColor, applyViewModelProps } from './riveProps';

const prop = (extra = {}) => ({ value: undefined, ...extra });

describe('parseHexColor', () => {
  it('parses 6 and 3 digit hex', () => {
    expect(parseHexColor('#E31B23')).toEqual({ r: 227, g: 27, b: 35 });
    expect(parseHexColor('#fff')).toEqual({ r: 255, g: 255, b: 255 });
  });
  it('rejects junk', () => {
    expect(parseHexColor('red')).toBeNull();
    expect(parseHexColor(null)).toBeNull();
  });
});

describe('applyViewModelProps', () => {
  it('sets string, enum, boolean, colour; skips what the file lacks', () => {
    const p = { amountText: prop(), state: prop({ values: ['waiting', 'confirmed', 'failed'] }), reducedMotion: prop(), accent: prop({ rgba(r, g, b, a) { this.got = [r, g, b, a]; } }) };
    const vmi = { string: (k) => (k === 'amountText' ? p.amountText : null), enum: (k) => (k === 'state' ? p.state : null), boolean: (k) => (k === 'reducedMotion' ? p.reducedMotion : null), color: (k) => (k === 'accent' ? p.accent : null), number: () => null };
    applyViewModelProps(vmi, { strings: { amountText: 'GH₵ 12.50', missing: 'x' }, enums: { state: 'confirmed' }, booleans: { reducedMotion: true }, colors: { accent: '#E31B23' } });
    expect(p.amountText.value).toBe('GH₵ 12.50');
    expect(p.state.value).toBe('confirmed');
    expect(p.reducedMotion.value).toBe(true);
    expect(p.accent.got).toEqual([227, 27, 35, 255]);
  });
  it('ignores an enum value the file does not define', () => {
    const e = prop({ values: ['waiting'] });
    applyViewModelProps({ enum: () => e }, { enums: { state: 'bogus' } });
    expect(e.value).toBeUndefined();
  });
  it('does nothing without an instance', () => {
    expect(() => applyViewModelProps(null, { strings: { a: 'b' } })).not.toThrow();
  });
});
