/**
 * What came of a purchase order, line by line. A delivery is often short, so
 * each line starts at what was ordered and can be lowered; a product counted by
 * size says how many of each size came, adding up to what came of it.
 */
import { Input } from '@/components/instrument';
import { asList, packsText, unitCountText, unitsOfLine, wholeNumber } from './retailModel';

const sizesOf = (line) => (Array.isArray(line.sizes) && line.sizes.length > 0 ? line.sizes : null);

/** One line as typed: how many came, and what is wrong with it, if anything. */
export function lineCame(line, typed = {}) {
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

/** The delivery as the server takes it, or `ready: false` while something is missing. */
export function deliveryOf(lines, typed) {
  const all = asList(lines).map((line) => ({ line, ...lineCame(line, typed[line.id]) }));
  const nothing = all.length > 0 && all.every((l) => l.came === 0);
  const came = Object.fromEntries(all.filter((l) => l.came !== null && l.came < l.line.quantity).map((l) => [l.line.id, l.came]));
  const sizes = Object.fromEntries(all.filter((l) => l.sizes).map((l) => [l.line.id, l.sizes]));
  return {
    ready: !nothing && all.every((l) => !l.problem), nothing,
    body: { status: 'RECEIVED', ...(Object.keys(came).length ? { came } : {}), ...(Object.keys(sizes).length ? { sizes } : {}) },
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
            {problem && <div className="i-small" role="status">{problem}</div>}
          </div>
        );
      })}
    </div>
  );
}
