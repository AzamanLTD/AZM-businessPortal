import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { toast, ToastHost } from '@/lib/toast';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('unmount cancels dismissals and detaches the toast API until remount', () => {
  vi.useFakeTimers();
  const schedule = vi.spyOn(globalThis, 'setTimeout');
  const cancel = vi.spyOn(globalThis, 'clearTimeout');
  const host = render(<ToastHost />);
  act(() => {
    toast.go('Saved', { duration: 4231 });
    toast.stop('Check delivery', { duration: 6342 });
  });
  const pending = schedule.mock.calls.flatMap(([, delay], i) =>
    [4231, 6342].includes(delay) ? [schedule.mock.results[i].value] : []);
  expect(pending).toHaveLength(2);
  host.unmount();
  for (const timer of pending) expect(cancel).toHaveBeenCalledWith(timer);
  toast.neutral('Late response', { duration: 7234 });
  expect(schedule).not.toHaveBeenCalledWith(expect.any(Function), 7234);

  const next = render(<ToastHost />);
  act(() => { toast.go('New session'); });
  expect(next.getByText('New session')).toBeTruthy();
  expect(next.queryByText('Late response')).toBeNull();
});
