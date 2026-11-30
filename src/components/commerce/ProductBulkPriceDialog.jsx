/**
 * Move every item of one section up or down by a percentage.
 *
 * Only the USDC price changes: a cedi price is a separate row on the server,
 * and this dialog says so. The items are the whole list the page loaded, not
 * the twenty the server gives by default; when the page could not load all of
 * them, the dialog says that too. Each item is changed with its own request,
 * and the outcome counts the ones that were refused.
 */
import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { Button, Dialog, Input, Select } from '@/components/instrument';
import { products as productsApi } from '@/lib/api';
import { describeBulkPriceOutcome } from '@/lib/mutationOutcome';
import { fmtDollar } from '@/lib/commerceMoney';
import { bulkPlan, sortedSections } from '@/lib/productsModel';
import { toast } from '@/lib/toast';

export default function ProductBulkPriceDialog({ sections, products, complete, initialSectionId = '', onClose, onDone }) {
  const [sectionId, setSectionId] = useState(initialSectionId);
  const [percent, setPercent] = useState('');
  const [problem, setProblem] = useState('');
  const plan = useMemo(() => bulkPlan(products, sectionId, percent), [products, sectionId, percent]);
  const inSection = products.filter((p) => p.catalogSectionId === sectionId).length;

  const run = useMutation({
    mutationFn: async (rows) => {
      let changed = 0;
      let refused = 0;
      let lastMessage = '';
      for (const row of rows) {
        try { await productsApi.update(row.product.id, { priceUsdc: row.to }); changed += 1; }
        catch (err) { refused += 1; lastMessage = err?.message || lastMessage; }
      }
      return { changed, refused, lastMessage };
    },
    onSuccess: ({ changed, refused, lastMessage }) => {
      const outcome = describeBulkPriceOutcome(changed, refused);
      toast[outcome.tone](outcome.message, { description: [outcome.description, lastMessage && `The server said: ${lastMessage}`].filter(Boolean).join(' ') || undefined });
      onDone();
    },
  });

  const submit = () => {
    if (plan.error) return setProblem(plan.error);
    if (plan.rows.length === 0) return setProblem(inSection === 0 ? 'This section has no items.' : 'That change leaves every price as it is.');
    setProblem('');
    run.mutate(plan.rows);
  };

  const shown = plan.rows?.slice(0, 5) || [];

  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} title="Change prices by a percentage" width={500}>
      <div style={{ display: 'grid', gap: 14 }} data-testid="bulk-price-dialog">
        <p style={{ margin: 0, font: '400 var(--t-sm)/1.55 var(--font)', color: 'var(--text-2)' }}>
          Moves the USDC price of every item in a section. Enter 5 for 5% more, or -10 for 10% less. Cedi prices are set separately and are not changed here.
        </p>
        <Select
          label="Section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); setProblem(''); }}
          options={[{ value: '', label: 'Choose a section' }, ...sortedSections(sections).map((s) => ({ value: s.id, label: s.name }))]}
        />
        <Input label="Percentage change" type="number" step="any" placeholder="5" value={percent} onChange={(e) => { setPercent(e.target.value); setProblem(''); }} />
        {!complete && (
          <div style={{ fontSize: 12.5, color: 'var(--hold)' }}>
            Only part of the catalogue could be loaded, so items beyond it are not changed.
          </div>
        )}
        {sectionId && !plan.error && (
          <div data-testid="bulk-price-preview" style={{ padding: '10px 12px', borderRadius: 'var(--r3)', background: 'var(--surface-sunk)', display: 'grid', gap: 4, fontSize: 12.5, color: 'var(--text-2)' }}>
            <strong style={{ color: 'var(--text)' }}>
              {plan.rows.length} of {inSection} item{inSection === 1 ? '' : 's'} would change
            </strong>
            {shown.map((r) => (
              <div key={r.product.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.product.name}</span>
                <span className="i-num" style={{ flex: 'none' }}>{fmtDollar(r.from)} to {fmtDollar(r.to)}</span>
              </div>
            ))}
            {plan.rows.length > shown.length && <span style={{ color: 'var(--text-3)' }}>and {plan.rows.length - shown.length} more</span>}
          </div>
        )}
        {problem && <div role="alert" style={{ fontSize: 12.5, color: 'var(--stop)' }}>{problem}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose} disabled={run.isPending}>Cancel</Button>
          <Button variant="primary" onClick={submit} busy={run.isPending}>Change prices</Button>
        </div>
      </div>
    </Dialog>
  );
}
