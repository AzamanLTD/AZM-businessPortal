/**
 * The products with no subcategory, each with what the server suggests, to be
 * looked over and saved in one go. A row left on "Leave for now" is not sent.
 *
 * "Sorted" is said only for what the server answered it saved. A product that
 * got a subcategory from somebody else in the meantime keeps that one.
 */
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { AlertCircle, Check, Package } from '@/components/icons';

import { Button, Card, Empty, Select, Skel } from '@/components/instrument';
import { products as productsApi } from '@/lib/api';
import { fmtCount } from '@/lib/commerceMoney';
import { MENU_READ, QUERY } from '@/lib/productsModel';
import { choicesFor, readUnsorted, saveSorted, subcategoryOptions } from '@/lib/subcategories';
import { toast } from '@/lib/toast';
import QueryFailed from './QueryFailed';

const things = (n) => `${fmtCount(n)} ${n === 1 ? 'product' : 'products'}`;

export const useUnsorted = ({ enabled = true } = {}) => useInfiniteQuery({
  queryKey: [QUERY, 'unsorted'],
  queryFn: ({ pageParam }) => readUnsorted(productsApi, pageParam),
  initialPageParam: null,
  getNextPageParam: (last) => last?.nextCursor || undefined,
  enabled,
});

function Row({ product, list, value, wrong, canEdit, onChange }) {
  const suggested = product.suggestion && value === product.suggestion.id;
  return (
    <li
      data-testid={`unsorted-${product.id}`}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 0', borderTop: '1px solid var(--line)' }}
    >
      <span
        aria-hidden="true"
        style={{ width: 44, height: 44, flex: 'none', borderRadius: 'var(--r3)', overflow: 'hidden', background: 'var(--accent-soft)', color: 'var(--accent-ink)', display: 'grid', placeItems: 'center' }}
      >
        {product.imageUrl
          ? <img src={product.imageUrl} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : <Package size={18} strokeWidth={1.75} />}
      </span>
      <span style={{ flex: '1 1 180px', minWidth: 0, display: 'grid', gap: 2 }}>
        <span className="i-strong" style={{ overflowWrap: 'anywhere' }}>{product.name}</span>
        <span className="i-small">{product.section?.name || 'No section'}</span>
      </span>
      <span style={{ flex: '0 1 240px', minWidth: 180, display: 'grid', gap: 4 }}>
        <Select
          aria-label={`Subcategory of ${product.name}`} value={value} disabled={!canEdit}
          onChange={(e) => onChange(e.target.value)} options={subcategoryOptions(list, value, 'Leave for now')}
        />
        {wrong ? <span role="alert" className="i-small" style={{ color: 'var(--stop)' }}>{wrong}</span>
          : suggested && <span className="i-small">Suggested from its {product.suggestion.from === 'SECTION' ? 'section' : 'name'}</span>}
      </span>
    </li>
  );
}

export default function ProductSorting({ query, choices, canEdit, onSaved }) {
  const [picked, setPicked] = useState({});   // productId -> subcategory; what is not here follows the suggestion
  const [problem, setProblem] = useState(null); // { message, productId }
  const rows = useMemo(() => (query.data?.pages || []).flatMap((page) => page?.products || []), [query.data]);
  const total = query.data?.pages?.at(-1)?.total ?? 0;
  const valueOf = (product) => picked[product.id] ?? product.suggestion?.id ?? '';
  const chosen = rows.filter(valueOf).map((product) => ({ productId: product.id, subcategory: valueOf(product) }));

  const save = useMutation({
    mutationFn: (items) => saveSorted(productsApi, items),
    onSuccess: ({ saved, skipped, error }) => {
      if (saved) toast.go(`${things(saved)} sorted`, { description: skipped ? `${things(skipped)} already had a subcategory and kept it.` : undefined });
      else if (!error) toast.info('Nothing to change', { description: 'These products already had a subcategory and kept it.' });
      if (error) {
        setProblem({ message: `${saved ? 'The rest were not saved' : 'Nothing was saved'}: ${error.message}`, productId: error.productId });
      }
      if (saved || skipped) onSaved();
    },
  });

  if (query.isError && rows.length === 0) {
    return <Card><QueryFailed query={query} what="the products with no subcategory" right={MENU_READ} testId="unsorted-failed" /></Card>;
  }
  if (query.isLoading || choices.isLoading) return <Skel h={320} style={{ borderRadius: 'var(--r5)' }} />;
  if (choices.isError) return <Card><QueryFailed query={choices} what="the subcategories" right={MENU_READ} testId="subcategories-failed" /></Card>;
  if (rows.length === 0) {
    return <Card><Empty icon={Check} title="Every product has its place" body="Customers can find each one by what it is." /></Card>;
  }
  const change = (id, value) => { setPicked((p) => ({ ...p, [id]: value })); setProblem(null); };
  return (
    <Card data-testid="product-sorting">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', paddingBottom: 12 }}>
        <div style={{ flex: '1 1 260px', display: 'grid', gap: 2 }}>
          <strong className="i-strong">{things(total)} with no subcategory</strong>
          <span className="i-small">Customers browse by what a thing is. Look over the suggestions, change what is wrong, then save them together.</span>
        </div>
        {canEdit && (
          <Button variant="primary" icon={Check} busy={save.isPending} disabled={chosen.length === 0} onClick={() => { setProblem(null); save.mutate(chosen); }}>
            {chosen.length ? `Save ${things(chosen.length)}` : 'Save'}
          </Button>
        )}
      </div>
      {problem && (
        <div role="alert" className="i-banner i-banner--stop" style={{ marginBottom: 12 }}>
          <AlertCircle size={16} strokeWidth={1.75} />
          <div className="i-banner__body">{problem.message}</div>
        </div>
      )}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {rows.map((product) => (
          <Row
            key={product.id} product={product} list={choicesFor(choices.data, product.category)} value={valueOf(product)}
            wrong={problem?.productId === product.id ? 'Choose another one.' : null}
            canEdit={canEdit && !save.isPending} onChange={(value) => change(product.id, value)}
          />
        ))}
      </ul>
      {query.isFetchNextPageError && <QueryFailed query={query} inline what="the next products" onRetry={() => query.fetchNextPage()} testId="unsorted-more-failed" />}
      {query.hasNextPage && !query.isFetchNextPageError && (
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <Button onClick={() => query.fetchNextPage()} busy={query.isFetchingNextPage}>Show more</Button>
        </div>
      )}
    </Card>
  );
}
