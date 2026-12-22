import { describe, expect, it } from 'vitest';
import { layoutForServer, moveSection, sameDesign } from './storefrontLayout';
import { generateMagicLayout, MAGIC_PRESETS } from '@/components/storefront/MagicLayout';

const at = (id, row, col, rowSpan, colSpan) => ({ id, widgetType: 'promo_banner', position: { row, col, rowSpan, colSpan }, props: {} });
const places = (tiles) => Object.fromEntries(tiles.map((t) => [t.id, [t.position.row, t.position.col]]));

describe('what the server accepts', () => {
  it('every generated layout carries the version, the columns and whole positions', () => {
    for (const [type, preset] of Object.entries(MAGIC_PRESETS)) {
      const { layoutJson } = generateMagicLayout(type, preset.tiles.map(({ widgetType }) => ({ widgetType })), []);
      expect(layoutJson).toMatchObject({ schemaVersion: 1, gridColumns: 4 });
      expect(layoutJson.tiles).toHaveLength(preset.tiles.length);
      for (const tile of layoutJson.tiles) expect(tile.id).toMatch(/^tile_[a-z0-9]{4,16}$/);
    }
  });

  it('brings a position back inside the limits, and keeps the Experience settings', () => {
    const out = layoutForServer({ experience: { preset: 'SHOP_FLOOR' }, tiles: [at('tile_aaaa', -1, 3, 9, 2.4)] });
    expect(out.tiles[0].position).toEqual({ row: 0, col: 2, rowSpan: 6, colSpan: 2 });
    expect(out.experience).toEqual({ preset: 'SHOP_FLOOR' });
  });
});

it('the same page is the same whatever order the database wrote its fields in', () => {
  const a = { themeId: 't', layoutJson: { tiles: [{ ...at('tile_aaaa', 0, 0, 1, 4), props: { a: 1, b: 2 } }] } };
  const b = { themeId: 't', layoutJson: { experience: {}, tiles: [{ props: { b: 2, a: 1 }, ...{ ...at('tile_aaaa', 0, 0, 1, 4), props: { b: 2, a: 1 } } }] } };
  expect(sameDesign(a, b)).toBe(true);
  expect(sameDesign(a, { ...b, themeId: 'other' })).toBe(false);
});

describe('moving a section', () => {
  it('trades places with its neighbour and stacks the page again', () => {
    const tiles = [at('a', 0, 0, 3, 4), at('b', 3, 0, 2, 4), at('c', 5, 0, 1, 4)];
    expect(places(moveSection(tiles, 'a', 1))).toEqual({ b: [0, 0], a: [2, 0], c: [5, 0] });
    expect(tiles[0].position.row).toBe(0);
  });

  it('two side by side trade columns', () => {
    expect(places(moveSection([at('a', 0, 0, 2, 1), at('b', 0, 1, 2, 3)], 'a', 1))).toEqual({ b: [0, 0], a: [0, 3] });
  });

  it('has nowhere to go past either end', () => {
    const tiles = [at('a', 0, 0, 1, 4), at('b', 1, 0, 1, 4)];
    expect(moveSection(tiles, 'a', -1)).toBeNull();
    expect(moveSection(tiles, 'b', 1)).toBeNull();
  });
});
