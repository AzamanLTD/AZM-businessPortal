// e2e/standin/storefront.js
// =============================================================================
// A stand-in for the storefront editor's draft, so the Editor page opens in the
// demo with a real-looking storefront instead of its failure state. Shapes as
// routes/storefrontRoutes.js sends them: GET /api/storefront/me/draft is
// { success, data: draft } (the portal unwraps `data`), the draft carrying its
// layout under layoutJson.experience (the same document the Studio edits).
// GET /api/storefront/widgets answers an empty palette here; the Studio's own
// look-at page (e2e/studio-harness.html) is where the palette is exercised.
// Changes are accepted and kept in memory only for this page load.
// =============================================================================

import { experienceRoutes } from './experience.js';

export function storefrontStandIn(q, who) {
  const failing = (q.get('fail') || '').split(',').includes('storefront-draft');
  const nodes = {};
  const root = [];
  const add = (id, type, props, extra = {}) => { nodes[id] = { id, type, children: [], props, style: {}, layout: {}, actions: {}, ...extra }; root.push(id); };
  add('hero-1', 'hero', { title: 'Chef Abby Kitchen', subtitle: 'Home cooking from Osu, ready when you are', height: 'standard' });
  add('grid-1', 'product-grid', { title: 'Today\'s plates', columns: 2, maxItems: 4, showPrice: true });
  add('promo-1', 'promo', { title: 'Free delivery over GH₵ 150', subtitle: 'Weekdays until 4 pm', ctaText: 'Order now' });
  add('text-1', 'text', { value: 'Open every day, 10 am to 9 pm. Pay in cedis in the Azaman app.' });
  let draft = {
    id: 'draft-1', businessProfileId: 'biz-1', themeId: null, themeName: 'Chef Abby', status: 'DRAFT',
    updatedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    layoutJson: { experience: { schemaVersion: 2, pages: [{ id: 'home', name: 'Home', slug: '/', root }], nodes, theme: { tokens: {} }, navigation: {}, assets: [] } },
  };
  const ok = (body) => ({ status: 200, body: { success: true, data: body } });
  return {
    routes: [
      { verb: 'GET', pattern: /^\/api\/storefront\/me\/draft$/, feed: 'storefront-draft', answer: () => (failing ? { status: 500, body: { success: false, message: 'Internal error' } } : ok(draft)) },
      { verb: 'PUT', pattern: /^\/api\/storefront\/me\/draft$/, feed: 'storefront-draft', answer: (m, body) => {
        draft = { ...draft, layoutJson: body.layoutJson ?? draft.layoutJson, themeId: body.themeId ?? draft.themeId, updatedAt: new Date().toISOString() };
        return ok(draft);
      } },
      { verb: 'GET', pattern: /^\/api\/storefront\/widgets$/, feed: 'storefront-widgets', answer: () => ok([]) },
      ...experienceRoutes(q, who, { updatedAt: () => draft.updatedAt, touch: () => { draft = { ...draft, updatedAt: new Date().toISOString() }; } }),
    ],
  };
}
