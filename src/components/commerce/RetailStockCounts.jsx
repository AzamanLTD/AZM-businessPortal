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
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, ChevronLeft, ClipboardCheck, Plus } from '@/components/icons';

import { retailApi } from '@/lib/marketplaceApi';
import { Button, Card, Dialog, Empty, Failed, Input, Skel, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { fmtCount } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import {
  asList, COUNT_STATUS, dateText, idTail, plainMessage, statusOf, wholeNumber,
} from './retailModel';

const CODE = { color: 'var(--text-2)' };
const countedOf = (items) => items.filter((i) => i.countedQty !== null && i.countedQty !== undefined).length;

function StatusTag({ status }) {
  const { label, tone } = statusOf(COUNT_STATUS, status);
  return <Tag tone={tone}>{label}</Tag>;
}

function CountRow({ countId, item, index, name, editable }) {
  const queryClient = useQueryClient();
  const saved = item.countedQty === null || item.countedQty === undefined ? '' : String(item.countedQty);
  const [draft, setDraft] = useState(saved);
  const [problem, setProblem] = useState(null);
  const editing = useRef(false);

  // What the server holds replaces the field, unless the person is in it.
  useEffect(() => { if (!editing.current) setDraft(saved); }, [saved]);

  const save = useMutation({
    mutationFn: (countedQty) => retailApi.updateStockCountItem(countId, item.id, { countedQty }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['retail', 'stock-counts'] }),
    onError: (error) => setProblem(`Not saved. ${plainMessage(error, 'The server did not accept it.')}`),
  });

  const leave = () => {
    editing.current = false;
    const typed = draft.trim();
    if (typed === saved) { setProblem(null); return; }
    const n = typed === '' ? null : wholeNumber(typed);
    if (typed !== '' && (n === null || n < 0)) { setProblem('Whole numbers of 0 or more only.'); return; }
    setProblem(null);
    save.mutate(n);
  };

  const counted = item.countedQty === null || item.countedQty === undefined ? null : item.countedQty;
  const gap = item.discrepancy ?? (counted === null ? null : counted - item.systemQty);

  return (
    <tr data-testid="count-row">
      <td data-numeric style={{ color: 'var(--text-3)' }}>{index + 1}</td>
      <td style={{ whiteSpace: 'normal', paddingTop: 10, paddingBottom: 10 }}>
        {name
          ? <span style={{ color: 'var(--text)' }}>{name}</span>
          : <span style={{ color: 'var(--text-2)' }} data-testid="count-row-unnamed">Name not loaded <span className="i-small">(product <span className="i-code" style={CODE}>…{idTail(item.productId)}</span>)</span></span>}
        {problem && <div role="alert" data-testid="count-row-error" className="i-small" style={{ color: 'var(--stop)', fontWeight: 500, marginTop: 2 }}>{problem}</div>}
      </td>
      <td data-numeric>{fmtCount(item.systemQty)}</td>
      <td data-numeric>
        {editable ? (
          <Input
            aria-label={`Counted quantity for ${name || 'this product'}`} inputMode="numeric" placeholder="—"
            value={draft} style={{ width: 84, textAlign: 'right', display: 'block', marginLeft: 'auto' }}
            onFocus={() => { editing.current = true; }}
            onChange={(e) => setDraft(e.target.value)} onBlur={leave}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            disabled={save.isPending}
          />
        ) : (counted === null ? '—' : fmtCount(counted))}
      </td>
      <td data-numeric style={{ color: gap === null || gap === 0 ? 'var(--text-3)' : 'var(--text)' }}>
        {gap === null ? '—' : `${gap > 0 ? '+' : ''}${fmtCount(gap)}`}
      </td>
      <td className="i-small">{item.notes || ''}</td>
    </tr>
  );
}

function CountSheet({ count, names, canManage, onBack }) {
  const queryClient = useQueryClient();
  const items = asList(count.items);
  const open = count.status === 'OPEN';
  const counted = countedOf(items);
  const [confirm, setConfirm] = useState(false);
  const [problem, setProblem] = useState(null);

  const reconcile = useMutation({
    mutationFn: () => retailApi.reconcileStockCount(count.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      toast.go(`${count.countNumber} reconciled: stock updated`);
      setConfirm(false);
    },
    onError: (error) => setProblem(plainMessage(error, 'The count was not reconciled.')),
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
          <Button variant="primary" icon={CheckCircle2} disabled={counted === 0} onClick={() => { setProblem(null); setConfirm(true); }}>
            Reconcile and apply
          </Button>
        )}
      </div>
      <p className="i-section__lede" style={{ marginTop: 0 }}>
        {open
          ? `${counted} of ${items.length} counted. Type what is on the shelf; it is saved when you leave the field. Reconciling writes the counted figures to your stock, and products you did not count are left as they are.`
          : count.status === 'RECONCILED'
            ? `Reconciled ${dateText(count.reconciledAt, { time: true })}. The counted figures were written to your stock.`
            : `${counted} of ${items.length} counted.`}
      </p>

      {items.length === 0 ? (
        <Card><Empty icon={ClipboardCheck} title="Nothing to count" body="No product had its stock tracked when this count was started." /></Card>
      ) : (
        <Card style={{ minWidth: 0 }}>
          <div className="i-table-wrap">
            <table className="i-table" data-testid="retail-count-items">
              <thead>
                <tr>
                  <th data-numeric>#</th><th>Product</th><th data-numeric>In the system</th><th data-numeric>Counted</th><th data-numeric>Difference</th><th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => (
                  <CountRow key={item.id} countId={count.id} item={item} index={i} name={names.get(item.productId)} editable={canManage && open} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Dialog open={confirm} onClose={() => setConfirm(false)} title={`Reconcile ${count.countNumber}`} width={440}>
        <div style={{ display: 'grid', gap: 16 }}>
          <p className="i-text" style={{ margin: 0 }}>
            This writes the {counted} counted figure{counted === 1 ? '' : 's'} to your products' stock and closes the count.
            {items.length - counted > 0 && ` ${items.length - counted} product${items.length - counted === 1 ? ' was' : 's were'} not counted and keep${items.length - counted === 1 ? 's' : ''} their stock.`}
            {' '}A reconciled count cannot be changed.
          </p>
          {problem && (
            <div className="i-banner i-banner--stop" role="alert" data-testid="count-reconcile-error">
              <AlertCircle size={16} strokeWidth={1.75} />
              <div className="i-banner__body">{problem}</div>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Not yet</Button>
            <Button variant="primary" busy={reconcile.isPending} onClick={() => reconcile.mutate()}>Reconcile and apply</Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}

export default function RetailStockCounts({ query, names, canManage }) {
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState(null);
  const [startError, setStartError] = useState(null);
  const counts = useMemo(() => asList(query.data?.stockCounts), [query.data]);
  const opened = openId ? counts.find((c) => c.id === openId) : null;

  const start = useMutation({
    mutationFn: () => retailApi.createStockCount({}),
    onSuccess: (answer) => {
      setStartError(null);
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      const made = answer?.stockCount;
      toast.go(made?.countNumber ? `Stock count ${made.countNumber} started` : 'Stock count started');
      if (made?.id) setOpenId(made.id);
    },
    onError: (error) => setStartError(`A new count was not started. ${plainMessage(error, 'The server did not accept it.')}`),
  });

  if (opened) return <CountSheet count={opened} names={names} canManage={canManage} onBack={() => setOpenId(null)} />;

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
      <Card style={{ minWidth: 0 }}>
        <div className="i-table-wrap">
          <table className="i-table" data-testid="retail-stock-counts">
            <thead>
              <tr><th>Count</th><th>Status</th><th data-numeric>Counted</th><th>Started</th><th>Notes</th></tr>
            </thead>
            <tbody>
              {counts.map((c) => {
                const items = asList(c.items);
                return (
                  <tr key={c.id}>
                    <td style={{ paddingLeft: 8 }}><Button size="sm" variant="ghost" onClick={() => setOpenId(c.id)}><span className="i-code" style={CODE}>{c.countNumber}</span></Button></td>
                    <td><StatusTag status={c.status} /></td>
                    <td data-numeric>{fmtCount(countedOf(items))} of {fmtCount(items.length)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{dateText(c.createdAt)}</td>
                    <td className="i-small">{c.notes || ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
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
      {body}
    </section>
  );
}
