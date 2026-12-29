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

// The balance on a supplier's own document can be zero or much larger than
// an individual entry. Do not feed this figure to the recording endpoint.
export function balanceDifference(value, outstanding) {
  if (typeof value !== 'string' || typeof outstanding !== 'bigint' ||
    !/^\d{1,24}(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  return BigInt(whole + fraction.padEnd(2, '0')) - outstanding;
}

export const decimal = (p) => `${p / 100n}.${String(p % 100n).padStart(2, '0')}`;
export const cedis = (p) => p == null ? '—' : `GH₵ ${(p / 100n).toLocaleString('en-GH')}.${String(p % 100n).padStart(2, '0')}`;

const validText = (s) => typeof s === 'string' && Boolean(s.trim());
const validCursor = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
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
    async read({ signal, previous }) {
      if (previous && (previous.supplierId !== supplierId || previous.businessId !== businessId ||
          !previous.hasMore || !validCursor(previous.nextCursor) ||
          previous.nextCursor !== previous.entries.at(-1)?.id)) invalid();
      const url = previous ? path + '?cursor=' + encodeURIComponent(previous.nextCursor) : path;
      const result = await send(url, { signal, cache: 'no-store' });
      const statement = result?.statement;
      if (result?.success !== true || statement?.supplierId !== supplierId ||
        !Array.isArray(statement.entries) || typeof statement.hasMore !== 'boolean') invalid();
      const billed = readMoney(statement.billedGhs);
      const paid = readMoney(statement.paidGhs);
      const outstanding = readMoney(statement.outstandingGhs);
      if (billed === null || paid === null || billed - paid !== outstanding) invalid();
      // Every page carries current totals. Even an unchanged balance may
      // conceal a new invoice and a payment for the same amount.
      if (previous && (previous.billed !== billed || previous.paid !== paid ||
          previous.outstanding !== outstanding || !statement.entries.length)) invalid();
      const page = statement.entries.map((row) => readEntry(row, supplierId));
      const nextCursor = statement.nextCursor ?? null;
      if (page.length > 50 || (statement.hasMore && !page.length)) invalid();
      // Older installations return hasMore without a cursor. Keep their
      // recent history readable, without inventing a continuation.
      if (nextCursor !== null && (!statement.hasMore || nextCursor !== page.at(-1)?.id ||
          !validCursor(nextCursor))) invalid();
      let prior = previous?.entries.at(-1);
      for (const row of page) {
        if (prior && (Date.parse(row.createdAt) > Date.parse(prior.createdAt) ||
            (Date.parse(row.createdAt) === Date.parse(prior.createdAt) && validCursor(row.id) &&
             validCursor(prior.id) && row.id >= prior.id))) invalid();
        prior = row;
      }
      const entries = previous ? [...previous.entries, ...page] : page;
      if (new Set(entries.map(row => row.id)).size !== entries.length) invalid();
      let invoices = 0n, payments = 0n;
      for (const row of entries) {
        if (row.kind === 'INVOICE') invoices += row.amount;
        else payments += row.amount;
      }
      if (invoices > billed || payments > paid ||
        (!statement.hasMore && (invoices !== billed || payments !== paid))) invalid();
      return { businessId, supplierId, billed, paid, outstanding, entries, hasMore: statement.hasMore, nextCursor };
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
