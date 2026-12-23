// blueprint.components: a Shop or Eat storefront built from its parts. It sits
// beside blueprint.presentation and draws only what the business has.
import '@testing-library/jest-dom';
import fs from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LayoutPreview from '@/components/storefront/layouts/LayoutPreview';
import ExperienceStudio from '@/pages/ExperienceStudio';
import { AuthContext } from '@/lib/AuthContext';
import { PALETTES, experienceToSend, newPresentation, sameExperience } from '@/lib/storefrontPresentation';
import { COMPONENTS, accentColour, componentsDifferences, componentsFit, componentsKept, newComponents, presetOf, presetsFor, sampleOf } from '@/lib/storefrontComponents';
import { contrast } from '@/lib/look/color';
import { componentsProblem, normalizeExperience } from '../../e2e/standin/experience';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const PHOTO = 'https://photos.test/one.jpg';
const PRODUCTS = [
  { id: 'p1', name: 'Waakye', priceGhs: '70.00', catalogSectionId: 's1', description: 'With shito', imageUrls: [PHOTO] },
  { id: 'p2', name: 'Sobolo', priceGhs: '18.00', catalogSectionId: 's2', stockQty: 0 },
  { id: 'p3', name: 'Kelewele', priceGhs: null, catalogSectionId: 's1', imageUrls: [PHOTO] },
  { id: 'p4', name: 'Water', priceGhs: '5.00' },
  { id: 'off', name: 'Off sale', priceGhs: '1.00', catalogSectionId: 's1', isAvailable: false },
];
const SECTIONS = [{ id: 's1', name: 'Mains', displayOrder: 1 }, { id: 's2', name: 'Drinks', displayOrder: 2 }];
const CONTENT = { products: PRODUCTS, sections: SECTIONS };
const mix = (more = {}) => ({ ...newComponents('FOOD_BEVERAGE'), ...more });
const show = ({ components = mix(), category = 'FOOD_BEVERAGE', content = CONTENT, ...presentation } = {}) => {
  render(<LayoutPreview presentation={{ ...newPresentation('dishbook'), ...presentation }} components={components} category={category} business={{ businessName: 'Test shop' }} content={content} detail={{}} />);
  return screen.getByTestId('layout-preview');
};
const card = (phone, id) => phone.querySelector(`.sfc-card[data-item="${id}"]`);

describe('the choices', () => {
  it('are the server’s own, in every combination of one', () => {
    for (const category of ['RETAIL', 'FOOD_BEVERAGE']) {
      for (const { field, options } of COMPONENTS) {
        for (const value of Object.keys(options)) {
          expect(componentsProblem(mix({ [field]: value }), category), `${field} ${value}`).toBeNull();
          expect(componentsFit(mix({ [field]: value }), category)).toBe(true);
        }
        expect(componentsFit(mix({ [field]: 'constructor' }), category)).toBe(false);
      }
    }
    expect(componentsFit(mix(), 'HOSPITALITY')).toBe(false);
    expect(componentsFit({ ...mix(), css: 'x' }, 'RETAIL')).toBe(false);
    expect(componentsFit(null, 'RETAIL')).toBe(false);
  });

  it('start from the five approved combinations', () => {
    const at = (category) => presetsFor(category).map(({ title, value }) => [title, ...COMPONENTS.map(({ field, options }) => Object.keys(options).indexOf(value[field]))]);
    expect(at('FOOD_BEVERAGE')).toEqual([['Grill house', 2, 3, 1, 1, 1, 1, 0, 1, 2], ['Night menu', 1, 2, 2, 2, 2, 0, 1, 0, 1], ['Quick lunch', 0, 1, 0, 0, 0, 2, 2, 2, 0]]);
    expect(at('RETAIL')).toEqual([['Fashion edit', 1, 2, 1, 0, 2, 0, 0, 1, 0], ['Streetwear', 0, 3, 0, 2, 0, 2, 2, 2, 2]]);
    expect(presetOf(mix(), 'FOOD_BEVERAGE').title).toBe('Grill house');
    expect(presetOf(mix({ body: 'paper' }), 'FOOD_BEVERAGE')).toBeNull();
  });

  it('have a picture on disk, except none, edges and page colours', () => {
    expect(sampleOf('banner', 'none')).toBeNull();
    expect(sampleOf('banner', 'panorama')).toBe('/studio/components/b0.png');
    expect(sampleOf('body', 'cream')).toBeNull();
    const all = COMPONENTS.flatMap(({ field, options }) => Object.keys(options).map((value) => sampleOf(field, value))).filter(Boolean);
    expect(new Set(all).size).toBe(21);
    for (const src of all) expect(fs.existsSync(`public${src}`), src).toBe(true);
  });

  it('take a colour that dark words can be read on', () => {
    for (const palette of Object.keys(PALETTES)) {
      for (const business of [{}, { brandAccentColor: '#000000' }, { brandAccentColor: '#ffff00' }]) {
        expect(contrast(accentColour(palette, business, 'RETAIL'), '#171914'), palette).toBeGreaterThan(4.5);
      }
    }
  });
});

describe('the preview', () => {
  it('draws each choice differently', () => {
    for (const { field, options } of COMPONENTS) {
      const drawn = Object.keys(options).map((value) => { const { outerHTML } = show({ components: mix({ [field]: value }) }); cleanup(); return outerHTML; });
      expect(new Set(drawn).size, field).toBe(drawn.length);
    }
  });

  it('puts the heading on a banner that opens the first item, and names that item when there is none', () => {
    const phone = show({ components: mix({ banner: 'poster' }), selection: ['p3', 'p1'], heading: 'Fire & spice' });
    const banner = () => phone.querySelector('.sfc-banner');
    expect(banner()).toHaveTextContent('Fire & spice');
    expect(banner().dataset.item).toBe('p3');
    fireEvent.click(banner());
    expect(within(phone).getByRole('heading', { name: 'Kelewele' })).toBeInTheDocument();
    cleanup();
    const plain = show({ selection: ['off', 'p3'] });
    expect(plain.querySelector('.sfc-banner strong')).toHaveTextContent('Kelewele');
  });

  it('uses the business’s own categories, and leaves an item outside them under All', () => {
    const phone = show();
    const names = within(within(phone).getByRole('group', { name: 'Categories' })).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['All', 'Mains', 'Drinks']);
    expect(card(phone, 'p4')).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole('button', { name: 'Drinks' }));
    expect([...phone.querySelectorAll('.sfc-card')].map((b) => b.dataset.item)).toEqual(['p2']);
    expect(within(phone).getByRole('heading', { name: 'Drinks' })).toBeInTheDocument();
    cleanup();
    expect(within(show({ content: { products: PRODUCTS, sections: [] } })).queryByRole('group', { name: 'Categories' })).not.toBeInTheDocument();
  });

  it('says what cannot be bought and what has no price, and lists nothing off sale', () => {
    const phone = show({ components: mix({ action: 'circle' }) });
    expect(card(phone, 'p2')).toHaveTextContent('Sold out');
    expect(card(phone, 'p3')).toHaveTextContent('Price unavailable');
    expect(card(phone, 'off')).toBeNull();
    expect(phone).toHaveTextContent('Menu');
    expect(phone.textContent).not.toMatch(/offer|favourite|%/i);
  });

  it('opens a card and comes back to the same card, in the same category', () => {
    const phone = show();
    fireEvent.click(within(phone).getByRole('button', { name: 'Mains' }));
    fireEvent.click(card(phone, 'p1'));
    expect(within(phone).getByRole('heading', { name: 'Waakye' })).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole('button', { name: 'Back to your storefront' }));
    expect(document.activeElement).toBe(card(phone, 'p1'));
    expect(within(phone).getByRole('button', { name: 'Mains' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('searches real items, and says where the cart leads', () => {
    const phone = show();
    fireEvent.click(within(phone).getByRole('button', { name: 'Search products' }));
    expect(phone.querySelector('.sfc-banner')).toBeNull();
    fireEvent.change(within(phone).getByRole('searchbox'), { target: { value: 'sobo' } });
    expect([...phone.querySelectorAll('.sfc-card')].map((b) => b.dataset.item)).toEqual(['p2']);
    fireEvent.change(within(phone).getByRole('searchbox'), { target: { value: 'pizza' } });
    expect(phone).toHaveTextContent('No matching items');
    fireEvent.click(within(phone).getByRole('button', { name: 'Close search' }));
    expect(phone.querySelectorAll('.sfc-card')).toHaveLength(4);
    fireEvent.click(within(phone).getByRole('button', { name: 'Open cart' }));
    expect(phone).toHaveTextContent('Customers open their cart from here.');
  });

  it('names the branch only when there is exactly one', () => {
    const header = (stations) => { const words = show({ content: { ...CONTENT, stations } }).querySelector('.sfc-name').textContent; cleanup(); return words; };
    expect(header([{ id: 'a', label: 'Osu' }])).toBe('Test shopOsu');
    expect(header([{ id: 'a', label: 'Osu' }, { id: 'b', label: 'Adum' }])).toBe('Test shopMenu');
    expect(header(undefined)).toBe('Test shopMenu');
  });

  it('has nothing to show for an empty catalogue, and keeps the layout for parts it does not know', () => {
    expect(show({ content: { products: [], sections: [] } })).toHaveTextContent('No dishes are on the menu yet');
    cleanup();
    expect(show({ components: mix({ version: 2 }) })).not.toHaveAttribute('data-body');
  });
});

describe('what is sent', () => {
  const presentation = newPresentation('drop');
  it('names components only when they are there or must be cleared', () => {
    expect(experienceToSend({ presentation }, { presentation })).toEqual({ presentation });
    expect(experienceToSend({ presentation, components: mix() }, {})).toEqual({ presentation, components: mix() });
    expect(experienceToSend({ presentation }, { presentation, components: mix() })).toEqual({ presentation, components: null });
    expect(experienceToSend({ presentation: null, components: mix() }, {})).toEqual({ presentation: null, components: null });
  });
  it('treats none, cleared and components without a layout alike', () => {
    expect(sameExperience({ presentation, components: null }, { presentation })).toBe(true);
    expect(sameExperience({ presentation, components: mix() }, { presentation })).toBe(false);
    expect(sameExperience({ components: mix() }, {})).toBe(true);
  });
  it('knows components the server dropped, and ones it did not clear', () => {
    expect(componentsKept({ presentation }, { components: mix() })).toBe(true);
    expect(componentsKept({ components: mix() }, {})).toBe(false);
    expect(componentsKept({ components: null }, { components: mix() })).toBe(false);
    expect(componentsKept({ components: null }, {})).toBe(true);
  });
  it('names each part that differs', () => {
    const mine = { presentation, components: mix() };
    expect(componentsDifferences(mine, { presentation, components: mix({ banner: 'none', type: 'bold' }) })).toEqual([['Banner', 'None', 'Collage'], ['Section type', 'Condensed', 'Editorial']]);
    expect(componentsDifferences(mine, { presentation })).toEqual([['Page design', 'Ready-made layout', 'Built from components']]);
    expect(componentsDifferences(mine, {})).toEqual([]);
  });
});

// ── The page over one draft row, answering as the server does ────────────────
function studio({ experience = {}, keeps = true, category = 'RETAIL' } = {}) {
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
        for (const part of ['presentation', 'styling', 'components']) if (next[part] === undefined) next[part] = server.blueprint[part];
        if (sent.components) expect(componentsProblem(sent.components, category)).toBeNull();
        server.blueprint = normalizeExperience(next, category);
        if (!keeps) delete server.blueprint.components;
        server.version += 1;
        return json({ success: true, data: server.blueprint, draftUpdatedAt: stamp() });
      }
      return json({ success: true, data: { category, blueprint: server.blueprint, draftUpdatedAt: stamp(), navigationModes: ['CONTEXTUAL'], detailPresentations: ['MORPH'], motionTempos: ['BALANCED', 'QUICK'], commitStyles: ['MATERIAL'] } });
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
const puts = (server, n) => waitFor(() => expect(server.puts).toHaveLength(n));

describe('components in Experience Studio', () => {
  it('are offered to a shop and a restaurant only', async () => {
    studio({ category: 'HOSPITALITY' });
    await screen.findByRole('radio', { name: /^Retreat/ });
    expect(screen.queryByRole('radio', { name: 'Build from components' })).not.toBeInTheDocument();
  });

  it('stand on a new layout, are mixed, saved whole, and cleared with it', async () => {
    const server = studio();
    await pick('Build from components');
    expect(screen.getByRole('button', { name: 'Fashion edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('radio', { name: 'Square' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Streetwear' }));
    await pick('None');
    expect(screen.queryByRole('radio', { name: 'Wave' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Streetwear' })).toHaveAttribute('aria-pressed', 'false');
    save();
    await saved();
    expect(server.puts[0].components).toEqual({ ...presetsFor('RETAIL')[1].value, banner: 'none' });
    expect(server.puts[0].presentation).toMatchObject({ version: 1, heading: '', selection: [] });

    await pick('Ready-made layout');
    expect(screen.getByRole('radio', { name: /^No layout/ })).toBeChecked();
    save();
    await puts(server, 2);
    expect(server.puts[1]).toMatchObject({ presentation: null, components: null });
  });

  it('keep a layout already chosen, and return to it without losing the mix', async () => {
    const presentation = { ...newPresentation('drop'), heading: 'Harmattan', selection: ['p3'] };
    const server = studio({ experience: { presentation } });
    await pick('Build from components');
    await pick('Cream');
    await pick('Ready-made layout');
    expect(screen.getByRole('radio', { name: /^Drop/ })).toBeChecked();
    await pick('Build from components');
    expect(screen.getByRole('radio', { name: 'Cream' })).toBeChecked();
    save();
    await saved();
    expect(server.puts[0]).toMatchObject({ presentation, components: { body: 'cream' } });
  });

  it('are left as stored by a change to something else', async () => {
    const experience = { presentation: newPresentation('drop'), components: mix() };
    const server = studio({ experience });
    fireEvent.click(await screen.findByRole('button', { name: 'Quick' }));
    save();
    await saved();
    expect(server.blueprint).toMatchObject(experience);
  });

  it('are never called saved when the server dropped them', async () => {
    studio({ keeps: false });
    await pick('Build from components');
    save();
    expect(await screen.findByText(/did not keep your storefront components/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Build from components' })).toBeChecked();
    expect(screen.queryByText(/Saved as a storefront draft/)).not.toBeInTheDocument();
  });

  it('show a competing change, and take the newer ones when mine are discarded', async () => {
    const server = studio({ experience: { presentation: newPresentation('drop'), components: mix() } });
    await pick('Midnight');
    server.blueprint = { ...server.blueprint, components: mix({ cards: 'shelf' }) };
    server.version += 1;
    save();
    const notice = await screen.findByTestId('experience-conflict');
    expect(notice).toHaveTextContent('Page colour: Cream in the newer version, Midnight in yours');
    expect(notice).toHaveTextContent('Product layout: Shelf in the newer version, Grid in yours');
    fireEvent.click(within(notice).getByRole('button', { name: /Discard mine/ }));
    expect(screen.getByRole('radio', { name: 'Shelf' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Cream' })).toBeChecked();
  });

  it('close an opened item when a part changes, and leave the focus on the choice', async () => {
    studio({ experience: { presentation: newPresentation('drop'), components: mix() } });
    const phone = await screen.findByTestId('layout-preview');
    await waitFor(() => expect(card(phone, 'p1')).toBeInTheDocument());
    fireEvent.click(card(phone, 'p1'));
    const shelf = screen.getByRole('radio', { name: 'Shelf' });
    shelf.focus();
    fireEvent.click(shelf);
    await waitFor(() => expect(phone.querySelector('[data-cards="shelf"]')).toBeInTheDocument());
    expect(document.activeElement).toBe(shelf);
  });
});
