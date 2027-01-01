// The storefront editor as an owner uses it: the real page, its hooks, panels
// and API client. Only `fetch` is replaced, by a small server that keeps a
// draft per business, checks its version, and refuses what the real one does.
import '@testing-library/jest-dom';
// Hold the server upload open after crop confirmation.
vi.mock('@/components/PhotoFrame',()=>({usePhotoFrame:()=>async file=>file}));
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LazyMotion, domAnimation } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthContext } from '@/lib/AuthContext';
import { ToastHost } from '@/lib/toast';
import StorefrontEditor from '@/pages/StorefrontEditor';
import { collectionLink } from '@/lib/storefrontCollection';
import { AUTO_SAVE_MS } from '@/hooks/useStorefront';

const OSU = { id: 'biz-osu', businessName: 'Osu Shop', category: 'RETAIL' };
const TEMA = { id: 'biz-tema', businessName: 'Tema Shop', category: 'RETAIL' };
const THEMES = [
  { id: 'theme-light', key: 'classic_light', name: 'Classic light', category: 'UNIVERSAL', tier: 'FREE', tokenSet: { accent: '#224466' } },
  { id: 'theme-dark', key: 'midnight', name: 'Midnight', category: 'UNIVERSAL', tier: 'FREE', tokenSet: { accent: '#88aacc' } },
];
const WIDGETS = [
  { id: 'w1', widgetType: 'hero_header', displayName: 'Hero', category: 'HEADER', defaultProps: {}, configSchema: { properties: { title: { type: 'string' }, mediaUrl: { type: 'string' } } } },
  { id: 'w2', widgetType: 'product_grid', displayName: 'Products', category: 'COMMERCE', defaultProps: {}, configSchema: { properties: { title: { type: 'string' }, maxItems: { type: 'integer', default: 6 }, columns: { type: 'integer', enum: [2, 3], default: 2 } } } },
];
const tile = (id, widgetType, row, rowSpan, props) => ({ id, widgetType, position: { row, col: 0, rowSpan, colSpan: 4 }, props });

let db;    // business id -> { draft, published, versions }
let calls; // { method, path, business, body }
let held;  // (call) => a promise of a forced [status, body], or nothing
let clock;

const now = () => new Date(Date.UTC(2026, 11, 1, 10, 0, clock++)).toISOString();
const copy = (value) => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const layoutFor = (name) => ({
  schemaVersion: 1, gridColumns: 4,
  tiles: [tile('tile_hero', 'hero_header', 0, 3, { title: `${name} welcome` }), tile('tile_grid', 'product_grid', 3, 2, { title: `${name} picks`, maxItems: 6 })],
});
const seed = (name) => ({ draft: { id: `${name}-d1`, themeId: 'theme-light', updatedAt: now(), layoutJson: layoutFor(name) }, published: null, versions: [] });

// Someone else (another person, tab or page) saves a draft.
function savedElsewhere(business, change) {
  const next = copy(db[business].draft);
  change(next);
  db[business].draft = { ...next, updatedAt: now() };
}

// What the server's draft schema accepts (saveDraftSchema on the backend).
function valid({ layoutJson: l, themeId } = {}) {
  const whole = (n, min, max = Infinity) => Number.isInteger(n) && n >= min && n <= max;
  return THEMES.some((t) => t.id === themeId) && l?.schemaVersion === 1 && l.gridColumns === 4 && Array.isArray(l.tiles)
    && l.tiles.every((t) => /^tile_[a-z0-9]{4,16}$/.test(t.id) && whole(t.position.row, 0) && whole(t.position.col, 0)
      && whole(t.position.rowSpan, 1, 6) && whole(t.position.colSpan, 1, 4));
}

function respond({ method, path, business, body }) {
  const at = path.replace('/api/storefront', '').split('?')[0];
  const mine = db[business];
  const ok = (data) => [200, { success: true, data: copy(data ?? null) }];
  const no = (status, message, code) => [status, { success: false, message, code }];
  if (at === '/themes') return ok(THEMES);
  if (at === '/widgets') return ok(WIDGETS);
  if (at.endsWith('/render')) {
    const shown = db[at.split('/')[1]].published;
    return shown ? ok({ layout: shown.layoutJson, theme: { id: shown.themeId } }) : no(404, 'Storefront not available.');
  }
  if (at.endsWith('/products')) return ok({
    business: { id: business, category: mine.category, isPubliclyDiscoverable: true, isPausedByOwner: false, storefrontDisabled: false },
    hasStorefront: true, publishedAt: '2026-12-31T12:00:00.000Z',
    products: [], collectionProducts: [{ id: 'chips', isAvailable: true }],
    ...mine.listing,
  });
  if (at === '/me/published') return ok(mine.published && { publishedAt: '2026-12-31T12:00:00.000Z', ...mine.published, status: 'PUBLISHED', businessProfileId: business });
  if (at === '/me/history') return ok([...mine.versions].reverse());
  if (at === '/me/media') return ok({ url: 'https://cdn.example/banner.jpg' });
  if (at === '/me/draft' && method === 'GET') {
    if (!mine.draft) mine.draft = { id: `${business}-d${clock}`, ...copy(mine.published), updatedAt: now() };
    return ok(mine.draft);
  }
  if (body?.expectedUpdatedAt !== mine.draft?.updatedAt) return no(409, 'Draft was modified by another editor or is no longer available.', 'STOREFRONT_DRAFT_STALE');
  if (at === '/me/draft') {
    if (!valid(body)) return no(400, 'Validation failed');
    const { schemaVersion, gridColumns, tiles } = body.layoutJson;
    const { experience } = mine.draft.layoutJson;
    mine.draft = { ...mine.draft, themeId: body.themeId, layoutJson: { schemaVersion, gridColumns, tiles, ...(experience ? { experience } : {}) }, updatedAt: now() };
    return ok(mine.draft);
  }
  if (at === '/me/publish-safe') {
    mine.published = { themeId: mine.draft.themeId, layoutJson: copy(mine.draft.layoutJson) };
    mine.versions.push({ id: `v${mine.versions.length + 1}`, version: mine.versions.length + 1, ...copy(mine.published), publishedAt: now(), publishedBy: 1 });
    mine.draft = null;
    return ok({ id: 'published', ...mine.published });
  }
  if (at === '/me/revert') {
    const { themeId, layoutJson } = mine.versions.find((v) => v.id === body.versionId);
    mine.draft = { ...mine.draft, themeId, layoutJson: copy(layoutJson), updatedAt: now() };
    return ok(mine.draft);
  }
  throw new Error(`No answer for ${method} ${path}`);
}

function open(business = OSU) {
  const tree = (bizProfile) => (
    <AuthContext.Provider value={{ user: { id: 1 }, bizProfile, isAdminView: false, isOwner: true, authed: true }}>
      <LazyMotion features={domAnimation}>
        <MemoryRouter><StorefrontEditor /></MemoryRouter>
        <ToastHost />
      </LazyMotion>
    </AuthContext.Provider>
  );
  const view = render(tree(business));
  return { ...view, show: (next) => view.rerender(tree(next)) };
}

const ready = () => screen.findByRole('button', { name: 'Save draft' });
const button = (name) => screen.getByRole('button', { name });
const press = (name) => fireEvent.click(button(name));
const settle = (ms = 30) => act(() => new Promise((r) => { setTimeout(r, ms); }));
const wrote = (path, method = 'PUT') => calls.filter((c) => c.method === method && c.path === `/api/storefront${path}`);
const titleOnServer = (business = OSU.id) => db[business].draft?.layoutJson.tiles.find((t) => t.widgetType === 'hero_header')?.props.title;
const field = () => screen.getByLabelText('Title');
// Tiles are chosen from the keyboard, as someone without a mouse does.
const canvasKeys = () => screen.getByRole('group', { name: /Select a section/ });
function chooseHero() {
  fireEvent.keyDown(canvasKeys(), { key: 'Escape' });
  fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown' });
}
function type(value) {
  if (!screen.queryByLabelText('Title')) chooseHero();
  fireEvent.change(field(), { target: { value } });
}
const save = async () => { await waitFor(() => expect(button('Save draft')).toBeEnabled()); press('Save draft'); };
const saved = (title, options) => waitFor(() => expect(titleOnServer()).toBe(title), options);
const holdNext = (path, method = 'PUT') => {
  const gate = deferred();
  let used = false;
  held = (call) => {
    if (used || call.method !== method || call.path !== `/api/storefront${path}`) return undefined;
    used = true;
    return gate.promise;
  };
  return gate;
};
async function publish() {
  await waitFor(() => expect(button('Publish')).toBeEnabled());
  press('Publish');
  fireEvent.click(await screen.findByRole('button', { name: 'Publish now' }));
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.localStorage.removeItem('admin_selected_biz');
  clock = 0;
  db = { [OSU.id]: seed('Osu'), [TEMA.id]: seed('Tema') };
  calls = [];
  held = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const headers = new Headers(init.headers);
    const call = {
      method: init.method || 'GET', path: String(input).replace(/^https?:\/\/[^/]+/, ''),
      // As the server resolves it: the admin's choice, the named workplace, else the person's first business.
      business: headers.get('x-admin-business-id') || headers.get('x-azaman-business') || OSU.id,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const [status, body] = (await held(call)) || respond(call);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.removeItem('admin_selected_biz'); });

describe('published collection links', () => {
  const profile = { ...OSU, bizId: 'BIZ-7313_R' };
  const publicUrl = 'https://azaman.tech/business/BIZ-7313_R?collection=tile_grid&v=1';
  const target = '/api/storefront/biz-osu/render';
  const label = 'Copy collection link';
  const tile = { id: 'tile_grid', widgetType: 'product_grid', props: { title: 'Lunch for two', productIds: ['chips', 'pie'] } };
  const draft = { tiles: [tile] };
  const published = { business: profile, layout: draft, publishedAt: '2026-12-31T12:00:00.000Z' };
  const copyLink = vi.fn();
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  beforeEach(() => {
    copyLink.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: copyLink }, configurable: true });
  });
  afterEach(() => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else delete navigator.clipboard;
  });
  const select = async (business = profile, exists = true) => {
    db[OSU.id].category = business.category;
    db[OSU.id].draft.layoutJson.tiles[1].props = copy(tile.props);
    if (exists) db[OSU.id].published = { layoutJson: copy(db[OSU.id].draft.layoutJson), themeId: 'theme-light' };
    const view = open(business);
    await ready();
    chooseHero();
    fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown' });
    await screen.findByLabelText('Collection heading');
    return view;
  };
  const live = (source = published) => [200, { success: true, data: source }];

  it.each(['RETAIL', 'FOOD_BEVERAGE'])('checks the current %s render and copies only public business and exact collection IDs', async category => {
    const business = { ...profile, category };
    held = r => r.path === target ? live({ ...published, business }) : undefined;
    await select(business);
    press(label);
    expect(await screen.findByText('Collection link copied')).toBeInTheDocument();
    expect(copyLink.mock.calls).toEqual([[publicUrl]]);
    expect(calls.filter(r => r.path === target).map(r => r.business)).toEqual([OSU.id, OSU.id]);
  });

  it.each([
    { business: { ...profile, id: TEMA.id, isPausedByOwner: false, storefrontDisabled: false, isPubliclyDiscoverable: true } },
    { business: { ...profile, isPausedByOwner: true, storefrontDisabled: false, isPubliclyDiscoverable: true } },
    { publishedAt: '2026-12-30T12:00:00.000Z' },
    { collectionProducts: [{ id: 'chips', isAvailable: true, businessProfileId: TEMA.id }] },
    { products: [{ id: 'chips', isAvailable: true, soldOut: true }] },
  ])('does not copy an unavailable or mismatched catalogue %#', async listing => {
    held = r => r.path === target ? live() : undefined;
    await select();
    db[OSU.id].listing = listing;
    press(label);
    await screen.findByText(/no longer the one on display|No items from this collection/);
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('does not offer to share when no publication exists, even with a saved selection', async () => {
    await select(profile, false);
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('enables a collection after first publication, even after the initial public 404', async () => {
    await select(profile, false);
    held = r => {
      if (r.path === target) return live();
      if (!r.path.endsWith('/publish-safe')) return undefined;
      const [status, body] = respond(r);
      return [status, { ...body, data: { ...body.data, status: 'PUBLISHED', businessProfileId: profile.id } }];
    };
    await publish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    chooseHero();
    fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(copyLink).toHaveBeenCalledWith(publicUrl));
  });

  it('checks the current publication even when a removed tile remains in the public cache', async () => {
    held = r => r.path === target ? live() : undefined;
    await select();
    db[OSU.id].published.layoutJson.tiles = [];
    press(label);
    await screen.findByText(/no longer the one on display/);
    expect(copyLink).not.toHaveBeenCalled();
    expect(calls.find(r => r.path.endsWith('/me/published')).business).toBe(OSU.id);
  });

  it('rejects a stale public render even if a new publication still has the same picks', async () => {
    held = r => r.path === target ? live() : undefined;
    await select();
    db[OSU.id].published.publishedAt = '2026-12-31T12:00:01.000Z';
    press(label);
    await screen.findByText(/no longer the one on display/);
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('does not release a delayed link into another workplace', async () => {
    held = r => r.path === target ? live() : undefined;
    const view = await select();
    const gate = holdNext('/biz-osu/render', 'GET');
    press(label);
    await waitFor(() => expect(calls.filter(r => r.path === target)).toHaveLength(2));
    view.show(TEMA);
    await ready();
    gate.resolve(live());
    await settle();
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('does not copy when the selected business changes in another tab during confirmation', async () => {
    held = r => r.path === target ? live() : undefined;
    window.localStorage.setItem('admin_selected_biz', OSU.id);
    await select();
    const gate = holdNext('/biz-osu/render', 'GET');
    press(label);
    await waitFor(() => expect(calls.filter(r => r.path === target)).toHaveLength(2));
    window.localStorage.setItem('admin_selected_biz', TEMA.id);
    gate.resolve(live());
    await screen.findByText(/Could not check the published collection/);
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('does not copy under a new sign-in while the editor still shows the old session', async () => {
    held = r => r.path === target ? live() : undefined;
    const prior = window.localStorage.getItem('biz_user');
    try {
      await select();
      window.localStorage.setItem('biz_user', JSON.stringify({ id: 'another-person' }));
      press(label);
      await screen.findByText(/Could not check the published collection/);
      expect(calls.filter(r => r.path === target)).toHaveLength(1);
      expect(copyLink).not.toHaveBeenCalled();
    } finally {
      if (prior === null) window.localStorage.removeItem('biz_user');
      else window.localStorage.setItem('biz_user', prior);
    }
  });

  it('never treats a refused render with data as public confirmation', async () => {
    held = r => r.path === target ? live() : undefined;
    await select();
    held = r => r.path === target ? [200, { success: false, data: published }] : undefined;
    press(label);
    await screen.findByText(/no longer the one on display|Could not check the published collection/);
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('does not share a stale choice or a draft heading changed during the read', async () => {
    const gate = deferred();
    let read = 0;
    held = r => r.path === target ? (++read === 1 ? live() : gate.promise) : undefined;
    await select();
    press(label);
    await waitFor(() => expect(read).toBe(2));
    fireEvent.change(screen.getByLabelText('Collection heading'), { target: { value: 'Secret picks' } });
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    gate.resolve(live());
    await settle();
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('rejects a link when the live selection changes under the same tile ID', async () => {
    held = r => r.path === target ? live() : undefined;
    await select();
    held = r => r.path === target ? live({ ...published, layout: { tiles: [{ ...tile, props: { ...tile.props, productIds: ['chips'] } }] } }) : undefined;
    press(label);
    await screen.findByText(/no longer the one on display/);
    expect(copyLink).not.toHaveBeenCalled();
  });

  it('offers only the verified URL for manual copying after browser refusal', async () => {
    held = r => r.path === target ? live() : undefined;
    copyLink.mockRejectedValueOnce(new Error('Denied'));
    await select();
    press(label);
    expect(await screen.findByLabelText(/Copy this published link manually/)).toHaveValue(publicUrl);
    expect(screen.queryByText('Collection link copied')).toBeNull();
  });

  it('recognises the publish receipt for this workplace only', () => {
    const receipt = { businessProfileId: OSU.id, status: 'PUBLISHED', layoutJson: draft };
    const link = over => collectionLink(profile, draft, tile.id, { ...receipt, ...over });
    expect(link({})).toBe(publicUrl);
    expect(link({ status: 'DRAFT' })).toBeNull();
    expect(link({ businessProfileId: TEMA.id })).toBeNull();
  });

  it('keeps ambiguous, private, uncurated and malformed destinations off the clipboard', () => {
    for (const over of [{ bizId: undefined }, { bizId: 'merchant-1' }, { category: 'HOSPITALITY' }, { isPubliclyDiscoverable: false }]) {
      expect(collectionLink({ ...profile, ...over }, draft, tile.id, published)).toBeNull();
    }
    for (const tiles of [
      [], [tile, { ...tile, widgetType: 'hero_header' }], [{ ...tile, hidden: true }],
      [{ ...tile, props: { productIds: [] } }], [{ ...tile, props: { productIds: ['  '] } }],
      [{ ...tile, props: { productIds: ['bad/id'] } }], [{ ...tile, props: { productIds: ['a'.repeat(129)] } }],
      [{ ...tile, props: { productIds: ['a', 'a'] } }], [{ ...tile, props: { productIds: ['pie', 'chips'] } }],
    ]) {
      expect(collectionLink(profile, { tiles }, tile.id, published)).toBeNull();
      expect(collectionLink(profile, draft, tile.id, { ...published, layout: { tiles } })).toBeNull();
    }
    // Even identical draft and live data may contain an ID the app cannot resolve.
    for (const invalid of ['bad/id', 'a'.repeat(129)]) {
      const layout = { tiles: [{ ...tile, props: { productIds: [invalid] } }] };
      expect(collectionLink(profile, layout, tile.id, { ...published, layout })).toBeNull();
    }
    for (const id of ['bad&id', 'a'.repeat(129), '']) {
      const layout = { tiles: [{ ...tile, id }] };
      expect(collectionLink(profile, layout, id, { ...published, layout })).toBeNull();
    }
    expect(collectionLink(profile, draft, tile.id, { ...published, businessProfileId: TEMA.id })).toBeNull();
    for (const business of [
      {}, { ...profile, bizId: 'BIZ-other' }, { ...profile, category: 'FOOD_BEVERAGE' },
      { ...profile, id: TEMA.id }, { ...profile, isSuspended: true }, { ...profile, isPausedByOwner: true },
      { ...profile, isPubliclyDiscoverable: false }, { ...profile, storefrontDisabled: true },
    ]) {
      expect(collectionLink(profile, draft, tile.id, { ...published, business })).toBeNull();
    }
  });
});

describe('repeat edits', () => {
  it('keeps typing done while a save is on its way, and saves it next', async () => {
    open(); await ready();
    chooseHero(); await screen.findByLabelText('Title', {}, { timeout: 5000 }); // the first test also waits for the panel to load
    type('First');
    const gate = holdNext('/me/draft');
    await save();
    await waitFor(() => expect(wrote('/me/draft')).toHaveLength(1));
    type('First and second');
    gate.resolve();
    await waitFor(() => expect(screen.getByText('Unsaved changes')).toBeInTheDocument());
    expect(field()).toHaveValue('First and second');
    await saved('First and second', { timeout: AUTO_SAVE_MS + 2000 }); // by the auto-save
    expect(wrote('/me/draft')).toHaveLength(2);
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
  });

  it('undo shows at once, and an edit made before it is saved is kept', async () => {
    open(); await ready();
    type('Changed'); await save(); await saved('Changed');
    await waitFor(() => expect(button('Save draft')).toBeEnabled());
    const gate = holdNext('/me/draft');
    press('Undo');
    expect(field()).toHaveValue('Osu welcome');
    type('After the undo');
    gate.resolve();
    await settle();
    expect(field()).toHaveValue('After the undo');
    await save(); await saved('After the undo');
  });

  it('two undos pressed quickly go back two steps, and redo returns through both', async () => {
    open(); await ready();
    type('One');
    fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown', shiftKey: true }); // taller: another step
    const gate = holdNext('/me/draft');
    press('Undo'); press('Undo');
    expect(field()).toHaveValue('Osu welcome');
    gate.resolve(); await settle();
    press('Redo');
    expect(field()).toHaveValue('One');
    await save(); await saved('One');
  });

  it('an undo the server refuses stays on screen, unsaved, and can be saved again', async () => {
    open(); await ready();
    type('Changed'); await save(); await saved('Changed');
    await waitFor(() => expect(button('Save draft')).toBeEnabled());
    holdNext('/me/draft').resolve([503, { message: 'Service unavailable' }]);
    press('Undo');
    expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable');
    expect(field()).toHaveValue('Osu welcome');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await save(); await saved('Osu welcome');
    // The refusal is not left on screen once a save has gone through.
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('a number can be cleared and typed again without saving nonsense', async () => {
    open(); await ready();
    chooseHero(); fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown' });
    const max = screen.getByLabelText('Max items');
    fireEvent.change(max, { target: { value: '' } });
    expect(max).toHaveValue(null);
    await save(); await settle();
    expect(db[OSU.id].draft.layoutJson.tiles[1].props.maxItems).toBe(6);
    fireEvent.change(max, { target: { value: '12' } });
    await save();
    await waitFor(() => expect(db[OSU.id].draft.layoutJson.tiles[1].props.maxItems).toBe(12));
  });
});

describe('templates and layouts', () => {
  it('a choice among numbers opens, and is saved as a number', async () => {
    open(); await ready();
    chooseHero(); fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown' });
    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: '3' } });
    await save();
    await waitFor(() => expect(db[OSU.id].draft.layoutJson.tiles[1].props.columns).toBe(3));
  });

  it('dragging sections that touch moves them together, as one step to undo', async () => {
    open(); await ready();
    const section = screen.getAllByText('Hero header').find((el) => el.closest('[data-studio-drag-pointer]')).closest('[data-studio-drag-pointer]');
    const drag = (name, y) => { const e = new Event(name, { bubbles: true, cancelable: true }); Object.assign(e, { pointerId: 1, clientX: 0, clientY: y, button: 0 }); fireEvent(section, e); };
    drag('pointerdown', 0); drag('pointermove', 100); drag('pointerup', 100);
    await save();
    await waitFor(() => expect(wrote('/me/draft')).toHaveLength(1));
    const rows = () => Object.fromEntries(db[OSU.id].draft.layoutJson.tiles.map((t) => [t.id, t.position.row]));
    const moved = rows();
    expect(moved.tile_hero).toBeGreaterThan(0);
    expect(moved.tile_grid - moved.tile_hero).toBe(3);
    await waitFor(() => expect(button('Save draft')).toBeEnabled());
    press('Undo');
    await waitFor(() => expect(rows()).toEqual({ tile_hero: 0, tile_grid: 3 }));
    expect(button('Undo')).toBeDisabled();
  });

  it('a template is accepted by the server, and is called applied only then', async () => {
    open(); await ready();
    const gate = holdNext('/me/draft');
    press('Browse templates');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Apply template' }))[0]);
    await waitFor(() => expect(wrote('/me/draft')).toHaveLength(1));
    expect(screen.queryByText(/ applied$/)).toBeNull();
    gate.resolve();
    expect(await screen.findByText(/ applied$/)).toBeInTheDocument();
    expect(titleOnServer()).not.toBe('Osu welcome');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a refused generated layout is not called applied, and undo brings the old design back', async () => {
    open(); await ready();
    holdNext('/me/draft').resolve([503, { message: 'Service unavailable' }]);
    press('Generate a layout');
    fireEvent.click(await screen.findByRole('button', { name: 'Apply layout' }));
    expect(await screen.findByText('Service unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/ applied$/)).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press('Undo');
    await waitFor(() => expect(wrote('/me/draft')).toHaveLength(2));
    await saved('Osu welcome');
  });

  it('moving a section with the keyboard never lays it over another', async () => {
    open(); await ready();
    chooseHero();
    fireEvent.keyDown(canvasKeys(), { key: 'ArrowDown', ctrlKey: true });
    await save();
    await waitFor(() => expect(wrote('/me/draft')).toHaveLength(1));
    const at = Object.fromEntries(wrote('/me/draft')[0].body.layoutJson.tiles.map((t) => [t.id, t.position.row]));
    expect(at).toEqual({ tile_grid: 0, tile_hero: 2 });
  });

  it('dragging a section taller than the server allows still saves', async () => {
    open(); await ready();
    chooseHero();
    const handle = screen.getByLabelText('Resize tile');
    const drag = (name, y) => { const e = new Event(name, { bubbles: true, cancelable: true }); Object.assign(e, { pointerId: 1, clientX: 0, clientY: y, button: 0 }); fireEvent(handle, e); };
    drag('pointerdown', 0); drag('pointermove', 5000); drag('pointerup', 5000);
    await save();
    await waitFor(() => expect(db[OSU.id].draft.layoutJson.tiles[0].position.rowSpan).toBe(6));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('competing drafts', () => {
  it('shows the newer draft, keeps mine, and lets me use it', async () => {
    open(); await ready();
    savedElsewhere(OSU.id, (d) => { d.layoutJson.tiles[0].props.title = 'Theirs'; });
    type('Mine'); await save();
    const kept = await screen.findByTestId('storefront-set-aside');
    expect(titleOnServer()).toBe('Theirs');
    chooseHero();
    expect(field()).toHaveValue('Theirs');
    fireEvent.click(within(kept).getByRole('button', { name: 'Use my version' }));
    await saved('Mine');
    await waitFor(() => expect(screen.queryByTestId('storefront-set-aside')).toBeNull());
    // Theirs is one undo away.
    await waitFor(() => expect(button('Save draft')).toBeEnabled());
    press('Undo'); await saved('Theirs');
  });

  it('keeps mine when the newer draft does not load at first', async () => {
    open(); await ready();
    savedElsewhere(OSU.id, (d) => { d.layoutJson.tiles[0].props.title = 'Theirs'; });
    type('Mine');
    held = async (call) => (call.method === 'GET' && call.path.endsWith('/me/draft') ? [503, { message: 'Down' }] : undefined);
    await save();
    expect(await screen.findByTestId('storefront-draft-failed')).toHaveTextContent('Your unsaved changes are kept');
    held = () => undefined;
    press('Try again');
    fireEvent.click(await screen.findByRole('button', { name: 'Use my version' }));
    await saved('Mine');
  });

  it('is not a conflict when only the Experience settings were saved meanwhile', async () => {
    open(); await ready();
    savedElsewhere(OSU.id, (d) => { d.layoutJson.experience = { preset: 'SHOP_FLOOR' }; });
    type('Mine'); await save(); await saved('Mine');
    expect(db[OSU.id].draft.layoutJson.experience).toEqual({ preset: 'SHOP_FLOOR' });
    expect(screen.queryByTestId('storefront-set-aside')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('failures, leaving and coming back', () => {
  it('a save whose answer was lost is not mistaken for somebody else\'s', async () => {
    open(); await ready();
    type('Mine');
    let lost = false;
    held = async (call) => {
      if (lost || call.method !== 'PUT') return undefined;
      lost = true;
      respond(call); // the server took it, and the connection dropped
      throw new TypeError('Failed to fetch');
    };
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch');
    await save();
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    expect(screen.queryByTestId('storefront-set-aside')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('an edit that could not be saved on leaving is offered on coming back', async () => {
    const view = open(); await ready();
    type('Not lost');
    holdNext('/me/draft').resolve([503, { message: 'Down' }]);
    view.show(TEMA);
    await screen.findByText('Your last storefront change was not saved');
    await ready();
    expect(screen.queryByTestId('storefront-set-aside')).toBeNull();
    view.show(OSU);
    fireEvent.click(within(await screen.findByTestId('storefront-set-aside')).getByRole('button', { name: 'Use my version' }));
    await saved('Not lost');
    expect(titleOnServer(TEMA.id)).toBe('Tema welcome');
  });

  it('loading the widgets again never throws away an unsaved edit', async () => {
    // Every save is refused too, so the theme chosen last stays an unsaved edit.
    held = async (call) => (call.path.includes('/widgets') || call.method === 'PUT' ? [503, { message: 'Down' }] : undefined);
    open(); await ready();
    press(/Midnight/);
    await settle();
    press(/Classic light/);
    await screen.findByText('Unsaved changes');
    held = () => undefined;
    fireEvent.click(within(screen.getByTestId('widgets-failed')).getByRole('button'));
    expect(await screen.findByRole('button', { name: /Hero/ })).toBeInTheDocument();
    expect(button(/Classic light/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('leaving before the auto-save saves the edit, and coming back waits for it', async () => {
    const first = open(); await ready();
    type('Typed, then left');
    const gate = holdNext('/me/draft');
    first.unmount();
    open();
    await settle();
    gate.resolve();
    await ready();
    expect(titleOnServer()).toBe('Typed, then left');
    chooseHero();
    expect(field()).toHaveValue('Typed, then left');
    type('And more'); await save(); await saved('And more');
    expect(screen.queryByTestId('storefront-set-aside')).toBeNull();
  });

  it('says so when the edit made just before leaving could not be saved', async () => {
    const view = open(); await ready();
    type('Lost?');
    holdNext('/me/draft').resolve([503, { message: 'Down' }]);
    view.show({ ...TEMA });
    expect(await screen.findByText('Your last storefront change was not saved')).toBeInTheDocument();
  });
});

describe('publishing', () => {
  it('publishes the edits on screen, then keeps an editable draft', async () => {
    open(); await ready();
    type('Live now'); await publish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(db[OSU.id].published.layoutJson.tiles[0].props.title).toBe('Live now');
    type('Next idea'); await save(); await saved('Next idea');
    expect(db[OSU.id].published.layoutJson.tiles[0].props.title).toBe('Live now');
  });

  it('two presses publish once, and a refusal is told in the dialog', async () => {
    open(); await ready();
    const gate = holdNext('/me/publish-safe', 'POST');
    await publish();
    fireEvent.click(await screen.findByRole('button', { name: /Publishing/ }));
    gate.resolve([503, { message: 'Service unavailable' }]);
    expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toHaveTextContent('Service unavailable');
    expect(wrote('/me/publish-safe', 'POST')).toHaveLength(1);
    fireEvent.click(button('Publish now'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(db[OSU.id].versions).toHaveLength(1);
  });

  it('a new theme alone is a change that can be published', async () => {
    open(); await ready();
    await publish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press(/Midnight/); await publish();
    await waitFor(() => expect(db[OSU.id].published.themeId).toBe('theme-dark'));
  });

  it('a picture that finishes uploading while publishing stays in the draft', async () => {
    const view = open(); await ready();
    chooseHero();
    const upload = holdNext('/me/media', 'POST');
    const input = view.container.querySelector('input[type="file"]');
    fireEvent.change(input, { target: { files: [new File(['x'], 'banner.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(wrote('/me/media', 'POST')).toHaveLength(1));
    const publishing = holdNext('/me/publish-safe', 'POST');
    await publish();
    await waitFor(() => expect(wrote('/me/publish-safe', 'POST')).toHaveLength(1));
    upload.resolve();
    expect(await screen.findByText('Upload complete')).toBeInTheDocument();
    publishing.resolve();
    await waitFor(() => expect(db[OSU.id].draft?.layoutJson.tiles[0].props.mediaUrl).toBe('https://cdn.example/banner.jpg'), { timeout: 5000 });
    expect(db[OSU.id].published.layoutJson.tiles[0].props.mediaUrl).toBeUndefined();
  });

  it('a draft somebody else changed is looked at before it is published', async () => {
    open(); await ready();
    savedElsewhere(OSU.id, (d) => { d.layoutJson.tiles[0].props.title = 'Theirs'; });
    await publish();
    expect(await screen.findByText(/so it was not published/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(db[OSU.id].published).toBeNull();
    await publish();
    await waitFor(() => expect(db[OSU.id].published?.layoutJson.tiles[0].props.title).toBe('Theirs'));
  });

  it('a failed upload is told', async () => {
    const view = open(); await ready();
    chooseHero();
    holdNext('/me/media', 'POST').resolve([413, { message: 'Too large' }]);
    fireEvent.change(view.container.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'banner.jpg')] } });
    expect(await screen.findByText('Upload failed')).toBeInTheDocument();
  });

  it('a restored version replaces the draft only, and the draft before it can be put back', async () => {
    open(); await ready();
    type('Version one'); await publish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    type('Working draft');
    press('Version history');
    fireEvent.click(await screen.findByTestId('version-restore-v1'));
    fireEvent.click(screen.getByTestId('version-confirm-yes'));
    await saved('Version one');
    fireEvent.click(await screen.findByTestId('version-putback'));
    await saved('Working draft');
    expect(db[OSU.id].published.layoutJson.tiles[0].props.title).toBe('Version one');
  });
});

describe('the workplace', () => {
  it('names the business on screen on every private request', async () => {
    open(TEMA); await ready();
    type('Tema only'); await publish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press('Version history');
    await screen.findByTestId('version-restore-v1');
    const mine = calls.filter((c) => c.path.includes('/me/'));
    expect(mine.length).toBeGreaterThan(4);
    expect(new Set(mine.map((c) => c.business))).toEqual(new Set([TEMA.id]));
    expect(titleOnServer(OSU.id)).toBe('Osu welcome');
  });

  it('an edit made just before moving to another business is saved in the one it was made in', async () => {
    const view = open(OSU); await ready();
    type('Osu edit');
    view.show(TEMA);
    await waitFor(() => expect(wrote('/me/draft')).toHaveLength(1));
    await ready();
    expect(titleOnServer(OSU.id)).toBe('Osu edit');
    expect(titleOnServer(TEMA.id)).toBe('Tema welcome');
    chooseHero();
    expect(field()).toHaveValue('Tema welcome');
  });

  it("never sends one business's edit to the business an admin has since chosen", async () => {
    window.localStorage.setItem('admin_selected_biz', OSU.id);
    open(OSU); await ready();
    type('For Osu');
    window.localStorage.setItem('admin_selected_biz', TEMA.id);
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(/another business/);
    expect(wrote('/me/draft')).toHaveLength(0);
    expect(titleOnServer(TEMA.id)).toBe('Tema welcome');
  });
});

describe('without a mouse or a screen', () => {
  it('says which section is chosen', async () => {
    open(); await ready();
    chooseHero();
    expect(screen.getByText('Hero header selected, section 1 of 2')).toHaveAttribute('aria-live', 'polite');
  });

  it.each(['Browse templates', 'Version history', 'Publish'])('%s takes the focus, closes on Escape and gives it back', async (name) => {
    open(); await ready();
    const opener = button(name);
    opener.focus(); fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toContainElement(document.activeElement));
    expect(within(dialog).getByRole('button', { name: name === 'Publish' ? 'Cancel' : 'Close' })).toHaveStyle({ minWidth: '48px', minHeight: '48px' });
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
