// blueprint.styling: how a chosen layout draws its details. It sits beside
// blueprint.presentation, moves what the business has and changes no figure.
import '@testing-library/jest-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LayoutPreview from '@/components/storefront/layouts/LayoutPreview';
import ExperienceStudio from '@/pages/ExperienceStudio';
import { AuthContext } from '@/lib/AuthContext';
import { EARLIER_LAYOUTS, LAYOUTS, experienceToSend, isPumpLayout, layoutItems, newPresentation, sameExperience } from '@/lib/storefrontPresentation';
import { fitStyling, newStyling, restyle, stylingControls, stylingDifferences, stylingFits, stylingKept } from '@/lib/storefrontStyling';
import { normalizeExperience, stylingProblem } from '../../e2e/standin/experience';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const PHOTO = 'https://photos.test/one.jpg';
const soon = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();
const PRODUCTS = [
  { id: 'p1', name: 'Waakye', priceGhs: '70.00', catalogSectionId: 's1', description: 'With shito', imageUrls: [PHOTO] },
  { id: 'p2', name: 'Sobolo', priceGhs: '18.00', catalogSectionId: 's2' },
  { id: 'p3', name: 'Kelewele', priceGhs: null, catalogSectionId: 's1', imageUrls: [PHOTO] },
];
const SECTIONS = [{ id: 's1', name: 'Mains', displayOrder: 1 }, { id: 's2', name: 'Drinks', displayOrder: 2 }];
const CONTENT = {
  RETAIL: { products: PRODUCTS, sections: SECTIONS },
  FOOD_BEVERAGE: { products: PRODUCTS, sections: SECTIONS },
  HOSPITALITY: { rooms: [
    { id: 'r1', roomNumber: '101', floor: 1, roomType: 'STANDARD', basePriceGhs: '450.00', capacity: 2, imageUrls: [PHOTO] },
    { id: 'r2', roomNumber: '201', floor: 2, roomType: 'DELUXE', basePriceGhs: null }] },
  LOGISTICS: { trips: [
    { id: 't1', origin: 'Accra', destination: 'Kumasi', departureAt: soon(4), fareGhs: '120.00', status: 'SCHEDULED', vehicle: { type: 'BUS', make: 'Yutong', model: 'ZK6' } }] },
  FUEL: { stations: [
    { id: 'osu', label: 'Osu', address: 'Oxford Street', city: 'Accra', latitude: 5.5, longitude: -0.1, phoneNumber: '+233 302 123 456' },
    { id: 'adum', label: 'Adum', address: 'Harper Road', city: 'Kumasi' }],
  products: [{ id: 'oil', name: 'Engine oil 1L', priceGhs: '85.00', locationId: 'osu' }] },
};
// The pump layouts take a request instead of listing items: src/test/pump-layouts.test.jsx.
const ALL = [...Object.entries(LAYOUTS), ...Object.entries(EARLIER_LAYOUTS)]
  .flatMap(([category, list]) => list.map((l) => [category, l.key])).filter(([, key]) => !isPumpLayout(key));
const PRICES = ['aligned', 'below', 'tag', 'overlay'];
const PHOTOS = ['original', 'soft', 'whole', 'hidden'];
const style = (more = {}) => ({ version: 1, price: 'aligned', heading: 'clean', label: 'plain', photo: 'original', ...more });
const everyStyle = PRICES.flatMap((price) => PHOTOS.flatMap((photo) => ['editorial', 'clean', 'bold'].flatMap((heading) => ['plain', 'category', 'numbered'].map((label) => style({ price, photo, heading, label })))));
const show = (category, template, styling) => {
  render(<LayoutPreview presentation={newPresentation(template)} styling={styling} category={category} business={{ businessName: 'Test shop' }} content={CONTENT[category]} detail={{}} />);
  return screen.getByTestId('layout-preview');
};

describe('the choices', () => {
  it.each(ALL)('%s %s: fits exactly what the server accepts, and repairs the rest', (_category, template) => {
    for (const s of everyStyle) {
      expect(stylingFits(s, template), JSON.stringify(s)).toBe(stylingProblem(s, template) === null);
      expect(stylingProblem(fitStyling(s, template), template)).toBeNull();
    }
    expect(stylingProblem(newStyling(template), template)).toBeNull();
  });

  it.each(ALL)('%s %s: every choice offered draws something different', (category, template) => {
    const items = layoutItems(category, CONTENT[category]);
    const start = fitStyling(style(), template);
    for (const { field, options } of stylingControls(start, template, category, items)) {
      const drawn = Object.keys(options).map((value) => {
        const phone = show(category, template, restyle(start, field, value, template));
        // Heading faces and soft edges are the stylesheet's, told by these two.
        const looks = `${phone.dataset.heading}|${phone.dataset.photo}|${phone.innerHTML}`;
        cleanup();
        return looks;
      });
      expect(new Set(drawn).size, field).toBe(drawn.length);
    }
  });

  it('offer a price on the photo and photo cuts only where a layout has photos', () => {
    const fields = (template, category, s = style()) => Object.fromEntries(stylingControls(s, template, category, layoutItems(category, CONTENT[category])).map((c) => [c.field, Object.keys(c.options)]));
    expect(fields('lookbook', 'RETAIL').price).toEqual(PRICES);
    expect(fields('aisles', 'RETAIL').price).toEqual(['aligned', 'below']);
    expect(fields('lookbook', 'RETAIL', style({ photo: 'hidden' })).price).toEqual(['aligned', 'below']);
    for (const [category, template] of [['FOOD_BEVERAGE', 'tasting'], ['LOGISTICS', 'departures'], ['LOGISTICS', 'route'], ['FUEL', 'station'], ['FUEL', 'services'], ['FUEL', 'finder']]) {
      expect(fields(template, category)).not.toHaveProperty('photo');
    }
  });

  it('leave out what this business has nothing for', () => {
    const items = layoutItems('RETAIL', { products: [{ id: 'a', name: 'A', priceGhs: '1.00' }] });
    const controls = Object.fromEntries(stylingControls(style(), 'lookbook', 'RETAIL', items).map((c) => [c.field, Object.keys(c.options)]));
    expect(controls).toMatchObject({ price: ['aligned', 'below'], label: ['plain', 'numbered'], photo: ['original', 'hidden'] });
    expect(newStyling('lookbook', items).price).toBe('aligned');
  });

  it('call the figure what the business calls it', () => {
    const legend = (category, template) => stylingControls(style(), template, category, [])[0].legend;
    expect([legend('RETAIL', 'drop'), legend('HOSPITALITY', 'villas'), legend('LOGISTICS', 'route'), legend('FUEL', 'station')]).toEqual(['Price', 'Nightly rate', 'Fare', 'Hours']);
  });

  it('hiding photos takes the price off them', () => {
    expect(restyle(style({ price: 'tag' }), 'photo', 'hidden', 'lookbook')).toEqual(style({ photo: 'hidden' }));
  });
});

describe('the preview', () => {
  it.each(ALL)('%s %s keeps every figure as it was, wherever it is put', (category, template) => {
    const figures = (phone) => new Set(phone.textContent.match(/GH₵\s?[\d.,]+(?: \/ night)?/g) || []);
    const own = figures(show(category, template));
    cleanup();
    for (const price of PRICES) {
      for (const photo of PHOTOS) {
        const s = style({ price, photo, label: 'numbered' });
        if (!stylingFits(s, template)) continue;
        expect([...figures(show(category, template, s))].sort(), `${price} ${photo}`).toEqual([...own].sort());
        cleanup();
      }
    }
  });

  it.each(ALL)('%s %s styled opens a real item and comes back to it', (category, template) => {
    const phone = show(category, template, newStyling(template));
    const id = phone.querySelector('[data-item]').dataset.item;
    fireEvent.click(phone.querySelector('[data-item]'));
    fireEvent.click(within(phone).getByRole('button', { name: /^Back to/ }));
    expect(document.activeElement).toHaveAttribute('data-item', id);
  });

  it('puts a price on a photo only when there is one, else under the name', () => {
    const phone = show('RETAIL', 'boutique', style({ price: 'tag' }));
    expect(phone.querySelector('[data-item="p1"] .sfl-price-tag')).toHaveTextContent('70.00');
    expect(phone.querySelector('[data-item="p2"] .sfl-price-tag')).toBeNull();
    expect(phone.querySelector('[data-item="p2"] .sfl-cost')).toHaveTextContent('18.00');
  });

  it('hides photos on the page and keeps them in an opened item', () => {
    const phone = show('RETAIL', 'spotlight', style({ photo: 'hidden' }));
    expect(phone.querySelectorAll('.sfl-pic')).toHaveLength(0);
    fireEvent.click(within(phone).getByRole('button', { name: 'Review' }));
    expect(phone.querySelectorAll('.sfl-pic')).toHaveLength(1);
  });

  it('shows hours for fuel, and says when they are not set', () => {
    const phone = show('FUEL', 'station', style());
    expect(phone).toHaveTextContent('Hours not set');
    expect(phone.textContent).not.toMatch(/GH₵/);
  });

  it('keeps the layout’s own look for a styling it cannot draw', () => {
    const own = show('RETAIL', 'aisles').innerHTML;
    cleanup();
    expect(show('RETAIL', 'aisles', style({ price: 'tag' })).innerHTML).toBe(own);
  });
});

describe('what is sent', () => {
  const presentation = newPresentation('lookbook');
  it('names styling only when it is there or must be cleared', () => {
    expect(experienceToSend({ presentation }, { presentation })).toEqual({ presentation });
    expect(experienceToSend({ presentation }, { presentation, styling: style() })).toEqual({ presentation, styling: null });
    expect(experienceToSend({ presentation, styling: style() }, {})).toEqual({ presentation, styling: style() });
    expect(experienceToSend({}, { presentation, styling: style() })).toEqual({ presentation: null, styling: null });
    expect(experienceToSend({ presentation: null, styling: style() }, {})).toEqual({ presentation: null, styling: null });
  });
  it('treats none, cleared and styling without a layout alike', () => {
    expect(sameExperience({ presentation, styling: null }, { presentation })).toBe(true);
    expect(sameExperience({ presentation, styling: style() }, { presentation })).toBe(false);
    expect(sameExperience({ styling: style() }, {})).toBe(true);
  });
  it('knows a styling the server dropped, and one it did not clear', () => {
    expect(stylingKept({ presentation }, { presentation, styling: style() })).toBe(true);
    expect(stylingKept({ styling: style() }, {})).toBe(false);
    expect(stylingKept({ styling: null }, { styling: style() })).toBe(false);
    expect(stylingKept({ styling: null }, {})).toBe(true);
  });
  it('names each part that differs in the business’s own words', () => {
    const fuel = { presentation: newPresentation('station'), styling: style({ label: 'category' }) };
    expect(stylingDifferences(fuel, { ...fuel, styling: style({ price: 'below' }) }, 'FUEL')).toEqual([['Hours position', 'Below', 'Aligned'], ['Item label', 'Plain', 'Area']]);
    expect(stylingDifferences(fuel, { presentation: fuel.presentation }, 'FUEL')[0]).toEqual(['Hours position', 'The layout’s own', 'Aligned']);
    expect(stylingDifferences(fuel, {}, 'FUEL')).toEqual([]);
  });
});

// ── The page over one draft row, answering as the server does ────────────────
function studio({ experience = {}, keepsStyling = true, category = 'RETAIL' } = {}) {
  const server = { blueprint: normalizeExperience(experience, category), version: 1, puts: [] };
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
        for (const part of ['presentation', 'styling']) if (next[part] === undefined) next[part] = server.blueprint[part];
        if (sent.styling) expect(stylingProblem(sent.styling, next.presentation?.template)).toBeNull();
        server.blueprint = normalizeExperience(next, category);
        if (!keepsStyling) delete server.blueprint.styling;
        server.version += 1;
        return json({ success: true, data: server.blueprint, draftUpdatedAt: stamp() });
      }
      return json({ success: true, data: { category, blueprint: server.blueprint, draftUpdatedAt: stamp(), navigationModes: ['CONTEXTUAL'], detailPresentations: ['MORPH'], motionTempos: ['BALANCED'], commitStyles: ['MATERIAL'] } });
    }
    if (path.includes('sections')) return json({ success: true, sections: SECTIONS });
    if (path.includes('product')) return json({ success: true, products: PRODUCTS, hasMore: false });
    return json({ success: true });
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })}>
    <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'shop', businessName: 'Test shop' } }}><ExperienceStudio /></AuthContext.Provider>
  </QueryClientProvider>);
  return server;
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save experience' }));
const pick = async (name) => fireEvent.click(await screen.findByRole('radio', { name }));
const saved = () => screen.findByText(/Saved as a storefront draft/);

describe('styling in Experience Studio', () => {
  it('is saved beside the layout, fits a new layout, and clears', async () => {
    const server = studio();
    await pick(/^Lookbook/);
    expect(screen.queryByRole('radio', { name: 'Paper tag' })).not.toBeInTheDocument();
    await pick('Style them myself');
    await pick('Photo label');
    await pick('Bold');
    save();
    await saved();
    expect(server.puts[0].styling).toEqual(style({ price: 'overlay', heading: 'bold' }));
    expect(server.puts[0].presentation).toEqual(newPresentation('lookbook'));

    await pick(/^Aisles/);
    save();
    await waitFor(() => expect(server.puts).toHaveLength(2));
    expect(server.puts[1].styling).toEqual(style({ heading: 'bold' }));
    await saved();
    await pick('The layout’s own');
    save();
    await waitFor(() => expect(server.puts).toHaveLength(3));
    expect(server.puts[2].styling).toBeNull();
    await waitFor(() => expect(server.blueprint).not.toHaveProperty('styling'));
    expect(server.blueprint.presentation.template).toBe('aisles');
  });

  it('goes when the layout goes', async () => {
    const server = studio({ experience: { presentation: newPresentation('drop'), styling: style({ price: 'tag' }) } });
    await pick(/^No layout/);
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toMatchObject({ presentation: null, styling: null });
  });

  it('is never called saved when the server dropped it', async () => {
    studio({ keepsStyling: false });
    await pick(/^Drop/);
    await pick('Style them myself');
    save();
    expect(await screen.findByText(/did not keep your detail styling/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Style them myself' })).toBeChecked();
    expect(screen.queryByText(/Saved as a storefront draft/)).not.toBeInTheDocument();
  });

  it('shows a competing styling, and keeping mine without one clears theirs', async () => {
    const server = studio({ experience: { presentation: newPresentation('drop') } });
    await screen.findByRole('radio', { name: /^Drop/ });
    fireEvent.change(screen.getByLabelText('Heading'), { target: { value: 'Mine' } });
    server.blueprint = { ...server.blueprint, styling: style({ price: 'tag' }) };
    server.version += 1;
    save();
    const notice = await screen.findByTestId('experience-conflict');
    expect(notice).toHaveTextContent('Price position: Paper tag in the newer version, The layout’s own in yours');
    fireEvent.click(within(notice).getByRole('button', { name: /Save mine/ }));
    await waitFor(() => expect(server.puts).toHaveLength(2));
    expect(server.puts[1].styling).toBeNull();
    await saved();
    expect(server.blueprint).not.toHaveProperty('styling');
  });

  it('takes the newer styling when mine is discarded', async () => {
    const server = studio({ experience: { presentation: newPresentation('drop'), styling: style() } });
    await pick('Bold');
    server.blueprint = { ...server.blueprint, styling: style({ price: 'tag', heading: 'editorial' }) };
    server.version += 1;
    save();
    fireEvent.click(await screen.findByRole('button', { name: /Discard mine/ }));
    expect(screen.getByRole('radio', { name: 'Paper tag' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Editorial' })).toBeChecked();
  });
});
