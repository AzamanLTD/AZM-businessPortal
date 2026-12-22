// src/hooks/useCollectionCatalogue.js
// The business's own catalogue, for choosing and previewing what a storefront
// collection shows. Reads nothing until there is a business and a use for it.
import { useCallback, useEffect, useState } from 'react';
import { productsFor } from '@/lib/api';
import { walkProducts } from '@/lib/productsModel';

const IDLE = Object.freeze({ status: 'idle', products: [], complete: true, message: null });

export function useCollectionCatalogue(businessId, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState({ of: null, ...IDLE });
  const wanted = Boolean(enabled && businessId);

  useEffect(() => {
    if (!wanted) return undefined;
    let current = true;
    setRead({ of: businessId, ...IDLE, status: 'loading' });
    walkProducts(productsFor(businessId).list).then(
      ({ products, complete }) => { if (current) setRead({ of: businessId, status: 'ready', products, complete, message: null }); },
      (err) => { if (current) setRead({ of: businessId, ...IDLE, status: 'failed', message: err?.message || null }); },
    );
    return () => { current = false; };
  }, [wanted, businessId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Another business's items are never shown while this one's are on the way.
  const own = wanted ? (read.of === businessId ? read : { ...IDLE, status: 'loading' }) : IDLE;
  return { ...own, retry };
}
