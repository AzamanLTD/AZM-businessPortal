import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Dialog, Input } from '@/components/instrument';
import { request, shopOrders as api } from '@/lib/api';
import { workplaceRequest } from '@/lib/workplaceRequest';
import { ASK_NOW, SEND_NOW } from '@/lib/liveRead';
import { fmtGhs } from '@/lib/cedi';
import { toast } from '@/lib/toast';

const statuses = {
  PENDING: 'Awaiting customer approval',
  DECLINED: 'Declined by the customer',
  EXPIRED: 'Offer expired',
  ACCEPTED: 'Accepted by the customer',
  REPLACED: 'Service changed. Send a new fee',
};

export function courierName(choice) {
  if (choice?.kind === 'IN_HOUSE') return 'Store delivery';
  if (choice?.kind === 'COURIER' && typeof choice.name === 'string' && choice.name.trim()) return choice.name;
  return null;
}

export const matches = (a, b) => a?.kind === b?.kind && a?.name === b?.name;

// Keep pesewas exact all the way to the API. Free delivery must be explicit.
export function feeAmount(text) {
  if (typeof text !== 'string' || !/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(text.trim())) return null;
  const [whole, fraction = ''] = text.trim().split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export function validFee(fee) {
  return Number.isSafeInteger(fee?.version) && fee.version > 0 &&
    typeof fee.amountGhs === 'string' && feeAmount(fee.amountGhs) === fee.amountGhs &&
    courierName(fee.courier) && Object.hasOwn(statuses, fee.status) &&
    typeof fee.expiresAt === 'string' && Number.isFinite(Date.parse(fee.expiresAt));
}

export function dispatchAllowed(order) {
  const fee = order?.deliveryFee;
  // An order that never had a separate rider fee keeps the original workflow.
  return fee == null || Boolean(validFee(fee) && fee.status === 'ACCEPTED' && matches(fee.courier, order.courier));
}

export function handoverAllowed(order) {
  // Newer servers require a dispatch even for deliveries without a separate
  // fee. The flag clears after dispatch. Older responses omit it entirely.
  return order?.canHandOver === true && !order.pickupLocked && !order.awaitingShop && order.stage !== 'HANDED_OVER' &&
    (order.dispatchRequired === undefined || order.dispatchRequired === false) &&
    (order.deliveryFee == null || (dispatchAllowed(order) && order.stage === 'OUT_FOR_DELIVERY'));
}

export function FeeSummary({ fee }) {
  if (fee == null) return null;
  if (!validFee(fee)) return <p role="alert">Reload the order to check the delivery fee.</p>;
  return (
    <p className="i-text" style={{ margin: 0, fontSize: 13 }}>
      <strong>{fmtGhs(fee.amountGhs)} · {courierName(fee.courier)}</strong><br />
      {statuses[fee.status]}
      {fee.status === 'PENDING' && <> · Expires <time dateTime={fee.expiresAt}>{new Date(fee.expiresAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</time></>}
    </p>
  );
}

async function offerFee({ businessId, id, version, amountGhs, courier }) {
  const result = await workplaceRequest(request, businessId)(`/api/business-os/shop/orders/${encodeURIComponent(id)}/delivery-fee`, {
    method: 'POST', body: JSON.stringify({ version, amountGhs, courier }),
  });
  const saved = result?.fee;
  if (result?.success !== true || result.orderId !== id || !validFee(saved) ||
      saved.version !== version + 1 || saved.status !== 'PENDING' ||
      !matches(saved.courier, courier) || saved.amountGhs !== amountGhs) {
    throw new Error('The offer was not confirmed. Reload to check what the customer received.');
  }
}

export function DeliveryFeeDialog({ order, businessId, userId, onClose, onDone }) {
  const [text, setText] = useState('');
  // Freeze the review. A newer quote or a different rider must be reviewed
  // afresh, never substituted into a draft while the staff member types.
  const detail = useQuery({
    ...ASK_NOW, queryKey: ['delivery-fee', businessId, userId, order.id], queryFn: () => api.one(order.id, businessId),
    refetchOnMount: 'always', placeholderData: () => undefined,
    gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const current = detail.data?.order;
  const fee = current?.deliveryFee;
  const courier = current?.courier;
  const valid = detail.isFetchedAfterMount && !detail.isError && detail.data?.success === true && current?.id === order.id &&
    current.fulfilment === 'DELIVERY' && (fee == null || validFee(fee));
  const eligible = valid && current.canOfferDeliveryFee === true && current.canHandOver === true &&
    current.stage !== 'OUT_FOR_DELIVERY' && current.stage !== 'HANDED_OVER' &&
    fee?.status !== 'ACCEPTED' && courierName(courier) && Array.isArray(current.courierOptions) &&
    current.courierOptions.some(option => matches(option, courier)) &&
    (userId == null || String(current.customer?.id) !== String(userId));
  const amountGhs = feeAmount(text);
  const save = useMutation({
    ...SEND_NOW, mutationFn: offerFee, retry: false,
    onSuccess: () => { toast.success('Delivery fee sent to the customer for approval.'); onClose(); },
    onSettled: () => onDone(),
  });
  const ready = eligible && amountGhs != null && !detail.isFetching && !save.isPending && !save.isError;
  const reload = () => { setText(''); save.reset(); detail.refetch(); };
  const close = () => { if (!save.isPending) onClose(); };
  return (
    <Dialog open onClose={close} title={`Delivery fee · ${order.orderRef || order.id}`} width={420}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={e => {
        e.preventDefault();
        if (ready) save.mutate({ businessId, id: order.id, amountGhs, courier, version: fee?.version ?? 0 });
      }}>
        {detail.isFetching ? <p role="status">Checking the service and fee…</p>
          : save.isError || !valid ? <p role="alert">{save.error?.message || 'Reload the order to check its delivery details.'}</p>
          : <>
            <FeeSummary fee={fee} />
            {eligible ? <>
              <p className="i-text">The customer pays <strong>{courierName(courier)}</strong> separately on delivery. Enter 0 for free delivery. No money moves here.</p>
              {fee?.status === 'PENDING' && <p className="i-small">Sending another offer replaces the pending one.</p>}
              <Input label="Rider fee (GH₵)" inputMode="decimal" autoComplete="off" value={text} disabled={save.isPending}
                onChange={e => setText(e.target.value)} />
              {text !== '' && !amountGhs && <p role="alert">Enter 0 to 999,999.99 with up to two decimal places.</p>}
              <Button variant="primary" type="submit" busy={save.isPending} disabled={!ready}>
                {amountGhs ? `Send ${fmtGhs(amountGhs)} for approval` : 'Send for approval'}
              </Button>
            </> : fee?.status !== 'ACCEPTED' && <p role="alert">This order is not eligible for a delivery offer. Check the service or ask another manager.</p>}
          </>}
        {!detail.isFetching && (save.isError || !eligible) && <Button type="button" onClick={reload}>Reload order</Button>}
        <Button type="button" variant="ghost" disabled={save.isPending} onClick={close}>Close</Button>
      </form>
    </Dialog>
  );
}
