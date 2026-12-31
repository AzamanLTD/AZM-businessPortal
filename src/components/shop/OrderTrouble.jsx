// When a store order does not go to plan:
//
//   • ReasonDialog   says why something is undone. The customer reads the reason.
//   • CancelDialog   cancels an order. Money the store had confirmed is written
//                    down as owed back, and the dialog says how much and where.
//   • BranchDialog   says which branch packs an order that names none.
//   • UndoSaleDialog takes a cash sale at the till back: the money goes out of the
//                    drawer by hand, the stock comes back by itself.
//   • OrderProblems  "something is wrong", asked by a customer: the answer
//                    (another one, money back, no), then what came back onto the
//                    shelf and what was handed out instead.
//
// Rights: orders.manage for all of it; agreeing to give money back also needs
// orders.refund. The server checks both again.
import { useState } from 'react';
import { serialLines, serialProblem } from '@/components/commerce/receiptSerials';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Minus, Plus, Search } from '@/components/icons';

import { locations as locationsApi, shopOrders as api } from '@/lib/api';
import { fmtGhs } from '@/lib/cedi';
import { moneyBackProblem, problemWant, problemWhat, sizesToChoose } from '@/lib/shopOrdersModel';
import { relativeTime } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { Button, Card, CardHead, Dialog, Input, Segmented, Select, Tag, Textarea } from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import { ASK_NOW, SEND_NOW } from '@/lib/liveRead';
import { courierName, dispatchAllowed, FeeSummary, matches, validFee } from './DeliveryFee';

const refOf = (o) => o.orderRef || `#${String(o.id).slice(0, 8)}`;
const FOOT = { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' };
const Problem = ({ children }) => (children ? <p role="alert" className="i-text" style={{ margin: 0, color: 'var(--stop)' }}>{children}</p> : null);

/** Asks for a reason. `ready` puts common ones one tap away; the words stay editable. */
export function ReasonDialog({ title, lede, ready = [], label, submit, pending, problem, onSubmit, onClose, maxLength = 300, children, blocked = false }) {
  const [reason, setReason] = useState('');
  const text = reason.trim();
  return (
    <Dialog open onClose={onClose} title={title} width={460}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (text && !pending && !blocked) onSubmit(text); }}>
        {lede && <p className="i-text" style={{ margin: 0 }}>{lede}</p>}
        {ready.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ready.map((words) => <Button key={words} type="button" size="sm" aria-pressed={reason === words} onClick={() => setReason(words)}>{words}</Button>)}
          </div>
        )}
        <Textarea label={label} value={reason} maxLength={maxLength} onChange={(e) => setReason(e.target.value)} data-testid="reason" />
        {children}
        <Problem>{problem}</Problem>
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          <Button type="submit" variant="primary" disabled={!text || pending || blocked} busy={pending}>{submit}</Button>
        </div>
      </form>
    </Dialog>
  );
}

const CANCEL_REASONS = ['Sold out', 'The customer asked', 'We cannot deliver there'];

export function CancelDialog({ order, onClose, onDone }) {
  const [done, setDone] = useState(null);
  const cancel = useMutation({
    mutationFn: (reason) => api.cancel(order.id, reason),
    onSuccess: (res) => {
      onDone();
      if (res?.moneyOwedGhs || res?.paymentToCheck) setDone(res);
      else { toast.success(`${refOf(order)} is cancelled. The customer has been told.`); onClose(); }
    },
    onError: () => onDone(),
  });
  if (done) {
    return (
      <Dialog open onClose={onClose} title={`${refOf(order)} is cancelled`} width={460}>
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="i-text" style={{ margin: 0 }} data-testid="cancel-money">
            {done.moneyOwedGhs
              ? `The customer paid you ${fmtGhs(done.moneyOwedGhs)}. Give it back, then say so in Payments to check.`
              : 'The customer sent a payment nobody has answered. Check whether it came: if it did, it goes back.'}
          </p>
          <div style={FOOT}>
            <Button variant="ghost" onClick={onClose}>Later</Button>
            <Link to="/payments" className="i-btn i-btn--primary" style={{ textDecoration: 'none' }}>Open Payments to check</Link>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <ReasonDialog
      title={`Cancel ${refOf(order)}`}
      lede="The customer is told and reads the reason. What you had counted goes back into stock."
      ready={CANCEL_REASONS} label="Why?" submit="Cancel the order"
      pending={cancel.isPending} problem={cancel.isError ? cancel.error?.message || 'The order could not be cancelled.' : null}
      onSubmit={(reason) => cancel.mutate(reason)} onClose={onClose}
    />
  );
}

/** `sale`: { id, orderRef }. `onDone` once the server says it is taken back. */
export function UndoSaleDialog(props) {
  return <ReturnReview key={JSON.stringify([props.businessId, props.sale.id, props.sale.serialUnitCount])} {...props} />;
}

function ReturnReview({ sale, businessId, onClose, onDone }) {
  const [done, setDone] = useState(null);
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);
  const count = sale.serialUnitCount ?? 0;
  const returned = count === 0 ? undefined : serialLines(text);
  const issue = returned && serialProblem(returned, count);
  const undo = useMutation({
    retry: false,
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async (reason) => {
      if (returned && (!checked || issue || !navigator.onLine)) throw new Error('Reconnect and check all returned units.');
      const res = await api.undoSale(sale.id, reason, returned, businessId);
      if (res?.success !== true || res.order?.id !== sale.id || res.order.status !== 'CANCELLED'
          || typeof res.already !== 'boolean' || (res.serialUnitCount ?? 0) !== count) {
        throw new Error('Return not confirmed. Check Orders before handing out cash.');
      }
      return res;
    },
    onSuccess: (res) => { setDone(res); setText(''); onDone?.(res); },
  });
  if (done) {
    const byHand = done.countByHand || [];
    return (
      <Dialog open onClose={onClose} title={`${refOf(sale)} is taken back`} width={420}>
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="i-text" style={{ margin: 0 }} data-testid="undo-give-back">
            {done.already ? 'This sale was already taken back.' : `Give ${fmtGhs(done.giveBackGhs)} back from the drawer.`}
          </p>
          {byHand.length > 0 && (
            <p className="i-text" style={{ margin: 0 }}>
              Count these yourself, their stock could not be put back: {byHand.map((l) => `${l.units} × ${l.name}`).join(', ')}.
            </p>
          )}
          <div style={FOOT}><Button variant="primary" onClick={onClose}>Done</Button></div>
        </div>
      </Dialog>
    );
  }
  return (
    <ReasonDialog
      title={`Take back ${refOf(sale)}`}
      lede="The whole sale is undone: you give the cash back, and what was counted returns to stock."
      ready={['Rung up twice', 'The customer changed their mind', 'Wrong item']} label="Why?" submit="Take the sale back"
      pending={undo.isPending} problem={undo.isError ? undo.error?.message || 'The sale was not taken back.' : null}
      blocked={!!returned && (!checked || !!issue)}
      onSubmit={(reason) => undo.mutate(reason)} onClose={onClose}
    >
      {returned && <>
        <Textarea label="Returned serial numbers" rows={3} required autoComplete="off" autoCapitalize="none"
          spellCheck={false} disabled={undo.isPending} value={text}
          hint="Read one number from each returned unit. Enter one per line."
          onChange={e => { setText(e.target.value); setChecked(false); }} />
        <Problem>{issue}</Problem>
        <label className="i-text" style={{ display: 'flex', gap: 8, minHeight: 48, alignItems: 'center' }}>
          <input type="checkbox" checked={checked} disabled={!!issue || undo.isPending} onChange={e => setChecked(e.target.checked)} />
          All returned units are here and fit to go back on this shelf.
        </label>
        <p className="i-small">For missing or damaged units, stop here and contact a manager.</p>
      </>}
    </ReasonDialog>
  );
}

// The board has no delivery plan. Read one order for this confirmation,
// then send the exact assignment the worker saw, including a legacy null.
export function DispatchDialog({ order, businessId, userId, onClose, onDone, onChoose }) {
  const detail = useQuery({
    ...ASK_NOW, queryKey: ['dispatch-order', businessId, userId, order.id], queryFn: () => api.one(order.id, businessId),
    refetchOnMount: 'always', placeholderData: () => undefined,
    gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const current = detail.data?.order;
  const options = current?.courierOptions;
  const available = !detail.isError && detail.data?.success === true &&
    current?.id === order.id && current.fulfilment === 'DELIVERY' &&
    current.canHandOver === true && current.nextStages?.[0] === 'OUT_FOR_DELIVERY' &&
    Array.isArray(options);
  const expected = current?.courier ?? null;
  const legacy = available && options.length === 0 && expected === null;
  const selected = available && courierName(expected) && options.some(option => matches(option, expected));
  const dispatch = useMutation({
    ...SEND_NOW,
    retry: false,
    mutationFn: async (choice) => {
      const result = await api.moveStage(order.id, 'OUT_FOR_DELIVERY', choice, current.deliveryFee?.version ?? null, businessId);
      const saved = result?.order;
      if (result?.success !== true || saved?.id !== order.id ||
          saved.stage !== 'OUT_FOR_DELIVERY' || !matches(saved.courier, choice) ||
          !dispatchAllowed(saved) || saved.deliveryFee?.version !== current.deliveryFee?.version ||
          saved.deliveryFee?.amountGhs !== current.deliveryFee?.amountGhs) {
        throw new Error('The delivery was not confirmed.');
      }
    },
    onSuccess: () => { toast.success(`${refOf(order)} is out for delivery.`); onClose(); },
    onSettled: onDone,
  });
  const reload = () => { dispatch.reset(); detail.refetch(); };
  const review = () => {
    if (detail.isFetching) return <p role="status">Checking delivery details...</p>;
    if (!available || dispatch.isError) return (
      <>
        <Problem>Reload this order to check its delivery status and service before continuing.</Problem>
        <Button onClick={reload}>Reload order</Button>
      </>
    );
    if (!legacy && !selected) return (
      <>
        <Problem>Choose an available delivery service before sending this order out.</Problem>
        {options.length > 0
          ? <Button onClick={() => onChoose(current)}>Choose delivery service</Button>
          : <Button onClick={reload}>Reload order</Button>}
      </>
    );
    if (!dispatchAllowed(current)) return (
      <>
        <FeeSummary fee={current.deliveryFee} />
        <Problem>The customer must approve the fee for this service before dispatch.</Problem>
        <Button onClick={reload}>Reload order</Button>
      </>
    );
    return (
      <>
        <FeeSummary fee={current.deliveryFee} />
        <p className="i-text">Mark this order out for delivery{selected ? <strong> with {courierName(expected)}</strong> : null}? This records dispatch only. Arrange pickup separately.</p>
        <Button variant="primary" busy={dispatch.isPending} disabled={dispatch.isPending}
          onClick={() => dispatch.mutate(expected)}>Confirm dispatch</Button>
      </>
    );
  };
  return (
    <Dialog open onClose={onClose} title={`Send out ${refOf(order)}`} width={420}>
      <div style={{ display: 'grid', gap: 14 }}>
        {review()}
        <Button variant="ghost" disabled={dispatch.isPending} onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}

export function CourierDialog({ order, businessId, userId, onClose, onDone }) {
  const [picked, setPicked] = useState(null);
  // Keep the version the operator saw. A background refresh must not replace
  // the previous courier used to detect competing decisions.
  const detail = useQuery({
    ...ASK_NOW, queryKey: ['courier-choice', businessId, userId, order.id], queryFn: () => api.one(order.id, businessId),
    refetchOnMount: 'always', placeholderData: () => undefined,
    gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const current = detail.data?.order;
  const available = detail.data?.success === true && current?.id === order.id && current.fulfilment === 'DELIVERY' &&
    current.stage !== 'OUT_FOR_DELIVERY' && current.stage !== 'HANDED_OVER' &&
    current.canHandOver === true && Array.isArray(current.courierOptions) &&
    (current.deliveryFee == null || validFee(current.deliveryFee));
  const options = available ? current.courierOptions.filter(courierName) : [];
  const previous = current?.courier ?? null;
  const selected = options.find((option) => matches(option, picked));
  const save = useMutation({
    ...SEND_NOW, retry: false,
    mutationFn: async () => {
      const answer = await api.chooseCourier(order.id, selected, previous, current.deliveryFee?.version ?? null, businessId);
      if (answer?.success !== true || answer.order?.id !== order.id || !matches(answer.order.courier, selected) ||
          (!current.deliveryFee && answer.order.deliveryFee != null) ||
          (current.deliveryFee && (!validFee(answer.order.deliveryFee) || answer.order.deliveryFee.status !== 'REPLACED' ||
            answer.order.deliveryFee.amountGhs !== current.deliveryFee.amountGhs ||
            !matches(answer.order.deliveryFee.courier, current.deliveryFee.courier) ||
            answer.order.deliveryFee.version !== current.deliveryFee.version))) {
        throw new Error('The delivery choice was not confirmed. Reload this order before trying again.');
      }
    },
    onSuccess: () => { toast.success('Delivery choice saved.'); onClose(); },
    onSettled: onDone,
  });
  const reload = () => { setPicked(null); save.reset(); detail.refetch(); };
  const ready = selected && !matches(selected, previous) && !detail.isFetching && !detail.isError && !save.isPending && !save.isError;
  return (
    <Dialog open onClose={onClose} title={`Delivery for ${refOf(order)}`} width={420}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }}>
        <p className="i-text">This records the choice only. Contact the rider separately.</p>
        {detail.isFetching ? <p role="status">Loading delivery options...</p>
          : detail.isError || !available ? <Problem>Delivery choices are unavailable. Reload this order.</Problem>
            : (
              <div>
                <p className="i-small">Current choice: {courierName(previous) || '—'}</p>
                <FeeSummary fee={current.deliveryFee} />
                {current.deliveryFee && selected && !matches(selected, previous) && (
                  <p role="status">Changing service cancels this offer. Send a new fee for the customer to approve before dispatch.</p>
                )}
                {options.length === 0 && <p role="status">No delivery services are enabled in store settings.</p>}
                {options.map((option) => (
                  <label key={JSON.stringify(option)} style={{ display: 'flex', gap: 10, minHeight: 48, alignItems: 'center' }}>
                    <input type="radio" name="courier" checked={matches(option, picked ?? previous)}
                      disabled={save.isPending || save.isError} onChange={() => setPicked(option)} />
                    {courierName(option)}{option.kind === 'COURIER' ? ' (courier)' : ''}
                  </label>
                ))}
              </div>
            )}
        <Problem>{save.isError ? save.error?.message || 'Reload to check the delivery choice.' : null}</Problem>
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
          {!detail.isFetching && (detail.isError || !available || save.isError || !options.length)
            ? <Button type="button" onClick={reload}>Reload order</Button>
            : <Button type="submit" variant="primary" disabled={!ready} busy={save.isPending}>Save choice</Button>}
        </div>
      </form>
    </Dialog>
  );
}

export function BranchDialog({ order, onClose, onDone }) {
  const [branch, setBranch] = useState(order.branch?.id || '');
  const branchesQ = useQuery({ queryKey: ['locations'], queryFn: () => locationsApi.list() });
  const rows = (branchesQ.data?.locations || []).filter((l) => l.isActive !== false);
  const save = useMutation({
    mutationFn: () => api.setBranch(order.id, branch),
    onSuccess: () => { toast.success(`${refOf(order)} is packed at ${rows.find((l) => l.id === branch)?.label || 'that branch'}.`); onDone(); onClose(); },
  });
  return (
    <Dialog open onClose={onClose} title={`Which branch packs ${refOf(order)}?`} width={420}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (branch && !save.isPending) save.mutate(); }}>
        {branchesQ.isError ? <QueryFailed query={branchesQ} what="your branches" inline /> : (
          <Select
            label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} disabled={branchesQ.isLoading}
            options={[{ value: '', label: branchesQ.isLoading ? 'Loading…' : 'Select a branch' }, ...rows.map((l) => ({ value: l.id, label: l.label || l.address || 'Branch' }))]}
          />
        )}
        <Problem>{save.isError ? save.error?.message || 'The branch was not saved.' : null}</Problem>
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          <Button type="submit" variant="primary" disabled={!branch || save.isPending} busy={save.isPending}>Save</Button>
        </div>
      </form>
    </Dialog>
  );
}

function AnswerDialog({ problem, mayGiveBack, onClose, onAnswered }) {
  const [answer, setAnswer] = useState(problem.wants === 'MONEY_BACK' && mayGiveBack ? 'MONEY_BACK' : 'EXCHANGE');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const wrongAmount = answer === 'MONEY_BACK' ? moneyBackProblem(amount) : null;
  const send = useMutation({
    mutationFn: () => api.answerProblem(problem.id, {
      answer, ...(note.trim() ? { note: note.trim() } : {}), ...(answer === 'MONEY_BACK' ? { amountGhs: amount.trim() } : {}),
    }),
    onSuccess: () => { toast.success('Your answer is sent to the customer.'); onAnswered(answer); },
  });
  const ready = !send.isPending && (answer === 'REFUSED' ? Boolean(note.trim()) : answer === 'MONEY_BACK' ? !wrongAmount : true);
  const options = [
    { value: 'EXCHANGE', label: 'Another one' },
    ...(mayGiveBack ? [{ value: 'MONEY_BACK', label: 'Money back' }] : []),
    { value: 'REFUSED', label: 'No' },
  ];
  return (
    <Dialog open onClose={onClose} title={`Answer ${problem.customer?.displayName || 'the customer'}`} width={460}>
      <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }}>
        <p className="i-text" style={{ margin: 0 }}>{problemWhat(problem)}. {problemWant(problem)}.</p>
        <Segmented label="Your answer" value={answer} onChange={setAnswer} options={options} />
        {answer === 'MONEY_BACK' && (
          <Input
            label="How much, in cedis" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="25.50"
            hint="You give it back yourself. It then waits under Money back until you say it is done."
          />
        )}
        <Textarea
          label={answer === 'REFUSED' ? 'Why not? The customer reads it.' : 'A note to the customer (if you want)'}
          value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
        />
        {!mayGiveBack && <p className="i-small" style={{ margin: 0 }}>Agreeing to give money back is for people who may give refunds.</p>}
        <Problem>{send.isError ? send.error?.message || 'The answer was not sent.' : null}</Problem>
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          <Button type="submit" variant="primary" disabled={!ready} busy={send.isPending}>Send the answer</Button>
        </div>
      </form>
    </Dialog>
  );
}

function Count({ label, value, max, onChange }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} role="group" aria-label={label}>
      <Button type="button" size="sm" variant="ghost" icon={Minus} aria-label={`One less: ${label}`} disabled={value <= 0} onClick={() => onChange(value - 1)} />
      <span className="i-num" style={{ minWidth: 20, textAlign: 'center' }} aria-live="polite">{value}</span>
      <Button type="button" size="sm" variant="ghost" icon={Plus} aria-label={`One more: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} />
    </span>
  );
}

/** What was handed out instead: the same thing in another size, or another thing. */
function GivenPicker({ given, setGiven, startWith }) {
  const [term, setTerm] = useState(startWith || '');
  const [asked, setAsked] = useState(startWith || '');
  const foundQ = useQuery({ queryKey: ['shop-exchange-products', asked], queryFn: () => api.tillProducts(asked), enabled: Boolean(asked) });
  const look = () => setAsked(term.trim());
  const add = (product) => setGiven([...given, { productId: product.id, name: product.name, quantity: 1, sizes: sizesToChoose(product), size: '' }]);
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <Input
            label="What did you hand out instead?" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name of the product"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); look(); } }}
          />
        </div>
        <Button type="button" icon={Search} onClick={look}>Find</Button>
      </div>
      {foundQ.isError && <QueryFailed query={foundQ} what="your products" inline />}
      {foundQ.data && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(foundQ.data.products || []).slice(0, 6).map((product) => (
            <Button key={product.id} type="button" size="sm" icon={Plus} disabled={product.soldOut} onClick={() => add(product)}>
              {product.name}{product.soldOut ? ' (sold out)' : ''}
            </Button>
          ))}
          {(foundQ.data.products || []).length === 0 && <span className="i-small">Nothing by that name.</span>}
        </div>
      )}
      {given.map((line, i) => {
        const change = (part) => setGiven(given.map((one, j) => (j === i ? { ...one, ...part } : one)));
        return (
          <div key={`${line.productId}-${i}`} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid="given-line">
            <span className="i-text" style={{ flex: '1 1 120px' }}>{line.name}</span>
            {line.sizes && (
              <Select
                aria-label={`Size of ${line.name}`} value={line.size} onChange={(e) => change({ size: e.target.value })}
                options={[{ value: '', label: 'Select a size' }, ...line.sizes.map((s) => ({ value: s.name, label: s.left > 0 ? s.name : `${s.name} (none left)` }))]}
              />
            )}
            <Count label={line.name} value={line.quantity} max={99} onChange={(n) => (n < 1 ? setGiven(given.filter((_, j) => j !== i)) : change({ quantity: n }))} />
          </div>
        );
      })}
    </div>
  );
}

function GoodsDialog({ problem, onClose, onDone }) {
  const [back, setBack] = useState({});
  const [given, setGiven] = useState([]);
  const exchange = problem.status === 'EXCHANGE';
  const lines = problem.lines || [];
  const cameBack = lines.filter((l) => back[l.itemId] > 0).map((l) => ({ itemId: l.itemId, quantity: back[l.itemId] }));
  const save = useMutation({
    mutationFn: () => api.problemGoods(problem.id, {
      back: cameBack,
      ...(given.length ? { given: given.map(({ productId, quantity, size }) => ({ productId, quantity, ...(size ? { size } : {}) })) } : {}),
    }),
    onSuccess: () => { toast.success('Your stock is up to date.'); onDone(); },
  });
  const ready = (cameBack.length > 0 || given.length > 0) && !given.some((g) => g.sizes && !g.size) && !save.isPending;
  return (
    <Dialog open onClose={onClose} title={`Goods of ${problem.order?.orderRef || 'this order'}`} width={520}>
      <form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <p className="i-text" style={{ margin: 0 }}>What came back and can be sold again? Leave out what is broken.</p>
          {lines.map((line) => (
            <div key={line.itemId} style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="i-text">{line.name || 'An item'}</span>
              <Count label={line.name || 'An item'} value={back[line.itemId] || 0} max={line.quantity} onChange={(n) => setBack({ ...back, [line.itemId]: n })} />
            </div>
          ))}
        </div>
        {exchange && <GivenPicker given={given} setGiven={setGiven} startWith={(lines[0]?.name || '').split(' — ')[0]} />}
        <Problem>{save.isError ? save.error?.message || 'The stock was not changed.' : null}</Problem>
        <div style={FOOT}>
          <Button type="button" variant="ghost" onClick={onClose}>Later</Button>
          <Button type="submit" variant="primary" disabled={!ready} busy={save.isPending}>Change my stock</Button>
        </div>
      </form>
    </Dialog>
  );
}

const ANSWER_TAG = { EXCHANGE: ['Another one', 'go'], MONEY_BACK: ['Money back', 'hold'], REFUSED: ['You said no', 'neutral'] };

/** The requests waiting for an answer, and the answered ones whose goods are not booked yet. Nothing at all when there are none. */
export function OrderProblems({ mayWork, mayGiveBack }) {
  const qc = useQueryClient();
  const [answering, setAnswering] = useState(null);
  const [goods, setGoods] = useState(null);
  const every = { refetchInterval: 60_000 };
  const openQ = useQuery({ queryKey: ['shop-problems', 'open'], queryFn: () => api.problems('open'), ...every });
  const doneQ = useQuery({ queryKey: ['shop-problems', 'done'], queryFn: () => api.problems('done'), ...every });
  const open = openQ.data?.problems || [];
  const toBook = (doneQ.data?.problems || []).filter((p) => (p.status === 'EXCHANGE' || p.status === 'MONEY_BACK') && !p.goods);
  const again = () => qc.invalidateQueries({ queryKey: ['shop-problems'] });
  if (openQ.isError) return <Card style={{ marginTop: 32 }}><QueryFailed query={openQ} what="what customers say is wrong" inline /></Card>;
  if (!open.length && !toBook.length) return null;
  const row = (p) => (
    <li key={p.id} className="i-card" style={{ listStyle: 'none', padding: 14, display: 'grid', gap: 8 }} data-testid={`problem-${p.id}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <span className="i-num" style={{ color: 'var(--text-2)' }}>{p.order?.orderRef || '—'}</span>
        <span className="i-small">{relativeTime(p.createdAt) || ''}</span>
      </div>
      <div className="i-strong">{problemWhat(p)}</div>
      <div className="i-text">{(p.lines || []).map((l) => `${l.quantity} × ${l.name || 'an item'}`).join(', ')}</div>
      {p.note && <div className="i-text">“{p.note}”</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <span className="i-small">{p.customer?.displayName || 'A customer'}. {problemWant(p)}.</span>
        {p.status === 'OPEN'
          ? mayWork && <Button size="sm" variant="primary" onClick={() => setAnswering(p)}>Answer</Button>
          : (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <Tag tone={ANSWER_TAG[p.status]?.[1]}>{ANSWER_TAG[p.status]?.[0]}{p.answer?.amountGhs ? ` ${fmtGhs(p.answer.amountGhs)}` : ''}</Tag>
              {mayWork && <Button size="sm" onClick={() => setGoods(p)}>Did anything come back?</Button>}
            </span>
          )}
      </div>
    </li>
  );
  return (
    <Card style={{ marginTop: 32 }} data-testid="order-problems">
      <CardHead>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><AlertTriangle size={16} aria-hidden /> Something is wrong {open.length > 0 && <span className="i-count">{open.length}</span>}</span>
      </CardHead>
      <ul style={{ margin: 0, padding: 16, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        {open.map(row)}
        {toBook.map(row)}
      </ul>
      {answering && (
        <AnswerDialog
          problem={answering} mayGiveBack={mayGiveBack} onClose={() => { setAnswering(null); again(); }}
          onAnswered={(answer) => {
            const was = answering;
            setAnswering(null);
            again();
            if (answer === 'EXCHANGE') setGoods({ ...was, status: 'EXCHANGE' });
          }}
        />
      )}
      {goods && <GoodsDialog problem={goods} onClose={() => setGoods(null)} onDone={() => { setGoods(null); again(); qc.invalidateQueries({ queryKey: ['products'] }); }} />}
    </Card>
  );
}
