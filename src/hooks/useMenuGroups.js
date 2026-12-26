/**
 * How a till, the counter and the kitchen divide what is sold: by the
 * business's own menu sections, in the order it put them, then what is in no
 * section by its category. Without the sections (not answered yet, or refused)
 * everything goes by its category, so the bar is never empty.
 *
 * GET /api/business/catalog/sections answers { sections: [{ id, name, displayOrder }] }.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { categoryWords } from '@/components/counter/CategoryRail';
import { request } from '@/lib/api';
import { readSections, sortedSections } from '@/lib/productsModel';

export function menuGroups(products, sections) {
  const names = new Map(sortedSections(sections).map((s) => [s.id, s.name]));
  const keyOf = (p) => (names.has(p?.catalogSectionId) ? `section:${p.catalogSectionId}` : p?.category || 'OTHER');
  const labelOf = (p) => names.get(p?.catalogSectionId) || categoryWords(p?.category);
  const counts = new Map([...names.keys()].map((id) => [`section:${id}`, 0]));
  const labels = new Map([...names].map(([id, name]) => [`section:${id}`, name]));
  const rest = new Map();
  for (const p of products) {
    const key = keyOf(p);
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
    else { rest.set(key, (rest.get(key) || 0) + 1); labels.set(key, categoryWords(key)); }
  }
  const groups = [...[...counts].filter(([, n]) => n > 0), ...[...rest].sort((a, b) => b[1] - a[1])]
    .map(([key, n]) => [key, n, labels.get(key)]);
  return { groups, keyOf, labelOf, nameOf: (key) => labels.get(key) || categoryWords(key) };
}

export function useMenuGroups(products, { businessId, enabled = true }) {
  const sections = useQuery({
    queryKey: ['menu-sections', businessId],
    queryFn: async () => readSections(await request('/api/business/catalog/sections')),
    enabled: Boolean(enabled && businessId),
    staleTime: 60_000,
    retry: false,
  });
  return useMemo(() => menuGroups(products, sections.data), [products, sections.data]);
}
