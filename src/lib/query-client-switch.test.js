import { expect, it, vi } from 'vitest';
import { QueryObserver } from '@tanstack/react-query';
import { queryClient } from './query-client';

vi.mock('./realtimeQueryBridge', () => ({ installRealtimeQueryBridge: () => true }));

it.each(['dineInTab', 'chat-thread', 'payroll', 'finance'])('%s clears the previous record while the next one loads', (scope) => {
  const previous = [scope, 'previous'];
  const next = [scope, 'next'];
  const observer = new QueryObserver(queryClient, { queryKey: previous, enabled: false });
  queryClient.setQueryData(previous, { id: 'A' });
  const unsubscribe = observer.subscribe(() => {});
  try {
    expect(observer.getCurrentResult().data).toEqual({ id: 'A' });
    observer.setOptions({ queryKey: next, enabled: false });
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(observer.getCurrentResult().isPlaceholderData).toBe(false);
    queryClient.setQueryData(next, { id: 'B' });
    expect(observer.getCurrentResult().data).toEqual({ id: 'B' });
  } finally {
    unsubscribe();
    queryClient.clear();
  }
});
