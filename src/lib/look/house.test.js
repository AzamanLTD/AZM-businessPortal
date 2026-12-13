import { describe, expect, it } from 'vitest';
import { defaultLook, deriveLook, presetLook } from './looks';
import { contrast } from './color';

describe('where the business portal starts', () => {
  it('a new business starts in the neutral Ink look, whatever its trade', () => {
    for (const kind of ['RESTAURANT', 'HOTEL', 'TRANSIT', 'RETAIL', 'SERVICES', 'SOMETHING_ELSE', undefined]) {
      expect(defaultLook(kind).preset, String(kind)).toBe('ink');
    }
  });

  it('the starting look is black and white on stone paper', () => {
    const look = defaultLook('RESTAURANT');
    expect(look.accent).toBe('#1a1815');
    expect(look.paper).toBe('stone');
    expect(deriveLook(look, false).vars['--acc-c']).toBe('0');
  });

  it('every ready-made look is still there to be chosen, trade colours included', () => {
    for (const id of ['harmattan', 'atlantic', 'lagoon', 'hibiscus', 'indigo', 'kakum']) {
      expect(presetLook(id), id).not.toBeNull();
    }
  });

  it('the starting look is readable in light and dark', () => {
    for (const dark of [false, true]) {
      const { vars, report } = deriveLook(defaultLook(), dark);
      expect(contrast(vars['--accent'], vars['--accent-text'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars['--accent-ink'], report.ground)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
