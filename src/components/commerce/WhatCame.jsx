/**
 * What came of a purchase order, line by line. A delivery is often short, so
 * each line starts at what was ordered and can be lowered; a product counted by
 * size says how many of each size came, adding up to what came of it.
 */
import { Button, Input } from '@/components/instrument';
import { asList, packsText, unitCountText, unitsOfLine, wholeNumber } from './retailModel';

const sizesOf = (line) => (Array.isArray(line.sizes) && line.sizes.length > 0 ? line.sizes : null);

/** One line as typed: how many came, and what is wrong with it, if anything. */
function lineCount(line, typed) {
  const came = typed.came === undefined ? line.quantity : wholeNumber(typed.came);
  if (came === null || came < 0 || came > line.quantity) {
    return { came: null, units: null, problem: `Say how many of the ${line.quantity} came, 0 if none did.` };
  }
  const units = unitsOfLine({ ...line, quantity: came });
  const names = sizesOf(line);
  if (!names || came === 0) return { came, units, problem: null };
  const counts = names.map((name) => [name, (typed.sizes?.[name] ?? '').trim() === '' ? 0 : wholeNumber(typed.sizes[name])]);
  if (counts.some(([, n]) => n === null || n < 0)) return { came, units, problem: 'Each size is a whole number.' };
  const shared = counts.reduce((sum, [, n]) => sum + n, 0);
  return {
    came, units, sizes: Object.fromEntries(counts.filter(([, n]) => n > 0)),
    problem: shared === units ? null
      : shared < units ? `${unitCountText(units)} came. ${units - shared} still to share out between the sizes.`
        : `That is ${shared - units} too many: ${unitCountText(units)} came.`,
  };
}

const sameOutlet = (line, trace) => trace?.locationId === line.receiptTrace?.locationId;

function calendarDay(day) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

// The optional marks on a delivery apply to units that actually arrived.
// Keep them attached to the outlet the clerk saw, even after a list refresh.
export function lineCame(line, typed = {}) {
  const count = lineCount(line, typed);
  const trace = typed.receiptTrace;
  if (!trace || count.problem || !count.came) return count;
  const batch = trace.batch?.trim();
  const bestBefore = trace.bestBefore;
  if (!batch && !bestBefore && !trace.badDate) return count;
  if (!line.receiptTrace?.locationId || !sameOutlet(line, trace)) {
    return { ...count, problem: 'The receiving branch changed. Remove these details and check the branch again.' };
  }
  if (batch && ([...batch].length > 64 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(batch))) {
    return { ...count, problem: 'Use up to 64 printable characters for the batch.' };
  }
  if (trace.badDate || (bestBefore && !calendarDay(bestBefore))) {
    return { ...count, problem: 'Enter a complete best-before date or leave it blank.' };
  }
  const marks = { ...(batch ? { batch } : {}), ...(bestBefore ? { bestBefore } : {}) };
  const batches = count.sizes
    ? Object.entries(count.sizes).map(([size, quantity]) => ({ size, quantity, ...marks }))
    : [{ quantity: count.units, ...marks }];
  if (batches.length > 100) return { ...count, problem: 'Batch details support up to 100 sizes on a line.' };
  return { ...count, receiptTrace: { locationId: trace.locationId, batches } };
}

// Responses may serialize size entries in a different order. Every submitted
// quantity and mark must still be confirmed on the same line and branch.
export function confirmsDelivery(result, orderId, body) {
  if (result?.success !== true || result.purchaseOrder?.id !== orderId || result.purchaseOrder.status !== body.status) return false;
  if (!body.receiptTrace) return true;
  const actual = result.receiptTrace;
  const expected = Object.entries(body.receiptTrace);
  if (!actual || Array.isArray(actual) || expected.length !== Object.keys(actual).length) return false;
  return expected.every(([id, trace]) => {
    const found = actual[id];
    const batches = asList(found?.batches);
    return trace.locationId === found?.locationId && trace.batches.length === batches.length
      && trace.batches.every((item) => batches.some((row) => row && row.quantity === item.quantity
        && row.size === item.size && row.batch === item.batch && row.bestBefore === item.bestBefore));
  });
}

/** The delivery as the server takes it, or `ready: false` while something is missing. */
export function deliveryOf(lines, typed) {
  const all = asList(lines).map((line) => ({ line, ...lineCame(line, typed[line.id]) }));
  const nothing = all.length > 0 && all.every((l) => l.came === 0);
  const came = Object.fromEntries(all.filter((l) => l.came !== null && l.came < l.line.quantity).map((l) => [l.line.id, l.came]));
  const sizes = Object.fromEntries(all.filter((l) => l.sizes).map((l) => [l.line.id, l.sizes]));
  const receiptTrace = Object.fromEntries(all.filter((l) => l.receiptTrace).map((l) => [l.line.id, l.receiptTrace]));
  return {
    ready: !nothing && all.every((l) => !l.problem), nothing,
    body: { status: 'RECEIVED', ...(Object.keys(came).length ? { came } : {}), ...(Object.keys(sizes).length ? { sizes } : {}),
      ...(Object.keys(receiptTrace).length ? { receiptTrace } : {}) },
  };
}

export default function WhatCame({ lines, typed, onChange }) {
  const touch = (id, patch) => onChange({ ...typed, [id]: { ...typed[id], ...patch } });
  return (
    <div style={{ display: 'grid', gap: 8 }} data-testid="po-what-came">
      <span className="i-label">What came</span>
      {asList(lines).map((line) => {
        const mine = typed[line.id] || {};
        const { came, problem } = lineCame(line, mine);
        const names = sizesOf(line);
        const trace = mine.receiptTrace;
        const outlet = line.receiptTrace;
        const mark = (patch) => touch(line.id, { receiptTrace: { ...trace, locationId: outlet.locationId, ...patch } });
        return (
          <div key={line.id} className="i-well" style={{ display: 'grid', gap: 8, padding: 12 }}>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'minmax(0, 1fr) 96px', alignItems: 'center' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: 'var(--text)', overflowWrap: 'anywhere' }}>{line.productName}</div>
                <div className="i-small">Ordered {line.unitsPerPack ? packsText(line.quantity, line.unitsPerPack) : unitCountText(line.quantity)}</div>
              </div>
              <Input
                aria-label={`${line.unitsPerPack ? 'Packs' : 'Units'} of ${line.productName} that came`} inputMode="numeric"
                value={mine.came ?? String(line.quantity)} onChange={(e) => touch(line.id, { came: e.target.value })}
              />
            </div>
            {names && came > 0 && (
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))' }}>
                {names.map((name) => (
                  <Input
                    key={name} label={name} inputMode="numeric" placeholder="0" value={mine.sizes?.[name] ?? ''}
                    onChange={(e) => touch(line.id, { sizes: { ...mine.sizes, [name]: e.target.value } })}
                  />
                ))}
              </div>
            )}
            {came > 0 && trace && !sameOutlet(line, trace) && (
              <Button variant="ghost" size="sm" onClick={() => touch(line.id, { receiptTrace: undefined })}>Remove batch details</Button>
            )}
            {came > 0 && Boolean(outlet?.locationId) && (!trace || sameOutlet(line, trace)) && (
              <details>
                <summary className="i-small" style={{ cursor: 'pointer', paddingBlock: 8, overflowWrap: 'anywhere' }}>
                  Batch and best-before · {outlet.locationName || '—'} · {trace?.batch?.trim() || trace?.bestBefore ? 'Entered' : 'Optional'}
                </summary>
                <p className="i-small">Use only marks shared by every unit received on this line.</p>
                <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 154px), 1fr))' }}>
                  <Input label="Batch" maxLength={64} value={trace?.batch ?? ''} onChange={(e) => mark({ batch: e.target.value })} />
                  <Input label="Best before" type="date" value={trace?.bestBefore ?? ''} onChange={(e) => mark({ bestBefore: e.target.value, badDate: e.target.validity.badInput })} />
                </div>
              </details>
            )}
            {problem && <div className="i-small" role="status">{problem}</div>}
          </div>
        );
      })}
    </div>
  );
}
