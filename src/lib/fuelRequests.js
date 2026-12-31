import { request } from '@/lib/api';
import { workplaceRequest } from '@/lib/workplaceRequest';

export const grades = new Map([
  ['PETROL', 'Petrol'], ['PREMIUM', 'Premium petrol'], ['DIESEL', 'Diesel'], ['LPG', 'Gas (LPG)'],
]);

const text = value => typeof value === 'string' && value.trim() !== '';
const date = value => text(value) && Number.isFinite(Date.parse(value));
function check(ok) {
  if (!ok) throw new Error('The station request could not be verified. Refresh the queue.');
}

function belongs(row, businessId) {
  return row?.businessProfileId === businessId && text(row.id) && text(row.locationId) &&
    text(row.station) && grades.has(row.grade) && text(row.reference) && /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(row.reference) &&
    typeof row.amountGhs === 'string' && /^(0|[1-9]\d{0,5})\.\d{2}$/.test(row.amountGhs) && row.amountGhs !== '0.00' &&
    date(row.createdAt) && date(row.expiresAt) && Date.parse(row.expiresAt) > Date.parse(row.createdAt);
}

function confirmed(data, row, businessId) {
  const receipt = data?.request;
  check(data?.success === true && belongs(receipt, businessId) && receipt.status === 'ACKNOWLEDGED' &&
    date(receipt.acknowledgedAt) && Date.parse(receipt.acknowledgedAt) >= Date.parse(row.createdAt) &&
    Date.parse(receipt.acknowledgedAt) < Date.parse(row.expiresAt) &&
    ['id', 'locationId', 'station', 'reference', 'grade', 'amountGhs', 'createdAt', 'expiresAt'].every(k => receipt[k] === row[k]));
  return receipt;
}

export function fuelRequestsFor(businessId) {
  const send = workplaceRequest(request, businessId);
  return {
    async list({ signal } = {}) {
      check(text(businessId));
      const cursors = new Set();
      const rows = new Map();
      let cursor;
      do {
        // A shared HTTP retry can finish after the observer has left.
        if (signal?.aborted) throw signal.reason;
        const path = '/api/business-os/fuel/requests' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
        const data = await send(path, { cache: 'no-store' });
        if (signal?.aborted) throw signal.reason;
        check(data?.success === true && Array.isArray(data.requests) && data.requests.length <= 100);
        for (const row of data.requests) {
          check(belongs(row, businessId) && row.status === 'PENDING' &&
            row.acknowledgedAt === null && !rows.has(row.id));
          rows.set(row.id, row);
        }
        // A page can shrink while requests expire. Only the server's cursor
        // determines whether another page is required. Never serve a partial list.
        cursor = data.nextCursor;
        if (cursor != null) {
          check(typeof cursor === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(cursor)
            && !cursors.has(cursor) && cursors.size < 99);
          cursors.add(cursor);
        }
      } while (cursor != null);
      return [...rows.values()];
    },
    async acknowledge(row, canRecover = () => true) {
      check(text(businessId) && belongs(row, businessId) && row.status === 'PENDING' &&
        row.acknowledgedAt === null && Date.parse(row.expiresAt) > Date.now());
      const path = '/api/business-os/fuel/stations/' + encodeURIComponent(row.locationId)
        + '/requests/' + encodeURIComponent(row.id);
      try {
        return confirmed(await send(path + '/acknowledge', { method: 'POST' }), row, businessId);
      } catch (error) {
        const status = error?.statusCode ?? error?.status;
        if (error?.code === 'REQUEST_CONTEXT_CHANGED' || (status && status < 500 && status !== 408)
            || !canRecover() || Date.parse(row.expiresAt) <= Date.now()) throw error;
        // A missing row could mean cancellation or another attendant's action.
        // Never repeat the write. Only the acting attendant can read this receipt.
        const data = await send(path, { cache: 'no-store' });
        check(canRecover());
        return confirmed(data, row, businessId);
      }
    },
  };
}
