/**
 * The room bill of one checked-in stay, at the front desk.
 *
 * A checked-in stay runs one bill in cedis (AzamanLTD/AZM-backend#474). Here
 * the desk sees every line and who it came from, and, by right:
 *   • posts a charge to the room (hotel.folio.post): a name and a cedi amount;
 *   • charges a restaurant table to the room (hotel.folio.post, and the
 *     tables list needs restaurant.dinein.manage): its lines move onto the
 *     room bill and the table's tab closes;
 *   • brings the bill (hotel.folio.settle): the guests then pay it in the
 *     app, together or split;
 *   • settles it in cash at the desk (hotel.folio.settle), before it is
 *     brought for the app.
 * Checkout waits until the bill is paid; the server refuses it otherwise.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Plus, ReceiptText, Utensils } from '@/components/icons';

import { Button, Dialog, Failed, Input, Select, Skel, Tag } from '@/components/instrument';
import { marketplaceApi, roomBillApiFor } from '@/lib/marketplaceApi';
import { canOpenRoomBill, chargeReview, submitRoomCharge } from '@/lib/roomCharge';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost } from '@/lib/liveRead';
import { openTabsFrom } from '@/lib/counterModel';
import { Cedi } from '@/lib/CediRate';
import { toast } from '@/lib/toast';
import {
  billStatus, cashBody, cashReview, matchesCashReview, chargeBody, lineSource, readRoomBill, tableTabLabel, tablesToCharge,
} from '@/lib/roomBillModel';

const COL = { display: 'flex', flexDirection: 'column', gap: 14 };
const ROW = { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' };
const ACTIONS = { display: 'flex', flexWrap: 'wrap', gap: 8 };

const newKey = () => `room-cash-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export default function RoomBillDialog({ businessId, scope, stay, can, onClose, onChanged, guestName }) {
  const open = Boolean(stay);
  const queryClient = useQueryClient();
  const roomBillApi = useMemo(() => roomBillApiFor(businessId), [businessId]);
  const context = JSON.stringify([scope, businessId, stay?.id, stay?.room?.id, stay?.status]);
  const access = useRef(null);
  useLayoutEffect(() => {
    access.current = can.view && can.post ? context : null;
    return () => { access.current = null; };
  }, [context, can.view, can.post]);
  const allowed = () => access.current === context;
  const [mode, setMode] = useState(null); // null | 'charge' | 'table' | 'cash'
  const [charge, setCharge] = useState({ name: '', amount: '', quantity: '1' });
  const [unconfirmed, setUnconfirmed] = useState(null);
  const submitting = useRef(false);
  const [tableId, setTableId] = useState('');
  const [cash, setCash] = useState('');
  // One key per cash settle: a retry after a lost answer is the same settle.
  const cashKey = useRef(newKey());

  const [review, setReview] = useState(null);
  const key = ['roomBill', stay?.id, scope];
  const billQuery = useQuery({
    ...ASK_NOW,
    queryKey: key,
    queryFn: async () => readRoomBill(await roomBillApi.get(stay.id)),
    enabled: open && can.view,
  });
  const bill = billQuery.data;

  const tablesQuery = useQuery({
    ...ASK_NOW,
    queryKey: ['roomBillTables', scope],
    queryFn: async () => tablesToCharge(openTabsFrom(await marketplaceApi.getOpenTabs())),
    enabled: open && mode === 'table',
    retry: false,
  });

  const reset = () => { setReview(null); setMode(null); setCharge({ name: '', amount: '', quantity: '1' }); setTableId(''); setCash(''); setUnconfirmed(null); };
  const close = () => { access.current = null; reset(); onClose(); };
  const changed = (answer, message) => {
    const next = readRoomBill(answer);
    if (next) queryClient.setQueryData(key, next);
    else queryClient.invalidateQueries({ queryKey: key });
    toast.go(message);
    reset();
    onChanged?.();
  };
  const refused = (fallback) => (error) => toast.stop(error.message || fallback);

  const freshReview = chargeReview(bill, stay, businessId);
  const mayOpen = canOpenRoomBill(bill, stay, businessId);
  const refreshBill = () => queryClient.invalidateQueries({ queryKey: key, exact: true });
  const openMut = useMutation({
    ...SEND_NOW,
    retry: false,
    mutationFn: async () => {
      if (!allowed() || !mayOpen) throw new Error('Check the room and stay again.');
      const answer = await roomBillApi.open(stay.id, stay.room.id);
      if (!chargeReview(readRoomBill(answer), stay, businessId)) throw new Error('The room bill could not be confirmed.');
      return answer;
    },
    onSuccess: (answer) => { if (allowed()) changed(answer, 'Room bill opened'); },
    onError: (error) => {
      if (!allowed()) return;
      toast.stop(error.message || 'Check the bill before opening it again.');
      refreshBill();
    },
  });
  const chargeMut = useMutation({
    ...SEND_NOW,
    retry: false,
    mutationFn: (attempt) => submitRoomCharge({ api: roomBillApi, stay, businessId, allowed, attempt }),
    onSuccess: (answer) => { if (allowed()) changed(answer, 'Charged to the room'); },
    onError: (error, attempt) => {
      if (!allowed()) return;
      const refused = error?.code !== 'IDEMPOTENCY_IN_PROGRESS' && [400, 401, 403, 404, 409, 422].includes(error?.statusCode);
      if (attempt.sent && ![401, 403, 404].includes(error?.statusCode) && (!refused || attempt.itemId)) {
        setUnconfirmed(attempt);
        toast.stop('Charge not confirmed. Check this charge before adding another.');
      } else {
        toast.stop(error?.message || 'Check the bill before trying again.');
        reset();
      }
      refreshBill();
    },
    onSettled: () => { submitting.current = false; },
  });
  const tableMut = useMutation({
    ...SEND_NOW,
    mutationFn: () => roomBillApi.chargeTable(stay.id, tableId),
    onSuccess: (a) => { queryClient.invalidateQueries({ queryKey: ['roomBillTables'] }); changed(a, 'The table is charged to the room'); },
    onError: refused('The table could not be charged to the room.'),
  });
  const finalizeMut = useMutation({
    ...SEND_NOW,
    mutationFn: () => roomBillApi.finalize(stay.id),
    onSuccess: (a) => changed(a, 'The bill is brought: the guests can pay it in the app'),
    onError: refused('The bill could not be brought.'),
  });
  const cashMut = useMutation({
    ...SEND_NOW,
    mutationFn: (body) => roomBillApi.settleCash(stay.id, body),
    onSuccess: (a, submitted) => {
      const receipt = readRoomBill(a);
      const { cashReceived, idempotencyKey, ...expected } = submitted;
      const record = a?.data?.cashRecord;
      if (!idempotencyKey || a?.success !== true || a.currency !== 'GHS' ||
          !businessId || a.data?.businessProfileId !== businessId || a.data.reviewedCash !== true ||
          record?.match !== 'MATCHED' || record.currency !== 'GHS' || !record.receiptId ||
          Number(record.amountGhs) !== Number(expected.expectedTotalGhs) || Number(record.receivedGhs) !== Number(cashReceived) ||
          record.changeGhs == null || Number(record.changeGhs) !== Number(a.change) ||
          !receipt?.settled || receipt.status !== 'PAID' || receipt.paymentMethod !== 'CASH' ||
          !matchesCashReview(expected, receipt, stay) || Number(a.grandTotal) !== Number(expected.expectedTotalGhs) ||
          a.change == null || !Number.isFinite(Number(a.change)) ||
          Math.round(Number(a.change) * 100) !== Math.round(Number(cashReceived) * 100) - Math.round(Number(a.grandTotal) * 100)) {
        toast.stop('Cash could not be confirmed. Check the room bill before trying again.');
        reset();
        queryClient.invalidateQueries({ queryKey: key });
        onChanged?.();
        return;
      }
      cashKey.current = newKey();
      const change = a && a.change != null && Number(a.change) > 0 ? ` Change: GH₵ ${Number(a.change).toFixed(2)}.` : '';
      changed(a, `Paid in cash.${change}`);
    },
    onError: (e) => {
      toast.stop(e?.message || 'Check the room bill before trying again.');
      reset();
      queryClient.invalidateQueries({ queryKey: key });
      onChanged?.();
    },
  });

  const chargeCheck = useMemo(() => (mode === 'charge' ? chargeBody(charge) : null), [mode, charge]);
  const sameReview = Boolean(freshReview && JSON.stringify(review) === JSON.stringify(freshReview));
  const chargeReady = can.view && can.post && !billQuery.isFetching && !billQuery.isError && !chargeMut.isPending
    && (unconfirmed ? unconfirmed.context === context : Boolean(chargeCheck?.body && sameReview));
  function postCharge(event) {
    event.preventDefault();
    if (!chargeReady || !allowed() || submitting.current) return;
    const attempt = unconfirmed || {
      context, body: { ...chargeCheck.body, ...review }, key: 'room-charge-' + crypto.randomUUID(),
    };
    submitting.current = true;
    chargeMut.mutate(attempt);
  }
  const cashCheck = useMemo(
    () => {
      if (mode !== 'cash') return null;
      if (!can.settle || bill?.status !== 'OPEN' || bill.settled || !matchesCashReview(review, bill, stay)) {
        return { error: 'Check the guest, room and charges again before taking cash.' };
      }
      if (!cash.trim()) return null;
      const check = cashBody({ cash, totalGhs: bill.totalGhs, key: cashKey.current });
      return check.body ? { body: { ...check.body, ...review } } : check;
    },
    [mode, cash, bill, review, stay, can.settle],
  );

  const isOpen = bill?.status === 'OPEN';
  const hasLines = (bill?.lines.length || 0) > 0;
  const status = bill ? billStatus(bill.status) : null;
  const people = bill ? [bill.host, ...bill.companions].filter(Boolean).map((p) => p.username).filter(Boolean) : [];

  return (
    <Dialog open={open} onClose={close} title={`Room bill${stay?.room ? ` · room ${stay.room.roomNumber}` : ''}`} width={520}>
      {open && (
        <div style={COL} data-testid="room-bill-dialog">
          {!can.view ? (
            <p className="i-text">Seeing room bills needs the right to view them (hotel.folio.view).</p>
          ) : billQuery.isLoading ? (
            <Skel h={120} />
          ) : isLost(billQuery) || !bill ? (
            <Failed title="The room bill did not load" body={billQuery.error?.message} onRetry={() => billQuery.refetch()} />
          ) : (
            <>
              <OutOfDate query={billQuery} subject="The room bill">{can.settle && isOpen && hasLines && 'Refresh before bringing the bill or taking cash.'}</OutOfDate>
              <div style={ROW}>
                <span className="i-text">
                  <strong className="i-strong">{guestName || 'The guest'}</strong>
                  {people.length > 1 && <span className="i-small"> · shared by {people.join(', ')}</span>}
                </span>
                <Tag tone={status.tone} mark={status.mark}>{status.label}</Tag>
              </div>
              {!bill.enabled && bill.status === 'NONE' && (
                <p className="i-small">Room bills are switched off for now: nothing can be charged to a room.</p>
              )}
              {bill.status === 'NONE' && bill.enabled && (
                <p className="i-small">No bill yet. It opens with the first charge or room-service order.</p>
              )}
              {hasLines && (
                <div data-testid="room-bill-lines" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {bill.lines.map((l) => (
                    <div key={l.id} style={ROW} data-testid="room-bill-line">
                      <span>
                        <span className="i-text">{l.quantity > 1 ? `${l.quantity} × ` : ''}{l.name}</span>
                        <span className="i-small" style={{ display: 'block' }}>{lineSource(l)}</span>
                      </span>
                      <span className="i-num">{l.lineTotalGhs != null ? <Cedi ghs={l.lineTotalGhs} /> : 'No price set'}</span>
                    </div>
                  ))}
                  <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                  {bill.taxGhs && (
                    <>
                      <div style={ROW}><span className="i-small">Subtotal</span><span className="i-num">{bill.subtotalGhs != null ? <Cedi ghs={bill.subtotalGhs} /> : '—'}</span></div>
                      <div style={ROW}><span className="i-small">Tax</span><span className="i-num"><Cedi ghs={bill.taxGhs} /></span></div>
                    </>
                  )}
                  <div style={ROW} data-testid="room-bill-total">
                    <span className="i-strong">{bill.settled ? 'Paid' : 'Total'}</span>
                    <span className="i-num i-strong">
                      {bill.totalsKnown && bill.totalGhs != null ? <Cedi ghs={bill.totalGhs} /> : 'Some prices are not set'}
                    </span>
                  </div>
                </div>
              )}

              {mode === 'charge' && can.post && (
                <form onSubmit={postCharge} style={COL} data-testid="room-bill-charge-form">
                  <Input label="Charge for" placeholder="e.g. Minibar, laundry" maxLength={200} disabled={Boolean(unconfirmed) || chargeMut.isPending} value={charge.name} onChange={(e) => setCharge((c) => ({ ...c, name: e.target.value }))} />
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
                    <Input label="Amount (GH₵)" inputMode="decimal" disabled={Boolean(unconfirmed) || chargeMut.isPending} value={charge.amount} onChange={(e) => setCharge((c) => ({ ...c, amount: e.target.value }))}
                      hint={charge.amount.trim() && chargeCheck?.error ? chargeCheck.error : 'Each, in cedis.'} aria-invalid={Boolean(charge.amount.trim() && chargeCheck?.error)} />
                    <Input label="Quantity" type="number" min={1} max={99} disabled={Boolean(unconfirmed) || chargeMut.isPending} value={charge.quantity} onChange={(e) => setCharge((c) => ({ ...c, quantity: e.target.value }))} />
                  </div>
                  {unconfirmed ? <p className="i-small" role="alert">This charge may already be on the bill. Check it before adding another.</p>
                    : !sameReview && <p className="i-small" role="alert">The bill changed. Cancel and review the current charges.</p>}
                  <div style={{ ...ACTIONS, justifyContent: 'flex-end' }}>
                    <Button type="button" variant="ghost" disabled={chargeMut.isPending} onClick={reset}>{unconfirmed ? 'Return to bill' : 'Cancel'}</Button>
                    <Button type="submit" variant="primary" busy={chargeMut.isPending} disabled={!chargeReady}>{unconfirmed ? (unconfirmed.itemId ? 'Check posted charge' : 'Retry same charge') : 'Charge to the room'}</Button>
                  </div>
                </form>
              )}

              {mode === 'table' && (
                <form onSubmit={(e) => { e.preventDefault(); if (tableId && !tablesQuery.isError && !billQuery.isError) tableMut.mutate(); }} style={COL} data-testid="room-bill-table-form">
                  {tablesQuery.isLoading ? <Skel h={40} /> : tablesQuery.isError ? (
                    tablesQuery.error?.requiredPermission
                      ? <p className="i-small" role="alert">Seeing the restaurant&apos;s tables needs the dine-in right (restaurant.dinein.manage).</p>
                      : <Failed inline title={`The restaurant's tables could not be loaded just now.${tablesQuery.error?.message ? ` Azaman said: ${tablesQuery.error.message}` : ''}`} onRetry={() => tablesQuery.refetch()} />
                  ) : (tablesQuery.data || []).length === 0 ? (
                    <p className="i-small">No open table in cedis to charge to this room.</p>
                  ) : (
                    <Select label="Table" value={tableId} onChange={(e) => setTableId(e.target.value)}
                      options={[{ value: '', label: 'Choose a table' }, ...tablesQuery.data.map((t) => ({ value: t.id, label: tableTabLabel(t) }))]} />
                  )}
                  <p className="i-small">The table&apos;s lines move onto this room bill and the table&apos;s tab closes.</p>
                  <div style={{ ...ACTIONS, justifyContent: 'flex-end' }}>
                    <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
                    <Button type="submit" variant="primary" busy={tableMut.isPending} disabled={!tableId || tablesQuery.isError || billQuery.isError}>Charge the table to the room</Button>
                  </div>
                </form>
              )}

              {mode === 'cash' && (
                <form onSubmit={(e) => { e.preventDefault(); if (cashCheck?.body && !cashMut.isPending && !billQuery.isError && !billQuery.isFetching) cashMut.mutate(cashCheck.body); }} style={COL} data-testid="room-bill-cash-form">
                  <Input label="Cash received (GH₵)" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)}
                    hint={cashCheck?.error || 'The change is worked out by Azaman.'} aria-invalid={Boolean(cashCheck?.error)} />
                  <div style={{ ...ACTIONS, justifyContent: 'flex-end' }}>
                    <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
                    <Button type="submit" variant="primary" icon={Banknote} busy={cashMut.isPending} disabled={!cashCheck?.body || billQuery.isError || billQuery.isFetching}>Take the cash</Button>
                  </div>
                </form>
              )}

              {mode === null && (
                <div style={ACTIONS} data-testid="room-bill-actions">
                  {can.post && bill.enabled && (isOpen || bill.status === 'NONE') && (
                    <>
                      {mayOpen ? <Button size="sm" icon={Plus} busy={openMut.isPending} disabled={billQuery.isFetching || billQuery.isError} onClick={() => openMut.mutate()}>Open room bill</Button>
                        : <Button size="sm" icon={Plus} disabled={!freshReview || billQuery.isError || billQuery.isFetching} onClick={() => { setReview(freshReview); setMode('charge'); }}>Charge to the room</Button>}
                      <Button size="sm" variant="ghost" icon={Utensils} disabled={openMut.isPending} onClick={() => setMode('table')}>Charge a table</Button>
                      {!mayOpen && !freshReview && <p className="i-small">Check the room and current bill before adding a charge.</p>}
                    </>
                  )}
                  {can.settle && isOpen && hasLines && (
                    <>
                      <Button size="sm" variant="primary" icon={ReceiptText} busy={finalizeMut.isPending} disabled={billQuery.isError} onClick={() => finalizeMut.mutate()}>Bring the bill</Button>
                      <Button size="sm" variant="ghost" icon={Banknote} disabled={billQuery.isError} onClick={() => { setReview(cashReview(bill, stay)); setMode('cash'); }}>Paid in cash</Button>
                    </>
                  )}
                </div>
              )}
              {bill.status === 'FINALIZED' && (
                <p className="i-small">The guests pay it in the Azaman app, together or split. Checkout waits until it is paid.</p>
              )}
              {isOpen && hasLines && (
                <p className="i-small">Checkout waits until the bill is paid: bring it for the app, or take cash.</p>
              )}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
