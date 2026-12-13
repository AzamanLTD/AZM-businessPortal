// Retail templates use the calm default theme, and the retired neon_pulse
// key still resolves so nothing that names it breaks.
import { describe, expect, it } from 'vitest';
import {
  CALM_RETAIL_THEME_KEY,
  MAGIC_PRESETS,
  generateMagicLayout,
  resolveThemeKey,
} from './MagicLayout';
import { TEMPLATES } from './TemplateGallery';

const themes = [
  { id: 't-gold', key: 'royal_gold', tier: 'NITRO_GOLD' },
  { id: 't-neon', key: 'neon_pulse', tier: 'NITRO_GOLD' },
  { id: 't-classic', key: 'classic_light', tier: 'FREE' },
];
const widgets = [
  { widgetType: 'hero_header', defaultProps: {} },
  { widgetType: 'product_grid', defaultProps: {} },
];

describe('retail theme', () => {
  it('no preset or template names neon_pulse any more', () => {
    for (const p of Object.values(MAGIC_PRESETS)) expect(p.themeKey).not.toBe('neon_pulse');
    for (const t of TEMPLATES) expect(t.themeKey).not.toBe('neon_pulse');
  });

  it('retail preset and templates use the calm free theme', () => {
    expect(CALM_RETAIL_THEME_KEY).toBe('classic_light');
    expect(MAGIC_PRESETS.RETAIL.themeKey).toBe(CALM_RETAIL_THEME_KEY);
    for (const t of TEMPLATES.filter((x) => x.businessType === 'RETAIL')) {
      expect(t.themeKey).toBe(CALM_RETAIL_THEME_KEY);
    }
  });

  it('retail template copy does not call itself eye-catching', () => {
    for (const t of TEMPLATES) expect(t.description).not.toMatch(/eye-catching/i);
  });

  it('maps the retired key to the calm theme and leaves other keys alone', () => {
    expect(resolveThemeKey('neon_pulse')).toBe('classic_light');
    expect(resolveThemeKey('royal_gold')).toBe('royal_gold');
    expect(resolveThemeKey(undefined)).toBeUndefined();
  });

  it('magic layout for retail picks the calm theme even when neon_pulse is in the list', () => {
    const out = generateMagicLayout('RETAIL', widgets, themes);
    expect(out.themeId).toBe('t-classic');
    expect(out.themeKey).toBe('classic_light');
  });

  it('magic layout still resolves when the server has no classic_light', () => {
    const out = generateMagicLayout('RETAIL', widgets, [{ id: 'x', key: 'minimal_mono', tier: 'FREE' }]);
    expect(out.themeId).toBe('x');
  });
});
