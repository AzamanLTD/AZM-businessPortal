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

export function fuelRequestsFor(businessId) {
  const send = workplaceRequest(request, businessId);
  return {
    async list({ signal } = {}) {
      check(text(businessId));
      const data = await send('/api/business-os/fuel/requests', { cache: 'no-store' });
      // A shared HTTP retry can finish after the observer has left.
      if (signal?.aborted) throw signal.reason;
      const rows = data?.requests;
      check(data?.success === true && Array.isArray(rows) && rows.every(row =>
        belongs(row, businessId) && row.status === 'PENDING' && row.acknowledgedAt === null));
      check(new Set(rows.map(row => row.id)).size === rows.length);
      return rows;
    },
    async acknowledge(row) {
      check(text(businessId) && belongs(row, businessId) && row.status === 'PENDING' &&
        row.acknowledgedAt === null && Date.parse(row.expiresAt) > Date.now());
      const data = await send('/api/business-os/fuel/stations/' + encodeURIComponent(row.locationId) +
        '/requests/' + encodeURIComponent(row.id) + '/acknowledge', { method: 'POST' });
      const receipt = data?.request;
      check(data?.success === true && belongs(receipt, businessId) && receipt.status === 'ACKNOWLEDGED' &&
        date(receipt.acknowledgedAt) && Date.parse(receipt.acknowledgedAt) >= Date.parse(row.createdAt) &&
        Date.parse(receipt.acknowledgedAt) < Date.parse(row.expiresAt) &&
        ['id', 'locationId', 'station', 'reference', 'grade', 'amountGhs', 'createdAt', 'expiresAt'].every(k => receipt[k] === row[k]));
      return receipt;
    },
  };
}
