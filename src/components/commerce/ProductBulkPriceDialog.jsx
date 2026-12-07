/**
 * Move every item of one section up or down by a percentage, in cedis.
 *
 * The new prices are worked out here to the pesewa and sent together to
 * POST /api/business-os/products/price-ghs/bulk, which saves all of them or
 * none (200 at most per request; a larger section goes in several). Each item
 * names the price it replaces, so one changed meanwhile by someone else stops
 * the change instead of being overwritten. An item with no cedi price yet is
 * left out, and the preview says so. The items are the whole list the page
 * loaded, not the twenty the server gives by default; when the page could not
 * load all of them, the dialog says that too.
 *
 * The section's items are all of them, at every branch (the page passes the
 * whole catalogue, loaded for this when a branch is chosen), and the preview
 * names the items that will change and the ones that will not, and why.
 */
import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';

import { Button, Dialog, Input, Select } from '@/components/instrument';
import { products as productsApi } from '@/lib/api';
import { describeBulkPriceOutcome } from '@/lib/mutationOutcome';
import { fmtCedi } from '@/lib/commerceMoney';
import QueryFailed from '@/components/commerce/QueryFailed';
import { bulkBatches, bulkPlan, cediPriceOf, sortedSections } from '@/lib/productsModel';
import { toast } from '@/lib/toast';

export default function ProductBulkPriceDialog({ sections, products: given, complete, catalogQuery = null, initialSectionId = '', onClose, onDone }) {
  const [sectionId, setSectionId] = useState(initialSectionId);
  const [percent, setPercent] = useState('');
  const [problem, setProblem] = useState('');
  // null while the whole catalogue is still being read (or could not be).
  const loaded = Array.isArray(given);
  const products = useMemo(() => (loaded ? given : []), [loaded, given]);
  const plan = useMemo(() => bulkPlan(products, sectionId, percent), [products, sectionId, percent]);
  const sectionItems = products.filter((p) => p.catalogSectionId === sectionId);
  const inSection = sectionItems.length;
  const changing = new Set((plan.rows || []).map((r) => r.product.id));
  const notChanging = sectionItems.filter((p) => !changing.has(p.id))
    .map((p) => ({ product: p, why: cediPriceOf(p) === null ? 'no cedi price yet' : 'the price stays the same' }));

  const run = useMutation({
    mutationFn: async (rows) => {
      let changed = 0;
      let refused = 0;
      let lastMessage = '';
      for (const items of bulkBatches(rows)) {
        try {
          const answer = await productsApi.bulkPriceGhs(items);
          changed += Number(answer?.changed ?? items.length);
        } catch (err) {
          refused += items.length;
          const named = err?.productId && rows.find((r) => r.product.id === err.productId)?.product?.name;
          lastMessage = [named && `${named}:`, err?.message].filter(Boolean).join(' ') || lastMessage;
        }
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
    if (!loaded) return setProblem('The whole catalogue is not loaded yet, so the section\u2019s items at every branch are not known.');
    if (plan.error) return setProblem(plan.error);
    if (plan.rows.length === 0) return setProblem(inSection === 0 ? 'This section has no items.' : 'That change leaves every price as it is.');
    setProblem('');
    run.mutate(plan.rows);
  };

  const shown = plan.rows?.slice(0, 5) || [];

  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} title="Change prices by a percentage" width={500}>
      <div style={{ display: 'grid', gap: 16 }} data-testid="bulk-price-dialog">
        <p className="i-text" style={{ margin: 0 }}>
          Moves the cedi price of every item in a section, to the pesewa. Enter 5 for 5% more, or -10 for 10% less.
        </p>
        <Select
          label="Section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); setProblem(''); }}
          options={[{ value: '', label: 'Choose a section' }, ...sortedSections(sections).map((s) => ({ value: s.id, label: s.name }))]}
        />
        <Input label="Percentage change" type="number" step="any" placeholder="5" value={percent} onChange={(e) => { setPercent(e.target.value); setProblem(''); }} />
        {catalogQuery && catalogQuery.isError && (
          <QueryFailed query={catalogQuery} inline what="the whole catalogue (the section's items at every branch)" testId="bulk-price-catalog-failed" />
        )}
        {catalogQuery && !loaded && !catalogQuery.isError && (
          <div className="i-small">Reading the section's items at every branch…</div>
        )}
        {loaded && !complete && (
          <div className="i-banner i-banner--hold">
            <AlertTriangle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">Only part of the catalogue could be loaded, so items beyond it are not changed.</div>
          </div>
        )}
        {loaded && sectionId && !plan.error && (
          <div data-testid="bulk-price-preview" className="i-well i-text" style={{ padding: '12px 14px', display: 'grid', gap: 6 }}>
            <strong className="i-strong">
              {plan.rows.length} of {inSection} item{inSection === 1 ? '' : 's'} would change, at every branch
            </strong>
            {shown.map((r) => (
              <div key={r.product.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.product.name}</span>
                <span className="i-num" style={{ flex: 'none' }}>{fmtCedi(r.from)} to {fmtCedi(r.to)}</span>
              </div>
            ))}
            {plan.rows.length > shown.length && <span className="i-small">and {plan.rows.length - shown.length} more</span>}
            {notChanging.length > 0 && (
              <div data-testid="bulk-price-unchanged" className="i-small" style={{ marginTop: 4 }}>
                Not changed: {notChanging.map(({ product, why }) => `${product.name} (${why})`).join(', ')}.
              </div>
            )}
          </div>
        )}
        {problem && <div role="alert" className="i-small" style={{ color: 'var(--stop)', fontWeight: 500 }}>{problem}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose} disabled={run.isPending}>Cancel</Button>
          <Button variant="primary" onClick={submit} busy={run.isPending} disabled={!loaded}>Change prices</Button>
        </div>
      </div>
    </Dialog>
  );
}
