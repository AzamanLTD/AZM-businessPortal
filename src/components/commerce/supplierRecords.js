import { request } from '@/lib/apiCore';
import { workplaceRequest } from '@/lib/workplaceRequest';

// A statement total may be much larger than a single invoice. Keep every
// pesewa even when the running total exceeds the safe integer range.
function readMoney(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,23})\.\d{2}$/.test(value)) return null;
  return BigInt(value.replace('.', ''));
}

export function amountInput(value) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const amount = BigInt(whole + fraction.padEnd(2, '0'));
  return amount > 0n ? amount : null;
}

export const decimal = (p) => `${p / 100n}.${String(p % 100n).padStart(2, '0')}`;
export const cedis = (p) => p == null ? '—' : `GH₵ ${(p / 100n).toLocaleString('en-GH')}.${String(p % 100n).padStart(2, '0')}`;

const validText = (s) => typeof s === 'string' && Boolean(s.trim());
export const validReference = (s) => validText(s) && s.trim().length <= 80 && !/[\x00-\x1f\x7f]/.test(s);
const invalid = () => { throw new Error('The supplier record could not be confirmed.'); };

function readEntry(row, supplierId) {
  const amount = readMoney(row?.amountGhs);
  if (!validText(row?.id) || !validText(row.requestId) || row.supplierId !== supplierId ||
    !['INVOICE', 'PAYMENT'].includes(row.kind) || !validReference(row.reference) ||
    !validText(row.createdAt) || !Number.isFinite(Date.parse(row.createdAt)) ||
    amount === null || amount <= 0n) invalid();
  return { ...row, amount };
}

export function supplierRecords(businessId, supplierId) {
  if (!businessId || !supplierId) invalid();
  const send = workplaceRequest(request, businessId);
  const path = `/api/business-os/retail/suppliers/${encodeURIComponent(supplierId)}/statement`;
  return {
    async read({ signal }) {
      const result = await send(path, { signal, cache: 'no-store' });
      const statement = result?.statement;
      if (result?.success !== true || statement?.supplierId !== supplierId ||
        !Array.isArray(statement.entries) || typeof statement.hasMore !== 'boolean') invalid();
      const billed = readMoney(statement.billedGhs);
      const paid = readMoney(statement.paidGhs);
      const outstanding = readMoney(statement.outstandingGhs);
      if (billed === null || paid === null || billed - paid !== outstanding) invalid();
      const entries = statement.entries.map((row) => readEntry(row, supplierId));
      return { billed, paid, outstanding, entries, hasMore: statement.hasMore };
    },
    async record(body) {
      const result = await send(path, { method: 'POST', body: JSON.stringify(body) });
      const row = readEntry(result?.entry, supplierId);
      if (result?.success !== true || row.requestId !== body.requestId || row.kind !== body.kind ||
        row.reference !== body.reference || row.amountGhs !== body.amountGhs) invalid();
      return row;
    },
  };
}
