/**
 * Products: what the business sells. The menu's sections down the side, the
 * items beside them, and what is sold out.
 *
 * Built on what the server answers (backend controllers/businessProductController,
 * controllers/catalogSectionController, routes/businessOSRoutes.js):
 *   - GET /api/business/products gives 50 at a time, newest first, with
 *     { products, hasMore, nextCursor }; the whole list is walked (to a bound
 *     the page names). It takes ?locationId (that branch's items and the ones
 *     for every branch) and nothing else: a section is chosen here.
 *   - GET /api/business/catalog/sections answers { sections } and ignores the
 *     branch, so sections are matched to the branch here.
 *   - GET /restaurant/86ed-items answers { items } of product rows; a product's
 *     own row carries isAvailable too. POST /restaurant/toggle-86 takes is86ed.
 *   - Deleting a product only takes it off the menu ("Product deactivated.").
 * Reading needs a menu or retail right, changing a menu or retail manage
 * right, the sold-out list restaurant.menu.view and marking restaurant.menu.manage.
 * A scoped admin is refused the catalogue by the server (it is resolved from
 * the owner or staff), so admin view shows that refusal and asks nothing.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FolderPlus, Layers, Package, PackageX, Percent, Plus, Search, Tag } from '@/components/icons';

import { Button, Card, Empty, Input, PageHead, Select, Skel, StatCard, Tabs } from '@/components/instrument';
import { storiesApi } from '@/lib/storiesApi';
import { products as productsApi, locations as locationsApi, request } from '@/lib/api';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { businessTypeOf, sellingWords } from '@/lib/capabilities';
import { toast } from '@/lib/toast';
import { fmtCount } from '@/lib/commerceMoney';
import {
  LOCATION_READ, MENU_READ, MENU_WORK, NO_SECTION, QUERY, SOLD_OUT_READ, SOLD_OUT_WORK, STOCK_READ, STOCK_WORK,
  arrangedOrder, draggedOrder, duplicateBody, filterProducts, readSections, readSoldOut, sectionsInBranch, sortedSections,
  soldOutSet, isSoldOut, walkProducts,
} from '@/lib/productsModel';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import QueryFailed from '@/components/commerce/QueryFailed';
import ProductCard, { SelectedBar, ViewSwitch, savedView } from '@/components/commerce/ProductCard';
import ProductSectionsPanel from '@/components/commerce/ProductSectionsPanel';
import ProductEditor from '@/components/commerce/ProductEditor';
import ProductSectionDialog from '@/components/commerce/ProductSectionDialog';
import ProductBulkPriceDialog from '@/components/commerce/ProductBulkPriceDialog';
import ProductConfirm from '@/components/commerce/ProductConfirm';
import ProductSorting, { useUnsorted } from '@/components/commerce/ProductSorting';
import { useSubcategoryChoices } from '@/components/commerce/ProductSubcategoryField';
import ShopShelfPreview from '@/components/commerce/ShopShelfPreview';
import MenuGuestPreview from '@/components/commerce/MenuGuestPreview';

const TITLE = 'Products';
/** The catalogue routes refuse someone who acts for no business with these rights as 404 'Business profile not found.' */
const asRefusal = (error) => (error?.statusCode === 404 && /business profile/i.test(error?.message || '')
  ? { statusCode: 403, message: error.message }
  : error);

export default function Products() {
  const qc = useQueryClient();
  const { isAdminView, bizProfile } = useAuth() || {};
  const navigate = useNavigate();
  // A restaurant sells a menu; a shop, a catalogue (src/lib/capabilities.js).
  const kind = bizProfile ? businessTypeOf(bizProfile) : null;
  const words = sellingWords(kind);
  const CustomerPreview = kind === 'RETAIL' ? ShopShelfPreview : MenuGuestPreview;
  const { hasPermission, status: rightsStatus } = usePermission();
  const resolving = rightsStatus === 'unresolved';
  // 'unavailable' is "not known": the page asks, and the server's answer is shown as it comes.
  const may = (keys) => !isAdminView && !resolving && (rightsStatus === 'unavailable' || hasPermission(keys));
  const holds = (keys) => !isAdminView && hasPermission(keys);
  const can = {
    read: may(MENU_READ), work: holds(MENU_WORK),
    soldOutRead: may(SOLD_OUT_READ), soldOutWork: holds(SOLD_OUT_WORK),
    locations: may(LOCATION_READ), stockRead: holds(STOCK_READ), stockWork: holds(STOCK_WORK),
  };

  // An admin looking in may not post a story in the business's name.
  const maySell = holds('marketing.publish') && !isAdminView;
  const selling = useQuery({ queryKey: ['story-selling'], queryFn: storiesApi.selling, enabled: maySell, staleTime: 300_000 });
  const sellFromStory = maySell && selling.data === true ? (p) => navigate(`/marketing?sell=${encodeURIComponent(p.id)}`) : undefined;

  const [branch, setBranch] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [pane, setPane] = useState('items');          // items | guest | sort: the working list, the menu as a guest sees it, or the products with no subcategory
  const [editor, setEditor] = useState(null);           // { product | null, n }
  const [sectionDialog, setSectionDialog] = useState(null); // { section | null, n }
  const [picked, setPicked] = useState(() => new Set()); // the products selected on their cards
  const [view, setView] = useState(savedView);          // tall | wide cards
  const [arranging, setArranging] = useState(false);    // a phone: the sections with their tools
  const [bulkOpen, setBulkOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);         // { kind: 'product' | 'section', row, error? }

  // ── What the server holds ────────────────────────────────────────────────
  const catalog = useQuery({
    queryKey: [QUERY, 'catalog', branch],
    queryFn: () => walkProducts(productsApi.list, branch ? { locationId: branch } : {}),
    enabled: can.read,
  });
  const sectionsQuery = useQuery({
    queryKey: [QUERY, 'sections'],
    queryFn: async () => readSections(await request('/api/business/catalog/sections')),
    enabled: can.read,
  });
  const soldOutQuery = useQuery({
    queryKey: [QUERY, 'sold-out'],
    queryFn: async () => readSoldOut(await restaurantOpsApi.get86edItems()),
    enabled: can.soldOutRead,
  });
  const locationsQuery = useQuery({
    queryKey: [QUERY, 'locations'],
    queryFn: async () => {
      const answer = await locationsApi.list();
      if (!answer || !Array.isArray(answer.locations)) throw new Error('The branches came back in a shape this page does not know.');
      return answer.locations;
    },
    enabled: can.locations,
  });

  // A price change is for a whole section, wherever its items are sold. With a
  // branch chosen the list on screen holds only that branch's items (and those
  // for every branch), so the change works from the whole catalogue instead.
  const wholeCatalog = useQuery({
    queryKey: [QUERY, 'catalog', ''],
    queryFn: () => walkProducts(productsApi.list, {}),
    enabled: can.read && bulkOpen && Boolean(branch),
  });

  // Which products customers cannot find by what they are. A server without
  // subcategories answers nothing, and then nothing is said about them here.
  const unsorted = useUnsorted({ enabled: can.read });
  const choices = useSubcategoryChoices({ enabled: can.read && pane === 'sort' });
  const unsortedTotal = unsorted.data?.pages?.at(-1)?.total ?? 0;

  const products = useMemo(() => catalog.data?.products || [], [catalog.data]);
  const complete = catalog.data?.complete !== false;
  const ids = useMemo(() => soldOutSet(soldOutQuery.data), [soldOutQuery.data]);
  const allSections = useMemo(() => sortedSections(sectionsQuery.data || []), [sectionsQuery.data]);
  const sections = useMemo(() => sectionsInBranch(allSections, branch), [allSections, branch]);
  const locations = locationsQuery.data || [];
  const sectionNames = useMemo(() => Object.fromEntries(allSections.map((s) => [s.id, s.name])), [allSections]);
  const counts = useMemo(() => {
    if (!catalog.data) return null;
    const out = {};
    for (const p of products) if (p.catalogSectionId) out[p.catalogSectionId] = (out[p.catalogSectionId] || 0) + 1;
    return out;
  }, [catalog.data, products]);
  const visible = useMemo(() => filterProducts(products, { sectionId, status, search, ids }), [products, sectionId, status, search, ids]);
  const tally = useMemo(() => ({
    onsale: products.filter((p) => p.isActive !== false && !isSoldOut(p, ids)).length,
    soldout: products.filter((p) => p.isActive !== false && isSoldOut(p, ids)).length,
    inactive: products.filter((p) => p.isActive === false).length,
  }), [products, ids]);

  const chosen = visible.filter((p) => picked.has(p.id) && p.isActive !== false);

  // ── Changes ──────────────────────────────────────────────────────────────
  const refresh = () => {
    qc.invalidateQueries({ queryKey: [QUERY] });
    // Other pages keep the same products under their own names (the counter's menu, stock recipes).
    qc.invalidateQueries({ queryKey: ['products'] });
    qc.invalidateQueries({ queryKey: ['dineInProducts'] });
    qc.invalidateQueries({ queryKey: ['recipes'] });
  };

  const mark = useMutation({
    mutationFn: ({ product, is86ed }) => restaurantOpsApi.toggle86({ productId: product.id, is86ed }),
    onSuccess: (_, { product, is86ed }) => { toast.go(is86ed ? `${product.name} is sold out` : `${product.name} is on sale again`); refresh(); },
    onError: (err, { product }) => {
      refresh();
      toast.stop(`Check availability for ${product.name}`, { description: err.message });
    },
  });
  // Several at once, one after another. Those the server refused stay selected.
  const markPicked = useMutation({
    mutationFn: async (is86ed) => {
      const refused = [];
      for (const p of chosen) {
        try { await restaurantOpsApi.toggle86({ productId: p.id, is86ed }); } catch { refused.push(p); }
      }
      return { done: chosen.length - refused.length, refused };
    },
    onSuccess: ({ done, refused }, is86ed) => {
      setPicked(new Set(refused.map((p) => p.id)));
      if (done) toast.go(`${fmtCount(done)} ${is86ed ? 'sold out' : 'on sale again'}`);
      if (refused.length) toast.stop('Some were not changed', { description: refused.map((p) => p.name).join(', ') });
    },
    onSettled: () => refresh(),
  });
  // Off the menu, several at once. Those with open orders are refused and stay selected.
  const hidePicked = useMutation({
    mutationFn: async (chosen) => {
      const refused = [];
      for (const p of chosen) {
        try { await productsApi.remove(p.id); } catch (err) { refused.push({ p, why: err.message }); }
      }
      return { done: chosen.length - refused.length, refused };
    },
    onSuccess: ({ done, refused }) => {
      setPicked(new Set(refused.map(({ p }) => p.id)));
      setConfirm(null);
      if (done) toast.go(`${fmtCount(done)} off the ${words.place}`);
      if (refused.length) toast.stop('Some were not hidden', { description: refused.map(({ p, why }) => (why ? `${p.name}: ${why}` : p.name)).join(' ') });
    },
    onSettled: () => refresh(),
  });
  const pick = (p) => setPicked((s) => { const next = new Set(s); if (!next.delete(p.id)) next.add(p.id); return next; });
  const duplicate = useMutation({
    mutationFn: (product) => {
      const copy = duplicateBody(product);
      if (copy.error) throw new Error(copy.error);
      return productsApi.create(copy.body);
    },
    onSuccess: (_, product) => { toast.go(`Copied ${product.name}`, { description: 'Its ingredients were not copied.' }); refresh(); },
    onError: (err, product) => toast.stop(`${product.name} was not copied`, { description: err.message }),
  });
  const deactivate = useMutation({
    mutationFn: (product) => productsApi.remove(product.id),
    onSuccess: (answer) => { toast.go(answer?.message || 'Product deactivated.'); setConfirm(null); refresh(); },
    onError: (err) => setConfirm((c) => c && { ...c, error: err.message || 'The product was not taken off the menu.' }),
  });
  const removeSection = useMutation({
    mutationFn: (section) => request(`/api/business/catalog/sections/${section.id}`, { method: 'DELETE' }),
    onSuccess: (answer, section) => {
      toast.go(answer?.message || 'Section removed.');
      if (sectionId === section.id) setSectionId('');
      setConfirm(null); refresh();
    },
    onError: (err) => setConfirm((c) => c && { ...c, error: err.message || 'The section was not removed.' }),
  });
  // The whole order goes in one request, written in one transaction: a
  // failure changes nothing.
  const arrange = useMutation({
    mutationFn: (orderedIds) => restaurantOpsApi.arrangeSections(orderedIds),
    onError: (err) => toast.stop('The section order was not changed', { description: err.message }),
    onSettled: refresh,
  });
  const moveSection = (section, direction) => {
    const order = arrangedOrder(allSections, sections, section.id, direction);
    if (order) arrange.mutate(order);
  };
  const dropSection = (fromId, toId) => {
    const order = draggedOrder(allSections, fromId, toId);
    if (order) arrange.mutate(order);
  };
  const feature = useMutation({
    mutationFn: ({ section, featured }) => restaurantOpsApi.featureSection(section.id, featured),
    onSuccess: (_, { section, featured }) => toast.go(featured ? `${section.name} is your featured shelf` : `${section.name} is no longer featured`),
    onError: (err, { section }) => toast.stop(`${section.name} was not changed`, { description: err.message }),
    onSettled: refresh,
  });

  // ── Admin view: the server refuses the catalogue to an admin looking in ──
  if (isAdminView) {
    return (
      <div data-testid="products-page">
        <PageHead title={TITLE} lede={words.lede} />
        <OwnerOnlyRefusal label="The product catalog" testId="products-owner-only" />
      </div>
    );
  }

  if (!resolving && !can.read) {
    return (
      <div data-testid="products-page">
        <PageHead title={TITLE} lede={words.lede} />
        <Card><QueryFailed error={{ statusCode: 403 }} what="the products" right={MENU_READ} testId="products-refused" /></Card>
      </div>
    );
  }

  const loading = resolving || catalog.isLoading;
  const sectionsLoading = resolving || sectionsQuery.isLoading;
  const soldOutFigure = can.soldOutRead
    ? { loading: resolving || soldOutQuery.isLoading, failed: soldOutQuery.isError, value: soldOutQuery.data?.length, hint: `Marked sold out on the ${words.place}` }
    : { loading, failed: catalog.isError, value: products.filter((p) => p.isAvailable === false).length, hint: 'From the items loaded' };
  const sectionsReady = !sectionsLoading && !sectionsQuery.isError;
  const nextOrder = allSections.reduce((max, s) => Math.max(max, s.displayOrder || 0), 0) + 1;
  const openEditor = (product = null) => setEditor((e) => ({ product, n: (e?.n || 0) + 1 }));
  const openSection = (section = null) => setSectionDialog((d) => ({ section, n: (d?.n || 0) + 1 }));
  const clearFilters = () => { setSectionId(''); setStatus('all'); setSearch(''); };

  // On a phone the dishes are the page: it is not divided into boxes, the
  // sections are a row to choose from, and arranging them opens on request.
  return (
    <div data-testid="products-page" data-parts="off" className="dish-page">
      <PageHead
        title={TITLE}
        lede={words.lede}
        actions={can.work && (
          <>
            <Button icon={FolderPlus} onClick={() => openSection()} disabled={!sectionsReady}>Add a section</Button>
            <Button icon={Percent} onClick={() => setBulkOpen(true)} disabled={!catalog.data || !sectionsReady || allSections.length === 0}>Change prices</Button>
            <Button variant="primary" icon={Plus} onClick={() => openEditor()} data-testid="add-product">Add a product</Button>
          </>
        )}
      />

      <div className="i-stat-row">
        <StatCard
          label="Products" icon={Package} testId="figure-products" loading={loading} failed={catalog.isError}
          value={`${fmtCount(products.length)}${complete ? '' : '+'}`}
          hint={!complete ? `The first ${fmtCount(products.length)} loaded; there are more`
            : tally.inactive ? `${fmtCount(tally.inactive)} ${words.offLabel}` : products.length ? words.allOn : undefined}
        />
        <StatCard
          label="Sold out" icon={PackageX} testId="figure-sold-out" loading={soldOutFigure.loading} failed={soldOutFigure.failed}
          value={fmtCount(soldOutFigure.value)} hint={soldOutFigure.hint} tone={soldOutFigure.value > 0 ? 'hold' : 'neutral'}
        />
        <StatCard
          label="Sections" icon={Layers} testId="figure-sections" loading={sectionsLoading} failed={sectionsQuery.isError}
          value={fmtCount(allSections.length)} hint={branch ? `${fmtCount(sections.length)} at this branch` : undefined}
        />
      </div>

      {can.work && unsorted.isError && pane !== 'sort' && (
        <div style={{ marginTop: 16 }}>
          <QueryFailed query={unsorted} inline what="the products with no subcategory" right={MENU_READ} testId="unsorted-note-failed" />
        </div>
      )}
      {can.work && unsortedTotal > 0 && pane !== 'sort' && (
        <div className="i-banner" data-testid="unsorted-note" style={{ marginTop: 16, alignItems: 'center' }}>
          <Tag size={16} strokeWidth={1.75} />
          <div className="i-banner__body">
            {fmtCount(unsortedTotal)} {unsortedTotal === 1 ? 'product has' : 'products have'} no subcategory, so customers who browse by what they want do not see {unsortedTotal === 1 ? 'it' : 'them'} there.
          </div>
          <Button size="sm" onClick={() => setPane('sort')}>Sort {unsortedTotal === 1 ? 'it' : 'them'}</Button>
        </div>
      )}

      {sections.length > 0 && (
        <div className="dish-chips" role="group" aria-label="Sections">
          {[{ id: '', name: 'All' }, ...sections].map((s) => (
            <button key={s.id || 'all'} type="button" aria-pressed={sectionId === s.id} onClick={() => setSectionId(s.id)}>{s.name}</button>
          ))}
          {can.work && <button type="button" aria-expanded={arranging} onClick={() => setArranging((v) => !v)}>{arranging ? 'Done' : 'Arrange'}</button>}
        </div>
      )}
      <div className="dish-body">
        <aside className="dish-aside" data-open={arranging || undefined}>
          <ProductSectionsPanel
            state={sectionsLoading ? 'loading' : sectionsQuery.isError ? 'failed' : 'ready'}
            failure={<QueryFailed query={sectionsQuery} error={asRefusal(sectionsQuery.error)} inline what="the menu sections" right={MENU_READ} testId="sections-failed" />}
            sections={sections} totalSections={allSections.length} counts={counts}
            allCount={catalog.data ? products.length : null}
            looseCount={catalog.data ? products.filter((p) => !p.catalogSectionId).length : 0}
            selected={sectionId} onSelect={setSectionId}
            canEdit={can.work} busy={arrange.isPending || feature.isPending}
            onAdd={() => openSection()} onEdit={(s) => openSection(s)}
            onRemove={(s) => setConfirm({ kind: 'section', row: s })}
            onMove={moveSection} onDropOn={dropSection}
            onFeature={(section, featured) => feature.mutate({ section, featured })}
          />
        </aside>

        <section aria-label="Items" className="dish-items">
          <Tabs
            label={words.view} value={pane} onValueChange={setPane}
            options={[
              { value: 'items', label: 'Items' }, { value: 'guest', label: words.guest },
              ...(unsortedTotal > 0 || pane === 'sort' ? [{ value: 'sort', label: 'No subcategory', count: unsortedTotal }] : []),
            ]}
          />
          {pane === 'sort' ? (
            <ProductSorting query={unsorted} choices={choices} canEdit={can.work} onSaved={refresh} />
          ) : pane === 'guest' ? (
            catalog.isError ? (
              <Card><QueryFailed query={catalog} error={asRefusal(catalog.error)} what="the products" right={MENU_READ} testId="guest-preview-failed" /></Card>
            ) : loading || sectionsLoading ? (
              <Skel h={320} style={{ borderRadius: 'var(--r5)' }} />
            ) : (
              <CustomerPreview
                sections={sections} products={products} ids={ids}
                branchName={branch ? locations.find((l) => l.id === branch)?.label : null}
              />
            )
          ) : (<>
          <div className="i-toolbar" style={{ alignItems: 'center' }}>
            <Tabs
              label="Show" value={status} onValueChange={setStatus}
              options={[
                { value: 'all', label: 'All' },
                { value: 'onsale', label: 'On sale', count: catalog.data ? tally.onsale : null },
                { value: 'soldout', label: 'Sold out', count: catalog.data ? tally.soldout : null },
                { value: 'inactive', label: words.off, count: catalog.data ? tally.inactive : null },
              ]}
            />
            <div style={{ flex: '1 1 180px', minWidth: 150 }}>
              <Input icon={Search} aria-label="Find an item" placeholder="Find an item" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <ViewSwitch value={view} onChange={setView} />
            {locations.length > 0 && (
              <div style={{ flex: '0 1 200px', minWidth: 150 }}>
                <Select
                  aria-label="Branch" value={branch} onChange={(e) => { setBranch(e.target.value); setSectionId(''); }}
                  options={[{ value: '', label: 'All branches' }, ...locations.map((l) => ({ value: l.id, label: l.label || 'Unnamed branch' }))]}
                />
              </div>
            )}
          </div>
          {locationsQuery.isError && (
            <QueryFailed query={locationsQuery} inline what="the branches" right={LOCATION_READ} testId="branches-failed" />
          )}

          {loading ? (
            <div className="dish-grid" data-view={view}>
              {Array.from({ length: 6 }).map((_, i) => <Skel key={i} h={view === 'wide' ? 132 : 300} style={{ borderRadius: 'var(--r5)' }} />)}
            </div>
          ) : catalog.isError ? (
            <Card><QueryFailed query={catalog} error={asRefusal(catalog.error)} what="the products" right={MENU_READ} testId="products-failed" /></Card>
          ) : products.length === 0 ? (
            <Card>
              <Empty
                icon={Package} title={branch ? 'No products for this branch' : 'No products yet'}
                body={branch ? 'Items for every branch and for this one show here.' : 'Add what you sell, with its price.'}
                action={can.work && <Button variant="primary" icon={Plus} onClick={() => openEditor()}>Add a product</Button>}
              />
            </Card>
          ) : visible.length === 0 ? (
            <Card>
              <Empty icon={Search} title="Nothing matches" body="Try another section, status or word." action={<Button onClick={clearFilters}>Show everything</Button>} />
            </Card>
          ) : (
            <>
              {!complete && (
                <div role="status" className="i-banner i-banner--hold">
                  <AlertTriangle size={16} strokeWidth={1.75} />
                  <div className="i-banner__body">
                    Showing the first {fmtCount(products.length)} products. The server holds more than this page loads at once.
                  </div>
                </div>
              )}
              <div data-testid="products-grid" className="dish-grid" data-view={view}>
                {visible.map((product) => (
                  <ProductCard
                    key={product.id} product={product} sectionName={sectionNames[product.catalogSectionId]}
                    soldOut={isSoldOut(product, ids)} canEdit={can.work} canMark={can.soldOutWork}
                    marking={mark.isPending && mark.variables?.product.id === product.id}
                    selected={picked.has(product.id)} onSelect={can.soldOutWork || can.work ? pick : undefined}
                    onEdit={openEditor} onDuplicate={(p) => duplicate.mutate(p)}
                    onDeactivate={(p) => setConfirm({ kind: 'product', row: p })}
                    onMark={(p, is86ed) => mark.mutate({ product: p, is86ed })}
                    onSell={sellFromStory}
                  />
                ))}
              </div>
              <SelectedBar
                count={chosen.length} busy={markPicked.isPending || hidePicked.isPending}
                onSoldOut={can.soldOutWork ? () => markPicked.mutate(true) : undefined}
                onSale={can.soldOutWork ? () => markPicked.mutate(false) : undefined}
                onHide={can.work ? () => setConfirm({ kind: 'picked', rows: chosen }) : undefined}
                onClear={() => setPicked(new Set())}
              />
            </>
          )}
          </>)}
        </section>
      </div>

      {editor && (
        <ProductEditor
          key={editor.n} product={editor.product}
          sections={allSections} sectionsKnown={sectionsReady}
          locations={locations} locationsKnown={Boolean(locationsQuery.data)} defaultLocationId={branch}
          defaultCategory={kind === 'RETAIL' ? 'RETAIL' : undefined}
          can={{ stockRead: can.stockRead, stockWork: can.stockWork }}
          onClose={() => setEditor(null)} onSaved={refresh}
        />
      )}
      {sectionDialog && (
        <ProductSectionDialog
          key={sectionDialog.n} section={sectionDialog.section} nextOrder={nextOrder} locations={locations}
          onClose={() => setSectionDialog(null)} onSaved={() => { setSectionDialog(null); refresh(); }}
        />
      )}
      {bulkOpen && (
        <ProductBulkPriceDialog
          sections={allSections}
          products={branch ? (wholeCatalog.data?.products || null) : products}
          complete={branch ? wholeCatalog.data?.complete !== false : complete}
          catalogQuery={branch ? wholeCatalog : null}
          initialSectionId={sectionId && sectionId !== NO_SECTION ? sectionId : ''}
          onClose={() => setBulkOpen(false)} onDone={() => { setBulkOpen(false); refresh(); }}
        />
      )}
      {confirm?.kind === 'product' && (
        <ProductConfirm
          title={`Take ${confirm.row.name} off the ${words.place}?`} confirmLabel={`Take off the ${words.place}`}
          busy={deactivate.isPending} error={confirm.error}
          onConfirm={() => deactivate.mutate(confirm.row)} onClose={() => setConfirm(null)}
        >
          Guests can no longer order it. It stays in your records and in past orders, and you can put it back from Edit.
          The server will not do this while the item has open orders.
        </ProductConfirm>
      )}
      {confirm?.kind === 'picked' && (
        <ProductConfirm
          title={`Hide ${fmtCount(confirm.rows.length)} ${confirm.rows.length === 1 ? 'item' : 'items'} from the ${words.place}?`} confirmLabel="Hide"
          busy={hidePicked.isPending} onConfirm={() => hidePicked.mutate(confirm.rows)} onClose={() => setConfirm(null)}
        >
          {confirm.rows.map((p) => p.name).join(', ')}. Guests can no longer order what is hidden. It stays in your records, and you can put it back from Edit.
          An item with open orders stays on until they are done.
        </ProductConfirm>
      )}
      {confirm?.kind === 'section' && (
        <ProductConfirm
          title={`Remove the section ${confirm.row.name}?`} confirmLabel="Remove section"
          busy={removeSection.isPending} error={confirm.error}
          onConfirm={() => removeSection.mutate(confirm.row)} onClose={() => setConfirm(null)}
        >
          Its items stay on the menu, without a section.
        </ProductConfirm>
      )}
    </div>
  );
}
