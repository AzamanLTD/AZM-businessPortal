import { describe, expect, it } from 'vitest';
import { queryClient } from './query-client';

const retry = queryClient.getDefaultOptions().queries.retry;

describe('asking again after a failed read', () => {
  it('asks twice more when the server itself failed', () => {
    const failed = Object.assign(new Error('down'), { statusCode: 503 });
    expect([retry(0, failed), retry(1, failed), retry(2, failed)]).toEqual([true, true, false]);
  });

  it('never repeats a question the server refused', () => {
    for (const statusCode of [400, 401, 403, 404, 409, 429]) {
      expect(retry(0, Object.assign(new Error('no'), { statusCode }))).toBe(false);
    }
  });
});
