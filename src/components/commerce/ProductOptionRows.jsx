/**
 * Sizes and types, and add-on groups, for one product. A price change is in
 * cedis and may be negative ("-1.50"); it is sent as exact text with at most two decimals.
 */
import { useState } from 'react';
import { sizeRanges } from '@/lib/productsModel';
import { Plus, Trash2, X } from '@/components/icons';

import { Button, Input, Well } from '@/components/instrument';

const swap = (list, at, change) => list.map((row, i) => (i === at ? { ...row, ...change } : row));
const drop = (list, at) => list.filter((_, i) => i !== at);

function Head({ title, hint, action }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
        <div className="i-h3">{title}</div>
        <div className="i-small">{hint}</div>
      </div>
      {action}
    </div>
  );
}

const arms = { shoulder: 'Shoulder breadth', arm: 'Arm length', upperArm: 'Upper arm' };
const guides = {
  shirts: { chest: 'Bust or chest', waist: 'Waist', ...arms },
  trousers: { waist: 'Waist', hips: 'Hips', inseam: 'Inside leg', thigh: 'Thigh' },
  shoes: { length: 'Longer foot length', width: 'Foot width' },
  dresses: { chest: 'Bust or chest', waist: 'Waist', hips: 'Hips', ...arms },
};
/** The app gives customers the same directions, so both sides measure alike. */
const directions = {
  shoulder: 'Across the back, from one shoulder point to the other.',
  arm: 'From the shoulder point, over the bent elbow, to the wrist.',
  upperArm: 'Around the fullest part of the relaxed upper arm.',
  thigh: 'Around the fullest part of the thigh.',
};

// Illustrative measurements only. No customer profile is read or submitted.
const sample = { chest: 990, waist: 840, shoulder: 430, arm: 610, upperArm: 310, hips: 1020, inseam: 780, thigh: 570, length: 255, width: 98 };

function MatchPreview({ rows }) {
  const [offset, setOffset] = useState(0);
  const charts = rows.filter(row => row.bodyKind);
  if (!charts.length) return null;
  const kind = charts[0].bodyKind;
  const points = new Set();
  const matches = [];
  for (const row of charts) {
    const { mm } = sizeRanges(row, row.name);
    if (!mm || !row.name.trim() || row.bodyKind !== kind ||
        Object.keys(mm).some(key => !guides[kind]?.[key] || !Number.isFinite(sample[key]))) {
      return <p className="i-small">Complete each size name and range in the same category to preview matches.</p>;
    }
    const keys = Object.keys(mm);
    for (const key of keys) points.add(key);
    if (keys.every(key => {
      const value = sample[key] + offset;
      return value >= mm[key][0] && value <= mm[key][1];
    })) matches.push(row.name.trim());
  }
  return (
    <section aria-label="Size match preview" style={{ background: 'var(--accent-soft)', borderRadius: 'var(--r2)', padding: 16, display: 'grid', gap: 8 }}>
      <label className="i-label">Preview a size match
        <select className="i-input" value={offset} onChange={e => setOffset(Number(e.target.value))} style={{ minHeight: 48 }}>
          <option value={0}>Example measurements</option>
          <option value={-10}>Each measurement 1 cm smaller</option>
          <option value={10}>Each measurement 1 cm larger</option>
        </select>
      </label>
      <div className="i-small">{Array.from(points, key => guides[kind]?.[key] + ' ' + (sample[key] + offset) / 10 + ' cm').join(' · ')}</div>
      <strong role="status" style={{ overflowWrap: 'anywhere' }}>{matches.length ? 'Matching sizes · ' + matches.join(', ') : 'No size matches this example'}</strong>
      <div className="i-small">Every listed range must fit. This example does not check stock. Private measurements stay on the shopper’s device.</div>
    </section>
  );
}

function BodyRanges({ row, onChange }) {
  const kind = row.bodyKind || '';
  const measurements = row.measurements || {};
  return (
    <div style={{ flexBasis: '100%', minWidth: 0, paddingBottom: 8 }}>
      <div className="i-h3">Body size guide for {row.name || 'this option'}</div>
      <label className="i-label">Sizing category
        <select className="i-input" style={{ minHeight: 48 }} value={kind} onChange={e => onChange({ bodyKind: e.target.value, measurements: {} })}>
          <option value="">No guide</option>
          {Object.keys(guides).map(k => <option value={k} key={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
        </select>
      </label>
      {kind && <p className="i-small">Enter body measurements in centimetres. Leave both ends blank to skip a measurement.</p>}
      {Object.entries(guides[kind] || {}).map(([point, title]) => (
        <div key={point} style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginTop: 8 }}>
          {directions[point] && <p className="i-small" style={{ gridColumn: '1 / -1', margin: 0 }}>{title}: {directions[point]}</p>}
          {['min', 'max'].map((side, i) => (
            <Input key={side} label={title + ' ' + side + ' (cm)'} type="text" inputMode="decimal"
              value={measurements[point]?.[i] ?? ''} onChange={e => {
                const pair = [...(measurements[point] || ['', ''])];
                pair[i] = e.target.value;
                onChange({ measurements: { ...measurements, [point]: pair } });
              }} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Sizes and types: a name and a change to the base price. */
export function VariantRows({ rows, onChange, retail }) {
  return (
    <Well style={{ display: 'grid', gap: 12, padding: 16 }} data-testid="variant-rows">
      <Head
        title="Sizes and types" hint={retail
          ? 'Add a size and choose a body size guide to help shoppers find their fit. Use one category for all sizes. Price changes are in cedis.'
          : 'For example Small, Regular, Large. The change is added to the base price, in cedis.'}
        action={<Button size="sm" icon={Plus} onClick={() => onChange([...rows, { name: '', priceDelta: '0' }])}>Add a size or type</Button>}
      />
      {rows.map((row, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: '1 1 160px', minWidth: 0 }}>
            <Input aria-label={`Size or type ${i + 1} name`} placeholder="Name" value={row.name} maxLength={100} onChange={(e) => onChange(swap(rows, i, { name: e.target.value }))} />
          </div>
          <div style={{ flex: '0 0 120px' }}>
            <Input aria-label={`Size or type ${i + 1} price change`} type="text" inputMode="decimal" placeholder="+0.00" value={row.priceDelta} onChange={(e) => onChange(swap(rows, i, { priceDelta: e.target.value }))} />
          </div>
          <Button iconOnly variant="ghost" size="sm" icon={Trash2} aria-label={`Remove size or type ${i + 1}`} onClick={() => onChange(drop(rows, i))} />
          {(retail || row.bodyKind) && <BodyRanges row={row} onChange={patch => onChange(swap(rows, i, patch))} />}
        </div>
      ))}
      <MatchPreview rows={rows} />
    </Well>
  );
}

/** Add-on groups: a name, how many choices a guest may take, and the choices with their price changes. */
export function ModifierGroupRows({ groups, onChange }) {
  const change = (at, patch) => onChange(swap(groups, at, patch));
  return (
    <Well style={{ display: 'grid', gap: 12, padding: 16 }} data-testid="modifier-rows">
      <Head
        title="Add-ons" hint="Groups of choices, such as extras or sauces, with how many a guest may take."
        action={<Button size="sm" icon={Plus} onClick={() => onChange([...groups, { name: '', maxSelection: '1', options: [{ name: '', priceDelta: '0' }] }])}>Add a group</Button>}
      />
      {groups.map((group, gi) => (
        <div key={gi} style={{ display: 'grid', gap: 10, padding: 12, borderRadius: 'var(--r2)', background: 'var(--surface)', border: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 160px', minWidth: 0 }}>
              <Input label="Group name" placeholder="Extras" value={group.name} maxLength={100} onChange={(e) => change(gi, { name: e.target.value })} />
            </div>
            <div style={{ flex: '0 0 96px' }}>
              <Input label="Up to" type="number" min="1" max="20" step="1" value={group.maxSelection} onChange={(e) => change(gi, { maxSelection: e.target.value })} />
            </div>
            <Button iconOnly variant="ghost" size="sm" icon={Trash2} aria-label={`Remove group ${gi + 1}`} onClick={() => onChange(drop(groups, gi))} />
          </div>
          <div style={{ display: 'grid', gap: 6, paddingLeft: 12, borderLeft: '1px solid var(--line)' }}>
            {group.options.map((option, oi) => (
              <div key={oi} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                  <Input aria-label={`Group ${gi + 1} choice ${oi + 1} name`} placeholder="Choice" value={option.name} maxLength={100}
                    onChange={(e) => change(gi, { options: swap(group.options, oi, { name: e.target.value }) })} />
                </div>
                <div style={{ flex: '0 0 110px' }}>
                  <Input aria-label={`Group ${gi + 1} choice ${oi + 1} price change`} type="text" inputMode="decimal" placeholder="+0.00" value={option.priceDelta}
                    onChange={(e) => change(gi, { options: swap(group.options, oi, { priceDelta: e.target.value }) })} />
                </div>
                <Button iconOnly variant="ghost" size="sm" icon={X} aria-label={`Remove group ${gi + 1} choice ${oi + 1}`} onClick={() => change(gi, { options: drop(group.options, oi) })} />
              </div>
            ))}
            <div>
              <Button size="sm" variant="ghost" icon={Plus} onClick={() => change(gi, { options: [...group.options, { name: '', priceDelta: '0' }] })}>Add a choice</Button>
            </div>
          </div>
        </div>
      ))}
    </Well>
  );
}
