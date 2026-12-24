/**
 * Which money actions the server runs now (GET /api/config/money-actions):
 * payrollDisburse, earlyWageWithdraw, orderRefund, businessPayout, tripSettle,
 * tripCancel. A page offers one only when it reads exactly true, so a server
 * that does not say (older, or the read failed) offers none, and an action
 * comes back by itself when the server opens it.
 */
import { useQuery } from '@tanstack/react-query';

import { request } from './apiCore';

const NONE = Object.freeze({});

export function useMoneyActions() {
  const { data } = useQuery({
    queryKey: ['money-actions'],
    queryFn: async () => (await request('/api/config/money-actions'))?.actions ?? NONE,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  return data || NONE;
}
