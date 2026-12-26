/**
 * The menu: a bar of categories and a grid of items to tap. A tap on an item puts
 * one on this round. Prices are in the selected tab's currency, taken from
 * the product as the server sent it. An item that cannot go on this tab (sold
 * out, or no confirmed cedi price on a cedi tab) is shown, dimmed, with the
 * reason.
 */
import { useMemo, useState } from 'react';
import { Ban, Search, UtensilsCrossed, X } from '@/components/icons';

import { Button, Skel, Empty, Failed } from '@/components/instrument';
import { money, priceFor, sellable } from '@/lib/counterModel';
import CategoryRail from './CategoryRail';
import ItemTile from './ItemTile';
import { searchProducts } from '@/lib/posCatalog';
import { useMenuGroups } from '@/hooks/useMenuGroups';

/**
 * @param {object} props
 * @param {string} props.businessId         whose menu sections the bar shows
 * @param {Array} props.products
 * @param {'GHS'|'USDC'} props.currency     the tab's currency (an in-app tab has no cedi prices and shows a dash)
 * @param {Record<string, number>} props.quantities   productId → quantity on this round
 * @param {(product: object, quantity: number) => void} props.onQuantity
 * @param {string|null} props.locked        why nothing can be added right now, or null
 */
export default function MenuGrid({ businessId, products, loading, failed, refused, refusedWhy = null, currency, quantities, onQuantity, locked,
  partial, refreshing, stale, retry }) {
  // How many items there are is known only once the menu has arrived: a
  // refused or failed menu has no count, not 0.
  const counted = !loading && !failed && !refused;
  const [category, setCategory] = useState('ALL');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(120);

  const { groups: categories, keyOf, labelOf } = useMenuGroups(products, { businessId, enabled: products.length > 0 });

  const matches = useMemo(() => searchProducts(products, query), [products, query]);
  const active = categories.some(([id]) => id === category) ? category : 'ALL';
  const visible = active === 'ALL' ? matches : matches.filter(p => keyOf(p) === active);
  const changeCategory = id => { setCategory(id); setLimit(120); };

  let content;
  if (loading) {
    content = <div className="pos-grid">{Array.from({ length: 8 }).map((_, i) => <Skel key={i} h={124} style={{ borderRadius: 22 }} />)}</div>;
  } else if (refused) {
    content = (
      <div data-testid="menu-refused" role="status" className="i-banner">
        <Ban size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
        <div className="i-banner__body">
          {refusedWhy || (
            <><strong className="i-strong">You have not been given the menu.</strong> Adding items needs the right to see the menu. Ask the owner to add it in Settings, under Team Access.</>
          )}
        </div>
      </div>
    );
  } else if (failed) {
    content = <><Failed inline testId="menu-failed" title="The menu could not be loaded." />
      <Button onClick={retry} disabled={refreshing}>Try again</Button></>;
  } else if (visible.length === 0) {
    content = (
      <div className="i-card">
        <Empty icon={UtensilsCrossed} title={partial ? 'No match in the items loaded' : products.length ? 'Nothing matches' : 'No items on the menu yet'}
          body={products.length || partial ? 'Try another word or category.' : 'Add items in Products, with a cedi price for cash sales.'} />
        {matches.length > 0 && <Button onClick={() => changeCategory('ALL')}>Show matches in all categories</Button>}
      </div>
    );
  } else {
    content = (
      <div className="pos-grid">
        {visible.slice(0, limit).map((product) => {
          const quantity = quantities[product.id] || 0;
          const can = sellable(product, currency);
          const price = priceFor(product, currency);
          return (
            <ItemTile key={product.id} product={product} testId={`menu-item-${product.id}`}
              category={labelOf(product)}
              // A sold-out item still says what it costs; one with no price says nothing for one.
              price={can.ok || (product.isAvailable === false && price != null) ? money(price, currency) : ''}
              quantity={quantity} why={can.ok ? null : can.why} locked={!!locked}
              onAdd={() => onQuantity(product, quantity + 1)} onLess={() => onQuantity(product, quantity - 1)} onNone={() => onQuantity(product, 0)} />
          );
        })}
      </div>
    );
  }

  // The search is a round button at the end of the categories that opens into
  // the field.
  const [searching, setSearching] = useState(false);
  const closeSearch = () => { setQuery(''); setSearching(false); setLimit(120); };
  const find = (
    <label className="pos-menu__find">
      <Search size={16} strokeWidth={1.75} style={{ position: 'absolute', left: 14, top: '50%', translate: '0 -50%', color: 'var(--text-3)', pointerEvents: 'none' }} />
      <input className="i-input" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(120); }} placeholder="Find an item"
        aria-label="Find an item" autoFocus={searching}
        onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }}
        style={{ paddingLeft: 38, paddingRight: 44, height: 48, borderRadius: 'var(--rp)' }} />
      <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close the search" onClick={closeSearch}
        style={{ position: 'absolute', right: 8, top: '50%', translate: '0 -50%' }} />
    </label>
  );
  const rail = <CategoryRail categories={!counted ? [] : partial ? categories.map(([id, , name]) => [id, null, name]) : categories}
    total={counted && !partial ? products.length : null} value={active} onChange={changeCategory} />;

  return (
    <section aria-label="Menu" data-testid="counter-menu" className="pos-menu">
      <h2 className="sr-only">Menu</h2>
      <div className="pos-menu__bar">
        {searching || query ? find : (
          <>
            {rail}
            <Button iconOnly size="lg" icon={Search} aria-label="Find an item" onClick={() => setSearching(true)} className="pos-menu__open" />
          </>
        )}
      </div>
      <div className="pos-menu__main">
        {locked && counted && <div data-testid="menu-locked" className="pos-menu__locked i-small">{locked}</div>}
        {counted && (partial || stale) && <div className="i-banner" role="status">
          <span>{partial ? (refreshing ? 'Loading more menu items…' : 'Only part of the menu loaded.') : 'Showing an earlier menu. Prices may have changed.'}</span>
          {!refreshing && <Button onClick={retry}>Try again</Button>}
        </div>}
        <div className="pos-menu__scroll">
          {content}
          {counted && visible.length > limit && <Button onClick={() => setLimit(n => n + 120)}>Show more items ({visible.length - limit} left)</Button>}
        </div>
      </div>
    </section>
  );
}
