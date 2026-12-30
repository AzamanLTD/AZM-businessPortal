/**
 * The History tab of the Products page: what went out of stock and what came
 * in, newest first (GET /retail/stock-movements, retail.view).
 *
 * Each row is one sale, returned order, delivery, count or correction, with
 * its products, their pictures and how many units moved. `effect` is what the
 * server can prove about the product's own figure: a product nobody counts
 * still sells, so its units are shown with a note that no figure changed.
 * `change` is always single units; `packs` only says how a delivery was ordered.
 * Nothing here is money, and no customer is named.
 */
import { useState } from 'react';
import {
  AlertTriangle, ClipboardCheck, History, Package, Pencil, RotateCcw, ShoppingBag, Truck,
} from '@/components/icons';

import { Button, Card, Empty, Segmented, Skel, Tag } from '@/components/instrument';
import { fmtCount } from '@/lib/commerceMoney';
import { safeImageUrl } from '@/lib/safeUrl';
import QueryFailed from './QueryFailed';
import { asList, dateText, packsText, unitCountText } from './retailModel';
import { serialProblem } from './receiptSerials';
import { useStockMovements } from './retailQueries';

const FILTERS = [
  { value: 'ALL', label: 'Everything' },
  { value: 'SALE', label: 'Sales' },
  { value: 'RECEIPT', label: 'Received' },
  { value: 'COUNT', label: 'Counts' },
];

const KINDS = {
  SALE_TILL: { label: 'Sold at the till', icon: ShoppingBag },
  SALE_APP: { label: 'Sold in the app', icon: ShoppingBag },
  ORDER_RETURN: { label: 'App order ended, units released', icon: RotateCcw },
  RECEIPT: { label: 'Received from supplier', icon: Truck },
  COUNT: { label: 'Stock count', icon: ClipboardCheck },
  ADJUST: { label: 'Figure corrected', icon: Pencil },
};

const TRANSFER = {
  DISPATCH: 'Sent to another branch',
  RECEIVE: 'Received from another branch',
  RETURN: 'Returned to sending branch',
};

/** "+24 units", "−1 unit", "No change"; "—" when the server does not know. */
export function unitsText(change) {
  if (change === null || change === undefined) return '—';
  if (change === 0) return 'No change';
  const n = Math.abs(change);
  return `${change > 0 ? '+' : '−'}${fmtCount(n)} ${n === 1 ? 'unit' : 'units'}`;
}

/** What the line did to the product's own figure, in words; null when the units say it all. */
export function stockNote({ effect, before, after }) {
  if (effect === 'NOT_TRACKED') return 'Not counted, so no stock figure changed';
  if (effect === 'NOT_LINKED') return 'Not tied to a product, so no stock figure changed';
  if (effect === 'UNKNOWN') return 'Effect on the stock figure not recorded';
  if (after !== null && after !== undefined) return `Stock ${before === null || before === undefined ? '—' : fmtCount(before)} → ${fmtCount(after)}`;
  // A correction to nothing: the product stopped being counted.
  if (before !== null && before !== undefined) return `Stock ${fmtCount(before)} → no longer counted`;
  return null;
}

function Photo({ url }) {
  const src = safeImageUrl(url);
  return (
    <span style={{ width: 40, height: 40, flex: 'none', borderRadius: 'var(--r2)', overflow: 'hidden', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center' }}>
      {src
        ? <img src={src} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <Package size={16} strokeWidth={1.75} color="var(--text-2)" />}
    </span>
  );
}

function ReceivedDetails({ trace, units, showSerials }) {
  const batches = asList(trace?.batches);
  const serials = showSerials ? asList(trace?.serialNumbers) : [];
  if ((!batches.length && !serials.length) || batches.length > 100 || typeof trace.locationName !== 'string' ||
      !trace.locationName.trim() || !Number.isSafeInteger(units) || units < 1) return null;
  const verifiedSerials = serials.length > 0 && serials.length <= 100 && typeof trace.locationId === 'string' &&
    trace.locationId.trim() && !serialProblem(serials, units);
  if (!batches.length && !verifiedSerials) return null;
  let left = units;
  for (const row of batches) {
    if (!Number.isSafeInteger(row?.quantity) || row.quantity < 1 || row.quantity > left ||
        (!row.batch && !row.bestBefore) || (row.batch != null && typeof row.batch !== 'string') ||
        (row.size != null && typeof row.size !== 'string')) return null;
    if (row.bestBefore != null) {
      const day = row.bestBefore;
      if (typeof day !== 'string' || day.length !== 10 || !Number.isFinite(Date.parse(day)) ||
          new Date(day).toISOString().slice(0, 10) !== day) return null;
    }
    left -= row.quantity;
  }
  if (batches.length && left !== 0) return null;
  return (
    <div className="i-small" style={{ overflowWrap: 'anywhere' }}>
      {trace.locationName || '—'}
      {batches.map((row, i) => (
        <span key={i} style={{ display: 'block' }}>
          {[
            Number.isSafeInteger(row.quantity) && row.quantity > 0 ? unitCountText(row.quantity) : '—',
            row.size && `Size ${row.size}`,
            row.batch && `Batch ${row.batch}`,
            row.bestBefore && `Best before ${row.bestBefore}`,
          ].filter(Boolean).join(' · ')}
        </span>
      ))}
      {verifiedSerials && <details>
        <summary style={{ cursor: 'pointer', minHeight: 48, paddingBlock: 12 }}>
          {serials.length} {serials.length === 1 ? 'serial number' : 'serial numbers'}
        </summary>
        {serials.map(number => <div className="i-code" key={number} style={{ whiteSpace: 'pre-wrap' }}>{number}</div>)}
      </details>}
    </div>
  );
}

function Movement({ row, showSerials }) {
  const { label, icon: Icon } = row.kind === 'ADJUST' && Object.hasOwn(TRANSFER, row.transferKind)
    ? { label: TRANSFER[row.transferKind], icon: Truck }
    : KINDS[row.kind] || { label: row.kind, icon: History };
  const lines = asList(row.lines);
  const more = (row.lineCount || 0) - lines.length;
  const facts = [row.ref, row.supplier, row.by && `by ${row.by}`].filter(Boolean).join(' · ');
  return (
    <li data-testid="stock-movement" style={{ display: 'grid', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 10px' }}>
        <Icon size={16} strokeWidth={1.75} color="var(--text-2)" />
        <span style={{ color: 'var(--text)', fontWeight: 600 }}>{row.held ? 'Held for an app order' : label}</span>
        {row.held && <Tag tone="hold">Not paid yet</Tag>}
        {facts && <span className="i-small">{facts}</span>}
        <time className="i-small" dateTime={row.at} style={{ marginLeft: 'auto' }}>{dateText(row.at, { time: true })}</time>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {lines.map((l, i) => {
          const note = [l.packs && `Ordered as ${packsText(l.packs.count, l.packs.size)}`, stockNote(l)].filter(Boolean).join(' · ');
          return (
            <li key={`${l.productId || l.name}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <Photo url={l.photoUrl} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', color: 'var(--text)', overflowWrap: 'anywhere' }}>{l.name || 'Product no longer listed'}</span>
                {note && <span className="i-small">{note}</span>}
                {row.kind === 'RECEIPT' && <ReceivedDetails trace={l.receiptTrace} units={l.change} showSerials={showSerials} />}
              </div>
              <span className="i-num" style={{ color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap' }}>{unitsText(l.change)}</span>
            </li>
          );
        })}
      </ul>
      {more > 0 && <span className="i-small">and {fmtCount(more)} more {more === 1 ? 'line' : 'lines'}</span>}
    </li>
  );
}

export default function RetailStockMovements({ enabled = true, showSerials = false }) {
  return enabled ? <StockHistory showSerials={showSerials} /> : null;
}

function StockHistory({ showSerials }) {
  const [filter, setFilter] = useState('ALL');
  const query = useStockMovements(true, filter === 'ALL' ? undefined : filter);
  const rows = asList(query.data?.pages).flatMap((p) => asList(p.movements));

  let body;
  if (query.isPending || (query.isFetching && !rows.length)) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={40} /><Skel h={40} /></div></Card>;
  } else if (query.isError && (!rows.length || [401, 403].includes(query.error?.statusCode))) {
    body = <Card><QueryFailed query={query} what="the stock history" right="retail.view" testId="stock-history-failed" /></Card>;
  } else if (rows.length === 0) {
    body = <Card><Empty icon={History} title="Nothing has moved yet" body="Sales, deliveries and counts appear here as they happen." /></Card>;
  } else {
    body = (
      <>
        <Card style={{ minWidth: 0 }}>
          <ul data-testid="stock-movements" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {rows.map((row) => <Movement key={row.id} row={row} showSerials={showSerials && !query.isError} />)}
          </ul>
        </Card>
        {query.isFetchNextPageError && (
          <div className="i-banner i-banner--hold" role="alert">
            <AlertTriangle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">Older movements could not be loaded just now.</div>
          </div>
        )}
        {query.hasNextPage && (
          <div><Button size="sm" busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Show older</Button></div>
        )}
      </>
    );
  }

  return (
    <section className="i-section" aria-label="Stock history">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Stock history</h2>
          <p className="i-section__lede">What was sold, delivered and counted, newest first. Quantities are single units; a delivery ordered in packs says so.</p>
        </div>
        <Segmented value={filter} onValueChange={setFilter} options={FILTERS} label="Kind of movement" />
      </div>
      {body}
    </section>
  );
}
