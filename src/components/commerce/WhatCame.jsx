/**
 * What came of a purchase order, line by line. A delivery is often short, so
 * each line starts at what was ordered and can be lowered; a product counted by
 * size says how many of each size came, adding up to what came of it.
 */
import { repeatsAcrossLines, serialLines, serialProblem } from './receiptSerials';
import { Button, Input, Textarea } from '@/components/instrument';
import { asList, packsText, unitCountText, unitsOfLine, wholeNumber } from './retailModel';

const sizesOf = (line) => (Array.isArray(line.sizes) && line.sizes.length > 0 ? line.sizes : null);
const own = (rows, name) => rows && Object.hasOwn(rows, name) ? rows[name] : undefined;

/** One line as typed: how many came, and what is wrong with it, if anything. */
function lineCount(line, typed) {
  const came = typed.came === undefined ? line.quantity : wholeNumber(typed.came);
  if (came === null || came < 0 || came > line.quantity) {
    return { came: null, units: null, problem: `Say how many of the ${line.quantity} came, 0 if none did.` };
  }
  const units = unitsOfLine({ ...line, quantity: came });
  const names = sizesOf(line);
  if (!names || came === 0) return { came, units, problem: null };
  const counts = names.map((name) => {
    const value = own(typed.sizes, name);
    return [name, (value ?? '').trim() === '' ? 0 : wholeNumber(value)];
  });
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

// The marks on a size replace the pair. A batch on one package must never
// silently inherit a date from a different batch.
const marked = (fields) => Boolean(fields?.batch?.trim() || fields?.bestBefore || fields?.badDate);
const sizesChanged = (line, trace) => Object.entries(trace?.bySize ?? {}).some(
  ([size, fields]) => marked(fields) && !sizesOf(line)?.includes(size),
);
function marksFor(trace, size) {
  const override = size === undefined ? null : own(trace?.bySize, size);
  return marked(override) ? override : trace;
}

function markProblem({ batch = '', bestBefore, badDate }) {
  if ([...batch.trim()].length > 64 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(batch)) {
    return 'Use up to 64 printable characters for the batch.';
  }
  if (badDate || (bestBefore && !calendarDay(bestBefore))) {
    return 'Enter a complete best-before date or leave it blank.';
  }
}

// A marked line must cover every unit that arrived, including every positive
// size in a short delivery. A completely unmarked line needs no trace.
export function lineCame(line, typed = {}) {
  const count = lineCount(line, typed);
  const trace = typed.receiptTrace;
  if (!trace || count.problem || !count.came) return count;
  if (sizesChanged(line, trace)) {
    return { ...count, problem: 'The sizes changed. Remove these details and check the sizes again.' };
  }
  const received = count.sizes ? Object.entries(count.sizes) : [[undefined, count.units]];
  const commonProblem = markProblem(trace);
  if (commonProblem) return { ...count, problem: commonProblem };
  const batches = [];
  for (const [size, quantity] of received) {
    const marks = marksFor(trace, size);
    const problem = marks !== trace && markProblem(marks);
    if (problem) return { ...count, problem: size + ' · ' + problem };
    const batch = marks.batch?.trim();
    if (batch || marks.bestBefore) batches.push({
      quantity, ...(size !== undefined ? { size } : {}), ...(batch ? { batch } : {}),
      ...(marks.bestBefore ? { bestBefore: marks.bestBefore } : {}),
    });
  }
  const serialNumbers = serialLines(trace.serialText);
  if (!batches.length && !serialNumbers.length) return count;
  if (serialNumbers.length) {
    if (line.receiptTrace?.serialsAllowed !== true || !line.productId) {
      return { ...count, problem: 'Serial tracking is unavailable for this item. Check the delivery again.' };
    }
    const problem = serialProblem(serialNumbers, count.units);
    if (problem) return { ...count, problem };
  }
  if (!line.receiptTrace?.locationId || !sameOutlet(line, trace)) {
    return { ...count, problem: 'The receiving branch changed. Remove these details and check the branch again.' };
  }
  if (batches.length && batches.length !== received.length) {
    return { ...count, problem: 'Enter a batch or best-before date for each size received, or clear all details.' };
  }
  if (batches.length > 100) return { ...count, problem: 'Batch details support up to 100 sizes on a line.' };
  return { ...count, receiptTrace: {
    locationId: trace.locationId,
    ...(batches.length ? { batches } : {}),
    ...(serialNumbers.length ? { serialNumbers } : {}),
  } };
}

// Responses may serialize size entries in a different order. Every submitted
// quantity and mark must still be confirmed on the same line and branch.
export function confirmsDelivery(result, orderId, body) {
  if (result?.success !== true || result.purchaseOrder?.id !== orderId || result.purchaseOrder.status !== body.status) return false;
  if (!body.receiptTrace) return result.receiptTrace == null;
  const actual = result.receiptTrace;
  const expected = Object.entries(body.receiptTrace);
  if (!actual || Array.isArray(actual) || expected.length !== Object.keys(actual).length) return false;
  return expected.every(([id, trace]) => {
    const found = own(actual, id);
    if (!found || trace.locationId !== found.locationId) return false;
    if (trace.serialNumbers) {
      if (!Array.isArray(found.serialNumbers) || found.serialNumbers.length !== trace.serialNumbers.length ||
          !trace.serialNumbers.every((value, i) => found.serialNumbers[i] === value)) return false;
    } else if (Object.hasOwn(found, 'serialNumbers')) return false;
    if (!trace.batches) return !Object.hasOwn(found, 'batches');
    const batches = asList(found.batches);
    if (trace.batches.length !== batches.length) return false;
    const bySize = new Map(batches.map(row => [row?.size, row]));
    return trace.batches.every(item => {
      const row = bySize.get(item.size);
      bySize.delete(item.size);
      return row && Object.keys(row).length === Object.keys(item).length
        && Object.entries(item).every(([key, value]) => own(row, key) === value);
    });
  });
}

/** The delivery as the server takes it, or `ready: false` while something is missing. */
export function deliveryOf(lines, typed) {
  const all = asList(lines).map((line) => ({ line, ...lineCame(line, typed[line.id]) }));
  const repeated = repeatsAcrossLines(all);
  const nothing = all.length > 0 && all.every((l) => l.came === 0);
  const came = Object.fromEntries(all.filter((l) => l.came !== null && l.came < l.line.quantity).map((l) => [l.line.id, l.came]));
  const sizes = Object.fromEntries(all.filter((l) => l.sizes).map((l) => [l.line.id, l.sizes]));
  const receiptTrace = Object.fromEntries(all.filter((l) => l.receiptTrace).map((l) => [l.line.id, l.receiptTrace]));
  return {
    ready: !nothing && !repeated && all.every((l) => !l.problem), nothing,
    ...(repeated ? { serialConflict: 'The same serial number appears on two products. Check each line.' } : {}),
    body: { status: 'RECEIVED', ...(Object.keys(came).length ? { came } : {}), ...(Object.keys(sizes).length ? { sizes } : {}),
      ...(Object.keys(receiptTrace).length ? { receiptTrace } : {}) },
  };
}

function BatchFields({ fields, size, onChange }) {
  const suffix = size === undefined ? '' : ' for ' + size;
  return (
    <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 154px), 1fr))' }}>
      <Input label={'Batch' + suffix} maxLength={64} value={fields?.batch ?? ''} onChange={(e) => onChange({ batch: e.target.value })} />
      <Input label={'Best before' + suffix} type="date" value={fields?.bestBefore ?? ''}
        onChange={(e) => onChange({ bestBefore: e.target.value, badDate: e.target.validity.badInput })} />
    </div>
  );
}

export default function WhatCame({ lines, typed, onChange }) {
  const touch = (id, patch) => onChange({ ...typed, [id]: { ...typed[id], ...patch } });
  return (
    <div style={{ display: 'grid', gap: 8 }} data-testid="po-what-came">
      <span className="i-label">What came</span>
      {asList(lines).map((line) => {
        const mine = typed[line.id] || {};
        const { came, units, sizes, problem } = lineCame(line, mine);
        const names = sizesOf(line);
        const trace = mine.receiptTrace;
        const outlet = line.receiptTrace;
        const mark = (patch) => touch(line.id, { receiptTrace: { ...trace, locationId: outlet.locationId, ...patch } });
        const serials = serialLines(trace?.serialText);
        const canRecordSerials = Boolean(line.productId && outlet?.locationId && outlet.serialsAllowed === true);
        const changed = trace && (!sameOutlet(line, trace) || sizesChanged(line, trace) ||
          (serials.length > 0 && !canRecordSerials));
        const received = Object.entries(sizes ?? {});
        const entered = marked(trace) || received.some(([name]) => marked(own(trace?.bySize, name)));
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
                    key={name} label={name} inputMode="numeric" placeholder="0" value={own(mine.sizes, name) ?? ''}
                    onChange={(e) => touch(line.id, { sizes: { ...mine.sizes, [name]: e.target.value } })}
                  />
                ))}
              </div>
            )}
            {came > 0 && changed && (
              <Button variant="ghost" size="sm" onClick={() => touch(line.id, { receiptTrace: undefined })}>{serials.length ? 'Remove receipt details' : 'Remove batch details'}</Button>
            )}
            {came > 0 && Boolean(outlet?.locationId) && !changed && (
              <details>
                <summary className="i-small" style={{ cursor: 'pointer', paddingBlock: 8, minHeight: 48, overflowWrap: 'anywhere' }}>
                  Batch and best-before · {outlet.locationName || '—'} · {entered ? 'Entered' : 'Optional'}
                </summary>
                <p className="i-small">{names ? 'These details apply to every size. Open a size to replace both values. Clear both fields there to use the shared details again.'
                  : 'Use only marks shared by every unit received on this line.'}</p>
                <BatchFields fields={trace} onChange={mark} />
                {received.map(([name, quantity]) => {
                  const fields = own(trace?.bySize, name);
                  const effective = marksFor(trace, name);
                  const summary = [effective?.batch?.trim(), effective?.bestBefore].filter(Boolean).join(' · ');
                  return (
                    <details key={name}>
                      <summary className="i-small" style={{ cursor: 'pointer', paddingBlock: 12, minHeight: 48, overflowWrap: 'anywhere' }}>
                        {name} · {unitCountText(quantity)} · {summary || (entered ? 'Add details' : 'Optional')}
                      </summary>
                      <BatchFields fields={fields} size={name} onChange={(patch) =>
                        mark({ bySize: { ...trace?.bySize, [name]: { ...fields, ...patch } } })} />
                    </details>
                  );
                })}
              </details>
            )}
            {came > 0 && canRecordSerials && !changed && (
              <details>
                <summary className="i-small" style={{ cursor: 'pointer', paddingBlock: 12, minHeight: 48, overflowWrap: 'anywhere' }}>
                  Serial numbers · {outlet.locationName || '—'} · {serials.length ? serials.length + ' of ' + units : 'Optional'}
                </summary>
                <Textarea label={'Serial numbers for ' + line.productName} value={trace?.serialText ?? ''} rows={4}
                  autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                  hint="Scan or paste one number per unpacked unit, one per line. Up to 100 units."
                  onChange={event => mark({ serialText: event.target.value })} />
              </details>
            )}
            {problem && <div className="i-small" role="status">{problem}</div>}
          </div>
        );
      })}
    </div>
  );
}
