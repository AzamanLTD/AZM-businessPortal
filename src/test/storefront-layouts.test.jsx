// The 21 storefront layouts that list what a business has: each is its own arrangement, drawn only from what
// the business has, and saved as blueprint.presentation the way
// services/experienceBlueprintService.js reads it.
import '@testing-library/jest-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LayoutPreview from '@/components/storefront/layouts/LayoutPreview';
import ExperienceStudio from '@/pages/ExperienceStudio';
import { WELCOME_DEFAULTS } from '@/lib/storefrontWelcome';
import { AuthContext } from '@/lib/AuthContext';
import {
  EARLIER_LAYOUTS, LAYOUTS, arrange, experienceToSend, headingText, isPumpLayout, layoutItems, newPresentation, picksItems,
  presentationDifferences, sameExperience,
} from '@/lib/storefrontPresentation';
import { presentationProblem } from '../../e2e/standin/experience';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const soon = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();
const PRODUCTS = [
  { id: 'p1', name: 'Waakye', priceGhs: '70.00', catalogSectionId: 's1', description: 'With shito', isActive: true, isAvailable: true },
  { id: 'p2', name: 'Sobolo', priceGhs: '18.00', catalogSectionId: 's2', isActive: true, isAvailable: true },
  { id: 'p3', name: 'Kelewele', priceGhs: null, catalogSectionId: 's1', isActive: true, isAvailable: true },
  { id: 'p4', name: 'Bofrot', priceGhs: '15.00', isActive: true, isAvailable: true },
  { id: 'off', name: 'Switched off', priceGhs: '9.00', isActive: false, isAvailable: true },
];
const SECTIONS = [{ id: 's1', name: 'Mains', displayOrder: 1 }, { id: 's2', name: 'Drinks', displayOrder: 2 }];
const CONTENT = {
  RETAIL: { products: PRODUCTS, sections: SECTIONS },
  FOOD_BEVERAGE: { products: PRODUCTS, sections: SECTIONS },
  HOSPITALITY: { rooms: [
    { id: 'r1', roomNumber: '101', floor: 1, roomType: 'STANDARD', basePriceGhs: '450.00', capacity: 2 },
    { id: 'r2', roomNumber: '201', floor: 2, roomType: 'DELUXE', basePriceGhs: null }] },
  LOGISTICS: { trips: [
    { id: 't1', origin: 'Accra', destination: 'Kumasi', departureAt: soon(4), fareGhs: '120.00', status: 'SCHEDULED', vehicle: { make: 'Yutong', model: 'ZK6' } },
    { id: 't2', origin: 'Accra', destination: 'Tamale', departureAt: soon(30), fareGhs: '225.00', status: 'SCHEDULED', vehicle: { make: 'Toyota', model: 'Coaster' } }] },
  FUEL: {
    stations: [
      { id: 'osu', label: 'Osu', address: 'Oxford Street', city: 'Accra', latitude: 5.5, longitude: -0.1, phoneNumber: '+233 302 123 456' },
      { id: 'adum', label: 'Adum', address: 'Harper Road', city: 'Kumasi' }],
    products: [
      { id: 'oil', name: 'Engine oil 1L', priceGhs: '85.00', locationId: 'osu', isActive: true, isAvailable: true },
      { id: 'loose', name: 'No branch given', priceGhs: '5.00', locationId: null, isActive: true, isAvailable: true }],
  },
};
// The pump layouts take a request instead of listing items: src/test/pump-layouts.test.jsx.
const ALL = [...Object.entries(LAYOUTS), ...Object.entries(EARLIER_LAYOUTS)]
  .flatMap(([category, list]) => list.map((l) => [category, l.key])).filter(([, key]) => !isPumpLayout(key));
const show = (category, template, more = {}) => render(
  <LayoutPreview presentation={{ ...newPresentation(template), ...more }} category={category} business={{ businessName: 'Test shop' }} content={CONTENT[category]} detail={{}} />);

describe('the layouts', () => {
  it('are the 21 the server accepts', () => {
    expect(ALL).toHaveLength(21);
    for (const [category, key] of ALL) expect(presentationProblem(newPresentation(key), category)).toBeNull();
  });

  it.each(ALL)('%s %s shows the business name once, inside the changing page', (category, key) => {
    show(category, key);
    const phone = screen.getByTestId('layout-preview');
    const identity = within(phone).getByText('Test shop');
    expect(identity.closest('.sfl-page')).not.toBeNull();
    fireEvent.click(phone.querySelector('[data-item]'));
    expect(within(phone).getByText('Test shop')).toBeVisible();
    fireEvent.click(within(phone).getByRole('button', { name: /^Back to/ }));
    expect(within(phone).getByText('Test shop')).toBeVisible();
  });

  it('switches the whole preview between a cover and a named strip, with a fallback before content arrives', () => {
    const draw = (template, state = '', content = CONTENT.RETAIL) => (
      <LayoutPreview presentation={newPresentation(template)} category="RETAIL" business={{ businessName: 'Test shop' }} content={content} state={state} detail={{}} />
    );
    const { rerender } = render(draw('drop'));
    const phone = screen.getByTestId('layout-preview');
    const strip = phone.querySelector('.sfl-top');
    expect(strip).toHaveTextContent('Test shop');
    phone.scrollTop = 180;
    rerender(draw('lookbook'));
    expect(phone.scrollTop).toBe(0);
    expect(strip).not.toBeInTheDocument();
    expect(phone.querySelector('.sfl-cover')).toHaveTextContent('Test shop');
    expect(phone.querySelector('.sfl-top')).toBeNull();
    for (const state of ['loading', 'failed', '']) {
      rerender(draw('lookbook', state, { products: [] }));
      expect(phone.querySelector('.sfl-top')).toHaveTextContent('Test shop');
    }
    rerender(draw('drop'));
    expect(phone.querySelector('.sfl-top')).toHaveTextContent('Test shop');
    expect(phone.querySelector('.sfl-cover')).toBeNull();
  });

  it('each have their own structure', () => {
    const shapes = ALL.map(([category, key]) => {
      const { container } = show(category, key);
      const shape = [...container.querySelectorAll('.sfl-page *:not(svg):not(svg *)')].map((el) => `${el.tagName}.${el.getAttribute('class') || ''}`).join('|');
      cleanup();
      return shape;
    });
    expect(new Set(shapes).size).toBe(21);
  });

  it.each(ALL)('%s %s opens a real item and comes back to it', (category, key) => {
    show(category, key);
    const phone = screen.getByTestId('layout-preview');
    const item = phone.querySelector('[data-item]');
    const id = item.dataset.item;
    fireEvent.click(item);
    const names = layoutItems(category, CONTENT[category]).filter((x) => x.id === id).map((x) => x.title);
    expect(within(phone).getByRole('heading')).toHaveTextContent(names[0]);
    fireEvent.click(within(phone).getByRole('button', { name: /^Back to/ }));
    expect(document.activeElement).toHaveAttribute('data-item', id);
  });

  it.each(ALL)('%s %s says there is nothing to show, and makes nothing up', (category, key) => {
    render(<LayoutPreview presentation={newPresentation(key)} category={category} business={{}} content={{}} />);
    expect(screen.getByTestId('layout-preview').querySelectorAll('[data-item]')).toHaveLength(0);
    expect(screen.getByText(/^No .* yet\.|^No departures are ahead\./)).toBeInTheDocument();
  });

  it('say a price the server did not send is unavailable, as the app does, and show nothing switched off', () => {
    show('RETAIL', 'catalogue');
    const row = screen.getByRole('button', { name: /Kelewele/ });
    expect(row).toHaveTextContent('Price unavailable');
    expect(row).not.toHaveTextContent(/GH₵|\b0\b/);
    expect(screen.queryByText('Switched off')).not.toBeInTheDocument();
  });

  it('drop keeps to words that claim no launch date', () => {
    show('RETAIL', 'drop');
    expect(screen.getByRole('heading', { name: 'The drop' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'More from the collection' })).toBeInTheDocument();
  });
});

// The words of the app: StorePrice.label, stayPriceWords and the Ride fare line.
describe('figures as the app words them', () => {
  const MENU = [
    { id: 'plain', name: 'Waakye', priceGhs: '70.00', imageUrls: ['https://photos.test/one.jpg'] },
    { id: 'sized', name: 'Jollof', priceGhs: '38.00', variants: [{ name: 'Large', priceDeltaGhs: '5.00' }] },
    { id: 'unpriced', name: 'Kelewele', priceGhs: null, variants: [{ name: 'Large' }] },
    { id: 'gone', name: 'Banku', priceGhs: '45.00', stockQty: 0 },
  ];
  const draw = (category, template, content, more) => {
    render(<LayoutPreview presentation={newPresentation(template)} category={category} business={{}} content={content} detail={{}} {...more} />);
    const phone = screen.getByTestId('layout-preview');
    return { phone, row: (id) => phone.querySelector(`[data-item="${id}"]`) };
  };

  it('the quick counter shows each dish’s photo, or a plate where there is none', () => {
    const { phone, row } = draw('FOOD_BEVERAGE', 'counter', { products: MENU });
    expect(row('plain').querySelector('img.sfl-pic')).toHaveAttribute('src', 'https://photos.test/one.jpg');
    expect(row('sized').querySelector('.sfl-pic--none')).toBeInTheDocument();
    expect(phone.querySelectorAll('[data-item] .sfl-pic')).toHaveLength(4);
  });

  it('only shows From for groups with a selectable option', () => {
    const { row } = draw('FOOD_BEVERAGE', 'counter', { products: [
      { ...MENU[0], id: 'empty', variants: [{ name: 'Size', options: [] }], modifierGroups: [{ name: 'Sides', options: [' '] }] },
      { ...MENU[0], id: 'map', variants: { Size: ['Large'] } },
      { ...MENU[0], id: 'encoded', modifierGroups: JSON.stringify([{ options: [{ label: 'Pepper' }] }]) },
    ] });
    expect(row('empty').querySelector('.sfl-chip').textContent).toBe('GH₵ 70.00');
    for (const id of ['map', 'encoded']) expect(row(id)).toHaveTextContent('From GH₵ 70.00');
  });

  it('the quick counter says From, Price unavailable and Sold out', () => {
    const { row } = draw('FOOD_BEVERAGE', 'counter', { products: MENU });
    expect(row('plain').querySelector('.sfl-chip').textContent).toBe('GH₵ 70.00');
    expect(row('sized').querySelector('.sfl-chip').textContent).toBe('From GH₵ 43.00');
    expect(row('unpriced').querySelector('.sfl-chip').textContent).toBe('Price unavailable');
    expect(row('gone')).toHaveTextContent('Sold out');
    expect(row('gone').querySelector('.sfl-pic--off')).toBeInTheDocument();
    expect(row('plain').querySelector('.sfl-pic--off')).toBeNull();
  });

  it('a styled counter and an opened dish use the same words', () => {
    const styling = { version: 1, price: 'aligned', heading: 'clean', label: 'plain', photo: 'original' };
    const { phone, row } = draw('FOOD_BEVERAGE', 'counter', { products: MENU }, { styling });
    expect(row('sized')).toHaveTextContent('From GH₵ 43.00');
    expect(row('unpriced')).toHaveTextContent('Price unavailable');
    fireEvent.click(row('unpriced'));
    expect(phone.querySelector('.sfl-figure').textContent).toBe('Price unavailable');
  });

  it.each(ALL.filter(([category]) => picksItems(category)))('%s %s never prints the portal’s own Base', (category, template) => {
    const { phone } = draw(category, template, { products: MENU.slice(1, 2) });
    expect(phone).toHaveTextContent('From GH₵ 43.00');
    expect(phone).not.toHaveTextContent('Base');
  });

  it('a room with no rate is unavailable, a fare is From, and a trip with none is priced at booking', () => {
    const stay = draw('HOSPITALITY', 'villas', CONTENT.HOSPITALITY);
    expect(stay.row('r1')).toHaveTextContent('GH₵ 450.00 / night');
    expect(stay.row('r2')).toHaveTextContent('Price unavailable');
    cleanup();
    const [trip] = CONTENT.LOGISTICS.trips;
    const ride = draw('LOGISTICS', 'departures', { trips: [trip, { ...trip, id: 'nofare', fareGhs: null }] });
    expect(ride.row('t1')).toHaveTextContent('From GH₵ 120.00');
    expect(ride.row('nofare')).toHaveTextContent('Fare at booking');
  });
});

describe('fuel services', () => {
  const need = (name) => screen.getByRole('button', { name });
  it('offer only what a station really has', () => {
    show('FUEL', 'services');
    expect(need(/^Get directions/)).toHaveTextContent('1 station');
    expect(need(/^Call a station/)).toHaveTextContent('1 station');
    expect(screen.queryByRole('button', { name: /^Opening hours/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/car wash|tyre/i)).not.toBeInTheDocument();
    fireEvent.click(need(/^Call a station/));
    expect(screen.getByText('+233 302 123 456')).toBeInTheDocument();
    expect(screen.queryByText('Adum')).not.toBeInTheDocument();
  });

  it('list a product under the station its locationId names, and no other', () => {
    show('FUEL', 'services');
    fireEvent.click(need(/^Buy in store/));
    expect(screen.getByText('Engine oil 1L')).toBeInTheDocument();
    expect(screen.queryByText('No branch given')).not.toBeInTheDocument();
  });
});

describe('what is saved', () => {
  const chosen = { ...newPresentation('lookbook'), selection: ['p2', 'gone', 'p1'] };

  it('puts chosen items first and hides none', () => {
    const items = layoutItems('RETAIL', CONTENT.RETAIL);
    expect(arrange(items, chosen.selection).map((x) => x.id)).toEqual(['p2', 'p1', 'p3', 'p4']);
    expect(['RETAIL', 'FOOD_BEVERAGE', 'HOSPITALITY', 'LOGISTICS', 'FUEL'].filter(picksItems)).toEqual(['RETAIL', 'FOOD_BEVERAGE']);
  });

  it('clears a stored layout with null, never by leaving it out', () => {
    expect(experienceToSend({ preset: 'X' }, { presentation: chosen })).toEqual({ preset: 'X', presentation: null });
    expect(experienceToSend({ preset: 'X' }, { preset: 'Y' })).toEqual({ preset: 'X' });
    expect(sameExperience({ preset: 'X', presentation: null }, { preset: 'X' })).toBe(true);
  });

  it('takes out of a heading what the server refuses', () => {
    const heading = headingText('New\nin\u202E' + 'x'.repeat(80));
    expect(presentationProblem({ ...chosen, selection: [], heading }, 'RETAIL')).toBeNull();
  });

  it('names each part of a layout that differs', () => {
    const newer = { ...chosen, template: 'drop', palette: 'plum', selection: ['p1'] };
    expect(presentationDifferences(chosen, newer, 'RETAIL', (id) => id.toUpperCase())).toEqual([
      ['Storefront layout', 'Drop', 'Lookbook'], ['Layout colour', 'Plum', 'Your brand'], ['First in the layout', 'P1', 'P2, GONE, P1']]);
    expect(presentationDifferences(null, newer, 'RETAIL')).toEqual([['Storefront layout', 'Drop', 'None']]);
  });
});

// ── The page over one draft row, answering as the server does ────────────────
const BLUEPRINT = {
  schemaVersion: 1, preset: 'SHOP_FLOOR', navigation: { mode: 'CONTEXTUAL', showProgress: true, allowDirectJump: false },
  detail: { presentation: 'MORPH', showGallery: true, showSpecifications: true, showOptions: true, showQuantity: true },
  customerContext: { enabled: true, tableNumber: false, serviceMode: false, passenger: false },
  commit: { style: 'MATERIAL', persistentTray: true }, motion: { tempo: 'BALANCED', reducedMotionSafe: true },
};

function studio({ category = 'RETAIL', presentation, keepsLayouts = true } = {}) {
  const server = { blueprint: { ...BLUEPRINT, ...(presentation ? { presentation } : {}) }, version: 1, puts: [] };
  const stamp = () => new Date(Date.UTC(2026, 11, 22, 9, 0, server.version)).toISOString();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/storefront/me/experience') {
      if (options.method === 'PUT') {
        const { expectedUpdatedAt, ...sent } = JSON.parse(options.body);
        server.puts.push(sent);
        if (expectedUpdatedAt !== stamp()) return json({ success: false, code: 'STOREFRONT_DRAFT_STALE', message: 'Stale.' }, 409);
        const next = { ...sent };
        if (sent.presentation === undefined && server.blueprint.presentation) next.presentation = server.blueprint.presentation;
        if (!next.presentation || !keepsLayouts) delete next.presentation;
        server.blueprint = next; server.version += 1;
        return json({ success: true, data: next, draftUpdatedAt: stamp() });
      }
      return json({ success: true, data: { category, blueprint: server.blueprint, draftUpdatedAt: stamp(), navigationModes: ['CONTEXTUAL'], detailPresentations: ['MORPH'], motionTempos: ['BALANCED', 'QUICK'], commitStyles: ['MATERIAL'] } });
    }
    if (path.includes('sections')) return json({ success: true, sections: SECTIONS });
    if (path.includes('product')) return json({ success: true, products: PRODUCTS, hasMore: false });
    if (path.includes('room')) return json({ success: true, rooms: CONTENT.HOSPITALITY.rooms });
    return json({ success: true });
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })}>
    <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'shop', businessName: 'Test shop' } }}><ExperienceStudio /></AuthContext.Provider>
  </QueryClientProvider>);
  return server;
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save experience' }));
const radio = (name) => screen.findByRole('radio', { name });

describe('choosing one in Experience Studio', () => {
  it('offers advice for different stock without selecting a design or writing a draft', async () => {
    const server = studio();
    const picker = await screen.findByRole('combobox', { name: /What do you mainly sell/ });
    fireEvent.change(picker, { target: { value: 'RETAIL_GROCERIES' } });
    expect(await screen.findByTestId('layout-fit')).toHaveTextContent('Aisles');
    fireEvent.change(picker, { target: { value: 'RETAIL_PHONES' } });
    expect(screen.getByTestId('layout-fit')).toHaveTextContent('Catalogue');
    expect(await radio(/^No layout/)).toBeChecked();
    expect(server.puts).toHaveLength(0);
  });
  it('sends a complete layout, with the items put first, then clears it', async () => {
    const server = studio();
    fireEvent.click(await radio(/^Drop/));
    fireEvent.change(screen.getByLabelText('Heading'), { target: { value: 'Harmattan' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose products' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Choose products' }));
    fireEvent.click(screen.getByRole('button', { name: 'Put Sobolo first' }));
    expect(within(screen.getByTestId('layout-preview')).getByRole('heading', { name: 'Harmattan' })).toBeInTheDocument();
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0].presentation).toEqual({ ...newPresentation('drop'), heading: 'Harmattan', selection: ['p2'] });
    expect(presentationProblem(server.puts[0].presentation, 'RETAIL')).toBeNull();
    await screen.findByRole('status');
    fireEvent.click(await radio(/^No layout/));
    save();
    await waitFor(() => expect(server.puts).toHaveLength(2));
    expect(server.puts[1].presentation).toBeNull();
    await waitFor(() => expect(server.blueprint).not.toHaveProperty('presentation'));
  });

  it('supplies the default welcome and leaves the other settings and unchosen layout intact', async () => {
    const server = studio();
    await radio(/^Drop/);
    fireEvent.click(screen.getByRole('button', { name: 'Quick' }));
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({ ...BLUEPRINT, welcome: WELCOME_DEFAULTS, motion: { ...BLUEPRINT.motion, tempo: 'QUICK' } });
  });

  it('offers no item order to a hotel', async () => {
    studio({ category: 'HOSPITALITY' });
    fireEvent.click(await radio(/^Retreat/));
    expect(screen.queryByText(/^Shown first/)).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Room 101' })).toBeInTheDocument();
  });

  it('says what differs, by product name, when another editor saved first', async () => {
    const server = studio({ presentation: newPresentation('lookbook') });
    fireEvent.click(await radio(/^Aisles/));
    server.blueprint = { ...server.blueprint, presentation: { ...newPresentation('lookbook'), selection: ['p1'] } };
    server.version += 1;
    save();
    const notice = await screen.findByTestId('experience-conflict');
    expect(notice).toHaveTextContent('Storefront layout: Lookbook in the newer version, Aisles in yours');
    await waitFor(() => expect(notice).toHaveTextContent('First in the layout: Waakye in the newer version, No choice in yours'));
  });

  it('never calls a layout saved when the server dropped it', async () => {
    const server = studio({ keepsLayouts: false });
    fireEvent.click(await radio(/^Drop/));
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(await screen.findByText(/did not keep the storefront layout/)).toBeInTheDocument();
    expect(await radio(/^Drop/)).toBeChecked();
  });
});
