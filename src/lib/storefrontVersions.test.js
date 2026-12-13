import { describe, expect, it } from 'vitest';
import { describeVersions, historyRows, stableJson, tileCountOf } from '@/lib/storefrontVersions';

const row = (id, version, layout, extra = {}) => ({
  id, version, themeId: 't1', layoutJson: layout, publishedAt: '2026-12-01T10:00:00.000Z', publishedBy: 7, createdAt: '2026-12-01T10:00:01.000Z', ...extra,
});

describe('stableJson', () => {
  it('ignores key order', () => {
    expect(stableJson({ a: 1, b: { c: [1, 2], d: 3 } })).toBe(stableJson({ b: { d: 3, c: [1, 2] }, a: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
  });
});

describe('historyRows', () => {
  it('reads the list the server sends, and the older wrapped shape', () => {
    expect(historyRows([{ id: 'a' }])).toEqual([{ id: 'a' }]);
    expect(historyRows({ versions: [{ id: 'a' }] })).toEqual([{ id: 'a' }]);
  });
  it('says "not a list" instead of "empty" for anything else', () => {
    expect(historyRows(undefined)).toBeNull();
    expect(historyRows({ ok: true })).toBeNull();
    expect(describeVersions(null)).toBeNull();
  });
});

describe('describeVersions', () => {
  it('lists newest first and marks the latest published', () => {
    const list = describeVersions([row('a', 1, { tiles: [] }), row('c', 3, { tiles: [1, 2] }), row('b', 2, { tiles: [1] })]);
    expect(list.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(list.map((v) => v.latest)).toEqual([true, false, false]);
    expect(list[0].tiles).toBe(2);
  });

  it('shows the twin the server stores for each publish once', () => {
    const same = { tiles: [{ id: 'x' }], z: 1 };
    const list = describeVersions([
      row('v4', 4, same), row('v3', 3, { z: 1, tiles: [{ id: 'x' }] }),
      row('v2', 2, { tiles: [] }), row('v1', 1, { tiles: [] }),
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ id: 'v4', copies: 2, tiles: 1 });
    expect(list[1]).toMatchObject({ id: 'v2', copies: 2, tiles: 0 });
  });

  it('keeps a different theme as a different design', () => {
    const list = describeVersions([row('b', 2, { tiles: [] }), row('a', 1, { tiles: [] }, { themeId: 't2' })]);
    expect(list).toHaveLength(2);
  });

  it('leaves unknown things null, never zero', () => {
    const [v] = describeVersions([{ id: 'a', version: 5, layoutJson: { experience: {} }, publishedAt: null, createdAt: 'garbage', publishedBy: null }]);
    expect(v.when).toBeNull();
    expect(v.by).toBeNull();
    expect(v.tiles).toBeNull();
    expect(tileCountOf(undefined)).toBeNull();
  });

  it('skips rows with no id, which could not be restored', () => {
    expect(describeVersions([{ version: 1 }, row('a', 2, {})])).toHaveLength(1);
  });
});
