/**
 * Every dish on the menu, with its picture, for the kitchen to say what it has
 * run out of before a guest orders it: one button on the dish sells it out and
 * the same button brings it back. The marks are those of the tickets
 * (hooks/useKitchenSoldOut.js), so a colleague's change shows here as well.
 *
 * GET /api/business/products (restaurant.menu.view) gives the dishes;
 * POST /restaurant/toggle-86 (restaurant.menu.manage) changes one.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, UtensilsCrossed } from '@/components/icons';

import { Button, Empty, Input, Skel, Tag } from '@/components/instrument';
import QueryFailed from '@/components/commerce/QueryFailed';
import CategoryRail from '@/components/counter/CategoryRail';
import { initials, productPhoto } from '@/components/counter/ItemTile';
import { useMenuGroups } from '@/hooks/useMenuGroups';
import { products as productsApi } from '@/lib/api';
import { searchProducts } from '@/lib/posCatalog';
import { walkProducts } from '@/lib/productsModel';
import '@/styles/counter.css';

const SHOWN = 60;

export default function KitchenDishes({ businessId, soldOut }) {
  const [category, setCategory] = useState('ALL');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(SHOWN);
  const menu = useQuery({
    queryKey: ['kitchen', businessId, 'dishes'],
    queryFn: () => walkProducts(productsApi.list),
    enabled: Boolean(businessId),
  });
  const dishes = useMemo(() => (menu.data?.products || []).filter((p) => p.isActive !== false), [menu.data]);
  const { groups, keyOf, labelOf } = useMenuGroups(dishes, { businessId, enabled: dishes.length > 0 });
  const out = dishes.filter((p) => soldOut.ids.has(p.id)).length;
  const found = useMemo(() => searchProducts(dishes, query), [dishes, query]);
  const visible = category === 'ALL' ? found
    : category === 'SOLD_OUT' ? found.filter((p) => soldOut.ids.has(p.id))
      : found.filter((p) => keyOf(p) === category);
  const choose = (key) => { setCategory(key); setLimit(SHOWN); };

  if (menu.isError) return <QueryFailed query={menu} what="the dishes" right="restaurant.menu.view" testId="kitchen-dishes-failed" />;
  if (menu.isPending) {
    return <div className="pos-grid">{Array.from({ length: 6 }).map((_, i) => <Skel key={i} h={124} style={{ borderRadius: 22 }} />)}</div>;
  }
  return (
    <section aria-label="Dishes" data-testid="kitchen-dishes" style={{ display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div className="pos-menu__bar" style={{ flexWrap: 'wrap' }}>
        <CategoryRail categories={soldOut.known ? [['SOLD_OUT', out, 'Sold out'], ...groups] : groups} total={dishes.length} value={category} onChange={choose} />
        <div style={{ flex: '1 1 240px' }}>
          <Input icon={Search} aria-label="Find a dish" placeholder="Find a dish" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(SHOWN); }} />
        </div>
      </div>
      {visible.length === 0 ? (
        <Empty icon={UtensilsCrossed} title={category === 'SOLD_OUT' && !query ? 'Nothing is sold out' : dishes.length ? 'No dish matches' : 'No dishes on the menu yet'}
          body={category === 'SOLD_OUT' && !query ? 'Every dish on the menu can be ordered.' : null} />
      ) : (
        <div className="pos-grid">
          {visible.slice(0, limit).map((dish) => {
            const photo = productPhoto(dish);
            const gone = soldOut.ids.has(dish.id);
            return (
              <article key={dish.id} className="pos-item" data-testid={`kitchen-dish-${dish.id}`} data-off={gone ? '' : undefined}>
                <div className="pos-item__hit" style={{ cursor: 'default' }}>
                  <span className="pos-item__photo">
                    {photo ? <img src={photo.src} alt="" loading="lazy" data-cutout={photo.cutout ? '' : undefined} />
                      : <span className="pos-item__mono" aria-hidden>{initials(dish.name)}</span>}
                  </span>
                  <span className="pos-item__text" style={{ paddingBottom: 4 }}>
                    <span className="pos-item__top">
                      <span className="pos-item__cat">{labelOf(dish)}</span>
                      {gone && <Tag tone="stop">Sold out</Tag>}
                    </span>
                    <span className="pos-item__name">{dish.name}</span>
                    <Button variant={gone ? 'primary' : 'default'} busy={soldOut.isChanging(dish.id)} disabled={!soldOut.known}
                      aria-label={gone ? `Back on: put ${dish.name} back on the menu` : `Mark sold out: ${dish.name}`}
                      onClick={() => soldOut.change(dish.id, dish.name || 'The dish', !gone)}
                      style={{ marginTop: 'auto', alignSelf: 'flex-start' }}>
                      {gone ? 'Back on' : 'Mark sold out'}
                    </Button>
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {visible.length > limit && <Button onClick={() => setLimit((n) => n + SHOWN)} style={{ justifySelf: 'center' }}>Show more ({visible.length - limit} left)</Button>}
    </section>
  );
}
