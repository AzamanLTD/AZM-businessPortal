import { request } from '@/lib/apiCore';
import { workplaceRequest } from '@/lib/workplaceRequest';
import { serialProblem } from './receiptSerials';

const PATH = '/api/business-os/retail/stock-transfers';
const text = value => typeof value === 'string' && value.trim().length > 0;
const units = n => Number.isSafeInteger(n) && n >= 0;
const validQuantity = n => units(n) && n > 0 && n <= 1_000_000;
const unique = ids => new Set(ids).size === ids.length;
const invalid = () => { throw new Error('The stock transfer could not be confirmed.'); };

export function quantityOf(raw, available) {
  const n = /^\d{1,7}$/.test(raw.trim()) ? Number(raw) : null;
  return validQuantity(n) && n <= available ? n : null;
}

// An outlet has its own catalogue row and SKU. Never infer a match from
// names, prices or a shared business alone.
export function canConnect(from, to) {
  if (!from || !to || from.id === to.id || from.sku === to.sku || from.locationId === to.locationId ||
      !text(from.barcode) || from.barcode !== to.barcode || from.sizeGroup !== to.sizeGroup) return false;
  if (from.sizes === null || to.sizes === null) return from.sizes === to.sizes;
  return from.sizes.length === to.sizes.length &&
    from.sizes.every(size => to.sizes.some(other => other.name === size.name));
}

function validProduct(p) {
  if (!p || ![p.id, p.name, p.sku, p.barcode, p.locationId, p.locationLabel].every(text) ||
      !units(p.stockQty) || p.stockQty > 1_000_000) return false;
  if (p.sizes === null) return p.sizeGroup === null;
  return text(p.sizeGroup) && Array.isArray(p.sizes) && p.sizes.length > 0 &&
    p.sizes.every(s => text(s?.name) && units(s.left)) &&
    unique(p.sizes.map(s => s.name)) && p.sizes.reduce((n, s) => n + s.left, 0) === p.stockQty;
}

function validTransfer(t) {
  return t && [t.id, t.productName, t.fromProductId, t.toProductId, t.fromSku, t.toSku,
    t.barcode, t.fromLocationId, t.toLocationId, t.fromLabel, t.toLabel].every(text) &&
    t.fromProductId !== t.toProductId && t.fromSku !== t.toSku && t.fromLocationId !== t.toLocationId &&
    ((t.size === null && t.sizeGroup === null) || (text(t.size) && text(t.sizeGroup))) &&
    (t.serialsRequired === undefined || typeof t.serialsRequired === 'boolean') &&
    (!t.serialsRequired || (t.size === null && t.quantity <= 100)) &&
    validQuantity(t.quantity) && units(t.receivedQty) && units(t.returnedQty) && units(t.remainingQty) &&
    t.receivedQty + t.returnedQty + t.remainingQty === t.quantity &&
    [t.createdAt, t.updatedAt].every(value => text(value) && Number.isFinite(Date.parse(value)));
}

const routeFields = ['fromProductId', 'toProductId', 'fromLocationId', 'toLocationId',
  'fromSku', 'toSku', 'barcode', 'size', 'sizeGroup', 'quantity'];

function serialFields(serialNumbers, quantity) {
  if (!Array.isArray(serialNumbers) || serialProblem(serialNumbers, quantity)) invalid();
  // Keep the reviewed values together with the request ID on retries.
  return { serialNumbers: [...serialNumbers] };
}

export function dispatchBody(from, to, size, quantity, serialNumbers) {
  const available = from.sizes ? from.sizes.find(s => s.name === size)?.left : from.stockQty;
  if (!canConnect(from, to) || (!from.sizes && size !== null) || (serialNumbers !== undefined && size !== null) ||
      !units(available) || !validQuantity(quantity) || quantity > available) invalid();
  return {
    fromProductId: from.id, toProductId: to.id, fromLocationId: from.locationId, toLocationId: to.locationId,
    fromSku: from.sku, toSku: to.sku, barcode: from.barcode, sizeGroup: from.sizeGroup,
    size, quantity, requestId: crypto.randomUUID(),
    ...(serialNumbers === undefined ? {} : serialFields(serialNumbers, quantity)),
  };
}

export function actionBody(transfer, kind, quantity, serialNumbers) {
  if (!['RECEIVE', 'RETURN'].includes(kind) || !validQuantity(quantity) || quantity > transfer.remainingQty) invalid();
  if ((transfer.serialsRequired === true) !== (serialNumbers !== undefined)) invalid();
  return {
    kind, quantity, expectedRemaining: transfer.remainingQty, requestId: crypto.randomUUID(),
    ...(transfer.serialsRequired ? serialFields(serialNumbers, quantity) : {}),
  };
}

export function stockTransfers(businessId) {
  if (!text(businessId)) invalid();
  const send = workplaceRequest(request, businessId);
  return {
    async read({ signal }) {
      const result = await send(PATH, { signal, cache: 'no-store' });
      const { products, transfers } = result ?? {};
      if (result?.success !== true || result.businessProfileId !== businessId ||
          !Array.isArray(products) || !products.every(validProduct) || !unique(products.map(p => p.id)) ||
          !Array.isArray(transfers) || !transfers.every(validTransfer) || !unique(transfers.map(t => t.id))) invalid();
      return { products, transfers, serialsAllowed: result.serialsAllowed === true };
    },
    async commit({ transfer, body }) {
      const path = transfer ? PATH + '/' + encodeURIComponent(transfer.id) + '/actions' : PATH;
      const result = await send(path, { method: 'POST', body: JSON.stringify(body) });
      const t = result?.transfer;
      if (result?.success !== true || result.businessProfileId !== businessId || result.requestId !== body.requestId ||
          typeof result.replayed !== 'boolean' || !validTransfer(t) ||
          (t.serialsRequired === true) !== (body.serialNumbers !== undefined) ||
          !routeFields.every(key => t[key] === (transfer ?? body)[key])) invalid();

      // A retry returns today's transfer. More units may have arrived since
      // the lost reply, but the reviewed action must be reflected in full.
      if (transfer) {
        const received = transfer.receivedQty + (body.kind === 'RECEIVE' ? body.quantity : 0);
        const returned = transfer.returnedQty + (body.kind === 'RETURN' ? body.quantity : 0);
        if (t.id !== transfer.id || t.receivedQty < received || t.returnedQty < returned ||
            (!result.replayed && t.remainingQty !== body.expectedRemaining - body.quantity)) invalid();
      } else if (!result.replayed && t.remainingQty !== body.quantity) invalid();
      return t;
    },
  };
}
