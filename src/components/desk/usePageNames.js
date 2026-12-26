/** The page behind a tab, as this portal calls it. */
import { useCallback } from 'react';
import { businessTypeOf } from '@/lib/capabilities';
import { useAuth } from '@/lib/AuthContext';
import { pageByKey } from './pages';

/** Some pages have another name for some kinds of business (a station's till is its Station desk). */
export function usePageNames() {
  const kind = businessTypeOf(useAuth()?.bizProfile);
  return useCallback((key) => pageByKey(key, kind), [kind]);
}
