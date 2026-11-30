/**
 * Sizes and types, and add-on groups, for one product. A price change is in
 * USDC and may be negative ("-1.50"); the server stores it as given.
 */
import { Plus, Trash2, X } from 'lucide-react';

import { Button, Input, Well } from '@/components/instrument';

const swap = (list, at, change) => list.map((row, i) => (i === at ? { ...row, ...change } : row));
const drop = (list, at) => list.filter((_, i) => i !== at);

function Head({ title, hint, action }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ minWidth: 0 }}>
        <div className="i-label">{title}</div>
        <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{hint}</div>
      </div>
      {action}
    </div>
  );
}

/** Sizes and types: a name and a change to the base price. */
export function VariantRows({ rows, onChange }) {
  return (
    <Well style={{ display: 'grid', gap: 10 }} data-testid="variant-rows">
      <Head
        title="Sizes and types" hint="For example Small, Regular, Large. The change is added to the base price, in USDC."
        action={<Button size="xs" variant="outline" icon={Plus} onClick={() => onChange([...rows, { name: '', priceDelta: '0' }])}>Add a size or type</Button>}
      />
      {rows.map((row, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ flex: '1 1 160px', minWidth: 0 }}>
            <Input aria-label={`Size or type ${i + 1} name`} placeholder="Name" value={row.name} maxLength={100} onChange={(e) => onChange(swap(rows, i, { name: e.target.value }))} />
          </div>
          <div style={{ flex: '0 0 120px' }}>
            <Input aria-label={`Size or type ${i + 1} price change`} type="number" step="0.01" placeholder="+0.00" value={row.priceDelta} onChange={(e) => onChange(swap(rows, i, { priceDelta: e.target.value }))} />
          </div>
          <Button iconOnly variant="ghost" size="sm" icon={Trash2} aria-label={`Remove size or type ${i + 1}`} onClick={() => onChange(drop(rows, i))} />
        </div>
      ))}
    </Well>
  );
}

/** Add-on groups: a name, how many choices a guest may take, and the choices with their price changes. */
export function ModifierGroupRows({ groups, onChange }) {
  const change = (at, patch) => onChange(swap(groups, at, patch));
  return (
    <Well style={{ display: 'grid', gap: 12 }} data-testid="modifier-rows">
      <Head
        title="Add-ons" hint="Groups of choices, such as extras or sauces, with how many a guest may take."
        action={<Button size="xs" variant="outline" icon={Plus} onClick={() => onChange([...groups, { name: '', maxSelection: '1', options: [{ name: '', priceDelta: '0' }] }])}>Add a group</Button>}
      />
      {groups.map((group, gi) => (
        <div key={gi} style={{ display: 'grid', gap: 8, padding: 10, borderRadius: 'var(--r3)', background: 'var(--surface)', border: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 160px', minWidth: 0 }}>
              <Input label="Group name" placeholder="Extras" value={group.name} maxLength={100} onChange={(e) => change(gi, { name: e.target.value })} />
            </div>
            <div style={{ flex: '0 0 96px' }}>
              <Input label="Up to" type="number" min="1" max="20" step="1" value={group.maxSelection} onChange={(e) => change(gi, { maxSelection: e.target.value })} />
            </div>
            <Button iconOnly variant="ghost" size="sm" icon={Trash2} aria-label={`Remove group ${gi + 1}`} onClick={() => onChange(drop(groups, gi))} />
          </div>
          <div style={{ display: 'grid', gap: 6, paddingLeft: 10, borderLeft: '2px solid var(--line)' }}>
            {group.options.map((option, oi) => (
              <div key={oi} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                  <Input aria-label={`Group ${gi + 1} choice ${oi + 1} name`} placeholder="Choice" value={option.name} maxLength={100}
                    onChange={(e) => change(gi, { options: swap(group.options, oi, { name: e.target.value }) })} />
                </div>
                <div style={{ flex: '0 0 110px' }}>
                  <Input aria-label={`Group ${gi + 1} choice ${oi + 1} price change`} type="number" step="0.01" placeholder="+0.00" value={option.priceDelta}
                    onChange={(e) => change(gi, { options: swap(group.options, oi, { priceDelta: e.target.value }) })} />
                </div>
                <Button iconOnly variant="ghost" size="sm" icon={X} aria-label={`Remove group ${gi + 1} choice ${oi + 1}`} onClick={() => change(gi, { options: drop(group.options, oi) })} />
              </div>
            ))}
            <div>
              <Button size="xs" variant="ghost" icon={Plus} onClick={() => change(gi, { options: [...group.options, { name: '', priceDelta: '0' }] })}>Add a choice</Button>
            </div>
          </div>
        </div>
      ))}
    </Well>
  );
}
