/**
 * The Shelves tab of the Products page: the shop as an aisle and shelf map.
 *
 * Every product is a slot showing its stock as bars (from the server's stock
 * figure: a dash when it is not tracked, never a zero), a clip when it is low
 * and a gap when it is sold out. Tap a slot to see the product and change its
 * stock details.
 *
 * The server holds no shelf or aisle position for a product, so the layout is
 * arranged here from the shop's own sections, for display only. It is not
 * saved, and the page says so; where products really stand cannot be changed
 * from here yet.
 *
 * AzStage with the flat map as the default view; the 3D shelves are behind the
 * VITE_SHELF_3D build switch and show only on the Full and Lite tiers.
 */
import { Suspense, lazy, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Layers, Pencil, Package } from '@/components/icons';

import { Button, Card, CardBody, CardHead, Empty, Skel, Tag } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { fmtCedi, fmtCount } from '@/lib/commerceMoney';
import { request } from '@/lib/api';
import { readSections } from '@/lib/productsModel';
import { useTwinGate } from '@/stage/useTwinGate';
import { useAuth } from '@/lib/AuthContext';
import { BLOCKER_TEXT } from '@/components/floor3d/floor3dSupport';
import FlatShelfMap from '@/components/shelves/FlatShelfMap';
import { layoutAisles, serverAlert, shelfCounts, stockChip, stockDepth } from '@/components/shelves/shelfModel';
import { SHELF_3D_ENABLED, readShelfView, saveShelfView, sceneShelves } from '@/components/shelves/shelvesSupport';
import QueryFailed from './QueryFailed';
import { StockDetailsDialog } from './RetailProductTable';
import { asList, reservedUnits } from './retailModel';

const ShelfTwin = lazy(() => import('@/components/shelves/ShelfTwin'));

const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--rp)', cursor: 'pointer',
  whiteSpace: 'nowrap', font: '500 13px/1 var(--font)', border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

function Detail({ product, reservedQty, canEdit, onEdit }) {
  const depth = stockDepth(product);
  const chipFor = stockChip(product);
  const rows = [
    ['Price', product.priceGhs != null ? fmtCedi(product.priceGhs) : '—'],
    ['SKU', product.sku || '—'],
    ['On hand', depth.qty === null ? 'Not tracked' : fmtCount(depth.qty)],
    ['Set aside for orders', fmtCount(reservedQty)],
    ['Alert at', serverAlert(product) === null ? '—' : fmtCount(serverAlert(product))],
  ];
  return (
    <Card>
      <CardHead>
        <div style={{ display: 'grid', gap: 4 }}>
          <div>{product.name}</div>
          <span>
            {chipFor && <span data-testid="stock-chip"><Tag tone={chipFor.tone} mark={chipFor.mark}>{chipFor.label}</Tag></span>}
          </span>
        </div>
      </CardHead>
      <CardBody>
        <dl data-testid="shelf-detail" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0 }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt className="i-small">{k}</dt>
              <dd className="i-num" style={{ margin: 0, textAlign: 'right' }}>{v}</dd>
            </div>
          ))}
        </dl>
        {product.isAvailable === false && <p className="i-small" style={{ margin: '10px 0 0' }}>Switched off for customers.</p>}
        {canEdit && (
          <div style={{ marginTop: 12 }}>
            <Button size="sm" icon={Pencil} onClick={onEdit}>Edit stock details</Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

export default function RetailShelves({ catalogue, reserved, adminView, canEdit, canProducts = true }) {
  const [selectedId, setSelectedId] = useState(null);
  const [editing, setEditing] = useState(null);
  const { user } = useAuth() || {};
  const { tier, blocker } = useTwinGate(SHELF_3D_ENABLED);
  const [view, setViewState] = useState(() => (SHELF_3D_ENABLED ? readShelfView(user?.id) : '2d'));
  const setView = (next) => { setViewState(next); saveShelfView(user?.id, next); };
  const showing3d = SHELF_3D_ENABLED && view === '3d' && !blocker;

  const enabled = !adminView && catalogue.isSuccess;
  const sectionsQ = useQuery({
    queryKey: ['retail', 'shelf-sections'],
    queryFn: async () => readSections(await request('/api/business/catalog/sections')),
    staleTime: 30_000,
    enabled,
  });

  const products = useMemo(() => asList(catalogue.data?.products), [catalogue.data]);
  const layout = useMemo(() => layoutAisles(products, sectionsQ.data), [products, sectionsQ.data]);
  const counts = useMemo(() => shelfCounts(layout.aisles), [layout]);
  const scene = useMemo(() => sceneShelves(layout.aisles), [layout]);
  const selected = useMemo(() => products.find((p) => p.id === selectedId) || null, [products, selectedId]);

  if (adminView) return <OwnerOnlyRefusal label="The shelves" testId="shelves-owner-only" />;
  if (!canProducts) return <Card><QueryFailed error={{ statusCode: 403 }} what="the products" right={['retail.view', 'retail.manage', 'restaurant.menu.view', 'restaurant.menu.manage']} testId="shelves-refused" /></Card>;
  if (catalogue.isPending) return <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={220} /></div></Card>;
  if (catalogue.isError) {
    return <QueryFailed query={catalogue} what="the products" right={['retail.view', 'retail.manage', 'restaurant.menu.view', 'restaurant.menu.manage']} inline />;
  }
  if (layout.aisles.length === 0) {
    return <Card><Empty icon={Package} title="No products on the shelves yet" body="Products you add appear here as slots on a shelf." /></Card>;
  }

  return (
    <section className="i-section" aria-label="Shelves" data-testid="shelves">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Shelves</h2>
          <p className="i-section__lede">Each slot is a product and its stock: full bars, an amber clip when it runs low, a gap when it is sold out, a dash when stock is not tracked.</p>
        </div>
      </div>

      <div className="i-banner i-banner--hold" role="note" data-testid="shelves-not-saved">
        <Layers size={16} strokeWidth={1.75} />
        <div className="i-banner__body">This layout is arranged here from your sections and is not saved. Azaman does not yet hold where each product stands on a shelf.</div>
      </div>
      {catalogue.data?.truncated && (
        <div className="i-banner i-banner--hold" role="status">
          <AlertTriangle size={16} strokeWidth={1.75} />
          <div className="i-banner__body">Only the first {products.length} products are loaded, so some are not on these shelves.</div>
        </div>
      )}
      {sectionsQ.isError && (
        <div className="i-banner i-banner--hold" role="status" data-testid="shelves-sections-failed">
          <AlertTriangle size={16} strokeWidth={1.75} />
          <div className="i-banner__body">Your sections could not be loaded, so products are not grouped by section.</div>
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }} data-testid="shelf-counts">
        <Tag tone={counts.low > 0 ? 'hold' : 'neutral'}>{fmtCount(counts.low)} low</Tag>
        <Tag tone={counts.empty > 0 ? 'stop' : 'neutral'}>{fmtCount(counts.empty)} sold out</Tag>
        <Tag tone="neutral">{fmtCount(counts.unknown)} not tracked</Tag>
        {layout.inactive > 0 && <span className="i-small">{fmtCount(layout.inactive)} inactive, not on a shelf</span>}
        {SHELF_3D_ENABLED && (
          <div role="group" aria-label="Shelf view" style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            <button type="button" style={chip(view === '2d')} aria-pressed={view === '2d'} onClick={() => setView('2d')}>2D</button>
            <button
              type="button" style={{ ...chip(view === '3d' && !blocker), opacity: blocker ? 0.55 : 1, cursor: blocker ? 'not-allowed' : 'pointer' }}
              aria-pressed={view === '3d' && !blocker} disabled={Boolean(blocker)} title={blocker ? BLOCKER_TEXT[blocker] : 'See the shelves in 3D'}
              onClick={() => setView('3d')}
            >
              3D
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 480px', minWidth: 0 }}>
          {showing3d ? (
            <Suspense fallback={<Skel h={460} />}>
              <ShelfTwin scene={scene} tier={tier} selectedId={selectedId} onSelect={setSelectedId} />
            </Suspense>
          ) : (
            <FlatShelfMap aisles={layout.aisles} selectedId={selectedId} tier={tier} onSelect={setSelectedId} />
          )}
        </div>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          {selected ? (
            <Detail product={selected} reservedQty={reservedUnits(selected, reserved?.data)} canEdit={canEdit} onEdit={() => setEditing(selected)} />
          ) : (
            <Card><Empty icon={Package} title="Pick a slot" body="Tap a product on a shelf to see its stock and price." /></Card>
          )}
        </div>
      </div>
      <StockDetailsDialog product={editing} reservedQty={reservedUnits(editing, reserved?.data)} onClose={() => setEditing(null)} />
    </section>
  );
}
