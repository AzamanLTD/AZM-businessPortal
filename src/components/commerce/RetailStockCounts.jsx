/**
 * The Stock counts tab: count what is on the shelf, then reconcile, which
 * writes the counted figures to the products' stock. Seeing counts needs
 * retail.view; starting, counting and reconciling need retail.manage.
 *
 * A count's items hold a product id and nothing else, so each row's name comes
 * from `names` (see retailModel.nameLookup). A row says so when no list knows
 * the product, instead of showing an id as if it were a name.
 *
 * A counted figure is saved when the field is left, not on every keystroke, and
 * a refusal is shown on that row.
 *
 * A counted figure only ever replaces the stock it was counted against. When a
 * sale or a delivery moves a product after it was counted, its row says so and
 * asks for a new count; the old one is not carried over. Every save sends the
 * figure the person had in front of them, and the server refuses one that is
 * no longer true.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronLeft, ClipboardCheck, Plus } from '@/components/icons';

import { forget, lineKey, recover, remember, watchCountCache } from './stockCountDrafts';
import DutyHandovers from '@/components/DutyHandovers';
import { useRetailClient } from './retailQueries';
import { Button, Card, Dialog, Empty, Failed, Input, Skel, Tag } from '@/components/instrument';
import { Pair, Row, Rows, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { fmtCount } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import {
  asList, COUNT_STATUS, countLine, dateText, idTail, plainMessage, statusOf, wholeNumber,
} from './retailModel';

// Never let an offline mutation replay on reconnect or under a later login.
const explicit = { networkMode: 'always', retry: false };
function checkConnection() {
  if (navigator.onLine === false) throw new Error('Reconnect and try again.');
}

const CODE = { color: 'var(--text-2)' };
const countedOf = (items) => items.filter((i) => i.countedQty !== null && i.countedQty !== undefined).length;

function StatusTag({ status }) {
  const { label, tone } = statusOf(COUNT_STATUS, status);
  return <Tag tone={tone}>{label}</Tag>;
}

function CountRow({ countId, item, index, name, open, editable, setPending }) {
  const { retailApi, businessId, userId } = useRetailClient();
  const queryClient = useQueryClient();
  const { counted, now, moved, recount, unusable } = countLine(item);
  // A count that no longer stands is not offered as the starting figure.
  const saved = counted === null || recount ? '' : String(counted);
  const key = lineKey(businessId, userId, countId, item);
  const [recovered] = useState(() => editable && !unusable ? recover(key, now, counted) : null);
  const stored = useRef(recovered?.raw ?? null);
  const [draft, setDraft] = useState(recovered?.value ?? saved);
  const [problem, setProblem] = useState(null);
  const [again, setAgain] = useState(Boolean(recovered && recount));
  const [manual, setManual] = useState(Boolean(recovered));
  const editing = useRef(false);
  const seen = useRef(now);
  const previous = useRef(counted);
  const dirty = editable && !unusable && draft.trim() !== saved;

  useLayoutEffect(() => {
    if (!dirty) return undefined;
    setPending(last => new Set(last).add(item.id));
    return () => setPending(last => { const next = new Set(last); next.delete(item.id); return next; });
  }, [dirty, item.id, setPending]);

  const discard = () => {
    forget(key, stored.current);
    stored.current = null;
    setDraft(saved);
    setManual(false);
    setProblem(null);
    setAgain(false);
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['retail', 'stock-counts', businessId, userId] });
  const save = useMutation({
    ...explicit,
    mutationKey: ['retail', 'count-line', businessId, userId, countId],
    mutationFn: async (figures) => {
      checkConnection();
      const answer = await retailApi.updateStockCountItem(countId, item.id, figures);
      if (answer?.success !== true || answer.item?.id !== item.id || answer.item.countedQty !== figures.countedQty) {
        throw new Error('The server did not confirm this quantity.');
      }
    },
    onSuccess: async () => {
      forget(key, stored.current);
      stored.current = null;
      await refresh();
      setManual(false);
      setAgain(false);
    },
    onError: (error) => {
      setProblem(`Not saved. ${plainMessage(error, 'Azaman did not accept it.')}`);
      if ([401, 403, 404, 409, 410].includes(error?.statusCode) || error?.code === 'REQUEST_CONTEXT_CHANGED') {
        forget(key, stored.current);
        stored.current = null;
        setDraft(saved);
        setManual(false);
        setAgain(false);
        refresh();
      } else {
        setManual(true);
      }
    },
  });

  // Never rebase an unsaved quantity onto a different shelf or worker's count.
  useEffect(() => {
    if (!editable || unusable) { forget(key); return; }
    if (editing.current || save.isPending) return;
    if (manual && (seen.current !== now || previous.current !== counted)) {
      discard();
      setProblem('The figures changed. Check the shelf again.');
    } else if (!manual) setDraft(saved);
  }, [editable, unusable, now, counted, saved, save.isPending, manual, key]);

  const enter = () => {
    editing.current = true;
    if (!manual) { seen.current = now; previous.current = counted; }
  };
  const edit = (value) => {
    setDraft(value);
    setManual(false);
    setProblem(null);
    if (value.trim() === saved) { forget(key, stored.current); stored.current = null; }
    else stored.current = remember(key, value.trim(), seen.current, previous.current);
  };
  const commit = () => {
    if (!editable || save.isPending) return;
    const typed = draft.trim();
    if (typed === saved) { discard(); return; }
    const n = typed === '' ? null : wholeNumber(typed);
    if (typed !== '' && (n === null || n < 0)) {
      setManual(true);
      setProblem('Whole numbers of 0 or more only.');
      return;
    }
    setProblem(null);
    save.mutate({ countedQty: n, expectedCountedQty: previous.current, ...(n === null ? {} : { systemQty: seen.current }) });
  };
  const leave = () => {
    editing.current = false;
    if (!manual) commit();
  };

  const gap = counted === null || recount || unusable ? null : item.discrepancy ?? counted - item.systemQty;
  const label = name || 'this product';

  let cell;
  if (!editable) cell = counted === null ? '—' : fmtCount(counted);
  else if (unusable) {
    cell = counted === null ? '—' : (
      <Button size="sm" busy={save.isPending} aria-label={`Take ${label} out of the count`} onClick={() => { setProblem(null); save.mutate({ countedQty: null, expectedCountedQty: counted }); }}>Take out</Button>
    );
  } else if (recount && !again) {
    cell = <Button size="sm" aria-label={`Count ${label} again`} onClick={() => { setProblem(null); setAgain(true); }}>Count again</Button>;
  } else {
    cell = (
      <Input
        autoFocus={again} aria-label={`Counted quantity for ${label}`} inputMode="numeric" placeholder="—"
        value={draft} style={{ width: 84, textAlign: 'right', display: 'block', marginLeft: 'auto' }}
        onFocus={enter}
        onChange={(e) => edit(e.target.value)} onBlur={leave}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        disabled={save.isPending}
      />
    );
  }

  return (
    <tr data-testid="count-row">
      <td data-numeric style={{ color: 'var(--text-3)' }}>{index + 1}</td>
      <td style={{ whiteSpace: 'normal', paddingTop: 10, paddingBottom: 10 }}>
        {name
          ? <span style={{ color: 'var(--text)' }}>{name}</span>
          : <span style={{ color: 'var(--text-2)' }} data-testid="count-row-unnamed">Name not loaded <span className="i-small">(product <span className="i-code" style={CODE}>…{idTail(item.productId)}</span>)</span></span>}
        {(recount || unusable) && (
          <div data-testid="count-row-stale" className="i-small" style={{ color: 'var(--text-2)', marginTop: 2 }}>
            {unusable || `Stock moved after you counted ${fmtCount(counted)}.`}
          </div>
        )}
        {dirty && manual && !save.isPending && (
          <div className="i-small">
            <span role="status">Unsaved quantity. Check it before saving.</span>
            <Button size="sm" aria-label={`Save draft for ${label}`} onClick={commit}>Save</Button>
            <Button size="sm" variant="ghost" aria-label={`Discard draft for ${label}`} onClick={discard}>Discard</Button>
          </div>
        )}
        {problem && <div role="alert" data-testid="count-row-error"  className="i-small" style={{ color: 'var(--stop)', fontWeight: 500, marginTop: 2 }}>{problem}</div>}
      </td>
      <td data-numeric>
        {unusable ? '—' : fmtCount(now)}
        {moved && <div className="i-small" style={{ color: 'var(--text-3)' }}>was {fmtCount(item.systemQty)}</div>}
      </td>
      {open && <td data-numeric data-testid="count-row-reserved">{fmtCount(item.reservedQty)}</td>}
      <td data-numeric>{cell}</td>
      <td data-numeric style={{ color: gap === null || gap === 0 ? 'var(--text-3)' : 'var(--text)' }}>
        {gap === null ? '—' : `${gap > 0 ? '+' : ''}${fmtCount(gap)}`}
      </td>
      <td className="i-small">{item.notes || ''}</td>
    </tr>
  );
}

function CountSheet({ count, names, canManage, onBack }) {
  const { retailApi, businessId, userId } = useRetailClient();
  const [pending, setPending] = useState(() => new Set());
  const queryClient = useQueryClient();
  useEffect(() => { watchCountCache(queryClient.getQueryCache()); }, [queryClient]);
  const items = asList(count.items);
  const open = count.status === 'OPEN' || count.status === 'COUNTED';
  const counted = countedOf(items);
  const [review, setReview] = useState(null);
  const figures = items.filter((item) => item.countedQty != null)
    .map(({ id, systemQty, countedQty }) => ({ id, systemQty, countedQty }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const changed = review !== null && JSON.stringify(review) !== JSON.stringify(figures);
  const [problem, setProblem] = useState(null);
  const saving = useIsMutating({ mutationKey: ['retail', 'count-line', businessId, userId, count.id] }) > 0 || pending.size > 0;
  const lines = open ? items.map(countLine) : [];
  const recounts = lines.filter((l) => l.recount).length;
  const unusable = lines.filter((l) => l.unusable && l.counted !== null).length;
  const blocked = recounts + unusable > 0;

  const reconcile = useMutation({
    ...explicit,
    mutationFn: async (lines) => {
      checkConnection();
      const result = await retailApi.reconcileStockCount(count.id, lines);
      if (result?.stockCount?.id !== count.id || result.stockCount.status !== 'RECONCILED') {
        throw new Error('Reconciliation could not be confirmed. Check the latest count.');
      }
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.go(`${count.countNumber} reconciled: stock updated`);
      setReview(null);
    },
    onError: (error) => {
      setProblem(plainMessage(error, 'The count was not reconciled.'));
      // The rows then say which products moved, or that the count is already closed.
      queryClient.invalidateQueries({ queryKey: ['retail'] });
    },
  });

  return (
    <section className="i-section" aria-label={`Stock count ${count.countNumber}`}>
      <div className="i-section__head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Button size="sm" variant="ghost" icon={ChevronLeft} onClick={onBack}>All counts</Button>
          <h2 className="i-h2">Stock count <span className="i-code" style={CODE}>{count.countNumber}</span></h2>
          <StatusTag status={count.status} />
        </div>
        {canManage && open && (
          <Button variant="primary" icon={CheckCircle2} disabled={counted === 0 || blocked || saving} onClick={() => { setProblem(null); setReview(figures); }}>
            Reconcile and apply
          </Button>
        )}
      </div>
      <p className="i-section__lede" style={{ marginTop: 0 }}>
        {open
          ? `${counted} of ${items.length} counted. Type what is on the shelf; it is saved when you leave the field. Reconciling writes the counted figures to your stock, and products you did not count are left as they are. Leave out goods set aside for orders not yet handed over: the system has already taken them off.`
          : count.status === 'RECONCILED'
            ? `Reconciled ${dateText(count.reconciledAt, { time: true })}. The counted figures were written to your stock.`
            : `${counted} of ${items.length} counted.`}
      </p>

      {blocked && (
        <div className="i-banner i-banner--hold" role="status" data-testid="count-stale" style={{ marginBottom: 12 }}>
          <AlertTriangle size={16} strokeWidth={1.75} />
          <div className="i-banner__body">
            <div className="i-banner__title">{recounts > 0 ? 'Stock moved while you were counting' : 'Some products can no longer be counted'}</div>
            {recounts > 0 && `${recounts} product${recounts === 1 ? ' was' : 's were'} sold, delivered or corrected after being counted. Count ${recounts === 1 ? 'it' : 'them'} again before reconciling. `}
            {unusable > 0 && `Take ${unusable} product${unusable === 1 ? '' : 's'} that can no longer be counted out of this count. `}
            Your other counts are kept.
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <Card><Empty icon={ClipboardCheck} title="Nothing to count" body="No product had its stock tracked when this count was started." /></Card>
      ) : (
        <Card style={{ minWidth: 0 }}>
          <div className="i-table-wrap">
            <table className="i-table" data-testid="retail-count-items">
              <thead>
                <tr>
                  <th data-numeric>#</th><th>Product</th><th data-numeric>In the system</th>{open && <th data-numeric>Set aside for orders</th>}<th data-numeric>Counted</th><th data-numeric>Difference</th><th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => (
                  <CountRow key={JSON.stringify([item.id, item.productId, canManage, open])} setPending={setPending} countId={count.id} item={item} index={i} name={names.get(item.productId)} open={open} editable={canManage && open} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Dialog open={review !== null && canManage} onClose={() => setReview(null)} title={`Reconcile ${count.countNumber}`} width={440}>
        <div style={{ display: 'grid', gap: 16 }}>
          <p className="i-text" style={{ margin: 0 }}>
            This writes the {counted} counted figure{counted === 1 ? '' : 's'} to your products' stock and closes the count.
            {items.length - counted > 0 && ` ${items.length - counted} product${items.length - counted === 1 ? ' was' : 's were'} not counted and keep${items.length - counted === 1 ? 's' : ''} their stock.`}
            {' '}A reconciled count cannot be changed.
          </p>
          {changed && !problem && <div className="i-banner i-banner--stop" role="alert">The count changed. Close this review and check the latest figures.</div>}
          {problem && (
            <div className="i-banner i-banner--stop" role="alert" data-testid="count-reconcile-error">
              <AlertCircle size={16} strokeWidth={1.75} />
              <div className="i-banner__body">{problem}</div>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setReview(null)}>Not yet</Button>
            <Button variant="primary" busy={reconcile.isPending || saving} disabled={blocked || !open || changed || !canManage || saving} onClick={() => reconcile.mutate(review)}>Reconcile and apply</Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}

export default function RetailStockCounts({ query, names, canManage, canTransfer }) {
  const { retailApi, businessId, userId } = useRetailClient();
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState(null);
  const [startError, setStartError] = useState(null);
  const counts = useMemo(() => asList(query.data?.stockCounts), [query.data]);
  const opened = openId ? counts.find((c) => c.id === openId) : null;

  const start = useMutation({
    ...explicit,
    mutationFn: () => { checkConnection(); return retailApi.createStockCount({}); },
    onSuccess: (answer) => {
      setStartError(null);
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      const made = answer?.stockCount;
      toast.go(made?.countNumber ? `Stock count ${made.countNumber} started` : 'Stock count started');
      if (made?.id) setOpenId(made.id);
    },
    onError: (error) => setStartError(`A new count was not started. ${plainMessage(error, 'Azaman did not accept it.')}`),
  });

  if (opened && !query.isError) return <CountSheet key={JSON.stringify([businessId, userId, opened.id])} count={opened} names={names} canManage={canManage} onBack={() => setOpenId(null)} />;

  let body;
  if (query.isPending) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={34} /><Skel h={34} /></div></Card>;
  } else if (query.isError) {
    body = <Card><QueryFailed query={query} what="the stock counts" right="retail.view" /></Card>;
  } else if (counts.length === 0) {
    body = (
      <Card>
        <Empty
          icon={ClipboardCheck} title="No stock counts yet" body="Start a count to check what is on the shelf against what the system says."
          action={canManage && <Button variant="primary" icon={Plus} busy={start.isPending} onClick={() => start.mutate()}>Start a stock count</Button>}
        />
      </Card>
    );
  } else {
    body = (
      <Rows name="Stock counts" testId="retail-stock-counts" dots={false} head={['Count', 'Counted', 'How it stands']}>
        {counts.map((c) => {
          const items = asList(c.items);
          return (
            <Row key={c.id} onOpen={() => setOpenId(c.id)} code={c.countNumber}>
              <Who noFace name={c.countNumber} onOpen={() => setOpenId(c.id)} detail={[dateText(c.createdAt), c.notes].filter(Boolean).join(' · ')} />
              <Pair figure main={`${fmtCount(countedOf(items))} of ${fmtCount(items.length)}`} />
              <Pair main={<StatusTag status={c.status} />} />
            </Row>
          );
        })}
      </Rows>
    );
  }

  return (
    <section className="i-section" aria-label="Stock counts">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Stock counts</h2>
          <p className="i-section__lede">
            A count lists every active product whose stock is tracked, and a product nobody has set a stock figure for is tracked at 0, so it is listed too.
            Enter what you counted, then reconcile to update your stock.
            {counts.length >= 50 && ' The latest 50 are shown.'}
          </p>
        </div>
        {canManage && counts.length > 0 && (
          <Button variant="primary" icon={Plus} busy={start.isPending} onClick={() => start.mutate()}>Start a stock count</Button>
        )}
      </div>
      {startError && <Failed inline title={startError} />}
      {/* The latest 50 counts can omit an older assignment still awaiting cover. */}
      {canTransfer && query.isSuccess && (
          <DutyHandovers businessId={businessId} kind="STOCK" onChanged={() => query.refetch()} />
        )}
      {body}
    </section>
  );
}
