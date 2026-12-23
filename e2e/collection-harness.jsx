// e2e/collection-harness.jsx
// =============================================================================
// The real storefront editor over a small stand-in shop, for the product
// collection: choose, publish, reload, and see what a customer would be sent.
// The shop answers as routes/storefrontRoutes.js and businessRoutes.js do, and
// keeps its layout for this browser tab, so a reload finds it.
// Test infrastructure only; the shop, its items and its prices are made up.
//
//   /e2e/collection-harness.html            ?fresh=1  start over
//                                           ?theme=dark
// window.__shop() gives { published, products } as the server would hold them.
// =============================================================================
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domMax } from 'motion/react';
import '../src/styles/instrument.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { AuthContext } from '../src/lib/AuthContext';
import { ThemeProvider } from '../src/lib/theme';
import { ToastHost } from '../src/lib/toast';
import StorefrontEditor from '../src/pages/StorefrontEditor';
import { serve } from './standin/serve';

const q = new URLSearchParams(window.location.search);
const KEY = 'collection-harness';
if (q.has('fresh')) window.sessionStorage.removeItem(KEY);
if (q.get('theme')) window.localStorage.setItem('az-comfort', JSON.stringify({ mode: q.get('theme') }));

const BUSINESS = { id: 'biz-sunday', businessName: 'Sunday Goods', category: 'RETAIL', businessType: 'RETAIL', brandAccentColor: null, averageRating: null, phoneNumber: null };
const THEME = { id: '8f14e45f-ceea-467f-a8d4-3a3f6c1b2d10', key: 'classic_light', name: 'Classic', category: 'UNIVERSAL', tier: 'FREE', isActive: true, tokenSet: { background: '#F7F5F2', surface: '#FFFFFF', surfaceSolid: '#FFFFFF', border: '#E4DFD8', textPrimary: '#15141A', textSecondary: '#5D5A66', accent: '#224466' } };

const drawn = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 260 200'><rect width='260' height='200' fill='#f5ded0'/>${body}</svg>`)}`;
const tee = (fill, dark) => drawn(`<g transform='translate(0 18)'><path fill='${fill}' d='M104 12q26 15 52 0l37 15 26 39-30 18-13-18v79q-46 7-92 0V66L71 84 41 66l26-39Z'/><path fill='${dark}' d='M104 12q26 15 52 0c-4 31-48 31-52 0'/></g>`);
const item = (id, name, priceGhs, over = {}) => ({
  id, businessProfileId: BUSINESS.id, name, priceGhs, priceUsdc: null, imageUrls: [], category: 'RETAIL', isActive: true, isAvailable: true,
  stockQty: null, outOfStockDisplay: 'SHOW_SOLD_OUT', catalogSectionId: null, ...over,
});
const PRODUCTS = [
  item('tee-rust', 'Everyday cotton tee', '85.00', { imageUrls: [tee('#ad542f', '#743424')] }),
  item('tee-forest', 'Forest cotton tee', '85.00', { imageUrls: [tee('#2f6b5d', '#154d46')] }),
  item('bag', 'Raffia market bag', '240.00', { imageUrls: [drawn("<path d='M85 88q0-52 45-52t45 52' fill='none' stroke='#8a5a2b' stroke-width='9'/><path d='M58 86h144l-15 88H73z' fill='#d3a15f'/>")] }),
  item('cap', 'Canvas cap', '60.00', { stockQty: 0 }),
  item('scarf', 'Hand-woven kente strip scarf', '360.00', { stockQty: 14 }),
  item('soap', 'Black soap', null),
  item('shirt', 'Last season shirt', '70.00', { isActive: false }),
];

const tile = (id, widgetType, row, rowSpan, props) => ({ id, widgetType, position: { row, col: 0, rowSpan, colSpan: 4 }, props });
const seed = () => ({ clock: 0, published: null, draft: { id: 'd1', themeId: THEME.id, theme: THEME, updatedAt: '2026-12-22T10:00:00.000Z', layoutJson: { schemaVersion: 1, gridColumns: 4, tiles: [
  tile('tile_hero01', 'hero_header', 0, 2, { title: 'Sunday Goods', subtitle: 'Osu, Accra', height: 'compact', overlayOpacity: 0.3 }),
  tile('tile_grid01', 'product_grid', 2, 3, { title: 'Featured Products', maxItems: 6, columns: 2, showPrice: true }),
] } } });
const db = JSON.parse(window.sessionStorage.getItem(KEY) || 'null') || seed();
const keep = () => window.sessionStorage.setItem(KEY, JSON.stringify(db));
const stamp = () => new Date(Date.UTC(2026, 11, 22, 10, 0, (db.clock += 1))).toISOString();
const copy = (v) => JSON.parse(JSON.stringify(v));

const WIDGETS = [
  { id: 'w1', widgetType: 'hero_header', displayName: 'Hero Header', category: 'HEADER', tier: 'FREE', isActive: true, defaultProps: {}, configSchema: { properties: { title: { type: 'string' }, subtitle: { type: 'string' } } } },
  // As prisma/seedWidgetCatalog.js has it: the server needs no new catalogue row.
  { id: 'w2', widgetType: 'product_grid', displayName: 'Product Grid', category: 'COMMERCE', tier: 'FREE', isActive: true, defaultProps: { title: 'Featured Products', maxItems: 6, columns: 2, showPrice: true }, configSchema: { properties: { title: { type: 'string' }, maxItems: { type: 'integer', minimum: 1, maximum: 12, default: 6 }, columns: { type: 'integer', enum: [2, 3], default: 2 }, showPrice: { type: 'boolean', default: true } } } },
];
const ok = (data) => ({ status: 200, body: { success: true, data: copy(data ?? null) } });
const stale = { status: 409, body: { success: false, code: 'STOREFRONT_DRAFT_STALE', message: 'Draft was modified by another editor.' } };
const rendered = () => ({ business: { name: BUSINESS.businessName, category: BUSINESS.category }, theme: THEME, layout: db.published.layoutJson, publishedAt: db.published.publishedAt });

serve([
  { verb: 'GET', pattern: /^\/api\/business\/products$/, answer: () => ({ status: 200, body: { success: true, products: PRODUCTS, hasMore: false, nextCursor: null } }) },
  { verb: 'GET', pattern: /^\/api\/storefront\/themes$/, answer: () => ok([THEME]) },
  { verb: 'GET', pattern: /^\/api\/storefront\/widgets$/, answer: () => ok(WIDGETS) },
  { verb: 'GET', pattern: /^\/api\/storefront\/me\/history$/, answer: () => ok([]) },
  { verb: 'GET', pattern: /^\/api\/storefront\/[^/]+\/render$/, answer: () => (db.published ? ok(rendered()) : { status: 404, body: { success: false, message: 'Storefront not available.' } }) },
  { verb: 'GET', pattern: /^\/api\/storefront\/me\/draft$/, answer: () => {
    if (!db.draft) { db.draft = { id: 'd2', themeId: db.published.themeId, theme: THEME, layoutJson: copy(db.published.layoutJson), updatedAt: stamp() }; keep(); }
    return ok(db.draft);
  } },
  { verb: 'PUT', pattern: /^\/api\/storefront\/me\/draft$/, answer: (m, body) => {
    if (body.expectedUpdatedAt !== db.draft?.updatedAt) return stale;
    db.draft = { ...db.draft, themeId: body.themeId, layoutJson: copy(body.layoutJson), updatedAt: stamp() }; keep();
    return ok(db.draft);
  } },
  { verb: 'POST', pattern: /^\/api\/storefront\/me\/publish-safe$/, answer: (m, body) => {
    if (body.expectedUpdatedAt !== db.draft?.updatedAt) return stale;
    db.published = { themeId: db.draft.themeId, layoutJson: copy(db.draft.layoutJson), publishedAt: stamp() }; db.draft = null; keep();
    return ok({ id: 'p1', ...db.published });
  } },
]);
window.__shop = () => ({ published: db.published ? rendered() : null, products: PRODUCTS });

const auth = { user: { id: 1 }, bizProfile: BUSINESS, isAdminView: false, isOwner: true, isAuthenticated: true, authed: true, loading: false, refreshProfile: async () => {} };
createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={auth}>
      <LazyMotion features={domMax} strict>
        <ThemeProvider>
          <MemoryRouter><StorefrontEditor /></MemoryRouter>
          <ToastHost />
        </ThemeProvider>
      </LazyMotion>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
