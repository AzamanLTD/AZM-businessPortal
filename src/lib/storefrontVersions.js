/**
 * The storefront's published versions, as the editor lists them.
 *
 * The server keeps a copy of every design that was published
 * (GET /api/storefront/me/history). This file turns that answer into rows a
 * person can choose from. It adds nothing the server did not say: a value the
 * server did not send is null here, and the screen shows it as "—".
 *
 * Two things about what the server sends are handled here:
 *   - the answer is a plain array (older code looked for `{ versions }` and so
 *     always found nothing);
 *   - a publish stores the design twice (the one being replaced and the new
 *     one), so neighbours that are the same design are shown once.
 */

/** JSON with object keys in a fixed order, so equal designs compare equal. */
export function stableJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
}

/** The list from a history answer, or null when the answer is not a list at all. */
export function historyRows(answer) {
  if (Array.isArray(answer)) return answer;
  if (Array.isArray(answer?.versions)) return answer.versions;
  return null;
}

/** How many tiles a saved layout has, or null when it is not a tiles layout. */
export function tileCountOf(layoutJson) {
  return Array.isArray(layoutJson?.tiles) ? layoutJson.tiles.length : null;
}

const validDate = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Rows for the list, newest first.
 *
 * @param {unknown} answer what the history call returned
 * @returns {null | { id: string, version: number|null, when: Date|null, by: number|null,
 *   themeId: string|null, tiles: number|null, copies: number, latest: boolean }[]}
 *   null when the answer was not a list (say it could not be read, not "none").
 */
export function describeVersions(answer) {
  const rows = historyRows(answer);
  if (!rows) return null;
  const sorted = rows
    .filter((r) => r && typeof r.id === 'string')
    .slice()
    .sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0));

  const out = [];
  let lastKey = null;
  for (const r of sorted) {
    const key = `${r.themeId ?? ''}|${stableJson(r.layoutJson ?? null)}`;
    const previous = out[out.length - 1];
    if (previous && key === lastKey) { previous.copies += 1; continue; }
    lastKey = key;
    out.push({
      id: r.id,
      version: Number.isFinite(Number(r.version)) ? Number(r.version) : null,
      when: validDate(r.publishedAt) || validDate(r.createdAt),
      by: Number.isFinite(Number(r.publishedBy)) && r.publishedBy !== null ? Number(r.publishedBy) : null,
      themeId: r.themeId ?? null,
      tiles: tileCountOf(r.layoutJson),
      copies: 1,
      latest: out.length === 0,
    });
  }
  return out;
}
